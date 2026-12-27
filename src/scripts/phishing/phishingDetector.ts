import { isRecord, readBodyWithLimit } from "@/utilities/remoteUrlUtil";
import PhishingDetector from "eth-phishing-detect/src/detector";
import browser from "webextension-polyfill";
// Snapshot of MetaMask's eth-phishing-detect config taken at build time.
// It is the baseline: its blocklist is always in force (the remote list is
// added to it, never substituted for it), and its allowlist is the only
// allowlist the wallet uses.
import bundledPhishingConfig from "./defaultPhishingConfig.json";

// The upstream repository's default branch. `master` there has been frozen
// since 2024-12-13. See CIPH-QRLWEXT-4.
export const PHISHING_CONFIG_URL =
  "https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json";
// `_V2`: entries under the earlier key were written without validation and
// held the list from the frozen branch. They are deleted, not read.
export const PHISHING_CACHE_KEY = "PHISHING_BLOCKLIST_CACHE_V2";
const LEGACY_PHISHING_CACHE_KEY = "PHISHING_BLOCKLIST_CACHE";
const PHISHING_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 hours
export const PHISHING_ALARM_NAME = "QRL_PHISHING_REFRESH";

// Bounds on what is accepted from the remote list. See CIPH-QRLWEXT-25.
/** Largest response body read. The list is about 4 MB today. */
export const MAX_REMOTE_CONFIG_BYTES = 16 * 1024 * 1024;
export const MAX_BLOCKLIST_ENTRIES = 1_000_000;
export const MAX_FUZZYLIST_ENTRIES = 200;
/** Longest host name; a longer entry can never match and is dropped. */
export const MAX_ENTRY_LENGTH = 253;
export const MAX_TOLERANCE = 3;
/**
 * A remote blocklist with fewer entries than this share of the bundled one is
 * refused: a list that has shrunk that far is more likely truncated, emptied
 * or replaced than pruned.
 */
export const MIN_REMOTE_TO_BUNDLED_RATIO = 0.5;
const REMOTE_FETCH_TIMEOUT_MS = 60 * 1000;

export type PhishingDetectorStatus =
  "ready" | "stale-fallback" | "initializing" | "unavailable";

export type PhishingCheckResult = {
  isDomainPhishing: boolean;
  matchType?: string;
  matchedDomain?: string;
  detectorStatus?: PhishingDetectorStatus;
};

type PhishingConfig = {
  whitelist?: string[];
  blacklist?: string[];
  fuzzylist?: string[];
  tolerance?: number;
};

/** The validated part of a remote list. It never carries an allowlist. */
export type RemotePhishingConfig = {
  blacklist: string[];
  fuzzylist: string[];
  tolerance: number;
};

type CachedConfig = {
  config: RemotePhishingConfig;
  timestamp: number;
};

const bundledConfig: PhishingConfig = bundledPhishingConfig;

let detectorInstance: InstanceType<typeof PhishingDetector> | null = null;
let detectorStatus: PhishingDetectorStatus = "initializing";
let retryTimeoutHandle: ReturnType<typeof setTimeout> | undefined;

export function getPhishingDetectorStatus(): PhishingDetectorStatus {
  return detectorStatus;
}

const clampTolerance = (value: unknown, fallback: number): number => {
  const tolerance =
    typeof value === "number" && Number.isFinite(value) ? value : fallback;
  return Math.min(MAX_TOLERANCE, Math.max(0, Math.trunc(tolerance)));
};

/**
 * Returns the entries of `list` that can match a host name, or `null` when
 * `list` is not an array of strings or has more than `maxEntries` entries.
 */
const toHostList = (list: unknown, maxEntries: number): string[] | null => {
  if (!Array.isArray(list) || list.length > maxEntries) return null;
  const hosts: string[] = [];
  for (const entry of list) {
    if (typeof entry !== "string") return null;
    if (entry !== "" && entry.length <= MAX_ENTRY_LENGTH) hosts.push(entry);
  }
  return hosts;
};

/**
 * Checks a list fetched from the network, or read back from the cache, before
 * anything else uses it. Returns the usable part, or `null` when the list
 * must be refused:
 *
 * - `blacklist` must be an array of strings, with at most
 *   `MAX_BLOCKLIST_ENTRIES` entries and at least `MIN_REMOTE_TO_BUNDLED_RATIO`
 *   of the bundled blocklist's count;
 * - `fuzzylist`, when present, must be an array of at most
 *   `MAX_FUZZYLIST_ENTRIES` strings;
 * - `tolerance` is clamped to 0..`MAX_TOLERANCE`; when absent or not a number
 *   the bundled value is used;
 * - `whitelist` is ignored. The detector evaluates the allowlist before the
 *   blocklist, so accepting remote entries would let the list host mark any
 *   origin as safe.
 *
 * See CIPH-QRLWEXT-25.
 */
export function validateRemoteConfig(
  raw: unknown,
  bundledBlocklistCount: number = bundledConfig.blacklist?.length ?? 0,
): RemotePhishingConfig | null {
  if (!isRecord(raw)) return null;
  const candidate = raw;

  const blacklist = toHostList(candidate.blacklist, MAX_BLOCKLIST_ENTRIES);
  if (!blacklist) return null;
  if (blacklist.length < bundledBlocklistCount * MIN_REMOTE_TO_BUNDLED_RATIO) {
    return null;
  }

  const fuzzylist =
    candidate.fuzzylist === undefined
      ? []
      : toHostList(candidate.fuzzylist, MAX_FUZZYLIST_ENTRIES);
  if (!fuzzylist) return null;

  return {
    blacklist,
    fuzzylist,
    tolerance: clampTolerance(
      candidate.tolerance,
      clampTolerance(bundledConfig.tolerance, 1),
    ),
  };
}

async function fetchRemoteConfig(): Promise<RemotePhishingConfig | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, REMOTE_FETCH_TIMEOUT_MS);
  try {
    const response = await fetch(PHISHING_CONFIG_URL, {
      signal: controller.signal,
      credentials: "omit",
      cache: "no-store",
    });
    if (!response.ok) return null;
    const body = await readBodyWithLimit(response, MAX_REMOTE_CONFIG_BYTES);
    if (!body) {
      console.warn("QrlWeb3Wallet: Phishing blocklist is missing or too large");
      return null;
    }
    const config = validateRemoteConfig(
      JSON.parse(new TextDecoder().decode(body)),
    );
    if (!config) {
      console.warn("QrlWeb3Wallet: Phishing blocklist failed validation");
    }
    return config;
  } catch (error) {
    console.warn("QrlWeb3Wallet: Failed to fetch phishing blocklist", error);
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

async function deleteCachedConfig(): Promise<void> {
  try {
    await browser.storage.local.remove(PHISHING_CACHE_KEY);
  } catch (error) {
    console.warn("QrlWeb3Wallet: Failed to delete phishing cache", error);
  }
}

/**
 * Reads the cache and validates it again: storage is not a trust boundary,
 * and an entry written by another build may not have the expected shape. An
 * entry that fails is deleted so it cannot fail again on the next start.
 */
async function getCachedConfig(): Promise<CachedConfig | null> {
  let stored: unknown;
  try {
    const data = await browser.storage.local.get(PHISHING_CACHE_KEY);
    stored = data?.[PHISHING_CACHE_KEY];
  } catch (error) {
    console.warn("QrlWeb3Wallet: Failed to read phishing cache", error);
    return null;
  }
  if (stored === undefined || stored === null) return null;

  const config = isRecord(stored) ? validateRemoteConfig(stored.config) : null;
  const timestamp = isRecord(stored) ? stored.timestamp : undefined;
  if (
    !config ||
    typeof timestamp !== "number" ||
    !Number.isFinite(timestamp) ||
    timestamp > Date.now()
  ) {
    await deleteCachedConfig();
    return null;
  }
  return { config, timestamp };
}

async function setCachedConfig(config: RemotePhishingConfig): Promise<void> {
  const cached: CachedConfig = { config, timestamp: Date.now() };
  try {
    await browser.storage.local.set({ [PHISHING_CACHE_KEY]: cached });
  } catch (error) {
    // The detector built from this list is already in use; a failed write
    // only means the list is fetched again on the next start.
    console.warn("QrlWeb3Wallet: Failed to cache phishing blocklist", error);
  }
}

async function deleteLegacyCache(): Promise<void> {
  try {
    await browser.storage.local.remove(LEGACY_PHISHING_CACHE_KEY);
  } catch {
    // Best effort.
  }
}

/**
 * Builds a detector from the bundled snapshot, plus the remote list when one
 * is given: blocklists are merged, the allowlist is the bundled one, and the
 * fuzzy-match settings come from the remote list when present.
 */
function createDetector(remote?: RemotePhishingConfig) {
  const bundledBlocklist = bundledConfig.blacklist ?? [];
  const blocklist = remote
    ? Array.from(new Set([...bundledBlocklist, ...remote.blacklist]))
    : bundledBlocklist;
  return new PhishingDetector([
    {
      allowlist: bundledConfig.whitelist ?? [],
      blocklist,
      fuzzylist: remote?.fuzzylist ?? bundledConfig.fuzzylist ?? [],
      tolerance: remote
        ? remote.tolerance
        : clampTolerance(bundledConfig.tolerance, 1),
      name: "MetaMask",
      version: 1,
    },
  ]);
}

/** As `createDetector`, but reports a failure as `null` instead of throwing. */
function tryCreateDetector(remote?: RemotePhishingConfig) {
  try {
    return createDetector(remote);
  } catch (error) {
    console.warn("QrlWeb3Wallet: Failed to build phishing detector", error);
    return null;
  }
}

// Exponential-backoff retry schedule when initial fetch + cache fetch both fail
// (F-4). Avoids waiting the full 24h alarm interval before retrying.
const RETRY_DELAYS_MS = [
  30 * 1000,
  2 * 60 * 1000,
  10 * 60 * 1000,
  60 * 60 * 1000,
];
let retryAttempt = 0;

function scheduleRetry(): void {
  if (retryTimeoutHandle !== undefined) {
    clearTimeout(retryTimeoutHandle);
  }
  const delay =
    RETRY_DELAYS_MS[Math.min(retryAttempt, RETRY_DELAYS_MS.length - 1)];
  retryTimeoutHandle = setTimeout(() => {
    retryAttempt += 1;
    void initializePhishingDetector();
  }, delay);
}

export async function initializePhishingDetector(): Promise<void> {
  if (detectorInstance === null) {
    detectorStatus = "initializing";
  }
  void deleteLegacyCache();

  const cached = await getCachedConfig();
  const isCacheStale =
    !cached || Date.now() - cached.timestamp > PHISHING_CACHE_TTL;

  if (isCacheStale) {
    // The list is validated in fetchRemoteConfig and proven usable by
    // building a detector from it before it is written to the cache.
    const remoteConfig = await fetchRemoteConfig();
    const detector = remoteConfig ? tryCreateDetector(remoteConfig) : null;
    if (remoteConfig && detector) {
      detectorInstance = detector;
      detectorStatus = "ready";
      retryAttempt = 0;
      await setCachedConfig(remoteConfig);
      return;
    }
  }

  if (cached) {
    const detector = tryCreateDetector(cached.config);
    if (detector) {
      detectorInstance = detector;
      detectorStatus = isCacheStale ? "stale-fallback" : "ready";
      if (isCacheStale) scheduleRetry();
      else retryAttempt = 0;
      return;
    }
    // A cache entry that cannot be used must not be met again on the next
    // service-worker start.
    await deleteCachedConfig();
  }

  // No usable remote list and no usable cache. Fall back to the bundled
  // snapshot so a baseline blocklist is always available, then schedule a
  // retry to refresh against the live upstream.
  const bundledDetector = tryCreateDetector();
  if (bundledDetector) {
    detectorInstance = bundledDetector;
    detectorStatus = "stale-fallback";
  } else if (detectorInstance === null) {
    detectorStatus = "unavailable";
  }
  scheduleRetry();
}

export function checkDomain(url: string): PhishingCheckResult {
  if (!detectorInstance) {
    // Surface degraded state to the UI so the dApp request popup can warn the
    // user that phishing detection is unavailable, rather than implying a
    // clean check (F-4).
    return { isDomainPhishing: false, detectorStatus };
  }

  try {
    const hostname = new URL(url).hostname;

    if (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "[::1]"
    ) {
      return { isDomainPhishing: false, detectorStatus };
    }

    const result = detectorInstance.check(hostname);
    return {
      isDomainPhishing: result.result,
      matchType: result.type,
      matchedDomain: result.match,
      detectorStatus,
    };
  } catch {
    return { isDomainPhishing: false, detectorStatus };
  }
}

export async function setupPhishingRefreshAlarm(): Promise<void> {
  await browser.alarms.create(PHISHING_ALARM_NAME, {
    periodInMinutes: 24 * 60,
  });
}

export async function handlePhishingRefreshAlarm(): Promise<void> {
  await initializePhishingDetector();
}

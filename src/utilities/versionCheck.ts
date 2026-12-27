import browser from "webextension-polyfill";
import { fetchBytesWithLimits, isRecord } from "./remoteUrlUtil";
import { withStorageLock } from "./storageLock";

/**
 * Latest-version check. CIPH-QRLWEXT-10.
 *
 * The wallet is installed from a release zip with "Load unpacked", so the
 * browser never updates it. This module asks the GitHub releases API for the
 * latest release tag, at most once a day, and compares it with the version in
 * the manifest. It only reports: nothing is downloaded or installed.
 *
 * The request is a plain unauthenticated GET with no credentials or referrer
 * and carries no wallet data. The answer is used for one thing, a version
 * number of the form `X.Y.Z`; any other answer is treated as "unknown".
 */

export const LATEST_RELEASE_API_URL =
  "https://api.github.com/repos/theQRL/qrl-web3-wallet/releases/latest";
/** Where the notice sends the user. Fixed here, never taken from the API. */
export const RELEASES_PAGE_URL =
  "https://github.com/theQRL/qrl-web3-wallet/releases/latest";
export const VERSION_CHECK_STORAGE_KEY = "QRL_VERSION_CHECK";
export const VERSION_CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const VERSION_CHECK_TIMEOUT_MS = 10 * 1000;
const VERSION_CHECK_MAX_BYTES = 256 * 1024;

const VERSION_PATTERN = /^v?(\d{1,6})\.(\d{1,6})\.(\d{1,6})$/;

export type UpdateStatus = {
  /** The version in this build's manifest; `""` when it cannot be read. */
  currentVersion: string;
  /** The latest released version, without the `v`; `null` when unknown. */
  latestVersion: string | null;
  /** True only when both versions are known and the release is newer. */
  updateAvailable: boolean;
};

type StoredCheck = {
  checkedAt: number;
  latestVersion: string | null;
};

const parseVersion = (version: string): [number, number, number] | null => {
  const match = VERSION_PATTERN.exec(version.trim());
  return match ? [Number(match[1]), Number(match[2]), Number(match[3])] : null;
};

/** `X.Y.Z` for a valid `X.Y.Z` or `vX.Y.Z`, otherwise `null`. */
export const normalizeVersion = (version: unknown): string | null => {
  if (typeof version !== "string") return null;
  const parts = parseVersion(version);
  return parts ? parts.join(".") : null;
};

/**
 * Compares two `X.Y.Z` versions (a leading `v` is allowed). Returns a
 * negative number when `a` is older than `b`, positive when newer, 0 when
 * equal, and `null` when either is not a plain three-part version.
 */
export const compareVersions = (a: string, b: string): number | null => {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) return null;
  for (let index = 0; index < 3; index += 1) {
    if (left[index] !== right[index]) return left[index] - right[index];
  }
  return 0;
};

/** The version of the running build, from its manifest. */
export const getInstalledVersion = (): string => {
  try {
    return normalizeVersion(browser.runtime.getManifest().version) ?? "";
  } catch {
    return "";
  }
};

const toStatus = (
  currentVersion: string,
  latestVersion: string | null,
): UpdateStatus => {
  const order =
    latestVersion === null
      ? null
      : compareVersions(latestVersion, currentVersion);
  return {
    currentVersion,
    latestVersion,
    updateAvailable: order !== null && order > 0,
  };
};

const readStoredCheck = async (): Promise<StoredCheck | null> => {
  try {
    const data = await browser.storage.local.get(VERSION_CHECK_STORAGE_KEY);
    const stored: unknown = data[VERSION_CHECK_STORAGE_KEY];
    if (!isRecord(stored)) return null;
    const { checkedAt, latestVersion } = stored;
    if (typeof checkedAt !== "number" || !Number.isFinite(checkedAt)) {
      return null;
    }
    return { checkedAt, latestVersion: normalizeVersion(latestVersion) };
  } catch {
    return null;
  }
};

const writeStoredCheck = async (check: StoredCheck): Promise<void> => {
  try {
    await browser.storage.local.set({ [VERSION_CHECK_STORAGE_KEY]: check });
  } catch {
    // Without the record the next open asks again; nothing else depends on it.
  }
};

const fetchLatestVersion = async (): Promise<string | null> => {
  const body = await fetchBytesWithLimits(LATEST_RELEASE_API_URL, {
    maxBytes: VERSION_CHECK_MAX_BYTES,
    timeoutMs: VERSION_CHECK_TIMEOUT_MS,
  });
  if (!body) return null;
  try {
    const release: unknown = JSON.parse(new TextDecoder().decode(body));
    if (!isRecord(release)) return null;
    // A draft or pre-release is not what the install instructions point at.
    if (release.draft === true || release.prerelease === true) return null;
    return normalizeVersion(release.tag_name);
  } catch {
    return null;
  }
};

type CheckOptions = {
  /** Defaults to the manifest version. */
  currentVersion?: string;
  /** Defaults to `Date.now()`. */
  now?: number;
};

/**
 * Reports whether a newer release than the running build exists.
 *
 * The network is asked at most once per `VERSION_CHECK_INTERVAL_MS`, across
 * popup, side panel and tab, whether or not the request succeeds; between
 * requests the stored answer is used. Never throws: when the latest version
 * cannot be determined, `updateAvailable` is `false`.
 */
export const checkForUpdate = async (
  options: CheckOptions = {},
): Promise<UpdateStatus> => {
  const currentVersion = options.currentVersion ?? getInstalledVersion();
  const now = options.now ?? Date.now();

  // The read, the request and the write are one locked operation. Two wallet
  // windows opened together would otherwise both read an empty record and
  // both ask, and a failed second request would overwrite the version the
  // first one stored. The window that waits finds a fresh record and does not
  // ask at all. The request is bounded by VERSION_CHECK_TIMEOUT_MS, so the
  // lock is too.
  const latestVersion = await withStorageLock(
    VERSION_CHECK_STORAGE_KEY,
    async () => {
      const stored = await readStoredCheck();
      const isFresh =
        stored !== null &&
        stored.checkedAt <= now &&
        now - stored.checkedAt < VERSION_CHECK_INTERVAL_MS;
      if (isFresh) return stored.latestVersion;

      const fetched = await fetchLatestVersion();
      // A failed request keeps the last known answer, and still counts as
      // today's request.
      const latest = fetched ?? stored?.latestVersion ?? null;
      await writeStoredCheck({ checkedAt: now, latestVersion: latest });
      return latest;
    },
  );
  return toStatus(currentVersion, latestVersion);
};

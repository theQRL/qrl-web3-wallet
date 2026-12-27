import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// A small stand-in for the 5 MB bundled snapshot.
const BUNDLED = vi.hoisted(() => ({
  version: 2,
  tolerance: 1,
  fuzzylist: ["metamask.io"],
  whitelist: ["good.example"],
  blacklist: Array.from(
    { length: 10 },
    (_, i) => `bundled-bad-${String(i)}.example`,
  ),
}));
vi.mock("./defaultPhishingConfig.json", () => ({ default: BUNDLED }));

type DetectorModule = typeof import("./phishingDetector");

const CACHE_KEY = "PHISHING_BLOCKLIST_CACHE_V2";
// The detector module keeps its state in module scope, so each test loads a
// fresh copy with these storage doubles in place of the extension API.
const storageGet = vi.fn();
const storageSet = vi.fn();
const storageRemove = vi.fn();
vi.mock("webextension-polyfill", () => ({
  default: {
    storage: {
      local: { get: storageGet, set: storageSet, remove: storageRemove },
    },
    alarms: { create: vi.fn() },
  },
}));

const remoteList = (overrides: Record<string, unknown> = {}) => ({
  version: 2,
  tolerance: 1,
  fuzzylist: ["metamask.io"],
  whitelist: [],
  blacklist: Array.from(
    { length: 8 },
    (_, i) => `remote-bad-${String(i)}.example`,
  ),
  ...overrides,
});

const respondWith = (body: unknown, init?: ResponseInit) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetchMock = vi.fn(() => Promise.resolve(new Response(text, init)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const failFetch = () =>
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("offline"))),
  );

const withCache = (entry: unknown) =>
  storageGet.mockResolvedValue({ [CACHE_KEY]: entry });

const load = async (): Promise<DetectorModule> => {
  vi.resetModules();
  return import("./phishingDetector");
};

describe("phishingDetector", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    storageGet.mockResolvedValue({});
    storageSet.mockResolvedValue(undefined);
    storageRemove.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    storageGet.mockReset();
    storageSet.mockReset();
    storageRemove.mockReset();
  });

  it("fetches the list from the upstream default branch", async () => {
    const fetchMock = respondWith(remoteList());
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(detector.PHISHING_CONFIG_URL).toBe(
      "https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json",
    );
    expect(fetchMock).toHaveBeenCalledWith(
      detector.PHISHING_CONFIG_URL,
      expect.objectContaining({ credentials: "omit" }),
    );
  });

  it("merges the remote blocklist with the bundled one", async () => {
    respondWith(remoteList());
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(detector.getPhishingDetectorStatus()).toBe("ready");
    expect(
      detector.checkDomain("https://remote-bad-3.example/").isDomainPhishing,
    ).toBe(true);
    expect(
      detector.checkDomain("https://bundled-bad-3.example/").isDomainPhishing,
    ).toBe(true);
    expect(detector.checkDomain("https://fine.example/").isDomainPhishing).toBe(
      false,
    );
  });

  it("caches only the validated list, after it has built a detector", async () => {
    respondWith(remoteList({ whitelist: ["remote-bad-1.example"], extra: 1 }));
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(storageSet).toHaveBeenCalledTimes(1);
    const written = storageSet.mock.calls[0][0] as Record<
      string,
      { config: Record<string, unknown>; timestamp: number }
    >;
    expect(Object.keys(written[CACHE_KEY].config).sort()).toEqual([
      "blacklist",
      "fuzzylist",
      "tolerance",
    ]);
  });

  it("ignores remote allowlist entries", async () => {
    respondWith(
      remoteList({
        whitelist: ["remote-bad-1.example", "bundled-bad-1.example"],
      }),
    );
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(
      detector.checkDomain("https://remote-bad-1.example/").isDomainPhishing,
    ).toBe(true);
    expect(
      detector.checkDomain("https://bundled-bad-1.example/").isDomainPhishing,
    ).toBe(true);
    // The bundled allowlist still applies.
    expect(detector.checkDomain("https://good.example/").matchType).toBe(
      "allowlist",
    );
  });

  it.each([
    ["an empty object", {}],
    ["an empty blocklist", { blacklist: [] }],
    ["a blocklist of the wrong type", { blacklist: 7 }],
    ["a blocklist with a non-string entry", remoteList({ blacklist: [1, 2] })],
    ["a fuzzylist of the wrong type", remoteList({ fuzzylist: "metamask.io" })],
    ["a list that shrank sharply", remoteList({ blacklist: ["one.example"] })],
    ["an array", [1, 2, 3]],
    ["null", null],
    ["text that is not JSON", "<html>rate limited</html>"],
  ])(
    "refuses %s: nothing cached, bundle in force, status not ready",
    async (_name, body) => {
      respondWith(body);
      const detector = await load();

      await detector.initializePhishingDetector();

      expect(storageSet).not.toHaveBeenCalled();
      expect(detector.getPhishingDetectorStatus()).toBe("stale-fallback");
      expect(
        detector.checkDomain("https://bundled-bad-0.example/").isDomainPhishing,
      ).toBe(true);
    },
  );

  it("refuses a body over the size cap", async () => {
    const detector = await load();
    respondWith(remoteList(), {
      headers: {
        "content-length": String(detector.MAX_REMOTE_CONFIG_BYTES + 1),
      },
    });

    await detector.initializePhishingDetector();

    expect(storageSet).not.toHaveBeenCalled();
    expect(detector.getPhishingDetectorStatus()).toBe("stale-fallback");
  });

  it("clamps the remote tolerance", async () => {
    const detector = await load();

    expect(
      detector.validateRemoteConfig(remoteList({ tolerance: 500 }), 10)
        ?.tolerance,
    ).toBe(detector.MAX_TOLERANCE);
    expect(
      detector.validateRemoteConfig(remoteList({ tolerance: -4 }), 10)
        ?.tolerance,
    ).toBe(0);
    expect(
      detector.validateRemoteConfig(remoteList({ tolerance: "9" }), 10)
        ?.tolerance,
    ).toBe(1);
    expect(
      detector.validateRemoteConfig(remoteList({ tolerance: 2.9 }), 10)
        ?.tolerance,
    ).toBe(2);
  });

  it("drops entries too long to be a host name and bounds the entry counts", async () => {
    const detector = await load();

    const config = detector.validateRemoteConfig(
      remoteList({
        blacklist: [
          ...remoteList().blacklist,
          "x".repeat(detector.MAX_ENTRY_LENGTH + 1),
          "",
        ],
      }),
      10,
    );
    expect(config?.blacklist).toEqual(remoteList().blacklist);

    expect(
      detector.validateRemoteConfig(
        remoteList({
          fuzzylist: Array.from(
            { length: detector.MAX_FUZZYLIST_ENTRIES + 1 },
            (_, i) => `f${String(i)}.example`,
          ),
        }),
        10,
      ),
    ).toBeNull();
    expect(
      detector.validateRemoteConfig(
        { blacklist: { length: detector.MAX_BLOCKLIST_ENTRIES + 1 } },
        10,
      ),
    ).toBeNull();
  });

  it("uses a fresh cache entry without fetching", async () => {
    const fetchMock = respondWith(remoteList());
    withCache({
      config: {
        blacklist: remoteList().blacklist,
        fuzzylist: [],
        tolerance: 1,
      },
      timestamp: Date.now() - 60 * 1000,
    });
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(fetchMock).not.toHaveBeenCalled();
    expect(detector.getPhishingDetectorStatus()).toBe("ready");
    expect(
      detector.checkDomain("https://remote-bad-0.example/").isDomainPhishing,
    ).toBe(true);
    expect(
      detector.checkDomain("https://bundled-bad-0.example/").isDomainPhishing,
    ).toBe(true);
  });

  it("uses a stale cache entry when the fetch fails and reports it as stale", async () => {
    failFetch();
    withCache({
      config: {
        blacklist: remoteList().blacklist,
        fuzzylist: [],
        tolerance: 1,
      },
      timestamp: Date.now() - 48 * 60 * 60 * 1000,
    });
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(detector.getPhishingDetectorStatus()).toBe("stale-fallback");
    expect(
      detector.checkDomain("https://remote-bad-0.example/").isDomainPhishing,
    ).toBe(true);
  });

  it.each([
    ["a wrong-typed blocklist", { config: { blacklist: 7 }, timestamp: 1 }],
    ["no config", { timestamp: 1 }],
    ["a timestamp of the wrong type", { config: remoteList(), timestamp: "x" }],
    [
      "a timestamp in the future",
      { config: remoteList(), timestamp: Date.now() + 10 * 24 * 3600 * 1000 },
    ],
    ["a value that is not an object", "poisoned"],
  ])(
    "deletes a cache entry with %s and falls back to the bundle",
    async (_name, entry) => {
      failFetch();
      withCache(entry);
      const detector = await load();

      await expect(
        detector.initializePhishingDetector(),
      ).resolves.toBeUndefined();

      expect(storageRemove).toHaveBeenCalledWith(CACHE_KEY);
      expect(detector.getPhishingDetectorStatus()).toBe("stale-fallback");
      expect(
        detector.checkDomain("https://bundled-bad-0.example/").isDomainPhishing,
      ).toBe(true);
    },
  );

  it("ignores the allowlist of a cache entry written by an earlier build", async () => {
    failFetch();
    withCache({
      config: remoteList({ whitelist: ["bundled-bad-0.example"] }),
      timestamp: Date.now() - 60 * 1000,
    });
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(
      detector.checkDomain("https://bundled-bad-0.example/").isDomainPhishing,
    ).toBe(true);
  });

  it("removes the cache written under the earlier key", async () => {
    respondWith(remoteList());
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(storageRemove).toHaveBeenCalledWith("PHISHING_BLOCKLIST_CACHE");
  });

  it("does not reject when storage fails", async () => {
    respondWith(remoteList());
    storageGet.mockRejectedValue(new Error("storage down"));
    storageSet.mockRejectedValue(new Error("quota"));
    const detector = await load();

    await expect(
      detector.initializePhishingDetector(),
    ).resolves.toBeUndefined();
    expect(detector.getPhishingDetectorStatus()).toBe("ready");
  });

  it("falls back to the bundle when the fetch fails and nothing is cached", async () => {
    failFetch();
    const detector = await load();

    await detector.initializePhishingDetector();

    expect(detector.getPhishingDetectorStatus()).toBe("stale-fallback");
    expect(
      detector.checkDomain("https://bundled-bad-9.example/").isDomainPhishing,
    ).toBe(true);
  });

  it("does not flag local hosts", async () => {
    failFetch();
    const detector = await load();
    await detector.initializePhishingDetector();

    for (const url of [
      "http://localhost:3000/",
      "http://127.0.0.1:8545/",
      "http://[::1]:8545/",
    ]) {
      expect(detector.checkDomain(url).isDomainPhishing).toBe(false);
    }
  });
});

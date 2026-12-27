import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import {
  LATEST_RELEASE_API_URL,
  VERSION_CHECK_INTERVAL_MS,
  VERSION_CHECK_STORAGE_KEY,
  checkForUpdate,
  compareVersions,
  getInstalledVersion,
  normalizeVersion,
} from "./versionCheck";

const storageGet = vi.mocked(browser.storage.local.get);
const storageSet = vi.mocked(browser.storage.local.set);

const NOW = 1_800_000_000_000;

const respondWith = (body: unknown, init?: ResponseInit) => {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  const fetchMock = vi.fn(() => Promise.resolve(new Response(text, init)));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const withStored = (entry: unknown) =>
  storageGet.mockResolvedValue({ [VERSION_CHECK_STORAGE_KEY]: entry });

describe("compareVersions", () => {
  it.each([
    ["1.1.1", "1.1.2", -1],
    ["1.1.2", "1.1.1", 1],
    ["v1.2.0", "1.2.0", 0],
    ["1.10.0", "1.9.9", 1],
    ["2.0.0", "1.99.99", 1],
  ])("orders %s against %s", (a, b, expected) => {
    expect(Math.sign(compareVersions(a, b) ?? NaN)).toBe(expected);
  });

  it.each(["", "1.2", "1.2.3-beta.1", "latest", "1.2.3.4", "v1.x.0"])(
    "does not compare %s",
    (version) => {
      expect(compareVersions(version, "1.0.0")).toBeNull();
      expect(normalizeVersion(version)).toBeNull();
    },
  );
});

describe("checkForUpdate", () => {
  beforeEach(() => {
    storageGet.mockResolvedValue({});
    storageSet.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("reports a newer release and records the check", async () => {
    const fetchMock = respondWith({ tag_name: "v1.2.0" });

    expect(await checkForUpdate({ currentVersion: "1.1.1", now: NOW })).toEqual(
      {
        currentVersion: "1.1.1",
        latestVersion: "1.2.0",
        updateAvailable: true,
      },
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      LATEST_RELEASE_API_URL,
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
      }),
    );
    expect(storageSet).toHaveBeenCalledWith({
      [VERSION_CHECK_STORAGE_KEY]: { checkedAt: NOW, latestVersion: "1.2.0" },
    });
  });

  it.each([
    ["the same version", "v1.1.1"],
    ["an older version", "v1.0.4"],
  ])("reports no update for %s", async (_name, tag) => {
    respondWith({ tag_name: tag });

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(status.updateAvailable).toBe(false);
  });

  it("does not ask the network again within a day", async () => {
    const fetchMock = respondWith({ tag_name: "v9.9.9" });
    withStored({ checkedAt: NOW - 60_000, latestVersion: "1.2.0" });

    expect(await checkForUpdate({ currentVersion: "1.1.1", now: NOW })).toEqual(
      {
        currentVersion: "1.1.1",
        latestVersion: "1.2.0",
        updateAvailable: true,
      },
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(storageSet).not.toHaveBeenCalled();
  });

  it("asks again once a day has passed", async () => {
    const fetchMock = respondWith({ tag_name: "v1.3.0" });
    withStored({
      checkedAt: NOW - VERSION_CHECK_INTERVAL_MS - 1,
      latestVersion: "1.2.0",
    });

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(status.latestVersion).toBe("1.3.0");
  });

  it("asks again when the stored time is in the future", async () => {
    const fetchMock = respondWith({ tag_name: "v1.3.0" });
    withStored({ checkedAt: NOW + 10_000_000, latestVersion: "1.2.0" });

    await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("counts a failed request as today's and keeps the last known answer", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("offline"))),
    );
    withStored({
      checkedAt: NOW - 2 * VERSION_CHECK_INTERVAL_MS,
      latestVersion: "1.2.0",
    });

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(status).toEqual({
      currentVersion: "1.1.1",
      latestVersion: "1.2.0",
      updateAvailable: true,
    });
    expect(storageSet).toHaveBeenCalledWith({
      [VERSION_CHECK_STORAGE_KEY]: { checkedAt: NOW, latestVersion: "1.2.0" },
    });
  });

  it("asks once when two windows check together, and a failure keeps the fetched version", async () => {
    // Storage that remembers what was written, as the real one does.
    const store: Record<string, unknown> = {};
    storageGet.mockImplementation(() => Promise.resolve({ ...store }));
    storageSet.mockImplementation((items) => {
      Object.assign(store, items);
      return Promise.resolve();
    });
    // The first request succeeds; a second one, if made, would fail.
    const fetchMock = vi
      .fn()
      .mockImplementationOnce(() =>
        Promise.resolve(new Response(JSON.stringify({ tag_name: "v1.2.0" }))),
      )
      .mockImplementation(() => Promise.reject(new Error("offline")));
    vi.stubGlobal("fetch", fetchMock);

    const [first, second] = await Promise.all([
      checkForUpdate({ currentVersion: "1.1.1", now: NOW }),
      checkForUpdate({ currentVersion: "1.1.1", now: NOW }),
    ]);

    expect(first.latestVersion).toBe("1.2.0");
    expect(second.latestVersion).toBe("1.2.0");
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(store[VERSION_CHECK_STORAGE_KEY]).toEqual({
      checkedAt: NOW,
      latestVersion: "1.2.0",
    });
  });

  it.each([
    ["a rate-limit response", "rate limited", { status: 403 }],
    ["a tag that is not a version", { tag_name: "latest" }, undefined],
    ["a pre-release", { tag_name: "v2.0.0", prerelease: true }, undefined],
    ["a draft", { tag_name: "v2.0.0", draft: true }, undefined],
    ["a tag of the wrong type", { tag_name: { v: "2.0.0" } }, undefined],
    ["a body that is not JSON", "<html></html>", undefined],
    ["an array", [{ tag_name: "v2.0.0" }], undefined],
  ])("reports no update for %s", async (_name, body, init) => {
    respondWith(body, init);

    expect(await checkForUpdate({ currentVersion: "1.1.1", now: NOW })).toEqual(
      { currentVersion: "1.1.1", latestVersion: null, updateAvailable: false },
    );
    expect(storageSet).toHaveBeenCalledWith({
      [VERSION_CHECK_STORAGE_KEY]: { checkedAt: NOW, latestVersion: null },
    });
  });

  it("ignores a stored record of the wrong shape", async () => {
    const fetchMock = respondWith({ tag_name: "v1.2.0" });
    withStored({ checkedAt: "yesterday", latestVersion: "99.0.0" });

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(status.latestVersion).toBe("1.2.0");
  });

  it("does not trust a stored version that is not a version", async () => {
    respondWith({ tag_name: "v1.2.0" });
    withStored({ checkedAt: NOW - 1000, latestVersion: "javascript:alert(1)" });

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(status).toEqual({
      currentVersion: "1.1.1",
      latestVersion: null,
      updateAvailable: false,
    });
  });

  it("reports no update when the running version is unknown", async () => {
    respondWith({ tag_name: "v1.2.0" });

    const status = await checkForUpdate({ currentVersion: "", now: NOW });
    expect(status.updateAvailable).toBe(false);
  });

  it("does not throw when storage fails", async () => {
    respondWith({ tag_name: "v1.2.0" });
    storageGet.mockRejectedValue(new Error("storage down"));
    storageSet.mockRejectedValue(new Error("quota"));

    const status = await checkForUpdate({ currentVersion: "1.1.1", now: NOW });
    expect(status.updateAvailable).toBe(true);
  });
});

describe("getInstalledVersion", () => {
  it("returns an empty string when the manifest cannot be read", () => {
    // The test double for the extension API has no getManifest.
    expect(getInstalledVersion()).toBe("");
  });

  it("reads the manifest version", () => {
    const runtime = browser.runtime as unknown as {
      getManifest?: () => { version: string };
    };
    runtime.getManifest = () => ({ version: "1.1.1" });
    try {
      expect(getInstalledVersion()).toBe("1.1.1");
    } finally {
      delete runtime.getManifest;
    }
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchBytesWithLimits,
  ipfsToGatewayUrl,
  isNonPublicHost,
  isSafeImageUrl,
  parsePublicHttpsUrl,
  readBodyWithLimit,
  toSafeFetchUrl,
  toSafeImageUrl,
} from "./remoteUrlUtil";

const CID_V0 = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";
const CID_V1 = "bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi";
// The same kind of CIDv1 in base58btc ("z") and base16 ("f").
const CID_V1_BASE58 = "zb2rhe5P4gXftAwvA4eXQ5HJwsER2owDyS9sKaQRRVQPn93bA";
const CID_V1_BASE16 =
  "f01701220c3c4733ec8affd06cf9e9ff50ffc6bcd2ec85a6170004bb709669c31de94391a";

describe("isNonPublicHost", () => {
  it.each([
    "localhost",
    "LOCALHOST.",
    "app.localhost",
    "printer.local",
    "db.internal",
    "router",
    "127.0.0.1",
    "127.1.2.3",
    "0.0.0.0",
    "10.0.0.5",
    "100.64.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "[::1]",
    "[::]",
    "[::ffff:7f00:1]",
    "[fe80::1]",
    "[fd00::1]",
    "[ff02::1]",
    "[64:ff9b::7f00:1]",
    "[2002:7f00:1::]",
    "[2001:db8::1]",
    "",
  ])("refuses %s", (host) => {
    expect(isNonPublicHost(host)).toBe(true);
  });

  it.each([
    "example.com",
    "ipfs.io",
    "8.8.8.8",
    "172.32.0.1",
    "100.128.0.1",
    "[2606:4700:4700::1111]",
  ])("accepts %s", (host) => {
    expect(isNonPublicHost(host)).toBe(false);
  });
});

describe("parsePublicHttpsUrl", () => {
  it("accepts an https URL to a public host", () => {
    expect(parsePublicHttpsUrl("https://example.com/a.png")?.href).toBe(
      "https://example.com/a.png",
    );
  });

  it.each([
    "http://example.com/a.png",
    "https://user:pass@example.com/",
    "https://192.168.1.1/cgi-bin/reboot",
    "https://0x7f.1/",
    "https://2130706433/",
    "https://[::1]/",
    "https://localhost:8545/",
    "file:///etc/passwd",
    "chrome-extension://abc/index.html",
    "javascript:alert(1)",
    "blob:https://example.com/1",
    "not a url",
    "",
    `https://example.com/${"a".repeat(3000)}`,
  ])("refuses %s", (value) => {
    expect(parsePublicHttpsUrl(value)).toBeNull();
  });

  it("refuses values that are not strings", () => {
    expect(parsePublicHttpsUrl(undefined)).toBeNull();
    expect(parsePublicHttpsUrl({ href: "https://example.com" })).toBeNull();
  });
});

describe("ipfsToGatewayUrl", () => {
  it("rewrites ipfs:// and ipfs://ipfs/ references and bare CIDs", () => {
    expect(ipfsToGatewayUrl(`ipfs://${CID_V0}`)).toBe(
      `https://ipfs.io/ipfs/${CID_V0}`,
    );
    expect(ipfsToGatewayUrl(`ipfs://ipfs/${CID_V1}/1.json`)).toBe(
      `https://ipfs.io/ipfs/${CID_V1}/1.json`,
    );
    expect(ipfsToGatewayUrl(`${CID_V0}/meta.json`)).toBe(
      `https://ipfs.io/ipfs/${CID_V0}/meta.json`,
    );
  });

  it("accepts a CIDv1 in base58btc and in base16", () => {
    expect(ipfsToGatewayUrl(`ipfs://${CID_V1_BASE58}/1.json`)).toBe(
      `https://ipfs.io/ipfs/${CID_V1_BASE58}/1.json`,
    );
    expect(ipfsToGatewayUrl(`ipfs://${CID_V1_BASE16}`)).toBe(
      `https://ipfs.io/ipfs/${CID_V1_BASE16}`,
    );
    // Too short to be a CIDv1, and a character outside the alphabet.
    expect(ipfsToGatewayUrl("ipfs://zb2rhe5P4gXftAwvA4eXQ5HJwsER")).toBe("");
    expect(ipfsToGatewayUrl(`ipfs://${CID_V1_BASE58.slice(0, -1)}0`)).toBe("");
  });

  it("refuses a malformed CID and a path that leaves the CID", () => {
    expect(ipfsToGatewayUrl("ipfs://QmTest123")).toBe("");
    expect(ipfsToGatewayUrl("ipfs://../../etc")).toBe("");
    expect(ipfsToGatewayUrl(`ipfs://${CID_V0}/../../other`)).toBe("");
  });
});

describe("toSafeFetchUrl", () => {
  it("passes https and ipfs references", () => {
    expect(toSafeFetchUrl("https://example.com/1.json")).toBe(
      "https://example.com/1.json",
    );
    expect(toSafeFetchUrl(`ipfs://${CID_V0}`)).toBe(
      `https://ipfs.io/ipfs/${CID_V0}`,
    );
  });

  it.each([
    "http://192.168.1.1/cgi-bin/reboot",
    "http://example.com/1.json",
    "https://127.0.0.1/",
    "javascript:alert(1)",
    "file:///etc/passwd",
    "chrome-extension://abcdef/index.html",
    "data:application/json,{}",
    "data:image/png;base64,AAAA",
    "ftp://example.com/x",
    "some text",
  ])("refuses %s", (value) => {
    expect(toSafeFetchUrl(value)).toBe("");
  });
});

describe("toSafeImageUrl", () => {
  it("passes https, ipfs and data:image references", () => {
    expect(toSafeImageUrl("https://example.com/i.png")).toBe(
      "https://example.com/i.png",
    );
    expect(toSafeImageUrl(`ipfs://${CID_V1}/i.png`)).toBe(
      `https://ipfs.io/ipfs/${CID_V1}/i.png`,
    );
    expect(toSafeImageUrl("data:image/png;base64,AAAA")).toBe(
      "data:image/png;base64,AAAA",
    );
    expect(isSafeImageUrl("data:image/svg+xml,%3Csvg/%3E")).toBe(true);
  });

  it("refuses other data: types and non-public hosts", () => {
    expect(toSafeImageUrl("data:text/html,<script>1</script>")).toBe("");
    expect(toSafeImageUrl("data:application/json,{}")).toBe("");
    expect(toSafeImageUrl("http://10.0.0.1/favicon.ico")).toBe("");
    expect(toSafeImageUrl("https://router.local/favicon.ico")).toBe("");
    expect(isSafeImageUrl(42)).toBe(false);
  });

  it("accepts a packaged icon path only when asked to", () => {
    const path = "icons/chains/zond_testnet.svg";
    expect(toSafeImageUrl(path)).toBe("");
    expect(toSafeImageUrl(path, { allowBundledAsset: true })).toBe(path);
    expect(
      toSafeImageUrl("icons/../index.html", { allowBundledAsset: true }),
    ).toBe("");
    expect(
      toSafeImageUrl("/icons/chains/a.svg", { allowBundledAsset: true }),
    ).toBe("");
  });
});

describe("readBodyWithLimit", () => {
  it("returns the body when it fits", async () => {
    const body = await readBodyWithLimit(new Response("hello"), 10);
    expect(new TextDecoder().decode(body ?? undefined)).toBe("hello");
  });

  it("refuses a declared length over the cap", async () => {
    const response = new Response("x", {
      headers: { "content-length": "999999" },
    });
    expect(await readBodyWithLimit(response, 10)).toBeNull();
  });

  it("stops reading a stream that exceeds the cap", async () => {
    let pulls = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulls += 1;
        controller.enqueue(new Uint8Array(1024));
      },
    });
    expect(await readBodyWithLimit(new Response(endless), 4096)).toBeNull();
    expect(pulls).toBeLessThan(20);
  });

  it("returns null when there is no body", async () => {
    expect(await readBodyWithLimit(new Response(null), 10)).toBeNull();
  });
});

describe("fetchBytesWithLimits", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("sends no credentials or referrer and refuses redirects by default", async () => {
    const fetchMock = vi.fn(() => Promise.resolve(new Response("ok")));
    vi.stubGlobal("fetch", fetchMock);

    const body = await fetchBytesWithLimits("https://example.com/x", {
      maxBytes: 10,
      timeoutMs: 1000,
    });

    expect(new TextDecoder().decode(body ?? undefined)).toBe("ok");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/x",
      expect.objectContaining({
        credentials: "omit",
        referrerPolicy: "no-referrer",
        redirect: "error",
        signal: expect.any(AbortSignal),
      }),
    );
  });

  it("returns null for a non-2xx status", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.resolve(new Response("no", { status: 404 }))),
    );
    expect(
      await fetchBytesWithLimits("https://example.com/x", {
        maxBytes: 10,
        timeoutMs: 1000,
      }),
    ).toBeNull();
  });

  it("keeps the timeout running while the body is read", async () => {
    vi.useFakeTimers();
    // Headers arrive at once; the body never ends. The body stream fails when
    // the request is aborted, as a real fetch body does.
    vi.stubGlobal(
      "fetch",
      vi.fn((_url: string, init: RequestInit) => {
        const stalled = new ReadableStream<Uint8Array>({
          start(controller) {
            init.signal?.addEventListener("abort", () => {
              controller.error(new DOMException("aborted", "AbortError"));
            });
          },
        });
        return Promise.resolve(new Response(stalled));
      }),
    );

    const pending = fetchBytesWithLimits("https://example.com/slow", {
      maxBytes: 1024,
      timeoutMs: 5000,
    });
    await vi.advanceTimersByTimeAsync(5001);
    expect(await pending).toBeNull();
  });
});

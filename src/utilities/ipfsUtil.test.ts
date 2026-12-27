import { afterEach, describe, expect, it, vi } from "vitest";
import { METADATA_MAX_BYTES, fetchMetadata, resolveIpfsUrl } from "./ipfsUtil";

const CID = "QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG";

const stubFetch = (response: () => Response | Promise<Response>) => {
  const fetchMock = vi.fn(() => Promise.resolve(response()));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

describe("resolveIpfsUrl", () => {
  it("should return empty string for empty input", () => {
    expect(resolveIpfsUrl("")).toBe("");
  });

  it("should resolve ipfs://ipfs/ URIs", () => {
    expect(resolveIpfsUrl(`ipfs://ipfs/${CID}`)).toBe(
      `https://ipfs.io/ipfs/${CID}`,
    );
  });

  it("should resolve ipfs:// URIs", () => {
    expect(resolveIpfsUrl(`ipfs://${CID}/1.png`)).toBe(
      `https://ipfs.io/ipfs/${CID}/1.png`,
    );
  });

  it("should return image data URIs as-is", () => {
    const dataUri = "data:image/png;base64,abc123";
    expect(resolveIpfsUrl(dataUri)).toBe(dataUri);
  });

  it("should refuse data URIs that are not images", () => {
    expect(resolveIpfsUrl("data:text/html,<b>x</b>")).toBe("");
  });

  it("should refuse http URLs", () => {
    expect(resolveIpfsUrl("http://example.com/image.png")).toBe("");
  });

  it("should return https URLs to public hosts as-is", () => {
    const url = "https://example.com/image.png";
    expect(resolveIpfsUrl(url)).toBe(url);
  });

  it("should refuse loopback, private and link-local hosts", () => {
    expect(resolveIpfsUrl("https://127.0.0.1/a.png")).toBe("");
    expect(resolveIpfsUrl("https://192.168.1.1/a.png")).toBe("");
    expect(resolveIpfsUrl("https://169.254.169.254/latest")).toBe("");
    expect(resolveIpfsUrl("https://localhost/a.png")).toBe("");
  });

  it("should treat a well-formed bare string as a CID", () => {
    expect(resolveIpfsUrl(CID)).toBe(`https://ipfs.io/ipfs/${CID}`);
  });

  it("should refuse other schemes and strings that are not CIDs", () => {
    expect(resolveIpfsUrl("javascript:alert(1)")).toBe("");
    expect(resolveIpfsUrl("file:///etc/passwd")).toBe("");
    expect(resolveIpfsUrl("chrome-extension://abc/index.html")).toBe("");
    expect(resolveIpfsUrl("QmTest123")).toBe("");
  });
});

describe("fetchMetadata", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("should return null for empty URI", async () => {
    expect(await fetchMetadata("")).toBeNull();
  });

  it("should return parsed JSON on success", async () => {
    const mockData = { name: "Test NFT", image: `ipfs://${CID}` };
    const fetchMock = stubFetch(() => new Response(JSON.stringify(mockData)));

    expect(await fetchMetadata(`ipfs://${CID}`)).toEqual(mockData);
    expect(fetchMock).toHaveBeenCalledWith(
      `https://ipfs.io/ipfs/${CID}`,
      expect.objectContaining({
        signal: expect.any(AbortSignal),
        credentials: "omit",
        redirect: "follow",
      }),
    );
  });

  it("should refuse redirects for hosts other than the gateway", async () => {
    const fetchMock = stubFetch(() => new Response("{}"));

    await fetchMetadata("https://example.com/1.json");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com/1.json",
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("should not request http, private-host or other-scheme URIs", async () => {
    const fetchMock = stubFetch(() => new Response("{}"));

    expect(await fetchMetadata("http://192.168.1.1/cgi-bin/reboot")).toBeNull();
    expect(await fetchMetadata("https://10.0.0.1/meta.json")).toBeNull();
    expect(await fetchMetadata("https://[::1]/meta.json")).toBeNull();
    expect(await fetchMetadata("file:///etc/passwd")).toBeNull();
    expect(await fetchMetadata("QmTest123")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should decode an on-chain JSON data URI without a request", async () => {
    const fetchMock = stubFetch(() => new Response("{}"));
    const json = JSON.stringify({ name: "On-chain" });

    expect(
      await fetchMetadata(`data:application/json;base64,${btoa(json)}`),
    ).toEqual({ name: "On-chain" });
    expect(
      await fetchMetadata(
        `data:application/json;charset=utf-8,${encodeURIComponent(json)}`,
      ),
    ).toEqual({ name: "On-chain" });
    // Percent-encoded base64 padding: `e30%3D` is `e30=`, which is `{}`.
    expect(await fetchMetadata("data:application/json;base64,e30%3D")).toEqual(
      {},
    );
    expect(await fetchMetadata("data:text/html,<b>x</b>")).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("should discard a body over the size cap", async () => {
    stubFetch(() => new Response("x".repeat(METADATA_MAX_BYTES + 1)));
    expect(await fetchMetadata("https://example.com/big.json")).toBeNull();
  });

  it("should return null for JSON that is not an object", async () => {
    stubFetch(() => new Response("[1,2,3]"));
    expect(await fetchMetadata("https://example.com/list.json")).toBeNull();
  });

  it("should return null on non-ok response", async () => {
    stubFetch(() => new Response("nope", { status: 500 }));
    expect(await fetchMetadata(`ipfs://${CID}`)).toBeNull();
  });

  it("should return null on fetch error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new Error("Network error"))),
    );
    expect(await fetchMetadata(`ipfs://${CID}`)).toBeNull();
  });
});

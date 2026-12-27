/**
 * Policy for URLs that reach the wallet from a party it does not trust: a
 * contract's `tokenURI`, NFT metadata `image`, the `image` of
 * `wallet_watchAsset`, the `iconUrls` of an added chain, a tab's favicon.
 *
 * The extension holds `<all_urls>`, so a URL fetched or rendered from an
 * extension page is requested with the user's network position: loopback, the
 * router, anything on the LAN. Every such URL goes through this module before
 * it is fetched or put in an `<img src>`. See CIPH-QRLWEXT-18.
 *
 * What is allowed:
 *   - `https:` to a public host (no credentials in the URL);
 *   - `ipfs:` (and a bare CID), rewritten to the fixed HTTPS gateway;
 *   - for images only, `data:image/*`.
 * Everything else (`http:`, `file:`, `chrome-extension:`, `javascript:`,
 * `blob:`, loopback, private, link-local and other non-public hosts) is
 * refused, which every function here reports as `""` or `null`.
 *
 * Limit: a public name that resolves to a private address (DNS rebinding)
 * cannot be detected from an extension page. Only literal hosts are checked.
 */

export const IPFS_GATEWAY = "https://ipfs.io/ipfs/";

/** Longest URL the wallet will fetch or render (data: URLs excluded). */
export const MAX_REMOTE_URL_LENGTH = 2048;
/** Longest `data:image/*` URL the wallet will render. */
export const MAX_DATA_IMAGE_URL_LENGTH = 512 * 1024;

// CIDv0 (base58btc, "Qm" + 44), or CIDv1 by its multibase prefix: base32 or
// base36 ("b"/"k" + 50 or more), base58btc ("z" + 46 or more) or base16
// ("f" + 72 or more). Each alphabet has no "/", "." or "%", so a string that
// matches cannot change the gateway path.
const CID_PATTERN =
  /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|[bk][a-z0-9]{50,}|z[1-9A-HJ-NP-Za-km-z]{46,}|f[0-9a-f]{72,})$/;
const DATA_IMAGE_PATTERN =
  /^data:image\/(png|jpeg|gif|webp|avif|bmp|x-icon|vnd\.microsoft\.icon|svg\+xml)[;,]/i;
// A path inside the extension package, as the built-in chain icons use.
const BUNDLED_ASSET_PATTERN = /^icons\/[A-Za-z0-9_\-/]+\.(svg|png|webp)$/;

const NON_PUBLIC_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".intranet",
  ".lan",
  ".home",
  ".corp",
  ".home.arpa",
  ".onion",
];

const isNonPublicIpv4 = (octets: number[]): boolean => {
  const [a, b, c] = octets;
  return (
    a === 0 || // "this network"
    a === 10 || // private
    a === 127 || // loopback
    (a === 100 && b >= 64 && b <= 127) || // carrier-grade NAT
    (a === 169 && b === 254) || // link-local, cloud metadata
    (a === 172 && b >= 16 && b <= 31) || // private
    (a === 192 && b === 168) || // private
    (a === 192 && b === 0 && c === 0) || // IETF protocol assignments
    (a === 192 && b === 0 && c === 2) || // documentation
    (a === 198 && (b === 18 || b === 19)) || // benchmarking
    (a === 198 && b === 51 && c === 100) || // documentation
    (a === 203 && b === 0 && c === 113) || // documentation
    a >= 224 // multicast, reserved, broadcast
  );
};

const parseIpv4 = (host: string): number[] | null => {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!match) return null;
  const octets = match.slice(1).map(Number);
  return octets.every((octet) => octet <= 255) ? octets : null;
};

/**
 * True for an IPv6 literal (without brackets) that is not a plain global
 * unicast address. Only 2000::/3 is public; within it the ranges that embed
 * an IPv4 address or are reserved for documentation are refused too, so an
 * IPv4-mapped, NAT64, 6to4 or Teredo form of a private address cannot pass.
 */
const isNonPublicIpv6 = (host: string): boolean => {
  const first = host.split(":")[0];
  if (first === "") return true; // "::", "::1", "::ffff:…"
  const hextet = parseInt(first, 16);
  if (Number.isNaN(hextet)) return true;
  if (hextet < 0x2000 || hextet > 0x3fff) return true;
  if (hextet === 0x2002) return true; // 6to4
  if (hextet === 0x2001) {
    const second = parseInt(host.split(":")[1] || "0", 16);
    if (second === 0 || second === 0xdb8) return true; // Teredo, documentation
  }
  return false;
};

/**
 * True when `hostname` (as `URL.hostname` reports it) is not a public internet
 * host: loopback, private, link-local, carrier-NAT, multicast, a single-label
 * or special-use name, or an IPv6 literal outside global unicast.
 *
 * `URL` has already normalised the numeric IPv4 forms (`0x7f.1`,
 * `2130706433`, `017700000001`) to dotted decimal by the time this runs.
 */
export const isNonPublicHost = (hostname: string): boolean => {
  let host = hostname.trim().toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host === "") return true;

  if (host.startsWith("[") && host.endsWith("]")) {
    return isNonPublicIpv6(host.slice(1, -1));
  }
  if (host.includes(":")) return isNonPublicIpv6(host);

  const ipv4 = parseIpv4(host);
  if (ipv4) return isNonPublicIpv4(ipv4);
  // All-numeric labels that did not parse as IPv4: not a name the wallet
  // should resolve.
  if (/^[\d.]+$/.test(host)) return true;

  if (host === "localhost") return true;
  if (!host.includes(".")) return true; // single label: intranet name
  return NON_PUBLIC_SUFFIXES.some((suffix) => host.endsWith(suffix));
};

/**
 * Parses `value` as an `https:` URL to a public host. Returns `null` for
 * anything else: another scheme, credentials in the URL, a non-public host,
 * an over-long or unparseable string.
 */
export const parsePublicHttpsUrl = (value: unknown): URL | null => {
  if (typeof value !== "string") return null;
  const text = value.trim();
  if (text === "" || text.length > MAX_REMOTE_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  if (url.username !== "" || url.password !== "") return null;
  if (isNonPublicHost(url.hostname)) return null;
  return url;
};

/**
 * Rewrites `ipfs://<cid>/<path>`, `ipfs://ipfs/<cid>/<path>` or a bare
 * `<cid>/<path>` to the HTTPS gateway. Returns `""` when the string is not one
 * of those or the CID is not well-formed.
 */
export const ipfsToGatewayUrl = (value: string): string => {
  let rest = value.trim();
  if (rest.length > MAX_REMOTE_URL_LENGTH) return "";
  if (/^ipfs:\/\//i.test(rest)) {
    rest = rest.slice("ipfs://".length);
    if (rest.startsWith("ipfs/")) rest = rest.slice("ipfs/".length);
  }
  const end = rest.search(/[/?#]/);
  const cid = end === -1 ? rest : rest.slice(0, end);
  const tail = end === -1 ? "" : rest.slice(end);
  if (!CID_PATTERN.test(cid)) return "";
  try {
    const url = new URL(`${IPFS_GATEWAY}${cid}${tail}`);
    // Dot segments in the tail must not climb out of the CID.
    if (!url.href.startsWith(`${IPFS_GATEWAY}${cid}`)) return "";
    return url.href;
  } catch {
    return "";
  }
};

/**
 * The URL to fetch for an untrusted `https:` / `ipfs:` reference, or `""`
 * when it must not be fetched.
 */
export const toSafeFetchUrl = (value: unknown): string => {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (text === "") return "";
  if (/^https:/i.test(text)) return parsePublicHttpsUrl(text)?.href ?? "";
  if (/^[a-z][a-z0-9+.-]*:/i.test(text) && !/^ipfs:\/\//i.test(text)) {
    return ""; // any other scheme
  }
  return ipfsToGatewayUrl(text);
};

type SafeImageOptions = {
  /**
   * Also accept a relative path to an image inside the extension package
   * (`icons/…`), as the built-in chain definitions use.
   */
  allowBundledAsset?: boolean;
};

/**
 * The value to put in an `<img src>` for an untrusted image reference, or
 * `""` when it must not be rendered. Accepts what `toSafeFetchUrl` accepts,
 * plus `data:image/*`.
 */
export const toSafeImageUrl = (
  value: unknown,
  options: SafeImageOptions = {},
): string => {
  if (typeof value !== "string") return "";
  const text = value.trim();
  if (text === "") return "";
  if (/^data:/i.test(text)) {
    return text.length <= MAX_DATA_IMAGE_URL_LENGTH &&
      DATA_IMAGE_PATTERN.test(text)
      ? text
      : "";
  }
  if (options.allowBundledAsset && BUNDLED_ASSET_PATTERN.test(text)) {
    return text;
  }
  return toSafeFetchUrl(text);
};

/** True when `value` is acceptable to `toSafeImageUrl`. */
export const isSafeImageUrl = (
  value: unknown,
  options: SafeImageOptions = {},
): boolean => toSafeImageUrl(value, options) !== "";

/** True for a plain object: not `null`, not an array. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Reads a response body, refusing more than `maxBytes`. Returns `null` when
 * the declared or actual size exceeds the cap or the response has no body.
 * The caller's abort signal keeps applying while this reads.
 */
export const readBodyWithLimit = async (
  response: Response,
  maxBytes: number,
): Promise<Uint8Array | null> => {
  const declared = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(declared) && declared > maxBytes) {
    await response.body?.cancel().catch(() => undefined);
    return null;
  }
  const reader = response.body?.getReader();
  if (!reader) return null;

  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const body = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
};

type FetchLimitedOptions = {
  maxBytes: number;
  timeoutMs: number;
  /** `"error"` (default) refuses redirects, which could lead to a private host. */
  redirect?: RequestRedirect;
};

/**
 * GETs `url` without credentials or referrer and returns the body as bytes,
 * or `null` on a non-2xx status, a redirect (unless allowed), a body over
 * `maxBytes`, or when headers and body together take longer than `timeoutMs`.
 * The URL is fetched as given: validate it first.
 */
export const fetchBytesWithLimits = async (
  url: string,
  { maxBytes, timeoutMs, redirect = "error" }: FetchLimitedOptions,
): Promise<Uint8Array | null> => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined);
      return null;
    }
    return await readBodyWithLimit(response, maxBytes);
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
};

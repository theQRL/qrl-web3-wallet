import {
  IPFS_GATEWAY,
  fetchBytesWithLimits,
  isRecord,
  toSafeFetchUrl,
  toSafeImageUrl,
} from "./remoteUrlUtil";

const METADATA_TIMEOUT_MS = 10000;
/** Largest NFT metadata document the wallet will read. */
export const METADATA_MAX_BYTES = 1024 * 1024;

/**
 * Resolves an untrusted image or metadata reference to a URL that is safe to
 * put in an `<img src>`.
 *
 * `ipfs://`, `ipfs://ipfs/` and bare CIDs become HTTPS gateway URLs; `https:`
 * URLs to public hosts and `data:image/*` URLs are returned unchanged.
 * Anything else returns `""`: `http:`, other schemes, loopback, private and
 * link-local hosts, strings that are not a CID. See CIPH-QRLWEXT-18.
 */
export function resolveIpfsUrl(uri: string): string {
  return toSafeImageUrl(uri);
}

const parseJsonObject = (text: string): Record<string, unknown> | null => {
  const parsed: unknown = JSON.parse(text);
  return isRecord(parsed) ? parsed : null;
};

/**
 * Decodes an on-chain `data:application/json` token URI without any network
 * request. Returns `null` for any other `data:` URL.
 */
const decodeJsonDataUri = (uri: string): Record<string, unknown> | null => {
  if (uri.length > METADATA_MAX_BYTES * 2) return null;
  const match = /^data:application\/json((?:;[^;,]*)*),/i.exec(uri);
  if (!match) return null;
  const payload = uri.slice(match[0].length);
  const isBase64 = /;base64$/i.test(match[1]);
  // A data: URL body is percent-decoded before it is base64-decoded (Fetch
  // standard, "data: URL processor"), so `e30%3D` is the base64 `e30=`.
  const text = isBase64
    ? new TextDecoder().decode(
        Uint8Array.from(atob(decodeURIComponent(payload)), (char) =>
          char.charCodeAt(0),
        ),
      )
    : decodeURIComponent(payload);
  return parseJsonObject(text);
};

/**
 * Fetches JSON metadata from a token URI.
 *
 * Only `https:` URLs to public hosts and `ipfs:` references are requested; an
 * on-chain `data:application/json` URI is decoded locally. The request
 * carries no credentials or referrer, the timeout covers the body as well as
 * the headers, and a body over `METADATA_MAX_BYTES` is discarded. Redirects
 * are refused except from the fixed IPFS gateway, because a redirect could
 * lead to a host on the user's network. Returns `null` on any refusal or
 * failure.
 */
export async function fetchMetadata(
  tokenUri: string,
): Promise<Record<string, unknown> | null> {
  try {
    if (typeof tokenUri !== "string") return null;
    const uri = tokenUri.trim();
    if (/^data:/i.test(uri)) return decodeJsonDataUri(uri);

    const url = toSafeFetchUrl(uri);
    if (!url) return null;

    const body = await fetchBytesWithLimits(url, {
      maxBytes: METADATA_MAX_BYTES,
      timeoutMs: METADATA_TIMEOUT_MS,
      redirect: url.startsWith(IPFS_GATEWAY) ? "follow" : "error",
    });
    if (!body) return null;
    return parseJsonObject(new TextDecoder().decode(body));
  } catch {
    return null;
  }
}

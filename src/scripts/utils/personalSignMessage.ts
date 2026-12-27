import { isHexStrict } from "@theqrl/web3-validator";

/**
 * One reading of a `personal_sign` message for both the approval screen and
 * the signer. The rule is the library's own (`hashMessage`): a `0x`/`0X`
 * prefixed strict hex string of even length stands for the bytes it encodes,
 * and every other string is signed as its UTF-8 text. The approval shows
 * these bytes and passes them to the signer as hex, so what is shown and what
 * is signed cannot be classified differently. See CIPH-QRLWEXT-8.
 */

export const PERSONAL_SIGN_ENCODINGS = {
  /** The message is text and its UTF-8 bytes are signed. */
  TEXT: "TEXT",
  /** The message is hex and the bytes it encodes are signed. */
  HEX: "HEX",
} as const;

export type PersonalSignMessage = {
  encoding: (typeof PERSONAL_SIGN_ENCODINGS)[keyof typeof PERSONAL_SIGN_ENCODINGS];
  /** The bytes that are signed (before the signed-message prefix). */
  bytes: Uint8Array;
  /** The same bytes as `0x` hex: what the signer is given. */
  hex: string;
  /** The bytes as text, undefined when they are not valid UTF-8. */
  text: string | undefined;
  /**
   * True when the bytes do not read as text: invalid UTF-8, or control
   * characters other than line breaks and tabs. The approval then shows hex.
   */
  isBinary: boolean;
};

const toHex = (bytes: Uint8Array) =>
  `0x${Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")}`;

const fromHex = (hex: string) => {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i += 1) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
};

// C0 and C1 control characters, except tab, line feed and carriage return.
// eslint-disable-next-line no-control-regex
const BINARY_CHARACTERS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/;

const decodeText = (bytes: Uint8Array) => {
  try {
    const text = new TextDecoder("utf-8", {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
    return { text, isBinary: BINARY_CHARACTERS.test(text) };
  } catch {
    return { text: undefined, isBinary: true };
  }
};

/**
 * Reads a `personal_sign` message. Returns undefined for a message the
 * signer cannot sign: one that is not a string, or a `0x` hex string of odd
 * length.
 */
export const readPersonalSignMessage = (
  message: unknown,
): PersonalSignMessage | undefined => {
  if (typeof message !== "string") return undefined;
  if (/^0x/i.test(message) && isHexStrict(message)) {
    if (message.length % 2 !== 0) return undefined;
    const bytes = fromHex(message.slice(2));
    return {
      encoding: PERSONAL_SIGN_ENCODINGS.HEX,
      bytes,
      hex: toHex(bytes),
      ...decodeText(bytes),
    };
  }
  const bytes = new TextEncoder().encode(message);
  return {
    encoding: PERSONAL_SIGN_ENCODINGS.TEXT,
    bytes,
    hex: toHex(bytes),
    ...decodeText(bytes),
  };
};

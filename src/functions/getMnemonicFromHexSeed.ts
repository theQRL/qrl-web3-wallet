import { binToMnemonic } from "./mnemonicHelper";
import { Buffer } from "buffer";

export const getMnemonicFromHexSeed = (hexSeed?: string) => {
  if (!hexSeed) return "";
  const trimmedHexSeed = hexSeed.trim();
  if (!trimmedHexSeed) return "";
  // Strip the 0x prefix only when it is actually present. This used to strip two
  // characters unconditionally, so an unprefixed seed silently lost its first byte
  // and produced a wrong — and unrecoverable — mnemonic backup. Every current call
  // site passes a 0x-prefixed value, but the failure mode is severe enough to
  // guard. See CIPH-QRLW326-36.
  const withoutPrefix = /^0x/i.test(trimmedHexSeed)
    ? trimmedHexSeed.slice(2)
    : trimmedHexSeed;
  // `Buffer.from(text, "hex")` stops at the first pair that is not hex and
  // returns the bytes before it, which would make a mnemonic for a shorter,
  // different seed. Anything but whole bytes of hex is refused.
  if (!/^(?:[0-9a-fA-F]{2})+$/.test(withoutPrefix)) {
    throw new Error("The hex seed is not valid hexadecimal");
  }
  const hexSeedBin = Buffer.from(withoutPrefix, "hex");
  return binToMnemonic(hexSeedBin);
};

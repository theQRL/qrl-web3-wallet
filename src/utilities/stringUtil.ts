import AddressUtil from "./addressUtil";

// Control (Cc) chars except tab/newline/cr, plus all format (Cf) chars
// (zero-width, bidi overrides, BOM, etc.). Stripping these prevents a
// dApp from showing a different glyph string than the bytes being signed.
const HIDDEN_DISPLAY_CHAR_REGEX = /[^\P{Cc}\t\n\r]|\p{Cf}/gu;

export type SanitizedDisplay = {
  sanitized: string;
  hadHidden: boolean;
};

export const sanitizeForDisplay = (input: string): SanitizedDisplay => {
  const sanitized = input.replace(HIDDEN_DISPLAY_CHAR_REGEX, "");
  return { sanitized, hadHidden: sanitized !== input };
};

/**
 * A utility for handling string related operations
 */
class StringUtil {
  /**
   * The checksummed form of a QRL address, for showing and copying.
   *
   * Returns an empty string for anything that is not a valid QRL address:
   * a caller that shows or copies the result must never pass on a string
   * that only looks like an address.
   */
  static getDisplayAddress(address: string): string {
    try {
      return AddressUtil.toChecksumQrlAddress(address);
    } catch {
      return "";
    }
  }

  /**
   * A function for splitting the address with spaces between them, making the address more readable.
   *
   * It is also used for transaction hashes and hex seeds: a string that is
   * not a QRL address is split as it is, and an address is checksummed.
   */
  static getSplitAddress(
    accountAddress: string,
    splitLength: number = 5,
    prefixLength?: number,
  ) {
    const displayAddress =
      StringUtil.getDisplayAddress(accountAddress) || (accountAddress ?? "");
    const resolvedPrefixLength =
      prefixLength ?? (displayAddress?.startsWith("Q") ? 1 : 2);
    const prefix = displayAddress?.substring(0, resolvedPrefixLength);
    const addressSplit: string[] = [];
    for (
      let i = resolvedPrefixLength;
      i < displayAddress?.length;
      i += splitLength
    ) {
      addressSplit.push(displayAddress?.substring(i, i + splitLength));
    }
    return { prefix, addressSplit };
  }
}

export default StringUtil;

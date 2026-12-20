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
  static getDisplayAddress(address: string): string {
    try {
      return AddressUtil.toChecksumQrlAddress(address);
    } catch {
      return address;
    }
  }

  /**
   * A function for splitting the address with spaces between them, making the address more readable.
   */
  static getSplitAddress(
    accountAddress: string,
    splitLength: number = 5,
    prefixLength?: number,
  ) {
    const displayAddress = StringUtil.getDisplayAddress(accountAddress);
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

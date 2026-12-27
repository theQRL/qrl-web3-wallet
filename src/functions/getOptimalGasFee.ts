import { NATIVE_TOKEN } from "@/constants/nativeToken";
import { BigNumber } from "bignumber.js";

/** Shown in place of an amount that is not a number. */
const NOT_A_NUMBER_PLACEHOLDER = "—";

/** The digits kept after the leading zeros of the fraction. */
const SIGNIFICANT_FRACTION_DIGITS = 4;

/**
 * Formats a fee in quanta for display: the whole part in full, and the
 * fraction cut (not rounded) after its first four significant digits.
 *
 * The amount is handled as decimal text. A double printed with `toFixed`
 * turns 1e21 into "1e+21" and an infinite value into "Infinity", which the
 * trimming below used to cut to "1e+2" and "Infi".
 */
export const getOptimalGasFee = (gas: string, tokenSymbol?: string) => {
  const symbol = tokenSymbol ?? NATIVE_TOKEN.symbol;
  try {
    const text = gas.trim();
    let value = new BigNumber(text === "" ? "0" : text);
    if (value.isNaN()) {
      // Forms a number has that decimal text has not, such as "0x10".
      value = new BigNumber(Number(text));
    }
    if (!value.isFinite()) return `${NOT_A_NUMBER_PLACEHOLDER} ${symbol}`;
    if (value.isZero()) return `0.0 ${symbol}`;

    // Fixed notation, every digit, never an exponent.
    const [whole, fraction = ""] = value.toFixed().split(".");
    const leadingZeros = /^0*/.exec(fraction)?.[0].length ?? 0;
    const keptFraction = fraction
      .substring(0, leadingZeros + SIGNIFICANT_FRACTION_DIGITS)
      .replace(/0+$/, "");

    return `${whole}.${keptFraction || "0"} ${symbol}`;
  } catch {
    return `${NOT_A_NUMBER_PLACEHOLDER} ${symbol}`;
  }
};

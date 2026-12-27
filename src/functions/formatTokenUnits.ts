/** The largest number of decimals the wallet accepts for a token. */
export const MAX_TOKEN_DECIMALS = 36;

/**
 * A token's `decimals()` answer as a number, when it is a whole number from
 * 0 to `MAX_TOKEN_DECIMALS`.
 *
 * @throws RangeError for anything else.
 */
export const toBoundedTokenDecimals = (
  decimals: bigint | number | string,
): number => {
  let value: bigint;
  try {
    value = BigInt(decimals);
  } catch {
    throw new RangeError("The token's decimals are not a whole number");
  }
  if (value < 0n || value > BigInt(MAX_TOKEN_DECIMALS)) {
    throw new RangeError(
      `The token's decimals must be between 0 and ${MAX_TOKEN_DECIMALS.toString()}`,
    );
  }
  return Number(value);
};

/**
 * Writes an amount in a token's base units as a decimal number of tokens,
 * digit for digit. Dividing in floating point rounds: 999999999999999999
 * base units of an 18-decimal token would read as 1.
 *
 * @throws RangeError for a negative amount or decimals outside 0 to
 * `MAX_TOKEN_DECIMALS`.
 */
export const formatTokenUnits = (
  baseUnits: bigint,
  decimals: bigint | number | string,
): string => {
  const places = toBoundedTokenDecimals(decimals);
  if (baseUnits < 0n) {
    throw new RangeError("The amount must be zero or more");
  }
  const digits = baseUnits.toString().padStart(places + 1, "0");
  const whole = digits.slice(0, digits.length - places);
  const fraction = digits.slice(digits.length - places).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
};

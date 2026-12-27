import { describe, expect, it } from "vitest";
import {
  formatTokenUnits,
  MAX_TOKEN_DECIMALS,
  toBoundedTokenDecimals,
} from "./formatTokenUnits";

describe("formatTokenUnits", () => {
  it.each([
    [0n, 18, "0"],
    [1n, 18, "0.000000000000000001"],
    // A double reads this as 1.
    [999999999999999999n, 18, "0.999999999999999999"],
    [1999999999999999999999n, 18, "1999.999999999999999999"],
    [1500000000000000000n, 18, "1.5"],
    [12345n, 0, "12345"],
    [12345n, 2, "123.45"],
    [5n, 36, "0.000000000000000000000000000000000005"],
    [2n ** 256n - 1n, 0, (2n ** 256n - 1n).toString()],
  ])("writes %d base units with %d decimals as %s", (raw, decimals, text) => {
    expect(formatTokenUnits(raw, decimals)).toBe(text);
  });

  it("takes the decimals as the contract returns them", () => {
    expect(formatTokenUnits(12345n, 2n)).toBe("123.45");
    expect(formatTokenUnits(12345n, "2")).toBe("123.45");
  });

  it.each([[-1], [MAX_TOKEN_DECIMALS + 1], [400n], [2n ** 255n], [1.5], ["x"]])(
    "refuses %s decimals",
    (decimals) => {
      expect(() => formatTokenUnits(1n, decimals)).toThrow(RangeError);
      expect(() => toBoundedTokenDecimals(decimals)).toThrow(RangeError);
    },
  );

  it("accepts decimals from 0 to the maximum", () => {
    expect(toBoundedTokenDecimals(0n)).toBe(0);
    expect(toBoundedTokenDecimals(BigInt(MAX_TOKEN_DECIMALS))).toBe(36);
  });

  it("refuses a negative amount", () => {
    expect(() => formatTokenUnits(-1n, 18)).toThrow(RangeError);
  });
});

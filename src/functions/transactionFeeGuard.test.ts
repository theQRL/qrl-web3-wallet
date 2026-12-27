import { describe, expect, it } from "vitest";
import {
  assertFeeWithinBound,
  FeeGuardError,
  type FeeQuote,
  getMaxFee,
  isFeeAboveBound,
  MAX_UNCONFIRMED_FEE_PLANCK,
  planckToQuantaText,
  resolveSigningFees,
} from "./transactionFeeGuard";

const quote = (maxFeePerGas: bigint, gasLimit = 21000): FeeQuote => ({
  gasLimit,
  maxFeePerGas,
  maxPriorityFeePerGas: maxFeePerGas / 2n,
});

const codeOf = (run: () => unknown) => {
  try {
    run();
  } catch (error) {
    return error instanceof FeeGuardError ? error.code : String(error);
  }
  return "no error";
};

describe("planckToQuantaText", () => {
  it.each([
    [0n, "0"],
    [1n, "0.000000000000000001"],
    [273000000000000n, "0.000273"],
    [10n ** 18n, "1"],
    [1260000210000000000000n, "1260.00021"],
    [10n ** 39n, "1000000000000000000000"],
  ])("writes %d planck as %s quanta", (planck, expected) => {
    expect(planckToQuantaText(planck)).toBe(expected);
  });
});

describe("fee bound", () => {
  it("allows a fee up to the bound without confirmation", () => {
    const atBound = quote(MAX_UNCONFIRMED_FEE_PLANCK, 1);
    expect(getMaxFee(atBound)).toBe(MAX_UNCONFIRMED_FEE_PLANCK);
    expect(isFeeAboveBound(atBound)).toBe(false);
    expect(() => { assertFeeWithinBound(atBound); }).not.toThrow();
  });

  it("refuses a fee above the bound that was not confirmed", () => {
    const above = quote(MAX_UNCONFIRMED_FEE_PLANCK + 1n, 1);
    expect(isFeeAboveBound(above)).toBe(true);
    expect(codeOf(() => { assertFeeWithinBound(above); })).toBe("FEE_ABOVE_BOUND");
    expect(
      codeOf(() => { assertFeeWithinBound(above, getMaxFee(above) - 1n); }),
    ).toBe("FEE_ABOVE_BOUND");
  });

  it("allows a fee above the bound up to the confirmed figure", () => {
    const above = quote(MAX_UNCONFIRMED_FEE_PLANCK * 5n, 1);
    expect(() => { assertFeeWithinBound(above, getMaxFee(above)); }).not.toThrow();
  });

  it.each([
    [{ gasLimit: 0, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }],
    [{ gasLimit: -1, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }],
    [{ gasLimit: 1.5, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }],
    [{ gasLimit: Infinity, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n }],
    [{ gasLimit: 21000, maxFeePerGas: -1n, maxPriorityFeePerGas: 1n }],
  ])("refuses fee values that are not valid (case %#)", (invalid) => {
    expect(() => { assertFeeWithinBound(invalid); }).toThrow(
      "The fee values of the transaction are not valid",
    );
  });
});

describe("resolveSigningFees", () => {
  const displayed = quote(12_000_000_000n);

  it("uses the current values when nothing was displayed", () => {
    const current = quote(13_000_000_000n);
    expect(resolveSigningFees(current)).toEqual(current);
  });

  it("uses the displayed values when the network asks the same or less", () => {
    expect(
      resolveSigningFees(quote(12_000_000_000n), { feeQuote: displayed }),
    ).toEqual(displayed);
    expect(
      resolveSigningFees(quote(9_000_000_000n), { feeQuote: displayed }),
    ).toEqual(displayed);
  });

  it("uses the current values, with the displayed gas limit, for a rise within the drift bound", () => {
    const current = quote(24_000_000_000n, 99999);
    expect(resolveSigningFees(current, { feeQuote: displayed })).toEqual({
      ...current,
      gasLimit: displayed.gasLimit,
    });
  });

  it("refuses a rise beyond the drift bound", () => {
    expect(
      codeOf(() =>
        resolveSigningFees(quote(24_000_000_001n), { feeQuote: displayed }),
      ),
    ).toBe("FEE_CHANGED");
  });

  it("applies the fee bound to whichever values it resolves to", () => {
    const high = quote(MAX_UNCONFIRMED_FEE_PLANCK, 2);
    expect(codeOf(() => resolveSigningFees(high))).toBe("FEE_ABOVE_BOUND");
    expect(codeOf(() => resolveSigningFees(high, { feeQuote: high }))).toBe(
      "FEE_ABOVE_BOUND",
    );
    expect(
      resolveSigningFees(high, {
        feeQuote: high,
        confirmedMaxFee: getMaxFee(high),
      }),
    ).toEqual(high);
  });

  it("reports the refused total", () => {
    try {
      resolveSigningFees(quote(MAX_UNCONFIRMED_FEE_PLANCK, 3));
      expect.unreachable();
    } catch (error) {
      expect(error).toBeInstanceOf(FeeGuardError);
      expect((error as FeeGuardError).maxFee).toBe(
        MAX_UNCONFIRMED_FEE_PLANCK * 3n,
      );
    }
  });
});

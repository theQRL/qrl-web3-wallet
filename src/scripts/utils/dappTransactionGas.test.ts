import { describe, expect, it } from "vitest";
import {
  DAPP_GAS_LIMIT_CEILING,
  resolveDAppGasLimit,
} from "./dappTransactionGas";

describe("resolveDAppGasLimit", () => {
  it("uses the estimate when the site names no gas limit", () => {
    expect(resolveDAppGasLimit({ estimatedGas: 50_000n })).toEqual({
      gasLimit: 50_000n,
      isCapped: false,
    });
  });

  it("keeps a site's gas limit within twice the estimate", () => {
    expect(
      resolveDAppGasLimit({ requestedGas: 100_000n, estimatedGas: 50_000n }),
    ).toEqual({ gasLimit: 100_000n, isCapped: false });
    expect(
      resolveDAppGasLimit({ requestedGas: 30_000n, estimatedGas: 50_000n }),
    ).toEqual({ gasLimit: 30_000n, isCapped: false });
  });

  it("caps a site's gas limit above twice the estimate", () => {
    expect(
      resolveDAppGasLimit({
        requestedGas: 25_000_000n,
        estimatedGas: 21_000n,
      }),
    ).toEqual({ gasLimit: 42_000n, isCapped: true });
  });

  it("holds a site's gas limit to the ceiling when there is no estimate", () => {
    expect(resolveDAppGasLimit({ requestedGas: 100_000n })).toEqual({
      gasLimit: 100_000n,
      isCapped: false,
    });
    expect(resolveDAppGasLimit({ requestedGas: (1n << 64n) - 1n })).toEqual({
      gasLimit: DAPP_GAS_LIMIT_CEILING,
      isCapped: true,
    });
  });

  it("gives nothing when there is neither an estimate nor a gas limit", () => {
    expect(resolveDAppGasLimit({})).toBeUndefined();
    expect(resolveDAppGasLimit({ estimatedGas: 0n })).toBeUndefined();
    expect(
      resolveDAppGasLimit({ requestedGas: 0n, estimatedGas: 0n }),
    ).toBeUndefined();
  });
});

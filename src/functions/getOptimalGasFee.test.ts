import { describe, expect, it } from "vitest";
import { getOptimalGasFee } from "./getOptimalGasFee";

describe("getOptimalGasFee", () => {
  it("should return the gas fee 0.0 if the gas is an empty string", () => {
    const gas = "";
    const zndGas = "0.0 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.0 if the gas is 0.0", () => {
    const gas = "0.0";
    const zndGas = "0.0 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.0 if the gas is 0.", () => {
    const gas = "0.";
    const zndGas = "0.0 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.0 if the gas is 0", () => {
    const gas = "0";
    const zndGas = "0.0 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.00002255 if the gas is 0.000022554450", () => {
    const gas = "0.000022554450";
    const zndGas = "0.00002255 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.007777 if the gas is 0.007777777", () => {
    const gas = "0.007777777";
    const zndGas = "0.007777 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.000021 if the gas is 0.000021000000147", () => {
    const gas = "0.000021000000147";
    const zndGas = "0.000021 QRL";

    expect(getOptimalGasFee(gas)).toBe(zndGas);
  });

  it("should return the gas fee 0.000076 with passed token symbol if the gas is 0.0000760000002", () => {
    const gas = "0.0000760000002";
    const zndGas = "0.000076 PQR";

    expect(getOptimalGasFee(gas, "PQR")).toBe(zndGas);
  });

  it("should keep the whole part of a fee and four digits of its fraction", () => {
    expect(getOptimalGasFee("123.456789")).toBe("123.4567 QRL");
    expect(getOptimalGasFee("5")).toBe("5.0 QRL");
    expect(getOptimalGasFee("1260.00021")).toBe("1260.00021 QRL");
  });

  it("should print a fee of 1e21 and more in full, without an exponent", () => {
    expect(getOptimalGasFee("1e21")).toBe("1000000000000000000000.0 QRL");
    expect(getOptimalGasFee("1e+30")).toBe(
      "1000000000000000000000000000000.0 QRL",
    );
    expect(getOptimalGasFee("1000000000000000000000.5")).toBe(
      "1000000000000000000000.5 QRL",
    );
  });

  it("should not round a fee with more digits than a double holds", () => {
    expect(getOptimalGasFee("123456789012345678.123456789")).toBe(
      "123456789012345678.1234 QRL",
    );
  });

  it("should print a fee below the 16th decimal place", () => {
    expect(getOptimalGasFee("0.000000000000000001")).toBe(
      "0.000000000000000001 QRL",
    );
    expect(getOptimalGasFee("1e-18")).toBe("0.000000000000000001 QRL");
  });

  it.each(["Infinity", "-Infinity", "NaN", "abc"])(
    "should print a placeholder, not part of the word, for %s",
    (gas) => {
      expect(getOptimalGasFee(gas)).toBe("— QRL");
    },
  );
});

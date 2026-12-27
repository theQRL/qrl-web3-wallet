import { describe, expect, it } from "vitest";
import { getMnemonicFromHexSeed } from "./getMnemonicFromHexSeed";

describe("getMnemonicFromHexSeed", () => {
  it("should return an empty string if the input hexseed is empty", () => {
    const hexSeed = "";
    const expectedMnemonic = "";

    expect(getMnemonicFromHexSeed(hexSeed)).toBe(expectedMnemonic);
  });

  it("should return an empty string if the input hexseed is undefined", () => {
    let hexSeed;
    const expectedMnemonic = "";

    expect(getMnemonicFromHexSeed(hexSeed)).toBe(expectedMnemonic);
  });

  it("should return an empty string if the input hexseed has only empty spaces", () => {
    const hexSeed = "     ";
    const expectedMnemonic = "";

    expect(getMnemonicFromHexSeed(hexSeed)).toBe(expectedMnemonic);
  });

  it("should return mnemonic phrases for the passed hexseed", () => {
    const hexSeed =
      "0x669e3a48fa068514e89bc2be248be964d22672cc5e139034b0b39f0a9a174843516fd8e364a4b4ec09641a20166a17c6";
    const expectedMnemonic =
      "hawse those etoile paul magic female ornate clinic carl sam hanoi cakile item shield beat aerial rarely delta argue pence eric curb inform modern handy exulat tunis noise bonus accuse him left";

    expect(getMnemonicFromHexSeed(hexSeed)).toBe(expectedMnemonic);
    expect(getMnemonicFromHexSeed(hexSeed.slice(2))).toBe(expectedMnemonic);
  });

  it.each([
    // Not hex from the first pair: used to give an empty mnemonic.
    ["0xzz9e3a48fa068514e89bc2be248be964d22672cc5e139034b0b39f0a9a174843"],
    // Not hex in the middle: used to give the mnemonic of the bytes before it.
    ["0x669e3a48fa068514e89bc2be248be964d2zz72cc5e139034b0b39f0a9a174843"],
    // Half a byte at the end.
    ["0x669e3a48fa068514e89bc2be248be964d22672cc5e139034b0b39f0a9a17484"],
    ["0x"],
    ["0x 669e3a48"],
    ["0x0x669e3a48"],
  ])("should refuse the hexseed %s instead of shortening it", (hexSeed) => {
    expect(() => getMnemonicFromHexSeed(hexSeed)).toThrow(
      "The hex seed is not valid hexadecimal",
    );
  });
});

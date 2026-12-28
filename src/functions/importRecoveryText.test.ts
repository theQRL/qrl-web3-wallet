import { describe, expect, it } from "vitest";
import { getMnemonicFromHexSeed } from "./getMnemonicFromHexSeed";
import { importRecoveryText, isHexSeedText } from "./importRecoveryText";

describe("importRecoveryText", () => {
  const seed = "010000" + "cc".repeat(48);

  it("recognises a complete hex seed, with or without 0x and spaces around it", () => {
    expect(isHexSeedText(seed)).toBe(true);
    expect(isHexSeedText(`0x${seed}`)).toBe(true);
    expect(isHexSeedText(`  0x${seed.toUpperCase()}\n`)).toBe(true);
  });

  it("does not take words or an incomplete seed for a hex seed", () => {
    expect(isHexSeedText("")).toBe(false);
    expect(isHexSeedText(seed.slice(2))).toBe(false);
    expect(isHexSeedText(`${seed}cc`)).toBe(false);
    expect(isHexSeedText("harsh altar congo heater")).toBe(false);
  });

  it("converts a hex seed to its words and leaves other text as typed", () => {
    expect(importRecoveryText(` 0x${seed} `)).toBe(
      getMnemonicFromHexSeed(`0x${seed}`),
    );
    expect(importRecoveryText(" harsh altar ")).toBe(" harsh altar ");
  });
});

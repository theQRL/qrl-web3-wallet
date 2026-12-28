import { getMnemonicFromHexSeed } from "./getMnemonicFromHexSeed";

/** True for a complete 51-byte extended seed in hex, with or without 0x. */
export function isHexSeedText(text: string): boolean {
  return /^(?:0x)?[a-f0-9]{102}$/i.test(text.trim());
}

// Only convert a complete 51-byte extended seed. Keep the descriptor and
// use the normal mnemonic validation and address confirmation on submit.
export function importRecoveryText(text: string): string {
  return isHexSeedText(text) ? getMnemonicFromHexSeed(text.trim()) : text;
}

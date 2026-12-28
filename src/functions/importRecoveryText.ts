import { getMnemonicFromHexSeed } from "./getMnemonicFromHexSeed";

// Only convert a complete 51-byte extended seed. Keep the descriptor and
// use the normal mnemonic validation and address confirmation on submit.
export function importRecoveryText(text: string): string {
  const trimmed = text.trim();
  return /^(?:0x)?[a-f0-9]{102}$/i.test(trimmed)
    ? getMnemonicFromHexSeed(trimmed)
    : text;
}

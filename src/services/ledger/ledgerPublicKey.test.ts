import { describe, expect, it } from "vitest";
import { newWalletFromExtendedSeed } from "@theqrl/wallet.js";
import { parseAndValidateSeed, seedToAccount } from "@theqrl/web3-qrl-accounts";
import { addressFromPublicKey, publicKeyMatchesAddress } from "./ledgerPublicKey";

// Two fixed extended seeds (descriptor 010000 + 48 seed bytes): two real
// ML-DSA-87 key pairs, as two Ledger seeds or passphrases would give.
const SEED_A = `0x010000${"11".repeat(48)}`;
const SEED_B = `0x010000${"22".repeat(48)}`;

const keyPair = (seed: string) => {
  const publicKey = Buffer.from(
    newWalletFromExtendedSeed(parseAndValidateSeed(seed)).getPK(),
  ).toString("hex");
  return { address: seedToAccount(seed).address, publicKey: `0x${publicKey}` };
};

describe("ledgerPublicKey (CIPH-QRLWEXT-22)", () => {
  const a = keyPair(SEED_A);
  const b = keyPair(SEED_B);

  it("derives the address the signing library derives for the same key", () => {
    expect(addressFromPublicKey(a.publicKey)).toBe(
      `Q${a.address.slice(1).toLowerCase()}`,
    );
    expect(a.address).not.toBe(b.address);
  });

  it("accepts a key for its own address, in any case and with or without 0x", () => {
    expect(publicKeyMatchesAddress(a.publicKey, a.address)).toBe(true);
    expect(publicKeyMatchesAddress(a.publicKey, a.address.toLowerCase())).toBe(
      true,
    );
    expect(publicKeyMatchesAddress(a.publicKey.slice(2), a.address)).toBe(true);
    expect(
      publicKeyMatchesAddress(a.publicKey.toUpperCase().replace("0X", "0x"), a.address),
    ).toBe(true);
  });

  it("refuses the key of another seed", () => {
    expect(publicKeyMatchesAddress(b.publicKey, a.address)).toBe(false);
    expect(publicKeyMatchesAddress(a.publicKey, b.address)).toBe(false);
  });

  it("refuses a key with one bit changed", () => {
    const last = a.publicKey.slice(-1);
    const changed = a.publicKey.slice(0, -1) + (last === "0" ? "1" : "0");

    expect(publicKeyMatchesAddress(changed, a.address)).toBe(false);
  });

  it("refuses anything that is not a whole ML-DSA-87 public key", () => {
    for (const publicKey of [
      "",
      "0x",
      "0xWRONGSEED",
      a.publicKey.slice(0, -2),
      `${a.publicKey}00`,
      `0x${"zz".repeat(2592)}`,
      undefined,
      null,
      42,
      {},
    ]) {
      expect(addressFromPublicKey(publicKey)).toBeUndefined();
      expect(publicKeyMatchesAddress(publicKey, a.address)).toBe(false);
    }
  });

  it("refuses an address that is not a string or is empty", () => {
    for (const address of ["", undefined, null, 42, {}]) {
      expect(publicKeyMatchesAddress(a.publicKey, address)).toBe(false);
    }
  });
});

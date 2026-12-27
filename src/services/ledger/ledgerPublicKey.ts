/**
 * Binding between an ML-DSA-87 public key and a QRL address.
 *
 * A public key read from the device is only useful when it is the key of
 * the account it is stored for: the wallet puts it into the signed
 * transaction, and a key of another seed, passphrase or device makes every
 * later signature fail verification. See CIPH-QRLWEXT-22.
 */

import {
  getAddressFromPKAndDescriptor,
  newMLDSA87Descriptor,
} from "@theqrl/wallet.js";
import { LEDGER_CONFIG } from "@/constants/ledger";

const PUBLIC_KEY_HEX = new RegExp(
  `^(0x)?[0-9a-fA-F]{${String(LEDGER_CONFIG.EXPECTED_PUBLIC_KEY_BYTES * 2)}}$`
);

/**
 * Derives the QRL address ("Q" + lower-case hex) of an ML-DSA-87 public key.
 *
 * @param publicKey - Public key as hex, with or without 0x prefix
 * @returns The address, or undefined when the key is not a well-formed
 *   ML-DSA-87 public key
 */
export function addressFromPublicKey(publicKey: unknown): string | undefined {
  if (typeof publicKey !== "string" || !PUBLIC_KEY_HEX.test(publicKey)) {
    return undefined;
  }
  try {
    const address = getAddressFromPKAndDescriptor(
      Uint8Array.from(Buffer.from(publicKey.replace(/^0x/, ""), "hex")),
      newMLDSA87Descriptor()
    );
    return `Q${Buffer.from(address).toString("hex")}`;
  } catch {
    return undefined;
  }
}

/**
 * Whether a public key is the key of the given address. False for a
 * malformed key, a malformed address, and a key of another account.
 */
export function publicKeyMatchesAddress(
  publicKey: unknown,
  address: unknown
): boolean {
  if (typeof address !== "string" || !address) return false;
  const derived = addressFromPublicKey(publicKey);
  return derived !== undefined && derived.toLowerCase() === address.toLowerCase();
}

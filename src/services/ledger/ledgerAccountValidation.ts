/**
 * Validation of Ledger account records read from storage.
 *
 * The records live in chrome.storage.local as plain data. Anything that can
 * write there, or a defect in an earlier build, can leave a record whose
 * address is not an address or whose path is not one the wallet generates.
 * Such a record is not used: a non-string address makes the account lookups
 * throw during render, and another path makes the device sign with another
 * key. See CIPH-QRLWEXT-23 and CIPH-QRLWEXT-35.
 *
 * This file is imported by StorageUtil, which is bundled into the service
 * worker and the content script, so it stays free of cryptographic imports.
 * The key-to-address check lives in ledgerPublicKey.ts.
 */

import {
  QRL_ADDRESS_HEX_LENGTH,
  QRL_ADDRESS_PREFIX,
} from "@/constants/address";
import {
  getDerivationPathIndex,
  isCanonicalDerivationPath,
} from "./ledgerApdu";
import type { LedgerAccount } from "./ledgerTypes";

const LEDGER_ADDRESS = new RegExp(
  `^${QRL_ADDRESS_PREFIX}[0-9a-fA-F]{${String(QRL_ADDRESS_HEX_LENGTH)}}$`
);

/** Whether a value has the shape of a QRL address ("Q" + 128 hex). */
export function isLedgerAddressFormat(value: unknown): value is string {
  return typeof value === "string" && LEDGER_ADDRESS.test(value);
}

/**
 * Returns the record as a LedgerAccount when its address is an address, its
 * path is the canonical path, and its index is the index of that path.
 * A public key that is not a string is dropped, so it is fetched again;
 * whether a stored key belongs to the address is checked where it is used.
 */
export function parseStoredLedgerAccount(
  record: unknown
): LedgerAccount | undefined {
  if (typeof record !== "object" || record === null) return undefined;
  const field = (key: string): unknown => Reflect.get(record, key);
  const address = field("address");
  const derivationPath = field("derivationPath");
  const publicKey = field("publicKey");
  if (!isLedgerAddressFormat(address)) return undefined;
  if (!isCanonicalDerivationPath(derivationPath)) return undefined;
  const index = getDerivationPathIndex(derivationPath);
  if (field("index") !== index) return undefined;
  return {
    address,
    derivationPath,
    publicKey: typeof publicKey === "string" ? publicKey : "",
    index,
  };
}

/**
 * Keeps the valid records of a stored Ledger account list, one per address.
 * Anything that is not a list yields an empty list.
 */
export function parseStoredLedgerAccounts(stored: unknown): LedgerAccount[] {
  if (!Array.isArray(stored)) return [];
  const accounts = new Map<string, LedgerAccount>();
  for (const record of stored) {
    const account = parseStoredLedgerAccount(record);
    if (!account) continue;
    const key = account.address.toLowerCase();
    if (!accounts.has(key)) accounts.set(key, account);
  }
  return Array.from(accounts.values());
}

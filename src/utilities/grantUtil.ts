import { BlockchainDataType } from "@/configuration/qrlBlockchainConfig";
import {
  CAVEAT_TYPES,
  ConnectedAccountsDataType,
  PARENT_CAPABILITIES,
  Permission,
} from "@/scripts/middlewares/middlewareTypes";
import browser from "webextension-polyfill";
import { STORAGE_LOCK_KEYS, withStorageLock } from "./storageLock";

/**
 * Operations on the grants of ALL connected sites. `StorageUtil` reads and
 * writes one origin at a time; the screens that list every grant, and the
 * clean-up after a chain or an account is removed, need all of them.
 *
 * The two keys are the ones `StorageUtil` stores grants under
 * (`DAPPS_IDENTIFIER` and `ALL_DAPPS_IDENTIFIER` in storageUtil.ts) and have
 * to stay equal to them. See CIPH-QRLWEXT-13 and CIPH-QRLWEXT-26.
 */
const DAPPS_IDENTIFIER = "DAPPS";
const ALL_DAPPS_IDENTIFIER = "ALL_DAPPS";

type StoredGrants = Record<string, unknown>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const sameAddress = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

/** The permissions a grant of these accounts and chains stands for. */
export const buildGrantPermissions = (
  origin: string,
  accounts: string[],
  blockchains: BlockchainDataType[],
): Permission[] => [
  {
    invoker: origin,
    parentCapability: PARENT_CAPABILITIES.QRL_ACCOUNTS,
    caveats: [
      {
        type: CAVEAT_TYPES.RESTRICT_RETURNED_ACCOUNTS,
        value: [...accounts],
      },
    ],
  },
  {
    invoker: origin,
    parentCapability: PARENT_CAPABILITIES.QRL_CHAINS,
    caveats: [
      {
        type: CAVEAT_TYPES.RESTRICT_NETWORK_SWITCHING,
        value: blockchains.map((blockchain) => blockchain.chainId),
      },
    ],
  },
];

const readStoredGrants = async () => {
  const storageData: unknown =
    await browser.storage.local.get(DAPPS_IDENTIFIER);
  const dapps: unknown = isRecord(storageData)
    ? storageData[DAPPS_IDENTIFIER]
    : undefined;
  const stored: unknown = isRecord(dapps)
    ? dapps[ALL_DAPPS_IDENTIFIER]
    : undefined;
  const grants: StoredGrants = isRecord(stored) ? stored : {};
  return { dapps: isRecord(dapps) ? dapps : {}, grants };
};

const writeStoredGrants = async (
  dapps: Record<string, unknown>,
  grants: StoredGrants,
) => {
  await browser.storage.local.set({
    [DAPPS_IDENTIFIER]: { ...dapps, [ALL_DAPPS_IDENTIFIER]: grants },
  });
};

const isBlockchain = (value: unknown): value is BlockchainDataType =>
  isRecord(value) && typeof value.chainId === "string";

const isPermission = (value: unknown): value is Permission =>
  isRecord(value) && typeof value.parentCapability === "string";

/** A stored grant, read defensively: what is not of the right shape is left out. */
const toGrant = (
  origin: string,
  stored: unknown,
): ConnectedAccountsDataType => {
  const record = isRecord(stored) ? stored : {};
  return {
    urlOrigin: origin,
    accounts: Array.isArray(record.accounts)
      ? record.accounts.filter(
          (account): account is string => typeof account === "string",
        )
      : [],
    blockchains: Array.isArray(record.blockchains)
      ? record.blockchains.filter(isBlockchain)
      : [],
    permissions: Array.isArray(record.permissions)
      ? record.permissions.filter(isPermission)
      : [],
  };
};

/**
 * Rewrites every grant with `update`. A grant left without accounts is
 * removed: a record with chains and no accounts would pre-authorise them
 * for a later connection.
 *
 * The read and the write happen under the lock `StorageUtil` takes for its
 * own grant writes, so that neither loses the other's. CIPH-QRLWEXT-28.
 */
const updateAllGrants = (
  update: (grant: ConnectedAccountsDataType) => {
    accounts: string[];
    blockchains: BlockchainDataType[];
  },
) => withStorageLock(STORAGE_LOCK_KEYS.DAPPS, () => updateAllGrantsUnlocked(update));

const updateAllGrantsUnlocked = async (
  update: (grant: ConnectedAccountsDataType) => {
    accounts: string[];
    blockchains: BlockchainDataType[];
  },
) => {
  const { dapps, grants } = await readStoredGrants();
  const updated: StoredGrants = {};
  let hasChanged = false;
  for (const origin of Object.keys(grants)) {
    const stored = grants[origin];
    const grant = toGrant(origin, stored);
    const { accounts, blockchains } = update(grant);
    const isUnchanged =
      accounts.length === grant.accounts.length &&
      blockchains.length === grant.blockchains.length;
    if (isUnchanged && accounts.length > 0) {
      updated[origin] = stored;
      continue;
    }
    hasChanged = true;
    if (accounts.length === 0) continue;
    updated[origin] = {
      ...(isRecord(stored) ? stored : {}),
      urlOrigin: origin,
      accounts,
      blockchains,
      permissions: buildGrantPermissions(origin, accounts, blockchains),
    };
  }
  if (hasChanged) await writeStoredGrants(dapps, updated);
};

const GrantUtil = {
  /** Every stored grant, sorted by origin. */
  async getAllGrants(): Promise<ConnectedAccountsDataType[]> {
    const { grants } = await readStoredGrants();
    return Object.keys(grants)
      .sort()
      .map((origin) => toGrant(origin, grants[origin]));
  },

  /** Removes the grant of one origin. */
  async revokeGrant(origin: string) {
    await withStorageLock(STORAGE_LOCK_KEYS.DAPPS, async () => {
      const { dapps, grants } = await readStoredGrants();
      if (!(origin in grants)) return;
      await writeStoredGrants(
        dapps,
        Object.fromEntries(
          Object.entries(grants).filter(([key]) => key !== origin),
        ),
      );
    });
  },

  /** Removes a chain from the grants of every origin. */
  async removeChainFromAllGrants(chainId: string) {
    await updateAllGrants((grant) => ({
      accounts: grant.accounts,
      blockchains: grant.blockchains.filter(
        (blockchain) =>
          blockchain.chainId.toLowerCase() !== chainId.toLowerCase(),
      ),
    }));
  },

  /**
   * Removes an account from the grants of every origin. An origin whose
   * grant held only this account is disconnected.
   */
  async removeAccountFromAllGrants(accountAddress: string) {
    await updateAllGrants((grant) => ({
      accounts: grant.accounts.filter(
        (account) => !sameAddress(account, accountAddress),
      ),
      blockchains: grant.blockchains,
    }));
  },

  /** The accounts of `granted` that are among `existing`, in granted order. */
  existingAccounts(granted: string[], existing: string[]) {
    return granted.filter((account) =>
      existing.some((candidate) => sameAddress(candidate, account)),
    );
  },
};

export default GrantUtil;

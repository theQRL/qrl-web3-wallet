import {
  BlockchainDataType,
  DEFAULT_BLOCKCHAIN,
  QRL_BLOCKCHAINS,
  reconcileBlockchains,
} from "@/configuration/qrlBlockchainConfig";
import {
  ConnectedAccountsDataType,
  DAppRequestType,
  TokenContractType,
} from "@/scripts/middlewares/middlewareTypes";
import { parseStoredLedgerAccounts } from "@/services/ledger/ledgerAccountValidation";
import type { LedgerAccount } from "@/services/ledger/ledgerTypes";
import type { Contact } from "@/types/contact";
import type { GasTier } from "@/types/gasFee";
import type { NFTCollectionType } from "@/types/nft";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { KeyStore } from "@theqrl/web3";
import browser from "webextension-polyfill";
import { STORAGE_LOCK_KEYS, withStorageLock } from "./storageLock";

// The polyfill's types give every stored value as `unknown`. The records
// below are read as untyped objects, as they were before those types said
// so: what each record holds is checked, where it is checked, by the code
// that reads it (see storageSchemaMiddleware for the stored schema).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StoredItems = Record<string, any>;
type StorageKeys = Parameters<typeof browser.storage.local.get>[0];

const readLocal = (keys?: StorageKeys): Promise<StoredItems> =>
  browser.storage.local.get(keys);
const readSession = (keys?: StorageKeys): Promise<StoredItems> =>
  browser.storage.session.get(keys);

const KEYSTORES_IDENTIFIER = "KEYSTORES";

const ACCOUNTS_IDENTIFIER = "ACCOUNTS";
const ALL_ACCOUNTS_IDENTIFIER = "ALL_ACCOUNTS";
const ACTIVE_ACCOUNT_IDENTIFIER = "ACTIVE_ACCOUNT";

const LEDGER_IDENTIFIER = "LEDGER";
const LEDGER_ACCOUNTS_IDENTIFIER = "LEDGER_ACCOUNTS";

const BLOCKCHAINS_IDENTIFIER = "BLOCKCHAINS";
const ALL_BLOCKCHAINS_IDENTIFIER = "ALL_BLOCKCHAINS";
const ACTIVE_BLOCKCHAIN_IDENTIFIER = "ACTIVE_BLOCKCHAIN";

const DAPPS_IDENTIFIER = "DAPPS";
const ALL_DAPPS_IDENTIFIER = "ALL_DAPPS";
const DAPPS_REQUEST_DATA_IDENTIFIER = "DAPPS_REQUEST_DATA";

const TOKENS_IDENTIFIER = "TOKENS";
const ALL_TOKENS_IDENTIFIER = "ALL_TOKENS";

const ACTIVE_PAGE_IDENTIFIER = "ACTIVE_PAGE";

const TRANSACTION_VALUES_IDENTIFIER = "TRANSACTION_VALUES";

const TX_HISTORY_IDENTIFIER = "TX_HISTORY";
const ALL_TX_HISTORY_IDENTIFIER = "ALL_TX_HISTORY";

const CONTACTS_IDENTIFIER = "CONTACTS";
const ALL_CONTACTS_IDENTIFIER = "ALL_CONTACTS";

const ACCOUNT_LABELS_IDENTIFIER = "ACCOUNT_LABELS";
const HIDDEN_ACCOUNTS_IDENTIFIER = "HIDDEN_ACCOUNTS";

const NFT_COLLECTIONS_IDENTIFIER = "NFT_COLLECTIONS";
const ALL_NFT_COLLECTIONS_IDENTIFIER = "ALL_NFT_COLLECTIONS";

const SETTINGS_IDENTIFIER = "SETTINGS";
// Exported so LockStore's storage-change listener can recognise (and
// ignore) this key: it is written on a periodic timer and should not
// postpone the inactivity auto-lock.
export const PRICE_CACHE_IDENTIFIER = "PRICE_CACHE";

const STORAGE_SCHEMA_VERSION_IDENTIFIER = "STORAGE_SCHEMA_VERSION";

/**
 * Version of the data this build keeps in extension storage. Raise it when a
 * build can no longer read what an earlier build stored. Every wallet stored
 * under a lower version then gets the fresh-wallet screen and has to be
 * removed, so raise it only for a break that leaves no way to carry the
 * stored wallet over.
 */
export const STORAGE_SCHEMA_VERSION = 1;

/**
 * "outdated" means an earlier build stored a wallet here that this build does
 * not open. The fresh-wallet screen is shown for it, and the service worker
 * refuses lock and dApp requests until the user has removed it.
 */
export type StorageSchemaState = "current" | "outdated";

export type WalletSettings = {
  themePreference?: "system" | "light" | "dark";
  autoLockMinutes?: number;
  currency?: string;
  language?: string;
  defaultGasTier?: GasTier;
  showBalanceAndPrice?: boolean;
  sidePanelPreferred?: boolean;
  notificationsEnabled?: boolean;
  phishingDetectionEnabled?: boolean;
};

export type PriceCache = {
  prices: Record<string, number>;
  change24h: Record<string, number>;
  timestamp: number;
};

type TransactionValuesType = {
  receiverAddress?: string;
  amount?: number;
  tokenDetails?: {
    isQrc20Token: boolean;
    tokenContractAddress: string;
    tokenDecimals: number;
    tokenImage: string;
    tokenBalance: string;
    tokenName: string;
    tokenSymbol: string;
  };
};

export const LockState = Object.freeze({
  LOCKED: "LOCKED",
  UNLOCKED: "UNLOCKED",
});

export type LockStateType = (typeof LockState)[keyof typeof LockState];

/**
 * A utility for storing and retrieving states of different components to and from the browser storage.
 */
class StorageUtil {
  // Cap retained tx-history entries per account+chain so unbounded
  // growth under `unlimitedStorage` cannot wedge the popup ↔ SW port
  // (Chromium's 64 MB silent-drop limit).
  static readonly TX_HISTORY_MAX_PER_ACCOUNT_CHAIN = 1000;
  /**
   * A function for storing the keystore data.
   * Call the getKeystore function to retrieve the stored value, and clearKeystore for clearing the stored value.
   */
  static async setKeystores(keystores: KeyStore[]) {
    await browser.storage.local.set({
      [KEYSTORES_IDENTIFIER]: JSON.stringify(keystores),
    });
  }

  static async getKeystores() {
    const storageData = await readLocal(KEYSTORES_IDENTIFIER);
    const keyStores = storageData?.[KEYSTORES_IDENTIFIER];
    return (keyStores ? JSON.parse(keyStores) : []) as KeyStore[];
  }

  static async clearKeystores() {
    await browser.storage.local.remove(KEYSTORES_IDENTIFIER);
  }

  static async updateLockStateTimeStamp(lockState: LockStateType) {
    const lockStatusIdentifier = `LOCK_MANAGER_${lockState}_TIMESTAMP`;
    await browser.storage.local.set({
      [lockStatusIdentifier]: Date.now(),
    });
  }

  static async getLockStateTimeStamp(lockState: LockStateType): Promise<number> {
    const key = `LOCK_MANAGER_${lockState}_TIMESTAMP`;
    const data = await readLocal(key);
    return (data?.[key] ?? 0) as number;
  }

  /**
   * A function for storing the transaction state values, so that the user need not fill in the field values if the extension is closed and opened again.
   * Call the getTransactionValues fuction to retieve the stored value.
   */
  static async setTransactionValues(transactionValues: TransactionValuesType) {
    const { chainId } = await this.getActiveBlockChain();
    const transactionValuesIdentifier = `${chainId}_${TRANSACTION_VALUES_IDENTIFIER}`;
    const transactionValuesWithDefaultValues = {
      receiverAddress: transactionValues.receiverAddress ?? "",
      amount: transactionValues.amount ?? 0,
      tokenDetails: transactionValues.tokenDetails,
    };
    await browser.storage.local.set({
      [transactionValuesIdentifier]: transactionValuesWithDefaultValues,
    });
  }

  static async getTransactionValues() {
    const { chainId } = await this.getActiveBlockChain();
    const transactionValuesIdentifier = `${chainId}_${TRANSACTION_VALUES_IDENTIFIER}`;
    let transactionValues: TransactionValuesType = {
      receiverAddress: "",
      amount: 0,
    };

    const storedTransactionValues = await readLocal(
      transactionValuesIdentifier,
    );
    if (storedTransactionValues) {
      transactionValues = {
        ...transactionValues,
        ...storedTransactionValues[transactionValuesIdentifier],
      };
    }

    return transactionValues;
  }

  static async clearTransactionValues() {
    const { chainId } = await this.getActiveBlockChain();
    const transactionValuesIdentifier = `${chainId}_${TRANSACTION_VALUES_IDENTIFIER}`;
    await browser.storage.local.remove(transactionValuesIdentifier);
  }

  /**
   * A function for storing the accounts created and imported within the qrl web3 wallet extension.
   * Call the getAllAccounts function to retrieve the stored value.
   */
  static async setAllAccounts(accountList: string[]) {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNTS, () =>
      this.writeAllAccounts(accountList),
    );
  }

  /**
   * Replaces the account list with what `update` makes of the stored one,
   * under the lock of the accounts record, so that no update made between
   * the read and the write is lost. CIPH-QRLWEXT-28.
   */
  static async updateAllAccounts(
    update: (accountList: string[]) => string[],
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNTS, async () => {
      await this.writeAllAccounts(update(await this.getAllAccounts()));
    });
  }

  // Unlocked: only for callers that hold the lock of the accounts record.
  private static async writeAllAccounts(accountList: string[]) {
    const existing = (await readLocal(ACCOUNTS_IDENTIFIER))?.[
      ACCOUNTS_IDENTIFIER
    ];
    await browser.storage.local.set({
      [ACCOUNTS_IDENTIFIER]: {
        ...existing,
        [ALL_ACCOUNTS_IDENTIFIER]: accountList,
      },
    });
  }

  static async getAllAccounts() {
    const storedAllAccounts = (
      await readLocal(ACCOUNTS_IDENTIFIER)
    )?.[ACCOUNTS_IDENTIFIER];
    return (storedAllAccounts?.[ALL_ACCOUNTS_IDENTIFIER] ?? []) as string[];
  }

  /**
   * A function for storing the active account in the wallet.
   * Call the getActiveAccount function to retrieve the stored value, and clearActiveAccount for clearing the stored value.
   */
  static async setActiveAccount(activeAccount?: string) {
    if (activeAccount) {
      await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNTS, async () => {
        const existing = (
          await readLocal(ACCOUNTS_IDENTIFIER)
        )?.[ACCOUNTS_IDENTIFIER];
        await browser.storage.local.set({
          [ACCOUNTS_IDENTIFIER]: {
            ...existing,
            [ACTIVE_ACCOUNT_IDENTIFIER]: activeAccount ?? "",
          },
        });
      });
    } else {
      // Takes the lock itself; it is not held here.
      await this.clearActiveAccount();
    }
  }

  /**
   * Sets the active account only when none is stored, as one locked operation
   * on the accounts record: a selection another window makes between a check
   * and a write made separately would be replaced. `choose` is given the
   * stored account list and returns the account to make active, or
   * `undefined` to leave the record as it is.
   */
  static async setActiveAccountIfNone(
    choose: (accountList: string[]) => string | undefined,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNTS, async () => {
      const existing = (
        await readLocal(ACCOUNTS_IDENTIFIER)
      )?.[ACCOUNTS_IDENTIFIER];
      if (existing?.[ACTIVE_ACCOUNT_IDENTIFIER]) return;
      const activeAccount = choose(await this.getAllAccounts());
      if (!activeAccount) return;
      await browser.storage.local.set({
        [ACCOUNTS_IDENTIFIER]: {
          ...existing,
          [ACTIVE_ACCOUNT_IDENTIFIER]: activeAccount,
        },
      });
    });
  }

  static async getActiveAccount() {
    const storedAccounts = (
      await readLocal(ACCOUNTS_IDENTIFIER)
    )?.[ACCOUNTS_IDENTIFIER];
    return (storedAccounts?.[ACTIVE_ACCOUNT_IDENTIFIER] ?? "") as string;
  }

  static async clearActiveAccount() {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNTS, async () => {
      const storedAccounts =
        (await readLocal(ACCOUNTS_IDENTIFIER))?.[
          ACCOUNTS_IDENTIFIER
        ] ?? {};
      delete storedAccounts?.[ACTIVE_ACCOUNT_IDENTIFIER];
      await browser.storage.local.set({
        [ACCOUNTS_IDENTIFIER]: storedAccounts,
      });
    });
  }

  /**
   * A function for storing all the available blockchains.
   * Call the getAllBlockChains function to retrieve all the stored blockchains.
   */
  static async setAllBlockChains(blockchains: BlockchainDataType[]) {
    await withStorageLock(STORAGE_LOCK_KEYS.BLOCKCHAINS, () =>
      this.writeAllBlockChains(blockchains),
    );
  }

  /**
   * Replaces the chain list with what `update` makes of the stored one,
   * under the lock of the chains record, so that no update made between the
   * read and the write is lost. CIPH-QRLWEXT-28.
   */
  static async updateAllBlockChains(
    update: (blockchains: BlockchainDataType[]) => BlockchainDataType[],
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.BLOCKCHAINS, async () => {
      await this.writeAllBlockChains(update(await this.getAllBlockChains()));
    });
  }

  // Unlocked: only for callers that hold the lock of the chains record.
  private static async writeAllBlockChains(blockchains: BlockchainDataType[]) {
    const existing = (
      await readLocal(BLOCKCHAINS_IDENTIFIER)
    )?.[BLOCKCHAINS_IDENTIFIER];
    await browser.storage.local.set({
      [BLOCKCHAINS_IDENTIFIER]: {
        ...existing,
        [ALL_BLOCKCHAINS_IDENTIFIER]: blockchains,
      },
    });
  }

  static async getAllBlockChains() {
    const storedBlockchains = (
      await readLocal(BLOCKCHAINS_IDENTIFIER)
    )?.[BLOCKCHAINS_IDENTIFIER];
    const stored: unknown = storedBlockchains?.[ALL_BLOCKCHAINS_IDENTIFIER];
    // A list saved by an earlier build can hold a testnet that no longer
    // exists and lack the current one.
    return Array.isArray(stored)
      ? reconcileBlockchains(stored)
      : QRL_BLOCKCHAINS;
  }

  /**
   * A function for storing the blockchain selection.
   * Call the getActiveBlockChain function to retrieve the stored value.
   */
  static async setActiveBlockChain(selectedBlockchainId: string) {
    await withStorageLock(STORAGE_LOCK_KEYS.BLOCKCHAINS, async () => {
      const existing = (
        await readLocal(BLOCKCHAINS_IDENTIFIER)
      )?.[BLOCKCHAINS_IDENTIFIER];
      await browser.storage.local.set({
        [BLOCKCHAINS_IDENTIFIER]: {
          ...existing,
          [ACTIVE_BLOCKCHAIN_IDENTIFIER]: selectedBlockchainId,
        },
      });
    });
  }

  static async getActiveBlockChain() {
    const storedBlockchains = (
      await readLocal(BLOCKCHAINS_IDENTIFIER)
    )?.[BLOCKCHAINS_IDENTIFIER];
    const blockchains = await this.getAllBlockChains();
    const storedActiveChainId: unknown =
      storedBlockchains?.[ACTIVE_BLOCKCHAIN_IDENTIFIER];
    const activeChainId = (
      typeof storedActiveChainId === "string"
        ? storedActiveChainId
        : DEFAULT_BLOCKCHAIN.chainId
    ).toLowerCase();
    const findChain = (chainId: string) =>
      blockchains.find((chain) => chain.chainId.toLowerCase() === chainId);
    // Resolve the default chain against the stored list too, so edits to it
    // apply before the user has ever switched chain.
    return (
      findChain(activeChainId) ??
      findChain(DEFAULT_BLOCKCHAIN.chainId.toLowerCase()) ??
      DEFAULT_BLOCKCHAIN
    );
  }

  /**
   * A function for storing the route to be displayed on opening the extension.
   * Call the getActivePage function to retrieve the stored value, and clearActivePage for clearing the stored value.
   */
  static async setActivePage(activePage: string) {
    if (activePage) {
      await browser.storage.local.set({ [ACTIVE_PAGE_IDENTIFIER]: activePage });
    } else {
      await browser.storage.local.remove(ACTIVE_PAGE_IDENTIFIER);
    }
  }

  static async getActivePage() {
    const storedActivePage = await readLocal(
      ACTIVE_PAGE_IDENTIFIER,
    );
    return (storedActivePage?.[ACTIVE_PAGE_IDENTIFIER] ?? "") as string;
  }

  static async clearActivePage() {
    await browser.storage.local.remove(ACTIVE_PAGE_IDENTIFIER);
  }

  /**
   * A function for storing the list of imported tokens.
   * Call the getTokenContractsList function to retrieve the stored value, and clearFromTokenList for clearing the stored value.
   */
  static async setTokenContractsList(
    accountAddress: string,
    tokenContract: TokenContractType,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.TOKENS, async () => {
      const { chainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(TOKENS_IDENTIFIER);
      if (!storageData[TOKENS_IDENTIFIER]) {
        storageData[TOKENS_IDENTIFIER] = {};
      }
      if (!storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER]) {
        storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER] = {};
      }
      if (
        !storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress]
      ) {
        storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress] =
          {};
      }
      if (
        !storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress][
          chainId
        ]
      ) {
        storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress][
          chainId
        ] = {};
      }
      const storedTokenContracts =
        await this.getTokenContractsList(accountAddress);
      storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress][
        chainId
      ].tokens = [
        ...(storedTokenContracts?.filter(
          (token) => token.address !== tokenContract.address,
        ) ?? []),
        tokenContract,
      ];

      await browser.storage.local.set(storageData);
    });
  }

  static async getTokenContractsList(accountAddress: string) {
    const { chainId } = await this.getActiveBlockChain();

    const storageData = await readLocal(TOKENS_IDENTIFIER);
    const storedTokenContracts =
      storageData?.[TOKENS_IDENTIFIER]?.[ALL_TOKENS_IDENTIFIER]?.[
        accountAddress
      ]?.[chainId]?.tokens ?? [];

    return storedTokenContracts as TokenContractType[];
  }

  static async clearFromTokenContractsList(
    accountAddress: string,
    contractAddress: string,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.TOKENS, async () => {
      const { chainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(TOKENS_IDENTIFIER);
      const storedTokenContracts =
        await this.getTokenContractsList(accountAddress);
      storageData[TOKENS_IDENTIFIER][ALL_TOKENS_IDENTIFIER][accountAddress][
        chainId
      ].tokens = storedTokenContracts.filter(
        (token) => token.address !== contractAddress,
      );

      await browser.storage.local.set({ ...storageData });
    });
  }

  static async setNFTCollectionsList(
    accountAddress: string,
    collection: NFTCollectionType,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.NFT_COLLECTIONS, async () => {
      const { chainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(
        NFT_COLLECTIONS_IDENTIFIER,
      );
      if (!storageData[NFT_COLLECTIONS_IDENTIFIER]) {
        storageData[NFT_COLLECTIONS_IDENTIFIER] = {};
      }
      if (
        !storageData[NFT_COLLECTIONS_IDENTIFIER][ALL_NFT_COLLECTIONS_IDENTIFIER]
      ) {
        storageData[NFT_COLLECTIONS_IDENTIFIER][
          ALL_NFT_COLLECTIONS_IDENTIFIER
        ] = {};
      }
      if (
        !storageData[NFT_COLLECTIONS_IDENTIFIER][
          ALL_NFT_COLLECTIONS_IDENTIFIER
        ][accountAddress]
      ) {
        storageData[NFT_COLLECTIONS_IDENTIFIER][
          ALL_NFT_COLLECTIONS_IDENTIFIER
        ][accountAddress] = {};
      }
      if (
        !storageData[NFT_COLLECTIONS_IDENTIFIER][
          ALL_NFT_COLLECTIONS_IDENTIFIER
        ][accountAddress][chainId]
      ) {
        storageData[NFT_COLLECTIONS_IDENTIFIER][
          ALL_NFT_COLLECTIONS_IDENTIFIER
        ][accountAddress][chainId] = {};
      }
      const storedCollections =
        await this.getNFTCollectionsList(accountAddress);
      storageData[NFT_COLLECTIONS_IDENTIFIER][ALL_NFT_COLLECTIONS_IDENTIFIER][
        accountAddress
      ][chainId].collections = [
        ...storedCollections.filter((c) => c.address !== collection.address),
        collection,
      ];

      await browser.storage.local.set(storageData);
    });
  }

  static async getNFTCollectionsList(accountAddress: string) {
    const { chainId } = await this.getActiveBlockChain();

    const storageData = await readLocal(
      NFT_COLLECTIONS_IDENTIFIER,
    );
    const storedCollections =
      storageData?.[NFT_COLLECTIONS_IDENTIFIER]?.[
        ALL_NFT_COLLECTIONS_IDENTIFIER
      ]?.[accountAddress]?.[chainId]?.collections ?? [];

    return storedCollections as NFTCollectionType[];
  }

  static async clearFromNFTCollectionsList(
    accountAddress: string,
    contractAddress: string,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.NFT_COLLECTIONS, async () => {
      const { chainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(
        NFT_COLLECTIONS_IDENTIFIER,
      );
      const storedCollections =
        await this.getNFTCollectionsList(accountAddress);
      storageData[NFT_COLLECTIONS_IDENTIFIER][ALL_NFT_COLLECTIONS_IDENTIFIER][
        accountAddress
      ][chainId].collections = storedCollections.filter(
        (c) => c.address !== contractAddress,
      );

      await browser.storage.local.set({ ...storageData });
    });
  }

  /**
   * A function for storing the request info temporarily by the dApp, which will be read by the qrl web3 wallet.
   * Call the getDAppsRequestData function to retrieve the stored value, and clearDAppsRequestData for clearing the stored value.
   */
  static async setDAppsRequestData(dAppsRequestData: DAppRequestType) {
    // Under the lock clearDAppsRequestData takes, so that a request is never
    // stored between that method's check and its write.
    await withStorageLock(STORAGE_LOCK_KEYS.DAPPS, () =>
      browser.storage.session.set({
        [DAPPS_IDENTIFIER]: {
          [DAPPS_REQUEST_DATA_IDENTIFIER]: dAppsRequestData,
        },
      }),
    );
  }

  static async getDAppsRequestData() {
    const storedDAppsRequestData = (
      await readSession(DAPPS_IDENTIFIER)
    )?.[DAPPS_IDENTIFIER];
    return storedDAppsRequestData?.[DAPPS_REQUEST_DATA_IDENTIFIER] as
      | DAppRequestType
      | undefined;
  }

  /**
   * Clears the stored request when it is still the one with `requestId`. The
   * check and the write are one step under the lock setDAppsRequestData
   * takes: a request stored in between is not the one that is cleared.
   */
  static async clearDAppsRequestData(requestId: string) {
    await withStorageLock(STORAGE_LOCK_KEYS.DAPPS, async () => {
      const storedRequest = await this.getDAppsRequestData();
      if (storedRequest?.requestId === requestId) {
        await browser.storage.session.set({ [DAPPS_IDENTIFIER]: {} });
      }
    });
  }

  /**
   * A function for storing the connected accounts info temporarily, which will be read by method like 'qrl_accounts'.
   * Call the getDAppsConnectedAccountsData function to retrieve the stored value, and clearDAppsConnectedAccountsData for clearing the stored value.
   */
  static async setDAppsConnectedAccountsData(data: ConnectedAccountsDataType) {
    await withStorageLock(STORAGE_LOCK_KEYS.DAPPS, async () => {
      const urlOrigin = data.urlOrigin;
      if (!urlOrigin || urlOrigin === "null") {
        throw new Error("Cannot store dApp permissions without an origin.");
      }

      const storageData = await readLocal(DAPPS_IDENTIFIER);
      if (!storageData[DAPPS_IDENTIFIER]) {
        storageData[DAPPS_IDENTIFIER] = {};
      }
      if (!storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER]) {
        storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER] = {};
      }
      if (!storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin]) {
        storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin] = {};
      }
      storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin].urlOrigin =
        urlOrigin;
      storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin].accounts =
        data.accounts;
      storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin].blockchains =
        data.blockchains;
      storageData[DAPPS_IDENTIFIER][ALL_DAPPS_IDENTIFIER][urlOrigin].permissions =
        data.permissions;

      await browser.storage.local.set(storageData);
    });
  }

  static async getDAppsConnectedAccountsData(urlOrigin: string = "") {
    if (!urlOrigin || urlOrigin === "null") return undefined;
    const storageData = await readLocal(DAPPS_IDENTIFIER);
    return storageData?.[DAPPS_IDENTIFIER]?.[ALL_DAPPS_IDENTIFIER]?.[
      urlOrigin
    ] as ConnectedAccountsDataType | undefined;
  }

  static async clearDAppsConnectedAccountsData(urlOrigin: string = "") {
    await withStorageLock(STORAGE_LOCK_KEYS.DAPPS, async () => {
      const storageData = await readLocal(DAPPS_IDENTIFIER);
      delete storageData[DAPPS_IDENTIFIER]?.[ALL_DAPPS_IDENTIFIER]?.[urlOrigin];
      await browser.storage.local.set(storageData);
    });
  }

  static async setContacts(contacts: Contact[]) {
    await withStorageLock(STORAGE_LOCK_KEYS.CONTACTS, () =>
      this.writeContacts(contacts),
    );
  }

  /**
   * Replaces the contact list with what `update` makes of the stored one,
   * under the lock of the contacts record, and returns the resulting list. A
   * second wallet window that changed the list in between is not overwritten
   * from this window's older copy. CIPH-QRLWEXT-28.
   */
  static async updateContacts(
    update: (contacts: Contact[]) => Contact[],
  ): Promise<Contact[]> {
    return withStorageLock(STORAGE_LOCK_KEYS.CONTACTS, async () => {
      const stored = await this.getContacts();
      const updated = update(stored);
      // The same list back means nothing to change: no write.
      if (updated !== stored) await this.writeContacts(updated);
      return updated;
    });
  }

  // Unlocked: only for callers that hold the lock of the contacts record.
  private static async writeContacts(contacts: Contact[]) {
    await browser.storage.local.set({
      [CONTACTS_IDENTIFIER]: {
        [ALL_CONTACTS_IDENTIFIER]: contacts,
      },
    });
  }

  static async getContacts(): Promise<Contact[]> {
    const storageData = await readLocal(CONTACTS_IDENTIFIER);
    const contacts =
      storageData?.[CONTACTS_IDENTIFIER]?.[ALL_CONTACTS_IDENTIFIER] ?? [];
    return contacts as Contact[];
  }

  static async clearContacts() {
    await withStorageLock(STORAGE_LOCK_KEYS.CONTACTS, () =>
      browser.storage.local.remove(CONTACTS_IDENTIFIER),
    );
  }

  /**
   * Account labels — a map from account address to a user-defined label.
   */
  static async setAccountLabels(labels: Record<string, string>) {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNT_LABELS, () =>
      this.writeAccountLabels(labels),
    );
  }

  /**
   * Replaces the label map with what `update` makes of the stored one, under
   * the lock of the labels record, and returns the resulting map.
   * CIPH-QRLWEXT-28.
   */
  static async updateAccountLabels(
    update: (labels: Record<string, string>) => Record<string, string>,
  ): Promise<Record<string, string>> {
    return withStorageLock(STORAGE_LOCK_KEYS.ACCOUNT_LABELS, async () => {
      const stored = await this.getAccountLabels();
      const updated = update(stored);
      // The same map back means nothing to change: no write.
      if (updated !== stored) await this.writeAccountLabels(updated);
      return updated;
    });
  }

  // Unlocked: only for callers that hold the lock of the labels record.
  private static async writeAccountLabels(labels: Record<string, string>) {
    await browser.storage.local.set({
      [ACCOUNT_LABELS_IDENTIFIER]: labels,
    });
  }

  static async getAccountLabels(): Promise<Record<string, string>> {
    const storageData = await readLocal(
      ACCOUNT_LABELS_IDENTIFIER,
    );
    return (storageData?.[ACCOUNT_LABELS_IDENTIFIER] ?? {}) as Record<
      string,
      string
    >;
  }

  static async setAccountLabel(address: string, label: string) {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNT_LABELS, async () => {
      const labels = await this.getAccountLabels();
      labels[address] = label;
      await this.writeAccountLabels(labels);
    });
  }

  static async clearAccountLabels() {
    await withStorageLock(STORAGE_LOCK_KEYS.ACCOUNT_LABELS, () =>
      browser.storage.local.remove(ACCOUNT_LABELS_IDENTIFIER),
    );
  }

  static async setHiddenAccounts(hidden: Record<string, boolean>) {
    await browser.storage.local.set({
      [HIDDEN_ACCOUNTS_IDENTIFIER]: hidden,
    });
  }

  static async getHiddenAccounts(): Promise<Record<string, boolean>> {
    const storageData = await readLocal(
      HIDDEN_ACCOUNTS_IDENTIFIER,
    );
    return (storageData?.[HIDDEN_ACCOUNTS_IDENTIFIER] ?? {}) as Record<
      string,
      boolean
    >;
  }

  static async clearHiddenAccounts() {
    await browser.storage.local.remove(HIDDEN_ACCOUNTS_IDENTIFIER);
  }

  static async setSettings(settings: WalletSettings) {
    await browser.storage.local.set({
      [SETTINGS_IDENTIFIER]: settings,
    });
  }

  static async getSettings(): Promise<WalletSettings> {
    const storageData = await readLocal(SETTINGS_IDENTIFIER);
    return (storageData?.[SETTINGS_IDENTIFIER] ?? {}) as WalletSettings;
  }

  static async clearAllData() {
    await browser.storage.local.clear();
  }

  /**
   * Tells whether the stored wallet is one this build opens.
   *
   * - A stored version at or above this build's is current. A higher one was
   *   written by a newer build: it is never removed here, and this build
   *   opens it as it finds it.
   * - No version, or a lower one, beside a stored wallet is outdated.
   * - No version and no stored wallet is a fresh install. It gets this
   *   build's version here, so that what is stored from now on is known to be
   *   current.
   */
  static async getStorageSchemaState(): Promise<StorageSchemaState> {
    const storageData = await readLocal(
      STORAGE_SCHEMA_VERSION_IDENTIFIER,
    );
    const stored: unknown = storageData?.[STORAGE_SCHEMA_VERSION_IDENTIFIER];
    if (typeof stored === "number" && stored >= STORAGE_SCHEMA_VERSION) {
      return "current";
    }
    if (await this.hasStoredWallet()) {
      return "outdated";
    }
    await this.markStorageSchemaCurrent();
    return "current";
  }

  static async markStorageSchemaCurrent() {
    await browser.storage.local.set({
      [STORAGE_SCHEMA_VERSION_IDENTIFIER]: STORAGE_SCHEMA_VERSION,
    });
  }

  /**
   * True when keystores, accounts or Ledger accounts are stored. Data that
   * cannot be read counts as a stored wallet: it is not this build's.
   */
  private static async hasStoredWallet() {
    try {
      // The Ledger list is read raw: getLedgerAccounts() drops records that
      // fail validation, and unreadable records still count as a wallet.
      const [keystores, accounts, storedLedger] = await Promise.all([
        this.getKeystores(),
        this.getAllAccounts(),
        readLocal(LEDGER_IDENTIFIER),
      ]);
      const rawLedgerAccounts =
        storedLedger?.[LEDGER_IDENTIFIER]?.[LEDGER_ACCOUNTS_IDENTIFIER];
      const hasLedgerAccounts = Array.isArray(rawLedgerAccounts)
        ? rawLedgerAccounts.length > 0
        : rawLedgerAccounts != null;
      return keystores.length > 0 || accounts.length > 0 || hasLedgerAccounts;
    } catch {
      return true;
    }
  }

  /**
   * Stores Ledger accounts.
   *
   * WHY SEPARATE STORAGE:
   * Ledger accounts are stored separately from regular accounts because:
   * 1. They don't have private keys stored locally
   * 2. They need additional metadata (derivation path, device info)
   * 3. Signing requires different flow (device interaction)
   *
   * STRUCTURE:
   * {
   *   LEDGER: {
   *     LEDGER_ACCOUNTS: [
   *       { address, derivationPath, publicKey, index },
   *       ...
   *     ]
   *   }
   * }
   */
  static async setLedgerAccounts(accounts: LedgerAccount[]) {
    await withStorageLock(STORAGE_LOCK_KEYS.LEDGER, async () => {
      const existing =
        (await readLocal(LEDGER_IDENTIFIER))?.[LEDGER_IDENTIFIER] ?? {};

      await browser.storage.local.set({
        [LEDGER_IDENTIFIER]: {
          ...existing,
          [LEDGER_ACCOUNTS_IDENTIFIER]: accounts,
        },
      });
    });
  }

  /**
   * Replaces the Ledger account list with what `update` makes of the stored
   * one, under the lock of the Ledger record, so that no update made
   * between the read and the write is lost.
   */
  static async updateLedgerAccounts(
    update: (accounts: LedgerAccount[]) => LedgerAccount[],
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.LEDGER, async () => {
      const existing =
        (await readLocal(LEDGER_IDENTIFIER))?.[LEDGER_IDENTIFIER] ?? {};

      await browser.storage.local.set({
        [LEDGER_IDENTIFIER]: {
          ...existing,
          [LEDGER_ACCOUNTS_IDENTIFIER]: update(
            parseStoredLedgerAccounts(existing[LEDGER_ACCOUNTS_IDENTIFIER]),
          ),
        },
      });
    });
  }

  /**
   * Retrieves all stored Ledger accounts.
   *
   * The stored records are validated, not cast: a record whose address is
   * not a QRL address, or whose derivation path is not the canonical one
   * for its index, is left out. See parseStoredLedgerAccounts.
   *
   * @returns Array of valid Ledger accounts (empty array if none)
   */
  static async getLedgerAccounts(): Promise<LedgerAccount[]> {
    const storedLedger = (await readLocal(LEDGER_IDENTIFIER))?.[
      LEDGER_IDENTIFIER
    ];
    return parseStoredLedgerAccounts(
      storedLedger?.[LEDGER_ACCOUNTS_IDENTIFIER],
    );
  }

  /**
   * Clears all stored Ledger accounts.
   * Use with caution - removes all Ledger account data.
   */
  static async clearLedgerAccounts() {
    await withStorageLock(STORAGE_LOCK_KEYS.LEDGER, async () => {
      const storedLedger =
        (await readLocal(LEDGER_IDENTIFIER))?.[LEDGER_IDENTIFIER] ?? {};
      delete storedLedger?.[LEDGER_ACCOUNTS_IDENTIFIER];
      await browser.storage.local.set({
        [LEDGER_IDENTIFIER]: storedLedger,
      });
    });
  }

  /**
   * Adds a Ledger account address to the global accounts list.
   *
   * @param address - Ledger account address to add
   */
  static async addLedgerAccountToAllAccounts(address: string) {
    // Avoid duplicates
    await this.updateAllAccounts((allAccounts) =>
      allAccounts.some((a) => a.toLowerCase() === address.toLowerCase())
        ? allAccounts
        : [...allAccounts, address],
    );
  }

  /**
   * Removes a Ledger account address from the global accounts list.
   *
   * @param address - Ledger account address to remove
   */
  static async removeLedgerAccountFromAllAccounts(address: string) {
    await this.updateAllAccounts((allAccounts) =>
      allAccounts.filter((a) => a.toLowerCase() !== address.toLowerCase()),
    );
  }

  /**
   * Checks if an address belongs to a Ledger account.
   *
   * @param address - Address to check
   * @returns true if address is a Ledger account
   */
  static async isLedgerAccount(address: string): Promise<boolean> {
    const ledgerAccounts = await this.getLedgerAccounts();
    return ledgerAccounts.some(
      (a) => a.address.toLowerCase() === address.toLowerCase()
    );
  }

  /**
   * Gets a Ledger account by address.
   *
   * @param address - Address to look up
   * @returns Ledger account or undefined if not found
   */
  static async getLedgerAccountByAddress(
    address: string
  ): Promise<LedgerAccount | undefined> {
    const ledgerAccounts = await this.getLedgerAccounts();
    return ledgerAccounts.find(
      (a) => a.address.toLowerCase() === address.toLowerCase()
    );
  }

  /**
   * The key of the bucket an entry is filed under: the chain ID the entry
   * was signed for. The active chain is used only for an entry without one.
   * The stored key is the chain record's own spelling of the ID, so that
   * the history of the active chain finds it.
   */
  private static async getTransactionHistoryChainKey(entryChainId?: unknown) {
    const { chainId: activeChainId } = await this.getActiveBlockChain();
    if (typeof entryChainId !== "string" || entryChainId.trim() === "") {
      return activeChainId;
    }
    const wanted = entryChainId.trim().toLowerCase();
    if (wanted === activeChainId.toLowerCase()) return activeChainId;
    const blockchains = await this.getAllBlockChains();
    return (
      blockchains.find((chain) => chain.chainId.toLowerCase() === wanted)
        ?.chainId ?? entryChainId.trim()
    );
  }

  static async setTransactionHistoryEntry(
    accountAddress: string,
    entry: TransactionHistoryEntry,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.TX_HISTORY, async () => {
      // Filed under the chain the transaction was signed for, which the
      // entry names, not under whichever chain is active when it is written.
      const chainId = await this.getTransactionHistoryChainKey(entry.chainId);

      const storageData = await readLocal(TX_HISTORY_IDENTIFIER);
      if (!storageData[TX_HISTORY_IDENTIFIER]) {
        storageData[TX_HISTORY_IDENTIFIER] = {};
      }
      if (!storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER]) {
        storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER] = {};
      }
      if (
        !storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ]
      ) {
        storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ] = {};
      }
      if (
        !storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ][chainId]
      ) {
        storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ][chainId] = {};
      }

      const existing: TransactionHistoryEntry[] =
        storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ][chainId].transactions ?? [];
      const merged = [
        entry,
        ...existing.filter((tx) => tx.transactionHash !== entry.transactionHash),
      ];
      storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
        accountAddress
      ][chainId].transactions = merged.slice(0, StorageUtil.TX_HISTORY_MAX_PER_ACCOUNT_CHAIN);

      await browser.storage.local.set(storageData);
    });
  }

  static async getTransactionHistory(
    accountAddress: string,
  ): Promise<TransactionHistoryEntry[]> {
    const { chainId } = await this.getActiveBlockChain();

    const storageData = await readLocal(TX_HISTORY_IDENTIFIER);
    const transactions =
      storageData?.[TX_HISTORY_IDENTIFIER]?.[ALL_TX_HISTORY_IDENTIFIER]?.[
        accountAddress
      ]?.[chainId]?.transactions ?? [];

    return transactions as TransactionHistoryEntry[];
  }

  /**
   * Updates the entry with this hash. The entry is looked for under the
   * active chain first and then under the account's other chains: it is
   * filed under the chain it was signed for, which need not be the active
   * one when its receipt arrives. Nothing is written, and nothing is
   * thrown, when the account has no such entry.
   */
  static async updateTransactionHistoryEntry(
    accountAddress: string,
    transactionHash: string,
    updates: Partial<TransactionHistoryEntry>,
  ) {
    await withStorageLock(STORAGE_LOCK_KEYS.TX_HISTORY, async () => {
      const { chainId: activeChainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(TX_HISTORY_IDENTIFIER);
      const accountHistory: unknown =
        storageData?.[TX_HISTORY_IDENTIFIER]?.[ALL_TX_HISTORY_IDENTIFIER]?.[
          accountAddress
        ];
      if (typeof accountHistory !== "object" || accountHistory === null) {
        return;
      }
      const buckets = accountHistory as Record<
        string,
        { transactions?: TransactionHistoryEntry[] } | undefined
      >;
      const hasEntry = (chainId: string) => {
        const transactions = buckets[chainId]?.transactions;
        return (
          Array.isArray(transactions) &&
          transactions.some((tx) => tx.transactionHash === transactionHash)
        );
      };
      const chainId = [
        activeChainId,
        ...Object.keys(buckets).filter((key) => key !== activeChainId),
      ].find(hasEntry);
      if (chainId === undefined) return;
      const bucket = buckets[chainId];
      if (!bucket) return;
      const transactions: TransactionHistoryEntry[] = bucket.transactions ?? [];

      // confirmed / failed are terminal states; refuse updates that would
      // revert a tx back to pending (or otherwise change a terminal status).
      const TERMINAL: Array<TransactionHistoryEntry["pendingStatus"]> = [
        "confirmed",
        "failed",
      ];
      const updatedTransactions = transactions.map((tx) => {
        if (tx.transactionHash !== transactionHash) return tx;
        const merged = { ...tx, ...updates };
        if (TERMINAL.includes(tx.pendingStatus)) {
          merged.pendingStatus = tx.pendingStatus;
          merged.status = tx.status;
        }
        return merged;
      });

      bucket.transactions = updatedTransactions;

      await browser.storage.local.set(storageData);
    });
  }

  static async getPendingTransactions(
    accountAddress: string,
  ): Promise<TransactionHistoryEntry[]> {
    const history = await this.getTransactionHistory(accountAddress);
    return history.filter((tx) => tx.pendingStatus === "pending");
  }

  static async clearTransactionHistory(accountAddress: string) {
    await withStorageLock(STORAGE_LOCK_KEYS.TX_HISTORY, async () => {
      const { chainId } = await this.getActiveBlockChain();

      const storageData = await readLocal(TX_HISTORY_IDENTIFIER);
      if (
        storageData?.[TX_HISTORY_IDENTIFIER]?.[ALL_TX_HISTORY_IDENTIFIER]?.[
          accountAddress
        ]?.[chainId]
      ) {
        storageData[TX_HISTORY_IDENTIFIER][ALL_TX_HISTORY_IDENTIFIER][
          accountAddress
        ][chainId].transactions = [];
        await browser.storage.local.set(storageData);
      }
    });
  }

  static async setPriceCache(cache: PriceCache) {
    await browser.storage.local.set({
      [PRICE_CACHE_IDENTIFIER]: cache,
    });
  }

  static async getPriceCache(): Promise<PriceCache | null> {
    const storageData = await readLocal(PRICE_CACHE_IDENTIFIER);
    return (storageData?.[PRICE_CACHE_IDENTIFIER] ?? null) as PriceCache | null;
  }
}

export default StorageUtil;

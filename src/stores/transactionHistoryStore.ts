import {
  isReplacementPending,
  reconcileReplacements,
} from "@/functions/reconcileReplacements";
import { LOCK_MANAGER_MESSAGES } from "@/scripts/lockManager/lockManager";
import type {
  TokenFilter,
  TransactionHistoryEntry,
} from "@/types/transactionHistory";
import StorageUtil from "@/utilities/storageUtil";
import { isSuccessfulReceiptStatus } from "@/utilities/receiptStatusUtil";
import browser from "webextension-polyfill";
import {
  action,
  computed,
  makeAutoObservable,
  observable,
  runInAction,
} from "mobx";

type ReceiptStatus = boolean | string | number | bigint;

type QrlInstance = {
  getTransactionReceipt: (
    txHash: string,
  ) => Promise<
    | {
        status?: ReceiptStatus;
        blockNumber?: bigint | number | string;
        gasUsed?: bigint | number | string;
        effectiveGasPrice?: bigint | number | string;
      }
    | null
    | undefined
  >;
};

/** How often pending transactions are asked about. */
const POLLING_INTERVAL_MS = 10000;
/** How many originals with a pending replacement are settled per tick. */
const MAX_REPLACEMENTS_RECONCILED_PER_TICK = 10;

class TransactionHistoryStore {
  transactions: TransactionHistoryEntry[] = [];
  isLoading = false;
  filter: TokenFilter = "all";
  private pollingInterval: ReturnType<typeof setInterval> | null = null;
  // The account and the connection the poller was last started with. A
  // history reload without a connection (after every write) restarts the
  // poller with them when a pending entry appeared and it had stopped.
  private pollingAccount = "";
  private pollingInstance: QrlInstance | null = null;
  private isPollTickRunning = false;

  constructor() {
    makeAutoObservable<
      TransactionHistoryStore,
      "pollingAccount" | "pollingInstance" | "isPollTickRunning"
    >(this, {
      pollingAccount: false,
      pollingInstance: false,
      isPollTickRunning: false,
      transactions: observable,
      isLoading: observable,
      filter: observable,
      filteredTransactions: computed,
      pendingTransactions: computed,
      loadHistory: action.bound,
      addTransaction: action.bound,
      recordPendingTransaction: action.bound,
      notifyTransactionOutcome: action.bound,
      updateTransaction: action.bound,
      setFilter: action.bound,
      clearHistory: action.bound,
      startPolling: action.bound,
      stopPolling: action.bound,
    });
  }

  get filteredTransactions(): TransactionHistoryEntry[] {
    if (this.filter === "all") return this.transactions;
    if (this.filter === "native")
      return this.transactions.filter(
        (tx) => !tx.isQrc20Token && !tx.tokenContractAddress,
      );
    if (this.filter === "nft")
      return this.transactions.filter(
        (tx) => !tx.isQrc20Token && !!tx.tokenContractAddress,
      );
    return this.transactions.filter((tx) => tx.isQrc20Token);
  }

  get pendingTransactions(): TransactionHistoryEntry[] {
    return this.transactions.filter((tx) => tx.pendingStatus === "pending");
  }

  async loadHistory(accountAddress: string, qrlInstance?: QrlInstance) {
    this.isLoading = true;
    try {
      const history =
        await StorageUtil.getTransactionHistory(accountAddress);
      runInAction(() => {
        this.transactions = history;
      });
      if (qrlInstance) {
        this.pollingInstance = qrlInstance;
      }
      const instance = qrlInstance ?? this.pollingInstance;
      if (instance && history.some((tx) => tx.pendingStatus === "pending")) {
        // A caller that passes a connection (re)starts the poller. A reload
        // without one only starts it when it is not running for this
        // account, so the writes of a running tick do not reset its timer.
        const isRunningForAccount =
          this.pollingInterval !== null &&
          this.pollingAccount === accountAddress;
        if (qrlInstance || !isRunningForAccount) {
          this.startPolling(accountAddress, instance);
        }
      }
    } catch (error) {
      console.error("Failed to load transaction history:", error);
    } finally {
      runInAction(() => {
        this.isLoading = false;
      });
    }
  }

  async addTransaction(
    accountAddress: string,
    entry: TransactionHistoryEntry,
  ) {
    await StorageUtil.setTransactionHistoryEntry(accountAddress, entry);
    await this.loadHistory(accountAddress);
    if (entry.pendingStatus === "confirmed" || entry.pendingStatus === "failed") {
      this.notifyTransactionOutcome({
        status: entry.pendingStatus,
        amount: entry.amount,
        tokenSymbol: entry.tokenSymbol,
        txHash: entry.transactionHash,
      });
    }
  }

  /**
   * Asks the service worker to show the notification for a transaction that
   * was mined (it honours the user's notification setting). Every path that
   * learns an outcome sends it: an entry added already settled, the poller,
   * and a dApp transaction whose receipt arrives while its window is open.
   */
  notifyTransactionOutcome(outcome: {
    status: "confirmed" | "failed";
    amount: number;
    tokenSymbol: string;
    txHash: string;
  }) {
    browser.runtime
      .sendMessage({
        name: LOCK_MANAGER_MESSAGES.SEND_TX_NOTIFICATION,
        data: outcome,
      })
      .catch(() => {});
  }

  /**
   * Hands a pending dApp transaction to the service worker to store. The
   * message is sent before this returns, so the entry is written even when
   * the approval window closes before the worker answers. The returned
   * promise settles once it is stored.
   */
  recordPendingTransaction(
    accountAddress: string,
    entry: TransactionHistoryEntry,
  ): Promise<unknown> {
    return browser.runtime.sendMessage({
      name: LOCK_MANAGER_MESSAGES.RECORD_PENDING_TRANSACTION,
      data: { accountAddress, entry },
    });
  }

  async updateTransaction(
    accountAddress: string,
    transactionHash: string,
    updates: Partial<TransactionHistoryEntry>,
  ) {
    await StorageUtil.updateTransactionHistoryEntry(
      accountAddress,
      transactionHash,
      updates,
    );
    await this.loadHistory(accountAddress);
  }

  setFilter(filter: TokenFilter) {
    this.filter = filter;
  }

  async clearHistory(accountAddress: string) {
    await StorageUtil.clearTransactionHistory(accountAddress);
    runInAction(() => {
      this.transactions = [];
    });
  }

  startPolling(accountAddress: string, qrlInstance: QrlInstance) {
    this.stopPolling();
    this.pollingAccount = accountAddress;
    this.pollingInstance = qrlInstance;

    this.pollingInterval = setInterval(() => {
      void this.pollPendingTransactions(accountAddress, qrlInstance);
    }, POLLING_INTERVAL_MS);
  }

  /**
   * One tick of the poller: asks for the receipt of every pending entry,
   * then settles the entries that have a replacement (cancel / speed-up).
   * One tick runs at a time; the poller stops when nothing is pending.
   */
  private async pollPendingTransactions(
    accountAddress: string,
    qrlInstance: QrlInstance,
  ) {
    if (this.isPollTickRunning) return;
    const pending = this.pendingTransactions;
    if (pending.length === 0) {
      this.stopPolling();
      return;
    }

    this.isPollTickRunning = true;
    try {
      for (const tx of pending) {
        try {
          const receipt = await qrlInstance.getTransactionReceipt(
            tx.transactionHash,
          );
          if (receipt) {
            const isSuccess = isSuccessfulReceiptStatus(receipt.status);
            const newStatus = isSuccess ? "confirmed" : "failed";
            await this.updateTransaction(accountAddress, tx.transactionHash, {
              pendingStatus: newStatus,
              status: isSuccess,
              blockNumber: receipt.blockNumber?.toString() ?? "",
              gasUsed: receipt.gasUsed?.toString() ?? "",
              effectiveGasPrice: (receipt.effectiveGasPrice ?? 0).toString(),
            });
            this.notifyTransactionOutcome({
              status: newStatus,
              amount: tx.amount,
              tokenSymbol: tx.tokenSymbol,
              txHash: tx.transactionHash,
            });
          }
        } catch (error) {
          console.error(`Polling error for ${tx.transactionHash}:`, error);
        }
      }
      await this.reconcilePendingReplacements(accountAddress, qrlInstance);
    } finally {
      this.isPollTickRunning = false;
    }
  }

  /**
   * Settles cancelled and sped-up transactions from receipts, so that the
   * outcome is written whichever screen is open. An original whose
   * replacement was mined never gets a receipt of its own: without this it
   * would stay "pending" until the history screen is opened.
   * CIPH-QRLWEXT-7.
   *
   * Bounded: it runs inside the poller's tick (which stops when nothing is
   * pending), asks for receipts of pending originals only, and of at most
   * MAX_REPLACEMENTS_RECONCILED_PER_TICK of them.
   */
  private async reconcilePendingReplacements(
    accountAddress: string,
    qrlInstance: QrlInstance,
  ) {
    const transactions = [...this.transactions];
    if (!transactions.some((tx) => !!tx.replacementTransactionHash)) return;
    const awaitingOutcome = transactions.filter(isReplacementPending);
    const reconciled = new Set(
      awaitingOutcome.slice(0, MAX_REPLACEMENTS_RECONCILED_PER_TICK),
    );
    try {
      await reconcileReplacements(
        accountAddress,
        // The originals over the bound are left for a later tick.
        transactions.filter(
          (tx) => !isReplacementPending(tx) || reconciled.has(tx),
        ),
        {
          getTransactionReceipt: (transactionHash) =>
            qrlInstance.getTransactionReceipt(transactionHash),
          updateTransaction: (account, transactionHash, updates) =>
            this.updateTransaction(account, transactionHash, updates),
        },
      );
    } catch (error) {
      console.error("Replacement reconciliation failed:", error);
    }
  }

  stopPolling() {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
  }
}

export default TransactionHistoryStore;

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
  /** The account whose history `transactions` holds ("" before a load). */
  loadedAccount = "";
  filter: TokenFilter = "all";
  private pollingInterval: ReturnType<typeof setInterval> | null = null;
  // The account and the connection the poller was last started with. A
  // history reload without a connection (after every write) restarts the
  // poller with them when a pending entry appeared and it had stopped.
  private pollingAccount = "";
  private pollingInstance: QrlInstance | null = null;
  // The generation of the tick that is running, or null when none is. One
  // tick runs at a time within a generation; a tick of a generation that was
  // stopped does not hold up the ticks of the one started after it.
  private runningTickGeneration: number | null = null;
  // Changes whenever the poller is stopped or started: a tick that began
  // before the change writes nothing more and restarts nothing.
  private pollingGeneration = 0;
  // Where the next tick starts among the originals awaiting a replacement
  // outcome, so that those over the per-tick bound get their turn.
  private replacementCursor = 0;
  // The account a screen last asked for. The load of another account that
  // finishes late, and the reload after a write to another account, do not
  // replace its history or its poller.
  private requestedAccount = "";

  constructor() {
    makeAutoObservable<
      TransactionHistoryStore,
      | "pollingAccount"
      | "pollingInstance"
      | "runningTickGeneration"
      | "pollingGeneration"
      | "replacementCursor"
      | "requestedAccount"
    >(this, {
      pollingAccount: false,
      pollingInstance: false,
      runningTickGeneration: false,
      pollingGeneration: false,
      replacementCursor: false,
      requestedAccount: false,
      transactions: observable,
      isLoading: observable,
      loadedAccount: observable,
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

  /** Loads the history of the account the caller is showing. */
  async loadHistory(accountAddress: string, qrlInstance?: QrlInstance) {
    this.requestedAccount = accountAddress;
    await this.readHistory(accountAddress, qrlInstance);
  }

  /**
   * Reads an account's history from storage into the store, and starts the
   * poller when an entry is pending. Does nothing for an account other than
   * the requested one, also when that changed while storage was read.
   */
  private async readHistory(accountAddress: string, qrlInstance?: QrlInstance) {
    const isForRequestedAccount = () =>
      !this.requestedAccount || this.requestedAccount === accountAddress;
    if (!isForRequestedAccount()) return;
    runInAction(() => {
      this.isLoading = true;
    });
    try {
      const history =
        await StorageUtil.getTransactionHistory(accountAddress);
      // Another account was asked for meanwhile: its load has the store
      // (and `isLoading`) now.
      if (!isForRequestedAccount()) return;
      runInAction(() => {
        this.transactions = history;
        this.loadedAccount = accountAddress;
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
      if (isForRequestedAccount()) {
        runInAction(() => {
          this.isLoading = false;
        });
      }
    }
  }

  async addTransaction(
    accountAddress: string,
    entry: TransactionHistoryEntry,
  ) {
    await StorageUtil.setTransactionHistoryEntry(accountAddress, entry);
    await this.readHistory(accountAddress);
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
    await this.readHistory(accountAddress);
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

    const generation = this.pollingGeneration;
    this.pollingInterval = setInterval(() => {
      void this.pollPendingTransactions(
        accountAddress,
        qrlInstance,
        generation,
      );
    }, POLLING_INTERVAL_MS);
  }

  /**
   * One tick of the poller: asks for the receipt of every pending entry,
   * then settles the entries that have a replacement (cancel / speed-up).
   * One tick of a generation runs at a time; the poller stops when nothing
   * is pending.
   * A tick that is still running when the poller is stopped or started
   * again (`generation` is no longer the current one) ends without writing.
   */
  private async pollPendingTransactions(
    accountAddress: string,
    qrlInstance: QrlInstance,
    generation: number,
  ) {
    if (this.runningTickGeneration === generation) return;
    const pending = this.pendingTransactions;
    if (pending.length === 0) {
      // The connection is kept: a pending entry added later (a reload
      // without a connection) starts the poller again.
      this.clearPollingInterval();
      return;
    }

    const isStopped = () => generation !== this.pollingGeneration;
    this.runningTickGeneration = generation;
    try {
      for (const tx of pending) {
        try {
          const receipt = await qrlInstance.getTransactionReceipt(
            tx.transactionHash,
          );
          if (isStopped()) return;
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
      if (isStopped()) return;
      await this.reconcilePendingReplacements(
        accountAddress,
        qrlInstance,
        isStopped,
      );
    } finally {
      // Only its own mark: a newer generation's tick may be running by now.
      if (this.runningTickGeneration === generation) {
        this.runningTickGeneration = null;
      }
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
   * MAX_REPLACEMENTS_RECONCILED_PER_TICK of them. Each tick starts where
   * the one before ended, so every original is asked about in turn.
   */
  private async reconcilePendingReplacements(
    accountAddress: string,
    qrlInstance: QrlInstance,
    isStopped: () => boolean,
  ) {
    const transactions = [...this.transactions];
    if (!transactions.some((tx) => !!tx.replacementTransactionHash)) return;
    const awaitingOutcome = transactions.filter(isReplacementPending);
    const reconciled = new Set<TransactionHistoryEntry>();
    if (awaitingOutcome.length <= MAX_REPLACEMENTS_RECONCILED_PER_TICK) {
      awaitingOutcome.forEach((tx) => reconciled.add(tx));
      this.replacementCursor = 0;
    } else {
      const start = this.replacementCursor % awaitingOutcome.length;
      for (let i = 0; i < MAX_REPLACEMENTS_RECONCILED_PER_TICK; i++) {
        reconciled.add(awaitingOutcome[(start + i) % awaitingOutcome.length]);
      }
      this.replacementCursor =
        (start + MAX_REPLACEMENTS_RECONCILED_PER_TICK) %
        awaitingOutcome.length;
    }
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
          updateTransaction: async (account, transactionHash, updates) => {
            // Stopped while the receipt was asked for: nothing is written.
            if (isStopped()) return;
            await this.updateTransaction(account, transactionHash, updates);
          },
        },
      );
    } catch (error) {
      console.error("Replacement reconciliation failed:", error);
    }
  }

  /**
   * Stops the poller for its caller's scope (the account or the connection
   * changed, or the wallet closed). A tick still running writes nothing
   * more, and the reload after a write does not start the poller again:
   * only a load with a connection does.
   */
  stopPolling() {
    this.clearPollingInterval();
    this.pollingGeneration++;
    // A tick still running belongs to the generation that just ended.
    this.runningTickGeneration = null;
    this.pollingAccount = "";
    this.pollingInstance = null;
  }

  private clearPollingInterval() {
    if (this.pollingInterval) {
      clearInterval(this.pollingInterval);
      this.pollingInterval = null;
    }
  }
}

export default TransactionHistoryStore;

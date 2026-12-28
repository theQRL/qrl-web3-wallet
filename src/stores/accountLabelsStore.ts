import StorageUtil from "@/utilities/storageUtil";
import { action, makeAutoObservable, observable, runInAction } from "mobx";

type AccountLike = { accountAddress: string };

class AccountLabelsStore {
  labels: Record<string, string> = {};
  isLoading = false;

  constructor() {
    makeAutoObservable(this, {
      labels: observable,
      isLoading: observable,
      loadLabels: action.bound,
      syncLabels: action.bound,
      setLabel: action.bound,
      clearLabels: action.bound,
    });
  }

  async loadLabels() {
    this.isLoading = true;
    try {
      const labels = await StorageUtil.getAccountLabels();
      runInAction(() => {
        this.labels = labels;
      });
    } catch (error) {
      console.error("Failed to load account labels:", error);
    } finally {
      runInAction(() => {
        this.isLoading = false;
      });
    }
  }

  async syncLabels(
    accounts: AccountLike[],
    isLedgerAccountFn: (address: string) => boolean,
  ) {
    // Read, fill in and written under the lock of the labels record, so a
    // label saved by another wallet window in between is kept.
    // CIPH-QRLWEXT-28.
    const labels = await StorageUtil.updateAccountLabels((stored) => {
      const usedAccountNums = new Set<number>();
      const usedLedgerNums = new Set<number>();
      for (const label of Object.values(stored)) {
        const accountMatch = label.match(/^Account (\d+)$/);
        if (accountMatch) usedAccountNums.add(Number(accountMatch[1]));
        const ledgerMatch = label.match(/^Ledger (\d+)$/);
        if (ledgerMatch) usedLedgerNums.add(Number(ledgerMatch[1]));
      }

      const nextAvailable = (used: Set<number>) => {
        let n = 1;
        while (used.has(n)) n++;
        used.add(n);
        return n;
      };

      const labelled = { ...stored };
      let changed = false;
      for (const a of accounts) {
        if (!labelled[a.accountAddress]) {
          const isLedger = isLedgerAccountFn(a.accountAddress);
          const num = nextAvailable(
            isLedger ? usedLedgerNums : usedAccountNums,
          );
          labelled[a.accountAddress] = isLedger
            ? `Ledger ${num}`
            : `Account ${num}`;
          changed = true;
        }
      }
      return changed ? labelled : stored;
    });
    runInAction(() => {
      this.labels = labels;
    });
  }

  async setLabel(address: string, label: string) {
    const updated = await StorageUtil.updateAccountLabels((labels) => ({
      ...labels,
      [address]: label,
    }));
    runInAction(() => {
      this.labels = updated;
    });
  }

  getLabel(address: string): string {
    return this.labels[address] ?? "";
  }

  async clearLabels() {
    await StorageUtil.clearAccountLabels();
    runInAction(() => {
      this.labels = {};
    });
  }
}

export default AccountLabelsStore;

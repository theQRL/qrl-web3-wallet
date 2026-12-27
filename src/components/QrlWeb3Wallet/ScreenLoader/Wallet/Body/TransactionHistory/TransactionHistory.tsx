import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import { Tabs, TabsList, TabsTrigger } from "@/components/UI/tabs";
import {
  isReplacementPending,
  reconcileReplacements,
} from "@/functions/reconcileReplacements";
import { useStore } from "@/stores/store";
import type {
  TokenFilter,
  TransactionHistoryEntry,
} from "@/types/transactionHistory";
import { History, Loader } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useRef } from "react";
import { useTranslation } from "react-i18next";
import BackButton from "../../../Shared/BackButton/BackButton";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";
import TransactionHistoryItem from "./TransactionHistoryItem/TransactionHistoryItem";

const formatDateKey = (timestamp: number) => {
  const date = new Date(timestamp);
  return date.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
};

const groupByDate = (
  transactions: TransactionHistoryEntry[],
): [string, TransactionHistoryEntry[]][] => {
  const groups = new Map<string, TransactionHistoryEntry[]>();
  for (const tx of transactions) {
    const key = formatDateKey(tx.timestamp);
    const existing = groups.get(key);
    if (existing) {
      existing.push(tx);
    } else {
      groups.set(key, [tx]);
    }
  }
  return Array.from(groups.entries());
};

const TransactionHistory = observer(() => {
  const { t } = useTranslation();
  const { qrlStore, transactionHistoryStore } = useStore();
  const { activeAccount } = qrlStore;
  const { accountAddress } = activeAccount;
  const { filteredTransactions, isLoading, loadedAccount, filter } =
    transactionHistoryStore;

  const groupedTransactions = useMemo(
    () => groupByDate(filteredTransactions),
    [filteredTransactions],
  );

  useEffect(() => {
    if (accountAddress) {
      transactionHistoryStore.loadHistory(accountAddress, qrlStore.qrlInstance);
    }
    // The poller is not stopped on leaving this screen: it keeps settling
    // pending transactions while the wallet is open (see
    // PendingTransactionPoller) and stops itself when nothing is pending.
  }, [accountAddress]);

  // A cancelled or sped-up transaction gets its final status from the
  // receipt of whichever of the two transactions was mined.
  const hasReplacementPending = filteredTransactions.some(isReplacementPending);
  const isReconciling = useRef(false);
  const settledRecheckedFor = useRef("");
  useEffect(() => {
    // Not before the store holds this account's own history: on opening,
    // and after an account change, it is empty or the previous account's
    // until the load completes.
    if (!accountAddress || isLoading || loadedAccount !== accountAddress) {
      return;
    }
    const reconcile = async (recheckSettled: boolean) => {
      // One run at a time; the next tick picks up what this one left.
      if (isReconciling.current) return;
      isReconciling.current = true;
      try {
        await reconcileReplacements(
          accountAddress,
          [...transactionHistoryStore.transactions],
          {
            getTransactionReceipt: (transactionHash) =>
              qrlStore.getTransactionReceipt(transactionHash),
            updateTransaction: (account, transactionHash, updates) =>
              transactionHistoryStore.updateTransaction(
                account,
                transactionHash,
                updates,
              ),
          },
          { recheckSettled },
        );
      } catch (error) {
        console.error("Replacement reconciliation failed:", error);
      } finally {
        isReconciling.current = false;
      }
    };
    // Once per account on opening, entries an earlier version marked as
    // cancelled or replaced before sending the replacement are checked too.
    const recheckSettled = settledRecheckedFor.current !== accountAddress;
    if (recheckSettled) settledRecheckedFor.current = accountAddress;
    if (recheckSettled || hasReplacementPending) {
      void reconcile(recheckSettled);
    }
    // After this first run the store's pending-transaction poller repeats
    // the reconciliation, on this screen and on every other one.
  }, [accountAddress, hasReplacementPending, isLoading, loadedAccount]);

  return (
    <div className="w-full">
      <CircuitBackground />
      <div className="relative z-10 p-8">
        <BackButton />
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="h-5 w-5" />
              {t('txHistory.title')}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <Tabs
              value={filter}
              onValueChange={(value) =>
                transactionHistoryStore.setFilter(value as TokenFilter)
              }
            >
              <TabsList className="w-full">
                <TabsTrigger value="all" className="flex-1">
                  {t('txHistory.filterAll')}
                </TabsTrigger>
                <TabsTrigger value="native" className="flex-1">
                  {t('txHistory.filterNative')}
                </TabsTrigger>
                <TabsTrigger value="qrc20" className="flex-1">
                  {t('txHistory.filterQrc20')}
                </TabsTrigger>
                <TabsTrigger value="nft" className="flex-1">
                  {t('txHistory.filterNft')}
                </TabsTrigger>
              </TabsList>
            </Tabs>

            {isLoading && (
              <div className="flex items-center justify-center py-8">
                <Loader className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            )}

            {!isLoading && filteredTransactions.length === 0 && (
              <div className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
                <History className="h-12 w-12" />
                <p className="text-sm">{t('txHistory.empty')}</p>
              </div>
            )}

            {!isLoading && groupedTransactions.length > 0 && (
              <div className="flex flex-col gap-3">
                {groupedTransactions.map(([dateLabel, transactions]) => (
                  <div key={dateLabel} className="flex flex-col gap-2">
                    <p className="text-xs font-medium text-muted-foreground">
                      {dateLabel}
                    </p>
                    {transactions.map((tx) => (
                      <TransactionHistoryItem
                        key={tx.id}
                        transaction={tx}
                      />
                    ))}
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
});

export default TransactionHistory;

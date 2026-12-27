import { useStore } from "@/stores/store";
import { observer } from "mobx-react-lite";
import { useEffect } from "react";

/**
 * Keeps the outcome of pending transactions settling while the wallet is
 * open, whichever screen is shown: it loads the active account's history
 * with the connection, which starts the store's poller when an entry is
 * pending. The poller also settles cancelled and sped-up transactions and
 * stops itself when nothing is pending. CIPH-QRLWEXT-7.
 *
 * Renders nothing.
 */
const PendingTransactionPoller = observer(() => {
  const { qrlStore, transactionHistoryStore } = useStore();
  const { qrlInstance, activeAccount, qrlConnection } = qrlStore;
  const { accountAddress } = activeAccount;
  const { isConnected } = qrlConnection;

  useEffect(() => {
    if (!accountAddress || !qrlInstance || !isConnected) return;
    void transactionHistoryStore.loadHistory(accountAddress, qrlInstance);
    return () => {
      transactionHistoryStore.stopPolling();
    };
  }, [accountAddress, qrlInstance, isConnected, transactionHistoryStore]);

  return null;
});

export default PendingTransactionPoller;

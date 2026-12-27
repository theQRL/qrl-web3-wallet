import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { isSuccessfulReceiptStatus } from "@/utilities/receiptStatusUtil";

/**
 * A cancel or speed-up does not decide what happened to a transaction: the
 * chain does. Two transactions share the nonce, the original and its
 * replacement, and the one that gets a receipt is the one that happened.
 *
 * Until then the original stays "pending" and names its replacement in
 * `replacementTransactionHash`: that pair of fields is the "replacement
 * pending" state. Its final status is written here, from a receipt, and
 * nowhere else.
 */

type ReceiptStatus = boolean | string | number | bigint;

export type ReplacementReceipt = {
  status?: ReceiptStatus;
  blockNumber?: bigint | number | string;
  gasUsed?: bigint | number | string;
  effectiveGasPrice?: bigint | number | string;
};

export type ReplacementReconcilerDependencies = {
  getTransactionReceipt: (
    transactionHash: string,
  ) => Promise<ReplacementReceipt | null | undefined>;
  updateTransaction: (
    accountAddress: string,
    transactionHash: string,
    updates: Partial<TransactionHistoryEntry>,
  ) => Promise<unknown>;
};

/** How many entries with a settled status are looked at again per run. */
const MAX_SETTLED_ENTRIES_RECHECKED = 20;

/** The original of a replacement whose outcome no receipt has decided yet. */
export const isReplacementPending = (
  transaction: Pick<
    TransactionHistoryEntry,
    "pendingStatus" | "replacementTransactionHash"
  >,
): boolean =>
  transaction.pendingStatus === "pending" &&
  !!transaction.replacementTransactionHash;

/**
 * What to show for a pending entry: "failed" when its replacement was not
 * accepted for broadcast (the original is still pending and may be mined).
 */
export const getReplacementState = (
  transaction: Pick<
    TransactionHistoryEntry,
    "pendingStatus" | "replacementTransactionHash" | "errorMessage"
  >,
): "none" | "pending" | "failed" => {
  if (!isReplacementPending(transaction)) return "none";
  return transaction.errorMessage ? "failed" : "pending";
};

const receiptFields = (
  receipt: ReplacementReceipt,
): Partial<TransactionHistoryEntry> => {
  const isSuccess = isSuccessfulReceiptStatus(receipt.status);
  return {
    pendingStatus: isSuccess ? "confirmed" : "failed",
    status: isSuccess,
    blockNumber: receipt.blockNumber?.toString() ?? "",
    gasUsed: receipt.gasUsed?.toString() ?? "",
    effectiveGasPrice: (receipt.effectiveGasPrice ?? 0).toString(),
  };
};

/**
 * Settles the entries that have a replacement, from receipts.
 *
 * - The original has a receipt: it was mined. It becomes confirmed or
 *   failed, and its replacement's entry, if any, becomes "dropped".
 * - The replacement has a receipt: the original can no longer be mined. It
 *   becomes "cancelled" or "replaced", and the replacement's entry gets
 *   the receipt.
 * - Neither has one: nothing changes.
 *
 * With `recheckSettled`, entries already marked "cancelled" or "replaced"
 * are checked too, and corrected when the original was mined after all:
 * earlier versions wrote those statuses before the replacement was sent.
 *
 * @returns the number of entries that were updated.
 */
export const reconcileReplacements = async (
  accountAddress: string,
  transactions: TransactionHistoryEntry[],
  dependencies: ReplacementReconcilerDependencies,
  options?: { recheckSettled?: boolean },
): Promise<number> => {
  const { getTransactionReceipt, updateTransaction } = dependencies;
  const byHash = new Map(transactions.map((tx) => [tx.transactionHash, tx]));
  let updated = 0;
  let settledRechecked = 0;

  const update = async (
    transactionHash: string,
    updates: Partial<TransactionHistoryEntry>,
  ) => {
    await updateTransaction(accountAddress, transactionHash, updates);
    updated++;
  };

  for (const original of transactions) {
    const replacementHash = original.replacementTransactionHash;
    if (!replacementHash) continue;
    const replacementEntry = byHash.get(replacementHash);

    try {
      if (original.pendingStatus === "pending") {
        const originalReceipt = await getTransactionReceipt(
          original.transactionHash,
        );
        if (originalReceipt) {
          // The original was mined: the replacement lost.
          await update(original.transactionHash, {
            ...receiptFields(originalReceipt),
            errorMessage: undefined,
          });
          if (replacementEntry?.pendingStatus === "pending") {
            await update(replacementHash, { pendingStatus: "dropped" });
          }
          continue;
        }
        const replacementReceipt =
          await getTransactionReceipt(replacementHash);
        if (replacementReceipt) {
          // The replacement was mined: it used the nonce.
          await update(original.transactionHash, {
            pendingStatus:
              original.replacedByAction === "cancel"
                ? "cancelled"
                : "replaced",
            errorMessage: undefined,
          });
          if (replacementEntry?.pendingStatus === "pending") {
            await update(replacementHash, receiptFields(replacementReceipt));
          }
        }
        continue;
      }

      if (
        original.pendingStatus === "cancelled" ||
        original.pendingStatus === "replaced"
      ) {
        if (
          !options?.recheckSettled ||
          settledRechecked >= MAX_SETTLED_ENTRIES_RECHECKED
        ) {
          continue;
        }
        settledRechecked++;
        const originalReceipt = await getTransactionReceipt(
          original.transactionHash,
        );
        if (originalReceipt) {
          await update(original.transactionHash, receiptFields(originalReceipt));
          if (replacementEntry?.pendingStatus === "pending") {
            await update(replacementHash, { pendingStatus: "dropped" });
          }
        }
        continue;
      }

      // The original was mined (its entry has the block): a replacement
      // still shown as pending will never be.
      if (
        (original.pendingStatus === "confirmed" ||
          original.pendingStatus === "failed") &&
        !!original.blockNumber &&
        replacementEntry?.pendingStatus === "pending"
      ) {
        await update(replacementHash, { pendingStatus: "dropped" });
      }
    } catch (error) {
      console.error(
        `Replacement reconciliation error for ${original.transactionHash}:`,
        error,
      );
    }
  }

  return updated;
};

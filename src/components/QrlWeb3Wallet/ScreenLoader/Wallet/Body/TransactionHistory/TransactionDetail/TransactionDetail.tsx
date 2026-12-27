import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import { Separator } from "@/components/UI/Separator";
import {
  QRL_BLOCK_EXPLORER_URL,
  type BlockchainDataType,
} from "@/configuration/qrlBlockchainConfig";
import { formatFiatCompact } from "@/functions/formatFiat";
import { getOptimalGasFee } from "@/functions/getOptimalGasFee";
import { getReplacementState } from "@/functions/reconcileReplacements";
import {
  type FeeQuote,
  getMaxFee,
  isFeeAboveBound,
  planckToQuantaText,
} from "@/functions/transactionFeeGuard";
import { isSameChainId } from "@/stores/qrlStore";
import { useStore } from "@/stores/store";
import type {
  PendingStatus,
  TransactionHistoryEntry,
} from "@/types/transactionHistory";
import StorageUtil from "@/utilities/storageUtil";
import { isSuccessfulReceiptStatus } from "@/utilities/receiptStatusUtil";
import {
  Ban,
  Check,
  Copy,
  ExternalLink,
  FileText,
  Loader,
  Zap,
} from "lucide-react";
import { observer } from "mobx-react-lite";
import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import browser from "webextension-polyfill";
import BackButton from "../../../../Shared/BackButton/BackButton";
import CircuitBackground from "../../../../Shared/CircuitBackground/CircuitBackground";
import ReplacementConfirmationDialog from "./ReplacementConfirmationDialog";

const CopyableField = ({
  label,
  value,
}: {
  label: string;
  value: string;
}) => {
  const [copied, setCopied] = useState(false);

  const onCopy = () => {
    navigator.clipboard.writeText(value);
    setCopied(true);
    setTimeout(() => setCopied(false), 1000);
  };

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <div className="flex items-start gap-2">
        <span className="break-all text-sm font-medium text-secondary">
          {value}
        </span>
        <button
          onClick={onCopy}
          className="shrink-0 text-muted-foreground hover:text-foreground"
          aria-label={`Copy ${label}`}
        >
          {copied ? (
            <Check className="h-4 w-4 text-green-500" />
          ) : (
            <Copy className="h-4 w-4" />
          )}
        </button>
      </div>
    </div>
  );
};

function getDisplayStatus(
  pendingStatus?: PendingStatus,
  status?: boolean,
): PendingStatus {
  if (pendingStatus) return pendingStatus;
  return status ? "confirmed" : "failed";
}

const STATUS_BADGE_CONFIG: Record<string, { className: string; labelKey: string }> = {
  pending: { className: "bg-amber-500/10 text-amber-500", labelKey: "txDetail.statusPending" },
  confirmed: { className: "bg-green-500/10 text-green-500", labelKey: "txDetail.statusConfirmed" },
  failed: { className: "bg-red-500/10 text-red-500", labelKey: "txDetail.statusFailed" },
  replaced: { className: "bg-muted text-muted-foreground", labelKey: "txDetail.statusReplaced" },
  cancelled: { className: "bg-muted text-muted-foreground", labelKey: "txDetail.statusCancelled" },
  dropped: { className: "bg-muted text-muted-foreground", labelKey: "txDetail.statusDropped" },
};

const DEFAULT_BADGE_CONFIG = { className: "bg-muted text-muted-foreground", labelKey: "txDetail.statusUnknown" };

/**
 * The base of an explorer's transaction pages (no trailing slash), or "" for
 * a URL the wallet does not open: anything but https:, or with credentials.
 */
const explorerBaseUrl = (explorerUrl: unknown): string => {
  if (typeof explorerUrl !== "string") return "";
  try {
    const explorer = new URL(explorerUrl);
    if (explorer.protocol !== "https:" || explorer.username || explorer.password) {
      return "";
    }
    return `${explorer.origin}${explorer.pathname.replace(/\/+$/, "")}`;
  } catch {
    return "";
  }
};

const toBigInt = (value: unknown): bigint => {
  try {
    if (typeof value === "bigint") return value;
    if (typeof value === "number") return BigInt(value);
    return BigInt(typeof value === "string" && value !== "" ? value : "0");
  } catch {
    return 0n;
  }
};

/**
 * Where to look the transaction up, or "" for no link. A transaction of a
 * chain the user added is looked up on that chain's own explorer, and has
 * no link when the chain names none: the built-in explorer knows nothing
 * of it. No link either for an entry of another chain than the active one.
 */
export const getExplorerTxUrl = (
  blockchain: Partial<BlockchainDataType> | undefined,
  transaction: Pick<TransactionHistoryEntry, "transactionHash" | "chainId">,
): string => {
  if (!blockchain || !transaction.transactionHash) return "";
  if (
    transaction.chainId &&
    !isSameChainId(transaction.chainId, blockchain.chainId)
  ) {
    return "";
  }
  if (!blockchain.isCustomChain) {
    // A built-in chain: the explorer its chain record names, and the
    // configured one when the record names none the wallet would open.
    const base =
      explorerBaseUrl(blockchain.defaultBlockExplorerUrl) ||
      explorerBaseUrl(QRL_BLOCK_EXPLORER_URL);
    return `${base}/tx/${transaction.transactionHash.replace(/^0x/, "")}`;
  }
  const base = explorerBaseUrl(blockchain.defaultBlockExplorerUrl);
  return base
    ? `${base}/tx/${encodeURIComponent(transaction.transactionHash)}`
    : "";
};

const TransactionDetail = observer(() => {
  const { t } = useTranslation();
  const { qrlStore, lockStore, transactionHistoryStore, priceStore, settingsStore } = useStore();
  const location = useLocation();
  const navigate = useNavigate();
  const transaction = location.state
    ?.transaction as TransactionHistoryEntry | undefined;
  const initialAction = location.state?.action as
    | "speed-up"
    | "cancel"
    | undefined;

  const [speedUpDialogOpen, setSpeedUpDialogOpen] = useState(false);
  const [cancelDialogOpen, setCancelDialogOpen] = useState(false);
  const [isProcessing, setIsProcessing] = useState(false);
  // The fee values the open dialog displays. The replacement is signed
  // with exactly these.
  const [replacementQuote, setReplacementQuote] = useState<
    { action: "speed-up" | "cancel"; quote: FeeQuote } | undefined
  >();
  // The estimate for the open dialog failed: the dialog says so and offers
  // to ask again, instead of showing "Estimating..." for good.
  const [isReplacementEstimateFailed, setIsReplacementEstimateFailed] =
    useState(false);
  // Only the answer to the latest request is used.
  const replacementEstimateRequest = useRef(0);
  const [actionError, setActionError] = useState("");

  // Open dialog automatically if navigated with an action
  useEffect(() => {
    if (initialAction === "speed-up") setSpeedUpDialogOpen(true);
    else if (initialAction === "cancel") setCancelDialogOpen(true);
  }, [initialAction]);

  const estimateReplacementGas = useCallback(
    async (tx: TransactionHistoryEntry, isCancelAction: boolean) => {
      const action = isCancelAction ? "cancel" : "speed-up";
      const request = ++replacementEstimateRequest.current;
      setReplacementQuote(undefined);
      setIsReplacementEstimateFailed(false);
      try {
        // The same function the signer takes its fee values from.
        const quote = await qrlStore.getReplacementFeeQuote(tx, action, {
          tier: "aggressive",
        });
        if (request !== replacementEstimateRequest.current) return;
        setReplacementQuote({ action, quote });
      } catch {
        if (request !== replacementEstimateRequest.current) return;
        setReplacementQuote(undefined);
        setIsReplacementEstimateFailed(true);
      }
    },
    [qrlStore],
  );

  useEffect(() => {
    if (speedUpDialogOpen && transaction) {
      estimateReplacementGas(transaction, false);
    } else if (cancelDialogOpen && transaction) {
      estimateReplacementGas(transaction, true);
    }
  }, [
    speedUpDialogOpen,
    cancelDialogOpen,
    transaction,
    estimateReplacementGas,
  ]);

  const handleReplacement = async (action: "speed-up" | "cancel") => {
    if (!transaction) return;
    setIsProcessing(true);
    setActionError("");

    try {
      // Determine signing method
      const isLedger = await StorageUtil.isLedgerAccount(transaction.from);
      if (isLedger) {
        setActionError(t("txDetail.ledgerReplacementUnsupported"));
        setIsProcessing(false);
        return;
      }

      const seed = await lockStore.getAccountSeed(transaction.from);
      if (!seed) {
        setActionError(t("txDetail.keysUnavailable"));
        setIsProcessing(false);
        return;
      }

      // What is signed is what the dialog displays.
      if (!replacementQuote || replacementQuote.action !== action) {
        setActionError(t("txDetail.feeNotEstimated"));
        setIsProcessing(false);
        return;
      }
      const feeQuote = replacementQuote.quote;

      const result = await qrlStore.signAndSendReplacementTransaction(
        transaction,
        action,
        seed,
        { tier: "aggressive" },
        // Confirming the dialog confirms the figure it shows, and no more.
        { feeQuote, confirmedMaxFee: getMaxFee(feeQuote) },
      );

      if (result.error) {
        setActionError(result.error);
        setIsProcessing(false);
        return;
      }

      if (!result.rawTransaction || !result.transactionHash) {
        setActionError(t("txDetail.noTransactionProduced"));
        setIsProcessing(false);
        return;
      }

      // The original stays pending, now with its replacement named:
      // "replacement pending". Which of the two happened is decided by the
      // receipt for that nonce, never here.
      await transactionHistoryStore.updateTransaction(
        transaction.from,
        transaction.transactionHash,
        {
          replacementTransactionHash: result.transactionHash,
          replacedByAction: action,
          errorMessage: undefined,
        },
      );

      // For Speed Up: add the replacement TX to history as pending
      // For Cancel: don't add the self-send to history (it's just a technical detail)
      if (action === "speed-up") {
        const replacementEntry: TransactionHistoryEntry = {
          id: result.transactionHash,
          from: transaction.from,
          to: transaction.to,
          amount: transaction.amount,
          tokenSymbol: transaction.tokenSymbol,
          tokenName: transaction.tokenName,
          isQrc20Token: transaction.isQrc20Token,
          tokenContractAddress: transaction.tokenContractAddress,
          tokenDecimals: transaction.tokenDecimals,
          transactionHash: result.transactionHash,
          blockNumber: "",
          gasUsed: "",
          effectiveGasPrice: "",
          status: false,
          timestamp: Date.now(),
          // The chain the replacement was signed for: the original's.
          chainId: result.chainId ?? transaction.chainId,
          pendingStatus: "pending",
          nonce: transaction.nonce,
          // What the replacement was signed with, so that replacing it in
          // turn sends the same call: a token transfer keeps its call data,
          // a native one its exact value, and the fees bump from these.
          value: transaction.value,
          data: transaction.data,
          gasLimit: result.gasLimit ?? transaction.gasLimit,
          maxFeePerGas: result.maxFeePerGas,
          maxPriorityFeePerGas: result.maxPriorityFeePerGas,
        };

        await transactionHistoryStore.addTransaction(
          transaction.from,
          replacementEntry,
        );
      }

      // Send the replacement TX in the background (don't block navigation)
      const replacementHash = result.transactionHash;
      qrlStore.sendRawTransaction(result.rawTransaction).then(
        async (receipt) => {
          if (!receipt) return;
          // A receipt for the replacement: it used the nonce, so the
          // original can no longer be mined.
          await transactionHistoryStore.updateTransaction(
            transaction.from,
            transaction.transactionHash,
            {
              pendingStatus: action === "speed-up" ? "replaced" : "cancelled",
              errorMessage: undefined,
            },
          );
          if (action === "speed-up") {
            const isSuccess = isSuccessfulReceiptStatus(receipt.status);
            await transactionHistoryStore.updateTransaction(
              transaction.from,
              replacementHash,
              {
                pendingStatus: isSuccess ? "confirmed" : "failed",
                status: isSuccess,
                blockNumber: receipt.blockNumber?.toString() ?? "",
                gasUsed: receipt.gasUsed?.toString() ?? "",
                effectiveGasPrice: (receipt.effectiveGasPrice ?? 0).toString(),
              },
            );
          }
        },
        async (err: unknown) => {
          console.error("[handleReplacement] sendRawTransaction error:", err);
          const errorMessage = err instanceof Error ? err.message : String(err);
          // The replacement was not accepted. The original is still
          // pending and may yet be mined: it keeps that status, and the
          // failure is recorded on it for the user to see.
          await transactionHistoryStore.updateTransaction(
            transaction.from,
            transaction.transactionHash,
            { errorMessage },
          );
          if (action === "speed-up") {
            await transactionHistoryStore.updateTransaction(
              transaction.from,
              replacementHash,
              { pendingStatus: "failed", status: false, errorMessage },
            );
          }
        },
      );

      // Navigate back to history immediately
      navigate(-1);
    } catch (error) {
      setActionError(
        t(
          action === "speed-up"
            ? "txDetail.speedUpFailed"
            : "txDetail.cancelFailed",
          { error: String(error) },
        ),
      );
      setIsProcessing(false);
    }
  };

  if (!transaction) {
    return (
      <div className="w-full">
        <CircuitBackground />
        <div className="relative z-10 p-8">
          <BackButton />
          <Card className="w-full">
            <CardContent className="flex flex-col items-center gap-2 py-8 text-muted-foreground">
              <FileText className="h-12 w-12" />
              <p className="text-sm">{t('txDetail.notFound')}</p>
            </CardContent>
          </Card>
        </div>
      </div>
    );
  }

  const {
    amount,
    tokenSymbol,
    status,
    pendingStatus,
    from,
    to,
    transactionHash,
    blockNumber,
    gasUsed,
    effectiveGasPrice,
    timestamp,
    errorMessage,
    replacementTransactionHash,
    replacedByAction,
  } = transaction;

  const displayStatus = getDisplayStatus(pendingStatus, status);
  const badgeConfig = STATUS_BADGE_CONFIG[displayStatus] ?? DEFAULT_BADGE_CONFIG;
  const isPending = displayStatus === "pending";
  // "pending": a replacement was sent and no receipt has decided yet.
  // "failed": the replacement was not accepted; the original is pending.
  const replacementState = getReplacementState(transaction);
  const { blockchain } = qrlStore.qrlConnection;
  // A replacement is signed for the entry's chain only.
  const isOnActiveChain =
    !transaction.chainId ||
    isSameChainId(transaction.chainId, blockchain?.chainId);
  const canReplace =
    isPending &&
    transaction.nonce !== undefined &&
    replacementState !== "pending" &&
    isOnActiveChain;
  const badgeLabelKey =
    replacementState === "pending"
      ? "txDetail.statusReplacementPending"
      : replacementState === "failed"
        ? "txDetail.statusReplacementFailed"
        : badgeConfig.labelKey;

  // Integer arithmetic: a product of two doubles loses digits.
  const totalGasFeeQrl = planckToQuantaText(
    toBigInt(gasUsed) * toBigInt(effectiveGasPrice),
  );
  const gasPriceQrl = planckToQuantaText(toBigInt(effectiveGasPrice));
  const totalCost = amount + Number(totalGasFeeQrl);

  const { showBalanceAndPrice, currency } = settingsStore;
  const qrlPrice = priceStore.getPrice(currency);
  const showFiat = showBalanceAndPrice && qrlPrice > 0 && !transaction.isQrc20Token;
  const fiatAmount = showFiat ? formatFiatCompact(amount, qrlPrice, currency) : "";
  const fiatGasFee = showFiat ? formatFiatCompact(totalGasFeeQrl, qrlPrice, currency) : "";
  const fiatTotalCost = showFiat ? formatFiatCompact(totalCost, qrlPrice, currency) : "";

  const formattedDate = new Date(timestamp).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

  const explorerTxUrl = getExplorerTxUrl(blockchain, transaction);

  const dialogAction = speedUpDialogOpen ? "speed-up" : "cancel";
  const dialogQuote =
    replacementQuote?.action === dialogAction
      ? replacementQuote.quote
      : undefined;
  // The most the replacement's signature lets it spend on fees.
  const estimatedNewGasFee = dialogQuote
    ? planckToQuantaText(getMaxFee(dialogQuote))
    : "";
  const isHighReplacementFee = !!dialogQuote && isFeeAboveBound(dialogQuote);

  const openInExplorer = () => {
    if (explorerTxUrl) {
      browser.tabs.create({ url: explorerTxUrl });
    }
  };

  return (
    <div className="w-full">
      <CircuitBackground />
      <div className="relative z-10 p-8">
        <BackButton />
        <Card className="w-full">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <FileText className="h-5 w-5" />
              {t('txDetail.title')}
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="flex items-center gap-2">
              <div
                className={`inline-flex w-fit items-center rounded-full px-3 py-1 text-sm font-medium ${badgeConfig.className}`}
              >
                {isPending && (
                  <Loader className="mr-1 h-3 w-3 animate-spin" />
                )}
                {t(badgeLabelKey)}
              </div>
            </div>

            {/* Speed Up / Cancel buttons for pending TXs */}
            {canReplace && (
              <>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    className="flex-1 border-amber-500/50 text-amber-500 hover:bg-amber-500/10"
                    onClick={() => setSpeedUpDialogOpen(true)}
                  >
                    <Zap className="mr-2 h-4 w-4" />
                    {t('txDetail.speedUp')}
                  </Button>
                  <Button
                    variant="outline"
                    className="flex-1 border-red-500/50 text-red-500 hover:bg-red-500/10"
                    onClick={() => setCancelDialogOpen(true)}
                  >
                    <Ban className="mr-2 h-4 w-4" />
                    {t('txDetail.cancel')}
                  </Button>
                </div>
                <Separator />
              </>
            )}

            {/* Replacement info for replaced/cancelled TXs */}
            {(displayStatus === "replaced" ||
              displayStatus === "cancelled" ||
              replacementState !== "none") &&
              replacementTransactionHash && (
                <>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {replacementState !== "none"
                        ? t(
                            replacedByAction === "speed-up"
                              ? "txDetail.speedUpSentAs"
                              : "txDetail.cancelSentAs",
                          )
                        : replacedByAction === "speed-up"
                          ? t('txDetail.replacedBy')
                          : t('txDetail.cancelledBy')}
                    </span>
                    <span className="break-all text-sm font-medium text-secondary">
                      {replacementTransactionHash}
                    </span>
                  </div>
                  <Separator />
                </>
              )}

            {/* The error of a replacement that was not accepted says nothing
                about the transaction once a receipt has settled it. */}
            {errorMessage && !(replacementTransactionHash && !isPending) && (
              <>
                <div className="rounded-md border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">
                  <div className="mb-1 font-medium">
                    {replacementState === "failed"
                      ? t(
                          replacedByAction === "speed-up"
                            ? "txDetail.speedUpNotAccepted"
                            : "txDetail.cancelNotAccepted",
                        )
                      : t("txDetail.broadcastError")}
                  </div>
                  <div className="break-words">{errorMessage}</div>
                </div>
                <Separator />
              </>
            )}

            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{t('txDetail.amount')}</span>
              <span className="text-lg font-bold">
                {amount} {tokenSymbol}
              </span>
              <span className="text-xs text-muted-foreground">
                {fiatAmount || "—"}
              </span>
            </div>

            <Separator />

            <CopyableField label={t('txDetail.from')} value={from} />
            <CopyableField label={t('txDetail.to')} value={to} />

            <Separator />

            <CopyableField
              label={t('txDetail.transactionHash')}
              value={transactionHash}
            />

            <Separator />

            {!isPending && (
              <>
                <div className="grid grid-cols-2 gap-4">
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t('txDetail.blockNumber')}
                    </span>
                    <span className="text-sm font-medium">{blockNumber}</span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t('txDetail.gasUsed')}
                    </span>
                    <span className="text-sm font-medium">
                      {Number(gasUsed).toLocaleString()}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t('txDetail.gasPrice')}
                    </span>
                    <span className="text-sm font-medium">
                      {getOptimalGasFee(gasPriceQrl)}
                    </span>
                  </div>
                  <div className="flex flex-col gap-1">
                    <span className="text-xs text-muted-foreground">
                      {t('txDetail.totalGasFee')}
                    </span>
                    <span className="text-sm font-medium">
                      {getOptimalGasFee(totalGasFeeQrl)}
                    </span>
                    {fiatGasFee && (
                      <span className="text-[10px] text-muted-foreground">
                        {fiatGasFee}
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex flex-col gap-1">
                  <span className="text-xs text-muted-foreground">
                    {t('txDetail.totalCost')}
                  </span>
                  <span className="text-sm font-bold">
                    {getOptimalGasFee(totalCost.toString())}
                  </span>
                  {fiatTotalCost && (
                    <span className="text-xs text-muted-foreground">
                      {fiatTotalCost}
                    </span>
                  )}
                </div>

                <Separator />
              </>
            )}

            {isPending && (
              <div className="flex items-center gap-2 text-sm text-amber-500">
                <Loader className="h-4 w-4 animate-spin" />
                {t('txDetail.waiting')}
              </div>
            )}

            <div className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">
                {t('txDetail.dateTime')}
              </span>
              <span className="text-sm font-medium">{formattedDate}</span>
            </div>

            {explorerTxUrl && !isPending && (
              <>
                <Separator />
                <Button
                  variant="outline"
                  className="w-full"
                  onClick={openInExplorer}
                >
                  <ExternalLink className="mr-2 h-4 w-4" />
                  {t('txDetail.viewExplorer')}
                </Button>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Confirmation dialogs */}
      <ReplacementConfirmationDialog
        open={speedUpDialogOpen}
        onOpenChange={setSpeedUpDialogOpen}
        action="speed-up"
        originalTransaction={transaction}
        estimatedNewGasFee={estimatedNewGasFee}
        isEstimateFailed={isReplacementEstimateFailed}
        onRetryEstimate={() => estimateReplacementGas(transaction, false)}
        isHighFee={isHighReplacementFee}
        isProcessing={isProcessing}
        error={actionError}
        onConfirm={() => handleReplacement("speed-up")}
      />
      <ReplacementConfirmationDialog
        open={cancelDialogOpen}
        onOpenChange={setCancelDialogOpen}
        action="cancel"
        originalTransaction={transaction}
        estimatedNewGasFee={estimatedNewGasFee}
        isEstimateFailed={isReplacementEstimateFailed}
        onRetryEstimate={() => estimateReplacementGas(transaction, true)}
        isHighFee={isHighReplacementFee}
        isProcessing={isProcessing}
        error={actionError}
        onConfirm={() => handleReplacement("cancel")}
      />
    </div>
  );
});

export default TransactionDetail;

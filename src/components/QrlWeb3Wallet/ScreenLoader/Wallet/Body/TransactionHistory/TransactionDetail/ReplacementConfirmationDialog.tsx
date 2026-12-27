import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/UI/AlertDialog";
import { Button } from "@/components/UI/Button";
import { getOptimalGasFee } from "@/functions/getOptimalGasFee";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { utils } from "@theqrl/web3";
import { Loader } from "lucide-react";
import { useTranslation } from "react-i18next";

type ReplacementConfirmationDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: "speed-up" | "cancel";
  originalTransaction: TransactionHistoryEntry;
  /** The most the replacement may spend on fees, in QRL: what is signed. */
  estimatedNewGasFee: string;
  /** The estimate failed: there is no fee to display, and none to sign. */
  isEstimateFailed?: boolean;
  /** Asks for the estimate again after it failed. */
  onRetryEstimate?: () => void;
  /** The fee is above the wallet's bound: confirming it is explicit. */
  isHighFee?: boolean;
  isProcessing: boolean;
  error: string;
  onConfirm: () => void;
};

const ReplacementConfirmationDialog = ({
  open,
  onOpenChange,
  action,
  originalTransaction,
  estimatedNewGasFee,
  isEstimateFailed,
  onRetryEstimate,
  isHighFee,
  isProcessing,
  error,
  onConfirm,
}: ReplacementConfirmationDialogProps) => {
  const { t } = useTranslation();
  const isSpeedUp = action === "speed-up";
  const title = isSpeedUp ? t('txDetail.speedUpTitle') : t('txDetail.cancelTitle');
  const description = isSpeedUp
    ? t('txDetail.speedUpDescription')
    : t('txDetail.cancelDescription');

  const originalGasCost =
    originalTransaction.gasUsed && originalTransaction.effectiveGasPrice
      ? utils.fromPlanck(
          Number(originalTransaction.gasUsed) *
            Number(originalTransaction.effectiveGasPrice),
          "quanta",
        )
      : "";

  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent className="w-80 rounded-md">
        <AlertDialogHeader className="text-left">
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <div className="flex flex-col gap-2 px-1">
          {originalGasCost && (
            <div className="flex justify-between text-sm">
              <span className="text-muted-foreground">{t('txDetail.originalGasFee')}</span>
              <span>{getOptimalGasFee(originalGasCost)}</span>
            </div>
          )}
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">
              {t('txDetail.newEstimatedGasFee')}
            </span>
            <span className="font-medium text-amber-500">
              {estimatedNewGasFee
                ? getOptimalGasFee(estimatedNewGasFee)
                : isEstimateFailed
                  ? "—"
                  : t('txDetail.estimating')}
            </span>
          </div>
        </div>

        {isEstimateFailed && !estimatedNewGasFee && (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 px-1 text-xs text-red-500"
          >
            <span>{t('txDetail.feeEstimateFailed')}</span>
            {onRetryEstimate && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={isProcessing}
                onClick={onRetryEstimate}
              >
                {t('txDetail.retryFeeEstimate')}
              </Button>
            )}
          </div>
        )}

        {isHighFee && (
          <p role="alert" className="px-1 text-xs font-medium text-red-500">
            {t('txDetail.highFeeWarning')}
          </p>
        )}

        {error && (
          <p className="px-1 text-xs text-red-500">{error}</p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel disabled={isProcessing}>
            {t('txDetail.goBack')}
          </AlertDialogCancel>
          {/* Nothing is signed before the fee to be signed is on screen. */}
          <Button
            onClick={onConfirm}
            disabled={isProcessing || !estimatedNewGasFee}
          >
            {isProcessing && (
              <Loader className="mr-2 h-4 w-4 animate-spin" />
            )}
            {isSpeedUp ? t('txDetail.speedUp') : t('txDetail.cancelTransaction')}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

export default ReplacementConfirmationDialog;

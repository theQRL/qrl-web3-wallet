import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import { useStore } from "@/stores/store";
import StringUtil from "@/utilities/stringUtil";
import { observer } from "mobx-react-lite";
import { QRCodeSVG } from "qrcode.react";
import { Check, Copy, Loader, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import BackButton from "../../../Shared/BackButton/BackButton";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";

/** The outcome of showing the address on the Ledger device. */
type Verification = "idle" | "pending" | "match" | "mismatch" | "failed";

const Receive = observer(() => {
  const { t } = useTranslation();
  const { qrlStore, ledgerStore } = useStore();
  const { activeAccount } = qrlStore;
  const { state } = useLocation();
  const accountAddress = state?.accountAddress ?? activeAccount.accountAddress;
  const displayAddress = StringUtil.getDisplayAddress(accountAddress);

  const { prefix, addressSplit } = StringUtil.getSplitAddress(displayAddress);
  const [copied, setCopied] = useState(false);

  // A Ledger account's address is only known to be the device's once the
  // device has shown it. The wallet's copy is plain stored data. See
  // CIPH-QRLWEXT-23.
  const isLedgerAccount = ledgerStore.isLedgerAccount(accountAddress);
  const [verification, setVerification] = useState<Verification>("idle");
  const [verificationError, setVerificationError] = useState("");

  const onVerifyOnDevice = async () => {
    if (verification === "pending") return;
    setVerification("pending");
    setVerificationError("");
    try {
      setVerification(
        (await ledgerStore.verifyAddress(accountAddress)) ? "match" : "mismatch",
      );
    } catch (error) {
      setVerificationError(
        error instanceof Error ? error.message : t('ledger.verifyFailed'),
      );
      setVerification("failed");
    }
  };

  const onCopy = () => {
    navigator.clipboard.writeText(displayAddress);
    setCopied(true);
    setTimeout(() => setCopied(false), 1000);
  };

  return (
    <div className="w-full">
      <CircuitBackground />
      <div className="relative z-10 p-8">
        <BackButton />
        <Card className="w-full">
          <CardHeader>
            <CardTitle>{t('receive.title')}</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col items-center gap-4">
            <div className="rounded-lg bg-white p-3">
              <QRCodeSVG value={displayAddress} size={150} />
            </div>
            <div className="flex items-start gap-2">
              <span className="break-all text-center text-sm text-secondary">
                {`${prefix} ${addressSplit.join(" ")}`}
              </span>
              <button
                onClick={onCopy}
                className="shrink-0 text-muted-foreground hover:text-foreground"
                aria-label={t('receive.copyAddress')}
              >
                {copied ? (
                  <Check className="h-4 w-4 text-green-500" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
            </div>
            {isLedgerAccount && (
              <div className="flex w-full flex-col items-center gap-2">
                <p className="text-center text-xs text-muted-foreground">
                  {t('receive.ledgerHint')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={verification === "pending"}
                  onClick={() => void onVerifyOnDevice()}
                >
                  {verification === "pending" ? (
                    <Loader className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <ShieldCheck className="mr-2 h-4 w-4" />
                  )}
                  {t('ledger.verifyOnDevice')}
                </Button>
                {verification === "pending" && (
                  <p className="text-center text-xs text-muted-foreground">
                    {t('ledger.verifyPrompt')}
                  </p>
                )}
                {verification === "match" && (
                  <p className="text-center text-xs font-medium text-green-600">
                    {t('ledger.verifyMatch')}
                  </p>
                )}
                {verification === "mismatch" && (
                  <p
                    role="alert"
                    className="text-center text-xs font-medium text-destructive"
                  >
                    {t('ledger.verifyMismatch')}
                  </p>
                )}
                {verification === "failed" && (
                  <p role="alert" className="text-center text-xs text-destructive">
                    {verificationError || t('ledger.verifyFailed')}
                  </p>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
});

export default Receive;

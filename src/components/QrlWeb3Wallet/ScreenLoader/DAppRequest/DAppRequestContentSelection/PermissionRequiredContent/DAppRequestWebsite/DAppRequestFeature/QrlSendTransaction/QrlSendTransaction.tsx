import { hasInputField } from "@/scripts/utils/dappTransactionCallData";
import {
  DAPP_TRANSACTION_KINDS,
  parseDAppTransaction,
} from "@/scripts/utils/dappTransactionRequest";
import { useStore } from "@/stores/store";
import { observer } from "mobx-react-lite";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import QrlSendTransactionForContent from "./QrlSendTransactionForContent/QrlSendTransactionForContent";

export const SEND_TRANSACTION_TYPES = {
  ...DAPP_TRANSACTION_KINDS,
  UNKNOWN: "UNKNOWN",
} as const;

const QrlSendTransaction = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore } = useStore();
  const { dAppRequestData } = dAppRequestStore;

  // The kind of transaction comes from the same schema the service worker
  // checked the request with: a transfer, a contract call or a deployment
  // with code. Anything else was refused there, and is refused here, never
  // shown under a blank heading. CIPH-QRLWEXT-17.
  const rawRequest: unknown = dAppRequestData?.params?.[0];
  const transactionType = useMemo(() => {
    if (hasInputField(rawRequest)) return SEND_TRANSACTION_TYPES.UNKNOWN;
    const parsed = parseDAppTransaction(rawRequest);
    return parsed.ok ? parsed.kind : SEND_TRANSACTION_TYPES.UNKNOWN;
  }, [rawRequest]);

  const headings = {
    [SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT]: {
      heading: t('dapp.sendTransaction.contractDeploy'),
      subHeading: t('dapp.sendTransaction.contractDeployDescription'),
    },
    [SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION]: {
      heading: t('dapp.sendTransaction.contractInteract'),
      subHeading: t('dapp.sendTransaction.contractInteractDescription'),
    },
    [SEND_TRANSACTION_TYPES.QRL_TRANSFER]: {
      heading: t('dapp.sendTransaction.transferQrl'),
      subHeading: t('dapp.sendTransaction.transferQrlDescription'),
    },
    [SEND_TRANSACTION_TYPES.UNKNOWN]: {
      heading: t('dapp.sendTransaction.invalidRequest'),
      subHeading: "",
    },
  }[transactionType];

  return (
    <div className="flex flex-col gap-4">
      <div>
        <div className="text-2xl font-bold">{headings.heading}</div>
        <div>{headings.subHeading}</div>
      </div>
      <div className="flex flex-col gap-4">
        <QrlSendTransactionForContent />
      </div>
    </div>
  );
});

export default QrlSendTransaction;

import { Button } from "@/components/UI/Button";
import { Label } from "@/components/UI/Label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/UI/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/UI/Tooltip";
import { useStore } from "@/stores/store";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import StringUtil from "@/utilities/stringUtil";
import { Copy } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useTranslation } from "react-i18next";
import { useEffect } from "react";
import { SEND_TRANSACTION_TYPES } from "../QrlSendTransaction";
import { utils, qrl } from "@theqrl/web3";
import { revalidateAuthorizedDAppRequest } from "@/scripts/utils/restrictedMethodsMiddlewareUtils";
import {
  hasInputField,
  UNREAD_INPUT_MESSAGE,
} from "@/scripts/utils/dappTransactionCallData";
import {
  isSupportedTransactionType,
  unsupportedTransactionTypeMessage,
} from "@/scripts/utils/dappTransactionType";

type DAppTransactionReceipt = {
  transactionHash?: string;
  blockNumber?: bigint | string | number;
  gasUsed?: bigint | string | number;
  effectiveGasPrice?: bigint | string | number;
  status?: bigint | string | number;
};

const { Common } = qrl.accounts;

type TransactionObject = {
  from: string;
  to?: string;
  data?: string;
  gas: string;
  value?: string;
  nonce: bigint | undefined;
  type: "0x2";
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: string;
};

type QrlSendTransactionForContentProps = {
  transactionType: keyof typeof SEND_TRANSACTION_TYPES;
};

const QrlSendTransactionForContent = observer(
  ({ transactionType }: QrlSendTransactionForContentProps) => {
    const { t } = useTranslation();
    const {
      lockStore,
      qrlStore,
      dAppRequestStore,
      ledgerStore,
      transactionHistoryStore,
    } = useStore();
    const { getAccountSeed } = lockStore;
    const { qrlInstance, getGasFeeData, qrlConnection } = qrlStore;
    const { isConnected, blockchain } = qrlConnection;
    const {
      dAppRequestData,
      setOnPermissionCallBack,
      setCanProceed,
      addToResponseData,
    } = dAppRequestStore;

    const params = dAppRequestData?.params[0];
    const accountFromAddress = params?.from;
    const { prefix: prefixFrom, addressSplit: addressSplitFrom } =
      StringUtil.getSplitAddress(accountFromAddress);
    const accountToAddress = params?.to;
    const { prefix: prefixTo, addressSplit: addressSplitTo } =
      StringUtil.getSplitAddress(accountToAddress);
    const value = BigInt(params?.value ?? 0);
    const gasLimit = BigInt(params?.gas ?? 0);
    const data = params?.data;

    useEffect(() => {
      if (isConnected) {
        const onPermissionCallBack = async (hasApproved: boolean) => {
          if (hasApproved) {
            const authorization = await revalidateAuthorizedDAppRequest(
              dAppRequestData,
            );
            if (!authorization.canProceed) {
              addToResponseData({ error: authorization.proceedError });
              return;
            }
            if (transactionType === SEND_TRANSACTION_TYPES.QRL_TRANSFER) {
              await sendZndTransfer();
            } else {
              await deployContractOrInteract();
            }
          }
        };
        setOnPermissionCallBack(
          onPermissionCallBack,
          dAppRequestData?.requestId,
        );
      }
      }, [isConnected, transactionType, dAppRequestData]);

    const copyData = () => {
      navigator.clipboard.writeText(data);
    };

    // QRL 2.0 has a single transaction type, 0x2, and the library signs
    // nothing else. A request names that type or leaves the type out;
    // another type is refused before the approval is shown, and here once
    // more. The fee values are the wallet's own, so a `gasPrice` in the
    // request is not used. The library refuses a transaction that carries
    // one.
    const typeTwoFeeFields = async (requestedType: unknown) => {
      if (!isSupportedTransactionType(requestedType)) {
        throw new Error(unsupportedTransactionTypeMessage(requestedType));
      }
      const { maxFeePerGas, maxPriorityFeePerGas } = await getGasFeeData();
      return {
        type: "0x2" as const,
        maxPriorityFeePerGas,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
      };
    };

    const amountFor = (
      value: string | bigint | number | undefined,
      isQrlTransfer: boolean,
    ) => {
      const valueAsBigInt =
        value !== undefined && value !== null
          ? typeof value === "bigint"
            ? value
            : BigInt(value)
          : 0n;
      return isQrlTransfer
        ? Number(utils.fromPlanck(valueAsBigInt, "quanta"))
        : 0;
    };

    // Recorded as soon as the transaction is broadcast, so it shows up in
    // history (and is picked up by transactionHistoryStore's own
    // pending-transaction poller, see updatePendingTransactionHistory below)
    // even if this approval surface closes before the receipt arrives. The
    // service worker writes the entry: the message goes out synchronously
    // here, so the write is not lost when this window closes right after
    // answering the dApp.
    const recordPendingTransactionHistory = async ({
      from,
      to,
      value,
      data,
      transactionHash,
      isQrlTransfer,
    }: {
      from: string;
      to?: string;
      value?: string | bigint | number;
      data?: string;
      transactionHash: string;
      isQrlTransfer: boolean;
    }) => {
      try {
        const tokenSymbol = blockchain?.nativeCurrency?.symbol ?? "QRL";
        const tokenName = blockchain?.nativeCurrency?.name ?? tokenSymbol;
        const entry: TransactionHistoryEntry = {
          id: transactionHash,
          from,
          to: to ?? "",
          amount: amountFor(value, isQrlTransfer),
          tokenSymbol,
          tokenName,
          isQrc20Token: false,
          tokenContractAddress: "",
          tokenDecimals: 18,
          transactionHash,
          blockNumber: "",
          gasUsed: "",
          effectiveGasPrice: "",
          status: false,
          timestamp: Date.now(),
          chainId: blockchain?.chainId ?? "",
          pendingStatus: "pending",
          data: data ?? undefined,
        };
        await transactionHistoryStore.recordPendingTransaction(from, entry);
      } catch (error) {
        console.error(
          "QrlWeb3Wallet: Failed to record pending dApp transaction in history",
          error,
        );
      }
    };

    // Fills in the outcome once the transaction is mined. If this surface
    // is still open when that happens this runs directly; otherwise the
    // "pending" entry above is left for transactionHistoryStore's own
    // poller (startPolling, started whenever any screen next loads this
    // account's history) to resolve the same way it already does for the
    // wallet's own sends.
    const updatePendingTransactionHistory = async (
      from: string,
      transactionHash: string,
      receipt: DAppTransactionReceipt,
      summary: { amount: number; tokenSymbol: string },
    ) => {
      try {
        const isSuccess = receipt.status?.toString() === "1";
        const pendingStatus = isSuccess ? "confirmed" : "failed";
        await transactionHistoryStore.updateTransaction(
          from,
          transactionHash,
          {
            pendingStatus,
            status: isSuccess,
            blockNumber: receipt.blockNumber?.toString() ?? "",
            gasUsed: receipt.gasUsed?.toString() ?? "",
            effectiveGasPrice: (receipt.effectiveGasPrice ?? 0).toString(),
          },
        );
        // The outcome is known here, so the notification goes from here, as
        // it would from the poller had this window closed first.
        transactionHistoryStore.notifyTransactionOutcome({
          status: pendingStatus,
          amount: summary.amount,
          tokenSymbol: summary.tokenSymbol,
          txHash: transactionHash,
        });
      } catch (error) {
        console.error(
          "QrlWeb3Wallet: Failed to record confirmed dApp transaction in history",
          error,
        );
      }
    };

    // qrl_sendTransaction only owes the dApp the transaction hash. Awaiting
    // qrlInstance.sendSignedTransaction() end to end would block that
    // answer until the transaction is mined, which the 90s popup response
    // budget cannot always cover. sendSignedTransaction is a PromiEvent: it
    // still runs its default pre-broadcast revert check
    // (checkRevertBeforeSending, so a reverting call is rejected here and
    // never broadcast) and then emits "transactionHash" as soon as the node
    // accepts the raw transaction, well before its own promise resolves
    // with the receipt. Answer the dApp on that event and let mining
    // continue in the background, the same way the wallet's own send
    // screens (TokenTransfer, NFTTransfer) already treat a broadcast as
    // fire-and-forget.
    const broadcastAndRespond = async ({
      from,
      to,
      value,
      data,
      rawTransactionToSend,
      isQrlTransfer,
    }: {
      from: string;
      to?: string;
      value?: string | bigint | number;
      data?: string;
      rawTransactionToSend: string;
      isQrlTransfer: boolean;
    }) => {
      const promiEvent = qrlInstance?.sendSignedTransaction(
        rawTransactionToSend,
      );
      if (!promiEvent) {
        throw new Error("Transaction could not be broadcast");
      }

      const transactionHash = await new Promise<string>((resolve, reject) => {
        promiEvent.once("transactionHash", (hash) => {
          resolve(hash);
        });
        promiEvent.catch(reject);
      });

      addToResponseData({ transactionHash });

      // Not awaited: the dApp's answer goes out when this callback returns,
      // and the node has already accepted the transaction. A history write
      // that ran past the response deadline would turn that acceptance into
      // a user rejection. The receipt update waits for the pending entry, so
      // it never updates an entry that is not there yet.
      const summary = {
        amount: amountFor(value, isQrlTransfer),
        tokenSymbol: blockchain?.nativeCurrency?.symbol ?? "QRL",
      };
      const pendingEntryRecorded = recordPendingTransactionHistory({
        from,
        to,
        value,
        data,
        transactionHash,
        isQrlTransfer,
      });

      promiEvent.then(
        async (receipt) => {
          await pendingEntryRecorded;
          await updatePendingTransactionHistory(
            from,
            transactionHash,
            receipt as DAppTransactionReceipt,
            summary,
          );
        },
        async (error) => {
          // A rejection here means broadcast succeeded but mining did not
          // (e.g. reverted on-chain, or the receipt poll itself failed).
          // The dApp already has the hash.
          console.error(
            "QrlWeb3Wallet: dApp transaction failed after broadcast",
            error,
          );
          // A transaction mined with a failed status comes back as an error
          // that carries its receipt: record the outcome from it. Without a
          // receipt the outcome is unknown, and the entry stays pending for
          // the history's own poller.
          const receipt = (error as { receipt?: unknown } | undefined)
            ?.receipt;
          if (receipt && typeof receipt === "object") {
            await pendingEntryRecorded;
            await updatePendingTransactionHistory(
              from,
              transactionHash,
              receipt,
              summary,
            );
          }
        },
      );
    };

    // The service worker stores a request with its call data as `data`.
    // One that still names `input` did not come that way, and signing it
    // from the fields read here would leave its call data out.
    const refuseUnreadInput = (request: unknown) => {
      if (hasInputField(request)) {
        throw new Error(UNREAD_INPUT_MESSAGE);
      }
    };

    const deployContractOrInteract = async () => {
      const request = dAppRequestData?.params?.[0];
      try {
        refuseUnreadInput(request);
        const { from, to, data, gas, type, value } = request;

        const isLedgerAccount = ledgerStore.isLedgerAccount(from ?? "");

        const transactionObject: TransactionObject = {
          from,
          ...(to && { to }),
          data,
          gas,
          value,
          nonce: await qrlInstance?.getTransactionCount(from, "pending"),
          ...(await typeTwoFeeFields(type)),
        };

        let rawTransactionToSend: string | undefined;

        if (isLedgerAccount) {
          const chainId = await qrlInstance?.getChainId();
          const common = Common.custom({ chainId: Number(chainId) });

          const txData: Record<string, unknown> = {
            nonce: `0x${transactionObject.nonce?.toString(16)}`,
            maxPriorityFeePerGas: transactionObject.maxPriorityFeePerGas,
            maxFeePerGas: transactionObject.maxFeePerGas,
            gasLimit: transactionObject.gas,
            data: transactionObject.data || "0x",
            value: transactionObject.value ? `0x${BigInt(transactionObject.value).toString(16)}` : "0x0",
          };

          if (transactionObject.to) {
            txData.to = transactionObject.to;
          }

          rawTransactionToSend = await ledgerStore.signAndSerializeTransaction(from ?? "", txData, common);
        } else {
          const seed = await getAccountSeed(from ?? "");
          const signedTransaction = await qrlInstance?.accounts.signTransaction(
            transactionObject,
            seed,
          );
          rawTransactionToSend = signedTransaction?.rawTransaction;
        }

        if (rawTransactionToSend) {
          await broadcastAndRespond({
            from: from ?? "",
            to,
            value,
            data,
            rawTransactionToSend,
            isQrlTransfer: false,
          });
        } else {
          throw new Error("Transaction could not be signed");
        }
      } catch (error) {
        addToResponseData({ error });
        console.error(
          transactionType === SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT
            ? "Contract deployment failed:"
            : "Contract interaction failed:",
          error,
        );
      }
    };

    const sendZndTransfer = async () => {
      const request = dAppRequestData?.params?.[0];
      try {
        refuseUnreadInput(request);
        const { from, to, gas, type, value } = request;

        if (!from) {
          throw new Error(
            "Sender address ('from') is missing for QRL transfer.",
          );
        }
        if (!to) {
          throw new Error(
            "Recipient address ('to') is missing for QRL transfer.",
          );
        }
        if (!gas) {
          throw new Error("Gas limit ('gas') is missing for QRL transfer.");
        }
        if (value === undefined || value === null) {
          throw new Error(
            "Transfer amount ('value') is missing for QRL transfer.",
          );
        }

        const isLedgerAccount = ledgerStore.isLedgerAccount(from);

        const transactionObject: TransactionObject = {
          from,
          to,
          gas,
          value,
          nonce: await qrlInstance?.getTransactionCount(from, "pending"),
          ...(await typeTwoFeeFields(type)),
        };

        let rawTransactionToSend: string | undefined;

        if (isLedgerAccount) {
          const chainId = await qrlInstance?.getChainId();
          const common = Common.custom({ chainId: Number(chainId) });

          const txData = {
            nonce: `0x${transactionObject.nonce?.toString(16)}`,
            maxPriorityFeePerGas: transactionObject.maxPriorityFeePerGas,
            maxFeePerGas: transactionObject.maxFeePerGas,
            gasLimit: transactionObject.gas,
            to: transactionObject.to,
            value: `0x${BigInt(transactionObject.value ?? 0).toString(16)}`,
            data: "0x",
          };

          rawTransactionToSend = await ledgerStore.signAndSerializeTransaction(from, txData, common);
        } else {
          const seed = await getAccountSeed(from ?? "");
          const signedTransaction = await qrlInstance?.accounts.signTransaction(
            transactionObject,
            seed,
          );
          rawTransactionToSend = signedTransaction?.rawTransaction;
        }

        if (rawTransactionToSend) {
          await broadcastAndRespond({
            from,
            to,
            value,
            rawTransactionToSend,
            isQrlTransfer: true,
          });
        } else {
          throw new Error("QRL Transfer transaction could not be signed");
        }
      } catch (error) {
        addToResponseData({ error });
        console.error("QRL Transfer failed:", error);
      }
    };
    useEffect(() => {
      setCanProceed(true);
    }, []);

    return (
      <Tabs defaultValue="details" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger
            value="details"
            className="w-full data-[state=active]:text-secondary"
          >
            {t('dapp.sendTransaction.tabDetails')}
          </TabsTrigger>
          {transactionType !== SEND_TRANSACTION_TYPES.QRL_TRANSFER && (
            <TabsTrigger
              value="data"
              className="w-full data-[state=active]:text-secondary"
            >
              {t('dapp.sendTransaction.tabData')}
            </TabsTrigger>
          )}
        </TabsList>
        <TabsContent value="details" className="rounded-md p-2">
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.fromAddress')}</div>
              <div className="w-64 font-bold text-secondary">{`${prefixFrom} ${addressSplitFrom.join(" ")}`}</div>
            </div>
            {(transactionType === SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION ||
              transactionType === SEND_TRANSACTION_TYPES.QRL_TRANSFER) && (
              <div className="flex flex-col gap-1">
                <div>
                  {transactionType ===
                  SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION
                    ? t('dapp.sendTransaction.contractAddress')
                    : t('dapp.sendTransaction.toAddress')}
                </div>
                <div className="w-64 font-bold text-secondary">{`${prefixTo} ${addressSplitTo.join(" ")}`}</div>
              </div>
            )}
            {(transactionType === SEND_TRANSACTION_TYPES.QRL_TRANSFER ||
              value > 0n) && (
              <div className="flex flex-col gap-1">
                <div>{t('dapp.sendTransaction.value')}</div>
                <div className="font-bold text-secondary">
                  {utils.fromPlanck(value, "quanta")} QRL
                </div>
              </div>
            )}
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.gasLimit')}</div>
              <div className="font-bold text-secondary">
                {gasLimit.toString()}
              </div>
            </div>
          </div>
        </TabsContent>
        {transactionType !== SEND_TRANSACTION_TYPES.QRL_TRANSFER && (
          <TabsContent value="data" className="rounded-md p-2">
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.data')}</div>
              <div className="flex gap-2">
                <div className="max-h-[8rem] w-full overflow-hidden break-words font-bold text-secondary">
                  {data}
                </div>
                <Tooltip delayDuration={0}>
                  <TooltipTrigger asChild>
                    <Button
                      className="h-7 w-8 hover:text-secondary"
                      variant="outline"
                      size="icon"
                      onClick={copyData}
                    >
                      <Copy size="16" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="left">
                    <Label>{t('dapp.sendTransaction.copyData')}</Label>
                  </TooltipContent>
                </Tooltip>
              </div>
            </div>
          </TabsContent>
        )}
      </Tabs>
    );
  },
);

export default QrlSendTransactionForContent;

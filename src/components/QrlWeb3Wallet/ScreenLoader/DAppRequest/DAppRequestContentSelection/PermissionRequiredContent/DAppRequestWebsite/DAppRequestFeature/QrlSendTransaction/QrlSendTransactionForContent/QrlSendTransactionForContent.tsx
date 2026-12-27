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
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { utils, qrl } from "@theqrl/web3";
import {
  normalizeChainId,
  revalidateAuthorizedDAppRequest,
} from "@/scripts/utils/restrictedMethodsMiddlewareUtils";
import {
  hasInputField,
  UNREAD_INPUT_MESSAGE,
} from "@/scripts/utils/dappTransactionCallData";
import {
  callDataByteLength,
  decodeKnownCall,
} from "@/scripts/utils/dappCallDataDecoder";
import { resolveDAppGasLimit } from "@/scripts/utils/dappTransactionGas";
import {
  DAPP_TRANSACTION_KINDS,
  parseDAppTransaction,
} from "@/scripts/utils/dappTransactionRequest";
import DecodedCallNotice from "./DecodedCallNotice";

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
  value: string;
  nonce: bigint | undefined;
  type: "0x2";
  chainId: string;
  maxPriorityFeePerGas: bigint;
  maxFeePerGas: string;
};

/**
 * The fee values the approval shows. The same values are signed: the gas
 * limit and the fee per gas are not fetched again after the user confirms.
 */
type FeeQuote = {
  gasLimit: bigint;
  /** True when the site asked for a larger gas limit than the wallet signs. */
  isGasCapped: boolean;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
};

const senderAsStored = (request: unknown, canonicalSender: string) => {
  const stored: unknown =
    typeof request === "object" && request !== null
      ? Reflect.get(request, "from")
      : undefined;
  return typeof stored === "string" &&
    stored.toLowerCase() === canonicalSender.toLowerCase()
    ? stored
    : canonicalSender;
};

// How long after one fee quote arrives the next is asked for while the
// approval is open, so the values that are signed are not stale by the time
// the user confirms.
export const FEE_QUOTE_REFRESH_MS = 20 * 1000;

const QrlSendTransactionForContent = observer(
  () => {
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

    // The request is read through the same schema the service worker
    // stored it with. Everything shown below and everything signed comes
    // from this one canonical form, never from the raw request fields.
    // CIPH-QRLWEXT-17.
    const rawRequest: unknown = dAppRequestData?.params?.[0];
    const parsedRequest = useMemo(
      () =>
        hasInputField(rawRequest)
          ? { ok: false as const, problem: UNREAD_INPUT_MESSAGE }
          : parseDAppTransaction(rawRequest),
      [rawRequest],
    );
    const transaction = parsedRequest.ok ? parsedRequest.transaction : undefined;
    const transactionKind = parsedRequest.ok ? parsedRequest.kind : undefined;
    const isQrlTransfer = transactionKind === DAPP_TRANSACTION_KINDS.QRL_TRANSFER;
    const isContractInteraction =
      transactionKind === DAPP_TRANSACTION_KINDS.CONTRACT_INTERACTION;

    const { prefix: prefixFrom, addressSplit: addressSplitFrom } =
      StringUtil.getSplitAddress(transaction?.from ?? "");
    const { prefix: prefixTo, addressSplit: addressSplitTo } =
      StringUtil.getSplitAddress(transaction?.to ?? "");
    const value = BigInt(transaction?.value ?? 0);
    const requestedGas =
      transaction?.gas !== undefined ? BigInt(transaction.gas) : undefined;
    const data = transaction?.data ?? "";
    const decodedCall = useMemo(
      () => (isContractInteraction ? decodeKnownCall(data) : undefined),
      [isContractInteraction, data],
    );

    const [feeQuote, setFeeQuote] = useState<FeeQuote>();
    const [feeQuoteError, setFeeQuoteError] = useState("");
    // The quote that is on screen, set when it is drawn. An approval signs
    // this one: a newer quote that is still on its way, or that arrives
    // after the user confirmed, is not the one the user saw.
    const shownFeeQuoteRef = useRef<FeeQuote | undefined>(undefined);
    useLayoutEffect(() => {
      shownFeeQuoteRef.current = feeQuote;
    }, [feeQuote]);

    // The node is asked for an estimate before the user is asked, and a gas
    // limit named by the site is capped against it. What the signature can
    // spend on fees is gas limit times fee per gas. CIPH-QRLWEXT-3.
    const loadFeeQuote = useCallback(async (): Promise<FeeQuote> => {
      if (!transaction) {
        throw new Error("The transaction request is not valid.");
      }
      const { maxFeePerGas, maxPriorityFeePerGas } = await getGasFeeData();
      let estimatedGas: bigint | undefined;
      try {
        const estimate = await qrlInstance?.estimateGas({
          from: transaction.from,
          ...(transaction.to && { to: transaction.to }),
          value: transaction.value,
          ...(transaction.data && { data: transaction.data }),
        });
        estimatedGas = estimate;
      } catch {
        // No estimate: the node refused, or the call would revert. A gas
        // limit named by the site is then held to the wallet's own ceiling.
        estimatedGas = undefined;
      }
      const gas = resolveDAppGasLimit({
        requestedGas:
          transaction.gas !== undefined ? BigInt(transaction.gas) : undefined,
        estimatedGas,
      });
      if (!gas) {
        throw new Error(
          "The network fee could not be estimated, and the request names no gas limit.",
        );
      }
      return {
        gasLimit: gas.gasLimit,
        isGasCapped: gas.isCapped,
        maxFeePerGas,
        maxPriorityFeePerGas,
      };
    }, [transaction, getGasFeeData, qrlInstance]);

    useEffect(() => {
      // A quote made for another request or another connection is neither
      // shown nor signed for this one.
      shownFeeQuoteRef.current = undefined;
      setFeeQuote(undefined);
      if (!isConnected || !transaction) return;
      let isCurrent = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      // One request at a time: the next quote is asked for once this one has
      // arrived or failed, so a slow node's answer is never thrown away for
      // a newer request that is no further along.
      const refresh = () => {
        timer = undefined;
        loadFeeQuote()
          .then(
            (resolved) => {
              if (!isCurrent) return;
              setFeeQuote(resolved);
              setFeeQuoteError("");
            },
            (error: unknown) => {
              if (!isCurrent) return;
              setFeeQuote(undefined);
              setFeeQuoteError(
                error instanceof Error ? error.message : String(error),
              );
            },
          )
          .finally(() => {
            if (!isCurrent) return;
            timer = setTimeout(refresh, FEE_QUOTE_REFRESH_MS);
          });
      };
      refresh();
      return () => {
        isCurrent = false;
        if (timer !== undefined) clearTimeout(timer);
      };
    }, [isConnected, transaction, loadFeeQuote]);

    useEffect(() => {
      if (isConnected) {
        const onPermissionCallBack = async (hasApproved: boolean) => {
          if (hasApproved) {
            // Read before anything is awaited: the quote that was on screen
            // when the user confirmed.
            const approvedQuote = shownFeeQuoteRef.current;
            const authorization = await revalidateAuthorizedDAppRequest(
              dAppRequestData,
            );
            if (!authorization.canProceed) {
              addToResponseData({ error: authorization.proceedError });
              return;
            }
            await signAndBroadcast(approvedQuote);
          }
        };
        setOnPermissionCallBack(
          onPermissionCallBack,
          dAppRequestData?.requestId,
        );
      }
      }, [isConnected, dAppRequestData]);

    const copyData = () => {
      navigator.clipboard.writeText(data);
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
      chainId,
    }: {
      from: string;
      to?: string;
      value?: string | bigint | number;
      data?: string;
      transactionHash: string;
      isQrlTransfer: boolean;
      chainId: string;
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
          // The chain the transaction was signed for. CIPH-QRLWEXT-1.
          chainId,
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
      chainId,
    }: {
      from: string;
      to?: string;
      value?: string | bigint | number;
      data?: string;
      rawTransactionToSend: string;
      isQrlTransfer: boolean;
      chainId: string;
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
        chainId,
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

    // One signing path for a transfer, a contract call and a deployment. The
    // fields are the canonical ones the screen shows; the gas limit and the
    // fee per gas are the ones of the quote the user confirmed; the chain ID
    // is the one the service worker authorized the request for, not one the
    // node reports.
    const signAndBroadcast = async (quote: FeeQuote | undefined) => {
      const request: unknown = dAppRequestData?.params?.[0];
      try {
        refuseUnreadInput(request);
        const parsed = parseDAppTransaction(request);
        if (!parsed.ok) {
          throw new Error(parsed.problem);
        }
        const { to, value, data } = parsed.transaction;
        // The sender as the request stores it, which is how the grant and
        // the wallet's own records spell it.
        const from = senderAsStored(request, parsed.transaction.from);
        const isTransfer = parsed.kind === DAPP_TRANSACTION_KINDS.QRL_TRANSFER;
        if (!quote) {
          throw new Error("The network fee of the transaction is not known.");
        }
        // Both signers get this chain ID. Without one the software signer
        // would ask the node for it, so nothing is signed. CIPH-QRLWEXT-1.
        const chainId = normalizeChainId(dAppRequestData?.authorizedChainId);
        if (!chainId) {
          throw new Error(
            "The approval request is missing its authorized chain context.",
          );
        }

        const isLedgerAccount = ledgerStore.isLedgerAccount(from);

        const transactionObject: TransactionObject = {
          from,
          ...(to && { to }),
          ...(data && { data }),
          gas: `0x${quote.gasLimit.toString(16)}`,
          value,
          nonce: await qrlInstance?.getTransactionCount(from, "pending"),
          type: "0x2",
          chainId,
          maxPriorityFeePerGas: quote.maxPriorityFeePerGas,
          maxFeePerGas: `0x${quote.maxFeePerGas.toString(16)}`,
        };

        let rawTransactionToSend: string | undefined;

        if (isLedgerAccount) {
          const common = Common.custom({ chainId: Number(BigInt(chainId)) });

          const txData: Record<string, unknown> = {
            nonce: `0x${transactionObject.nonce?.toString(16)}`,
            maxPriorityFeePerGas: transactionObject.maxPriorityFeePerGas,
            maxFeePerGas: transactionObject.maxFeePerGas,
            gasLimit: transactionObject.gas,
            data: transactionObject.data || "0x",
            value: transactionObject.value,
          };

          if (transactionObject.to) {
            txData.to = transactionObject.to;
          }

          rawTransactionToSend = await ledgerStore.signAndSerializeTransaction(
            from,
            txData,
            common,
          );
        } else {
          const seed = await getAccountSeed(from);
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
            data,
            rawTransactionToSend,
            isQrlTransfer: isTransfer,
            chainId,
          });
        } else {
          throw new Error(
            isTransfer
              ? "QRL Transfer transaction could not be signed"
              : "Transaction could not be signed",
          );
        }
      } catch (error) {
        addToResponseData({ error });
        console.error("QrlWeb3Wallet: dApp transaction failed:", error);
      }
    };

    // The request can be confirmed once it has been read without a problem
    // and its maximum fee is on screen.
    const canConfirm = parsedRequest.ok && feeQuote !== undefined;
    useEffect(() => {
      setCanProceed(canConfirm);
    }, [canConfirm]);

    if (!parsedRequest.ok) {
      return (
        <div
          className="rounded-md border border-destructive p-2 text-sm text-destructive"
          role="alert"
        >
          <div className="font-bold">
            {t('dapp.sendTransaction.invalidRequest')}
          </div>
          <div className="break-words">{parsedRequest.problem}</div>
        </div>
      );
    }

    const maxFee =
      feeQuote !== undefined
        ? feeQuote.gasLimit * feeQuote.maxFeePerGas
        : undefined;
    const shownGasLimit = feeQuote?.gasLimit ?? requestedGas;

    return (
      <Tabs defaultValue="details" className="w-full">
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger
            value="details"
            className="w-full data-[state=active]:text-secondary"
          >
            {t('dapp.sendTransaction.tabDetails')}
          </TabsTrigger>
          {!isQrlTransfer && (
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
            {transaction?.to && (
              <div className="flex flex-col gap-1">
                <div>
                  {isContractInteraction
                    ? t('dapp.sendTransaction.contractAddress')
                    : t('dapp.sendTransaction.toAddress')}
                </div>
                <div className="w-64 font-bold text-secondary">{`${prefixTo} ${addressSplitTo.join(" ")}`}</div>
              </div>
            )}
            {/* The value is always shown, zero included: a missing row
                says nothing about whether QRL leaves the account. */}
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.value')}</div>
              <div className="font-bold text-secondary">
                {utils.fromPlanck(value, "quanta")} QRL
              </div>
            </div>
            {decodedCall && (
              <DecodedCallNotice
                decodedCall={decodedCall}
                contractAddress={transaction?.to ?? ""}
              />
            )}
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.gasLimit')}</div>
              <div className="font-bold text-secondary">
                {shownGasLimit !== undefined
                  ? shownGasLimit.toString()
                  : t('gasFee.estimating')}
              </div>
              {feeQuote?.isGasCapped && requestedGas !== undefined && (
                <div className="text-xs text-yellow-600">
                  {t('dapp.sendTransaction.gasCapped', {
                    requested: requestedGas.toString(),
                  })}
                </div>
              )}
            </div>
            <div className="flex flex-col gap-1">
              <div>{t('dapp.sendTransaction.maxFee')}</div>
              <div className="font-bold text-secondary">
                {maxFee !== undefined
                  ? `${utils.fromPlanck(maxFee, "quanta")} QRL`
                  : feeQuoteError
                    ? t('common.unavailable')
                    : t('gasFee.estimating')}
              </div>
              {feeQuoteError && (
                <div className="break-words text-xs text-destructive" role="alert">
                  {feeQuoteError}
                </div>
              )}
            </div>
            {maxFee !== undefined && (
              <div className="flex flex-col gap-1">
                <div>{t('dapp.sendTransaction.maxTotal')}</div>
                <div className="font-bold text-secondary">
                  {utils.fromPlanck(value + maxFee, "quanta")} QRL
                </div>
              </div>
            )}
          </div>
        </TabsContent>
        {!isQrlTransfer && (
          <TabsContent value="data" className="rounded-md p-2">
            <div className="flex flex-col gap-1">
              <div>
                {t('dapp.sendTransaction.data')}{" "}
                <span className="text-xs opacity-80">
                  {t('dapp.sendTransaction.dataBytes', {
                    count: callDataByteLength(data),
                  })}
                </span>
              </div>
              <div className="flex gap-2">
                {/* All of the call data can be read: the box scrolls, it
                    does not cut off. */}
                <div
                  className="max-h-[8rem] w-full overflow-y-auto break-all font-bold text-secondary"
                  tabIndex={0}
                  aria-label={t('dapp.sendTransaction.data')}
                >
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

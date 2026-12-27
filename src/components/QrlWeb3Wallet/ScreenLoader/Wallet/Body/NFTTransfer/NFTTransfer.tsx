import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/UI/Form";
import { Input } from "@/components/UI/Input";
import { Label } from "@/components/UI/Label";
import { NFT_UNITS_OF_GAS, QRC_721_CONTRACT_ABI } from "@/constants/nftToken";
import { getOptimalGasFee } from "@/functions/getOptimalGasFee";
import {
  FeeGuardError,
  type FeeGuardErrorCode,
  type FeeQuote,
  type FeeSigningOptions,
  planckToQuantaText,
} from "@/functions/transactionFeeGuard";
import { ROUTES } from "@/router/router";
import { useStore } from "@/stores/store";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import AddressUtil from "@/utilities/addressUtil";
import { isSuccessfulReceiptStatus } from "@/utilities/receiptStatusUtil";
import StorageUtil from "@/utilities/storageUtil";
import StringUtil from "@/utilities/stringUtil";
import { isQrnsName, resolveQrnsName } from "@/utilities/qrnsResolver";
import { zodResolver } from "@hookform/resolvers/zod";
import { qrl, utils } from "@theqrl/web3";
import { Image, Loader, Send, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { z } from "zod";
import BackButton from "../../../Shared/BackButton/BackButton";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";
import RecipientPicker from "../TokenTransfer/RecipientPicker/RecipientPicker";

const { Common } = qrl.accounts;

const createFormSchema = (t: TFunction) =>
  z
    .object({
      receiverAddress: z.string().min(1, t("validation.receiverRequired")),
    })
    .refine(
      (fields) =>
        AddressUtil.isQrlAddress(fields.receiverAddress.trim()) ||
        isQrnsName(fields.receiverAddress),
      {
        message: t("validation.addressInvalid"),
        path: ["receiverAddress"],
      },
    )
    // Nobody holds the key of the zero address: what is sent there is lost.
    .refine(
      (fields) => !AddressUtil.isZeroAddress(fields.receiverAddress),
      {
        message: t("validation.zeroAddress"),
        path: ["receiverAddress"],
      },
    );

const NFTTransfer = observer(() => {
  const { t } = useTranslation();
  const FormSchema = createFormSchema(t);
  const { state } = useLocation();
  const navigate = useNavigate();
  const { lockStore, qrlStore, ledgerStore, transactionHistoryStore } =
    useStore();
  const { getAccountSeed } = lockStore;
  const {
    activeAccount,
    signNftTransfer,
    fetchAccounts,
    sendRawTransaction,
    qrlInstance,
    getSigningChainId,
    getSigningFees,
    getNftTransferFeeQuote,
  } = qrlStore;
  const { accountAddress } = activeAccount;

  const contractAddress: string = state?.contractAddress ?? "";
  const tokenId: string = state?.tokenId ?? "";
  const collectionName: string = state?.collectionName ?? "";
  const nftImageUrl: string = state?.imageUrl ?? "";
  const nftName: string = state?.nftName ?? "";

  const [pickerOpen, setPickerOpen] = useState(false);
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [qrnsResolving, setQrnsResolving] = useState(false);
  const [qrnsError, setQrnsError] = useState<string | null>(null);
  // The fee displayed for the transfer and the values behind it: those
  // values are the ones signed.
  const [feeEstimate, setFeeEstimate] = useState<{
    quote?: FeeQuote;
    fee: string;
    isLoading: boolean;
    error: string;
  }>({ fee: "", isLoading: false, error: "" });
  const [feeRefreshKey, setFeeRefreshKey] = useState(0);
  // Why nothing was signed and the fee is fetched again. Not an error of
  // the receiver field: that would keep the form invalid, and sending
  // disabled, after the new fee is displayed.
  const [feeRefreshMessage, setFeeRefreshMessage] = useState("");
  // The total fee, in planck, the user was shown as unusually high. Sending
  // again confirms a fee up to this figure, and nothing above it.
  const [highFeeToConfirm, setHighFeeToConfirm] = useState<
    bigint | undefined
  >();
  const feeSigningOptions = (): FeeSigningOptions => ({
    feeQuote: feeEstimate.quote,
    confirmedMaxFee: highFeeToConfirm,
  });

  const { prefix, addressSplit } = StringUtil.getSplitAddress(contractAddress);

  const form = useForm<z.infer<typeof FormSchema>>({
    resolver: zodResolver(FormSchema),
    mode: "onChange",
    reValidateMode: "onChange",
    defaultValues: {
      receiverAddress: "",
    },
  });
  const {
    handleSubmit,
    control,
    watch,
    formState: { isSubmitting, isValid },
  } = form;

  type SignResult = {
    transactionHash?: string;
    rawTransaction?: string;
    error: string;
    nonce?: number;
    maxFeePerGas?: string;
    maxPriorityFeePerGas?: string;
    gasLimit?: number;
    data?: string;
    errorCode?: FeeGuardErrorCode;
    refusedMaxFee?: string;
    chainId?: string;
  };

  const signNftTransferWithLedger = async (
    receiver: string,
  ): Promise<SignResult> => {
    let result: SignResult = { error: "" };

    try {
      if (!qrlInstance?.Contract) {
        throw new Error("Blockchain connection not available");
      }

      const contract = new qrlInstance.Contract(
        QRC_721_CONTRACT_ABI,
        contractAddress,
      );
      const transferCall = contract.methods.safeTransferFrom(
        accountAddress,
        receiver,
        BigInt(tokenId),
      );
      const encodedData = transferCall.encodeABI();
      // The chain ID of the wallet's stored active chain, never the node's
      // answer; signing is refused when the node reports another one.
      const chainId = await getSigningChainId();
      // The fee values the form displayed, within the fee bound.
      const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
        await getSigningFees(
          feeEstimate.quote?.gasLimit ?? NFT_UNITS_OF_GAS,
          undefined,
          feeSigningOptions(),
        );
      const nonce = await qrlInstance.getTransactionCount(accountAddress, "pending");

      const common = Common.custom({ chainId: Number(BigInt(chainId)) });
      const txData = {
        nonce: `0x${(nonce ?? 0).toString(16)}`,
        maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
        gasLimit: `0x${BigInt(gasLimit).toString(16)}`,
        to: contractAddress,
        value: "0x0",
        data: encodedData,
      };

      const signedRawTxHex = await ledgerStore.signAndSerializeTransaction(
        accountAddress,
        txData,
        common,
      );
      const transactionHash = utils.keccak512(signedRawTxHex);

      result = {
        transactionHash,
        rawTransaction: signedRawTxHex,
        error: "",
        nonce: Number(nonce),
        maxFeePerGas: maxFeePerGas.toString(),
        maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
        gasLimit,
        data: encodedData,
        chainId,
      };
    } catch (error) {
      console.error("[NFTTransfer] Ledger signing failed:", error);
      result = {
        ...result,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof FeeGuardError && {
          errorCode: error.code,
          refusedMaxFee: error.maxFee.toString(),
        }),
      };
    }

    return result;
  };

  async function onSubmit(formData: z.infer<typeof FormSchema>) {
    setFeeRefreshMessage("");
    try {
      let receiver = formData.receiverAddress.trim();
      if (isQrnsName(receiver)) {
        if (!resolvedAddress || resolvedName !== receiver.trim()) {
          return;
        }
        receiver = resolvedAddress;
      }

      // A name can resolve to the zero address; the field's own check only
      // sees the name.
      if (AddressUtil.isZeroAddress(receiver)) {
        control.setError("receiverAddress", {
          message: t("validation.zeroAddress"),
        });
        return;
      }

      // What is signed is the fee the form displayed.
      if (!feeEstimate.quote) {
        setFeeRefreshKey((key) => key + 1);
        setFeeRefreshMessage(t("transfer.errorFeeNotDisplayed"));
        return;
      }

      const isLedgerAccount = ledgerStore.isLedgerAccount(accountAddress);
      const signResult = isLedgerAccount
        ? await signNftTransferWithLedger(receiver)
        : await signNftTransfer(
            accountAddress,
            receiver,
            tokenId,
            await getAccountSeed(accountAddress),
            contractAddress,
            undefined,
            feeSigningOptions(),
          );

      const {
        transactionHash,
        rawTransaction,
        error,
        nonce,
        maxFeePerGas,
        maxPriorityFeePerGas,
        gasLimit,
        data,
        errorCode,
        refusedMaxFee,
      } = signResult;

      if (errorCode === "FEE_ABOVE_BOUND" && refusedMaxFee) {
        // Nothing was signed. The figure is shown, and sending again
        // confirms a fee up to it.
        setHighFeeToConfirm(BigInt(refusedMaxFee));
        return;
      }

      if (errorCode === "FEE_CHANGED") {
        // Nothing was signed. The new fee is fetched and shown.
        setFeeRefreshKey((key) => key + 1);
        setFeeRefreshMessage(t("transfer.errorFeeChanged"));
        return;
      }

      if (error) {
        control.setError("receiverAddress", {
          message: t("transfer.errorOccurred", { error }),
        });
        return;
      }

      if (!transactionHash || !rawTransaction) {
        control.setError("receiverAddress", {
          message: t("transfer.errorFailed"),
        });
        return;
      }

      // Filed under the chain the transaction was signed for.
      const chainId =
        signResult.chainId ?? (await StorageUtil.getActiveBlockChain()).chainId;
      const historyEntry: TransactionHistoryEntry = {
        id: transactionHash,
        from: accountAddress,
        to: receiver,
        amount: 0,
        tokenSymbol: collectionName,
        tokenName: `${nftName || collectionName} #${tokenId}`,
        isQrc20Token: false,
        tokenContractAddress: contractAddress,
        tokenDecimals: 0,
        transactionHash,
        blockNumber: "",
        gasUsed: "",
        effectiveGasPrice: "",
        status: false,
        timestamp: Date.now(),
        chainId,
        pendingStatus: "pending",
        nonce,
        maxFeePerGas,
        maxPriorityFeePerGas,
        gasLimit,
        data,
      };
      await transactionHistoryStore.addTransaction(
        accountAddress,
        historyEntry,
      );

      sendRawTransaction(rawTransaction).then(
        async (receipt) => {
          if (receipt) {
            const isSuccess = isSuccessfulReceiptStatus(receipt.status);
            await transactionHistoryStore.updateTransaction(
              accountAddress,
              transactionHash,
              {
                pendingStatus: isSuccess ? "confirmed" : "failed",
                status: isSuccess,
                blockNumber: receipt.blockNumber?.toString() ?? "",
                gasUsed: receipt.gasUsed?.toString() ?? "",
                effectiveGasPrice: (receipt.effectiveGasPrice ?? 0).toString(),
              },
            );
            await fetchAccounts();
          }
        },
        async (err) => {
          console.error("[NFTTransfer] Broadcast failed:", err);
          await transactionHistoryStore.updateTransaction(
            accountAddress,
            transactionHash,
            {
              pendingStatus: "failed",
              status: false,
              errorMessage: err instanceof Error ? err.message : String(err),
            },
          );
        },
      );

      void navigate(ROUTES.TRANSACTION_HISTORY);
    } catch (error) {
      control.setError("receiverAddress", {
        message: t("transfer.errorOccurred", { error }),
      });
    }
  }

  const watchedReceiver = watch("receiverAddress");
  const resolveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  useEffect(() => {
    clearTimeout(resolveTimerRef.current);

    // A lookup that finishes after the field changed must not show or use its answer.
    let isStale = false;

    if (!watchedReceiver || !isQrnsName(watchedReceiver)) {
      setResolvedAddress(null);
      setResolvedName(null);
      setQrnsError(null);
      setQrnsResolving(false);
      return;
    }

    setQrnsResolving(true);
    setQrnsError(null);
    setResolvedAddress(null);
    setResolvedName(null);

    const rpcUrl = qrlStore.qrlConnection.blockchain.defaultRpcUrl;
    const registry = qrlStore.qrlConnection.blockchain.qrnsRegistryAddress;
    const nameToResolve = watchedReceiver.trim();

    resolveTimerRef.current = setTimeout(() => {
      resolveQrnsName(nameToResolve, rpcUrl, registry)
        .then((addr) => {
          if (isStale) return;
          setResolvedAddress(addr);
          setResolvedName(nameToResolve);
          setQrnsError(null);
        })
        .catch(() => {
          if (isStale) return;
          setResolvedAddress(null);
          setResolvedName(null);
          setQrnsError(t("transfer.qrnsResolutionFailed"));
        })
        .finally(() => {
          if (!isStale) setQrnsResolving(false);
        });
    }, 500);

    return () => {
      isStale = true;
      clearTimeout(resolveTimerRef.current);
    };
  }, [watchedReceiver]);

  // The address the NFT would go to, once the field holds one.
  const trimmedReceiver = (watchedReceiver ?? "").trim();
  const feeReceiver = isQrnsName(trimmedReceiver)
    ? resolvedName === trimmedReceiver
      ? (resolvedAddress ?? "")
      : ""
    : AddressUtil.isQrlAddress(trimmedReceiver) &&
        !AddressUtil.isZeroAddress(trimmedReceiver)
      ? trimmedReceiver
      : "";
  useEffect(() => {
    setFeeRefreshMessage("");
  }, [feeReceiver]);
  useEffect(() => {
    setHighFeeToConfirm(undefined);
    if (!feeReceiver || !contractAddress || !tokenId || !accountAddress) {
      setFeeEstimate({ fee: "", isLoading: false, error: "" });
      return;
    }
    let isStale = false;
    setFeeEstimate({ fee: "", isLoading: true, error: "" });
    getNftTransferFeeQuote(accountAddress, feeReceiver, tokenId, contractAddress)
      .then(({ quote, fee }) => {
        if (isStale) return;
        setFeeEstimate({ quote, fee, isLoading: false, error: "" });
      })
      .catch((error: unknown) => {
        if (isStale) return;
        setFeeEstimate({
          fee: "",
          isLoading: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return () => {
      isStale = true;
    };
  }, [feeReceiver, contractAddress, tokenId, accountAddress, feeRefreshKey]);

  // An NFT sent to its own collection contract is, as a rule, lost.
  const isReceiverNftContract =
    !!feeReceiver &&
    AddressUtil.isSameQrlAddress(feeReceiver, contractAddress);

  const [imageError, setImageError] = useState(false);

  // A page reopened by RouteMonitor has no route state to say which NFT.
  const hasRouteState = !!contractAddress && !!tokenId;
  useEffect(() => {
    if (!hasRouteState) {
      void navigate(ROUTES.HOME, { replace: true });
    }
  }, [hasRouteState]);

  if (!hasRouteState) return null;

  return (
    <Form {...form}>
      <form className="w-full" onSubmit={handleSubmit(onSubmit)}>
        <CircuitBackground />
        <div className="relative z-10 p-8">
          <BackButton />
          <Card className="w-full">
            <CardHeader>
              <CardTitle>{t("nft.sendNft")}</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              <div className="flex items-center gap-4">
                <div className="h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
                  {nftImageUrl && !imageError ? (
                    <img
                      src={nftImageUrl}
                      alt={nftName || `#${tokenId}`}
                      className="h-full w-full object-cover"
                      onError={() => setImageError(true)}
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center">
                      <Image className="h-8 w-8 text-muted-foreground" />
                    </div>
                  )}
                </div>
                <div className="flex flex-col gap-1">
                  <div className="text-sm font-bold">
                    {nftName || `${collectionName} #${tokenId}`}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Token #{tokenId}
                  </div>
                </div>
              </div>

              <div className="flex flex-col gap-1">
                <div className="text-xs text-muted-foreground">
                  {t("nft.contractAddress")}
                </div>
                <div className="flex flex-wrap gap-1 text-xs font-bold text-secondary">
                  {`${prefix} ${addressSplit.join(" ")}`}
                </div>
              </div>

              <FormField
                control={control}
                name="receiverAddress"
                render={({ field }) => (
                  <FormItem>
                    <Label>{t("transfer.sendTo")}</Label>
                    <div className="flex items-center gap-1">
                      <FormControl>
                        <Input
                          {...field}
                          aria-label={field.name}
                          autoComplete="off"
                          disabled={isSubmitting}
                          placeholder={t("transfer.receiverPlaceholder")}
                        />
                      </FormControl>
                      <RecipientPicker
                        open={pickerOpen}
                        onOpenChange={setPickerOpen}
                        onSelect={(address) => {
                          form.setValue("receiverAddress", address, {
                            shouldValidate: true,
                          });
                        }}
                      />
                    </div>
                    <FormDescription>
                      {t("transfer.receiverDescription")}
                    </FormDescription>
                    {qrnsResolving && (
                      <p className="flex items-center gap-1 text-xs text-muted-foreground">
                        <Loader className="h-3 w-3 animate-spin" />
                        {t("transfer.qrnsResolving")}
                      </p>
                    )}
                    {resolvedAddress && !qrnsResolving && (
                      <p className="text-xs text-green-500">
                        → {resolvedAddress}
                      </p>
                    )}
                    {qrnsError && !qrnsResolving && (
                      <p className="text-xs text-destructive">{qrnsError}</p>
                    )}
                    {isReceiverNftContract && (
                      <p
                        role="alert"
                        className="text-xs font-medium text-amber-500"
                      >
                        {t("nft.warningReceiverIsContract")}
                      </p>
                    )}
                    <FormMessage />
                  </FormItem>
                )}
              />
              {feeReceiver && (
                <div className="text-xs text-muted-foreground">
                  {feeEstimate.isLoading ? (
                    <span className="flex items-center gap-1">
                      <Loader className="h-3 w-3 animate-spin" />
                      {t("gasFee.estimating")}
                    </span>
                  ) : feeEstimate.error ? (
                    <span className="text-destructive">
                      {t("nft.feeUnavailable", { error: feeEstimate.error })}
                    </span>
                  ) : feeEstimate.fee ? (
                    t("gasFee.estimated", {
                      amount: getOptimalGasFee(feeEstimate.fee),
                    })
                  ) : null}
                </div>
              )}
              {feeRefreshMessage && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {feeRefreshMessage}
                </p>
              )}
              {highFeeToConfirm !== undefined && (
                <p role="alert" className="text-sm font-medium text-destructive">
                  {t("transfer.highFeeConfirm", {
                    fee: planckToQuantaText(highFeeToConfirm),
                  })}
                </p>
              )}
            </CardContent>
            <CardFooter className="gap-4">
              <Button
                className="w-full"
                type="button"
                variant="outline"
                onClick={() => navigate(-1)}
              >
                <X className="mr-2 h-4 w-4" />
                {t("transfer.cancelButton")}
              </Button>
              <Button
                disabled={
                  isSubmitting ||
                  !isValid ||
                  qrnsResolving ||
                  (isQrnsName(watchedReceiver) && !resolvedAddress)
                }
                className="w-full"
              >
                {isSubmitting ? (
                  <Loader className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Send className="mr-2 h-4 w-4" />
                )}
                {isSubmitting ? t("nft.sendingNft") : t("nft.sendNftButton")}
              </Button>
            </CardFooter>
          </Card>
        </div>
      </form>
    </Form>
  );
});

export default NFTTransfer;

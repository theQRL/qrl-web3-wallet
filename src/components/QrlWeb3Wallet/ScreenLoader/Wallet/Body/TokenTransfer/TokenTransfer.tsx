import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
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
import { NATIVE_TOKEN } from "@/constants/nativeToken";
import {
  QRC_20_CONTRACT_ABI,
  QRC_20_TOKEN_UNITS_OF_GAS,
} from "@/constants/qrc20Token";
import { formatFiatCompact } from "@/functions/formatFiat";
import { parseBalanceValue } from "@/functions/parseBalanceValue";
import { quantaToPlanck, toTokenBaseUnits } from "@/functions/toTokenBaseUnits";
import {
  FeeGuardError,
  type FeeGuardErrorCode,
  type FeeQuote,
  type FeeSigningOptions,
  planckToQuantaText,
} from "@/functions/transactionFeeGuard";
import { ROUTES } from "@/router/router";
import { BALANCE_UNAVAILABLE } from "@/stores/qrlStore";
import { useStore } from "@/stores/store";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import AddressUtil from "@/utilities/addressUtil";
import { isSuccessfulReceiptStatus } from "@/utilities/receiptStatusUtil";
import StorageUtil from "@/utilities/storageUtil";
import { isQrnsName, resolveQrnsName } from "@/utilities/qrnsResolver";
import { zodResolver } from "@hookform/resolvers/zod";
import { utils, qrl } from "@theqrl/web3";
import { BigNumber } from "bignumber.js";
import { Loader, Send, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useRef, useState } from "react";
import { useForm } from "react-hook-form";
import { useLocation, useNavigate } from "react-router-dom";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { z } from "zod";
import type { GasFeeOverrides } from "@/types/gasFee";
import BackButton from "../../../Shared/BackButton/BackButton";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";
import AccountAddressSection from "./AccountAddressSection/AccountAddressSection";
import { GasFeeSelector } from "./GasFeeNotice/GasFeeSelector";
import RecipientPicker from "./RecipientPicker/RecipientPicker";
import TokenDisplaySection from "./TokenDisplaySection/TokenDisplaySection";
import { NATIVE_TOKEN_UNITS_OF_GAS } from "@/constants/nativeToken";

const { Common } = qrl.accounts;

const createFormSchema = (t: TFunction) =>
  z
    .object({
      receiverAddress: z.string().min(1, t("validation.receiverRequired")),
      amount: z.coerce.number<number>().gt(0, t("validation.amountPositive")),
    })
    .refine(
      (fields) =>
        AddressUtil.isQrlAddress(fields.receiverAddress.trim()) ||
        isQrnsName(fields.receiverAddress),
      {
        error: t("validation.addressInvalid"),
        path: ["receiverAddress"],
      },
    )
    // Nobody holds the key of the zero address: what is sent there is lost.
    .refine(
      (fields) => !AddressUtil.isZeroAddress(fields.receiverAddress),
      {
        error: t("validation.zeroAddress"),
        path: ["receiverAddress"],
      },
    );

const TokenTransfer = observer(() => {
  const { t } = useTranslation();
  const FormSchema = createFormSchema(t);
  const { state } = useLocation();
  const navigate = useNavigate();
  const {
    lockStore,
    qrlStore,
    ledgerStore,
    transactionHistoryStore,
    priceStore,
    settingsStore,
  } = useStore();
  const { getAccountSeed } = lockStore;
  const {
    activeAccount,
    signNativeToken,
    fetchAccounts,
    signQrc20Token,
    sendRawTransaction,
    qrlInstance,
    getSigningChainId,
    getSigningFees,
    getAccountBalance,
  } = qrlStore;
  const { accountAddress } = activeAccount;
  const accountBalance = getAccountBalance(accountAddress);

  const [isQrc20Token, setIsQrc20Token] = useState(false);
  const [tokenContractAddress, setTokenContractAddress] = useState("");
  const [tokenDecimals, setTokenDecimals] = useState(0);
  const [tokenImage, setTokenImage] = useState(NATIVE_TOKEN.image);
  const [tokenBalance, setTokenBalance] = useState("");
  const [tokenName, setTokenName] = useState(NATIVE_TOKEN.name);
  const [tokenSymbol, setTokenSymbol] = useState(NATIVE_TOKEN.symbol);
  const [estimatedGasFee, setEstimatedGasFee] = useState("");
  const [balanceError, setBalanceError] = useState("");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [gasFeeOverrides, setGasFeeOverrides] = useState<
    GasFeeOverrides | undefined
  >();
  const [resolvedAddress, setResolvedAddress] = useState<string | null>(null);
  const [resolvedName, setResolvedName] = useState<string | null>(null);
  const [qrnsResolving, setQrnsResolving] = useState(false);
  const [qrnsError, setQrnsError] = useState<string | null>(null);
  // The fee values behind the fee the selector displays: these are signed.
  const [feeQuote, setFeeQuote] = useState<FeeQuote | undefined>();
  const [feeRefreshKey, setFeeRefreshKey] = useState(0);
  // Why nothing was signed and the fee is fetched again. Not an error of
  // the amount field: that would keep the form invalid, and sending
  // disabled, after the new fee is displayed.
  const [feeRefreshMessage, setFeeRefreshMessage] = useState("");
  // The total fee, in planck, the user was shown as unusually high. Sending
  // again confirms a fee up to this figure, and nothing above it.
  const [highFeeToConfirm, setHighFeeToConfirm] = useState<
    bigint | undefined
  >();
  const feeSigningOptions = (): FeeSigningOptions => ({
    feeQuote,
    confirmedMaxFee: highFeeToConfirm,
  });
  const isBalanceUnavailable =
    accountBalance === BALANCE_UNAVAILABLE ||
    (isQrc20Token && tokenBalance === BALANCE_UNAVAILABLE);

  type SignResult = {
    transactionHash?: string;
    rawTransaction?: string;
    error: string;
    nonce?: number;
    maxFeePerGas?: string;
    maxPriorityFeePerGas?: string;
    gasLimit?: number;
    data?: string;
    value?: string;
    errorCode?: FeeGuardErrorCode;
    refusedMaxFee?: string;
    chainId?: string;
  };

  const ledgerSigningError = (error: unknown): Partial<SignResult> => ({
    error: error instanceof Error ? error.message : String(error),
    ...(error instanceof FeeGuardError && {
      errorCode: error.code,
      refusedMaxFee: error.maxFee.toString(),
    }),
  });

  const signNativeTokenLocal = async (
    formData: z.infer<typeof FormSchema>,
    amountText: string,
  ): Promise<SignResult> => {
    const isLedgerAccount = ledgerStore.isLedgerAccount(accountAddress);
    if (isLedgerAccount) {
      return await signNativeTokenWithLedger(formData, amountText);
    } else {
      const seed = await getAccountSeed(accountAddress);
      return await signNativeToken(
        accountAddress,
        formData.receiverAddress,
        amountText,
        seed,
        gasFeeOverrides,
        feeSigningOptions(),
      );
    }
  };

  const signNativeTokenWithLedger = async (
    formData: z.infer<typeof FormSchema>,
    amountText: string,
  ): Promise<SignResult> => {
    let result: SignResult = { error: "" };

    try {
      // The chain ID of the wallet's stored active chain, never the node's
      // answer; signing is refused when the node reports another one.
      const chainId = await getSigningChainId();
      // The fee values the form displayed, within the fee bound.
      const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
        await getSigningFees(
          gasFeeOverrides?.tier === "advanced" && gasFeeOverrides.gasLimit
            ? gasFeeOverrides.gasLimit
            : NATIVE_TOKEN_UNITS_OF_GAS,
          gasFeeOverrides,
          feeSigningOptions(),
        );
      const nonce = await qrlInstance?.getTransactionCount(accountAddress, "pending");

      const common = Common.custom({ chainId: Number(BigInt(chainId)) });
      const planck = quantaToPlanck(amountText);
      const txData = {
        nonce: `0x${(nonce ?? 0).toString(16)}`,
        maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
        gasLimit: `0x${BigInt(gasLimit).toString(16)}`,
        to: formData.receiverAddress,
        value: `0x${planck.toString(16)}`,
        data: "0x",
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
        value: planck.toString(),
        chainId,
      };
    } catch (error) {
      console.error("[TokenTransfer] Ledger signing failed:", error);
      result = { ...result, ...ledgerSigningError(error) };
    }

    return result;
  };

  const signQrc20TokenLocal = async (
    formData: z.infer<typeof FormSchema>,
    amountText: string,
  ): Promise<SignResult> => {
    const isLedgerAccount = ledgerStore.isLedgerAccount(accountAddress);
    if (isLedgerAccount) {
      return await signQrc20TokenWithLedger(formData, amountText);
    } else {
      const seed = await getAccountSeed(accountAddress);
      return await signQrc20Token(
        accountAddress,
        formData.receiverAddress,
        amountText,
        seed,
        tokenContractAddress,
        tokenDecimals,
        gasFeeOverrides,
        feeSigningOptions(),
      );
    }
  };

  const signQrc20TokenWithLedger = async (
    formData: z.infer<typeof FormSchema>,
    amountText: string,
  ): Promise<SignResult> => {
    let result: SignResult = { error: "" };

    try {
      if (!qrlInstance?.Contract) {
        throw new Error("Blockchain connection not available");
      }

      const contract = new qrlInstance.Contract(
        QRC_20_CONTRACT_ABI,
        tokenContractAddress,
      );
      const contractTransfer = contract.methods.transfer(
        formData.receiverAddress,
        toTokenBaseUnits(amountText, tokenDecimals),
      );
      const encodedData = contractTransfer.encodeABI();
      const chainId = await getSigningChainId();
      const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
        await getSigningFees(
          gasFeeOverrides?.tier === "advanced" && gasFeeOverrides.gasLimit
            ? gasFeeOverrides.gasLimit
            : QRC_20_TOKEN_UNITS_OF_GAS,
          gasFeeOverrides,
          feeSigningOptions(),
        );
      const nonce = await qrlInstance.getTransactionCount(accountAddress, "pending");

      const common = Common.custom({ chainId: Number(BigInt(chainId)) });
      const txData = {
        nonce: `0x${(nonce ?? 0).toString(16)}`,
        maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
        gasLimit: `0x${BigInt(gasLimit).toString(16)}`,
        to: tokenContractAddress,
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
      console.error("[TokenTransfer] Ledger QRC-20 signing failed:", error);
      result = { ...result, ...ledgerSigningError(error) };
    }

    return result;
  };

  async function onSubmit(formData: z.infer<typeof FormSchema>) {
    if (balanceError || isBalanceUnavailable) return;
    setFeeRefreshMessage("");
    // The amount as typed (a number would round a long one), read once: the
    // field can change or be reset while the transaction is being signed,
    // and what is signed must be what the history records. The address is
    // validated trimmed, so it is sent trimmed.
    const amountText = typedAmount();
    formData = {
      ...formData,
      receiverAddress: formData.receiverAddress.trim(),
    };
    try {
      // Send to the address that was resolved from the name now in the field.
      if (isQrnsName(formData.receiverAddress)) {
        if (
          !resolvedAddress ||
          resolvedName !== formData.receiverAddress.trim()
        ) {
          return;
        }
        formData = { ...formData, receiverAddress: resolvedAddress };
      }

      // A name can resolve to the zero address; the field's own check only
      // sees the name.
      if (AddressUtil.isZeroAddress(formData.receiverAddress)) {
        control.setError("receiverAddress", {
          message: t("validation.zeroAddress"),
        });
        return;
      }

      // What is signed is the fee the selector displayed. With the advanced
      // fields open the user's own values are signed instead.
      if (gasFeeOverrides?.tier !== "advanced" && !feeQuote) {
        setFeeRefreshKey((key) => key + 1);
        setFeeRefreshMessage(t("transfer.errorFeeNotDisplayed"));
        return;
      }

      // Step 1: Sign the transaction (fast — no blockchain wait)
      let signResult: SignResult;
      if (isQrc20Token) {
        signResult = await signQrc20TokenLocal(formData, amountText);
      } else {
        signResult = await signNativeTokenLocal(formData, amountText);
      }

      const {
        transactionHash,
        rawTransaction,
        error,
        nonce,
        maxFeePerGas,
        maxPriorityFeePerGas,
        gasLimit,
        data,
        value,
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
        // Nothing was signed. The selector fetches and shows the new fee.
        setFeeRefreshKey((key) => key + 1);
        setFeeRefreshMessage(t("transfer.errorFeeChanged"));
        return;
      }

      if (error) {
        control.setError("amount", {
          message: t("transfer.errorOccurred", { error }),
        });
        return;
      }

      if (!transactionHash || !rawTransaction) {
        control.setError("amount", {
          message: t("transfer.errorFailed"),
        });
        return;
      }

      // Step 2: Save as "pending" in transaction history, under the chain
      // the transaction was signed for.
      const chainId =
        signResult.chainId ?? (await StorageUtil.getActiveBlockChain()).chainId;
      const historyEntry: TransactionHistoryEntry = {
        id: transactionHash,
        from: accountAddress,
        to: formData.receiverAddress,
        amount: formData.amount,
        tokenSymbol,
        tokenName,
        isQrc20Token,
        tokenContractAddress,
        tokenDecimals,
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
        value,
      };
      await transactionHistoryStore.addTransaction(
        accountAddress,
        historyEntry,
      );

      // Step 3: Broadcast in background — don't await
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
          console.error("[TokenTransfer] Broadcast failed:", err);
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

      // Step 4: Navigate home immediately — TX is visible as "pending" in history
      await resetForm();
      navigate(ROUTES.TRANSACTION_HISTORY);
    } catch (error) {
      control.setError("amount", {
        message: t("transfer.errorOccurred", { error }),
      });
    }
  }

  const resetForm = async () => {
    setHighFeeToConfirm(undefined);
    await StorageUtil.clearTransactionValues();
    reset({ receiverAddress: "", amount: 0 });
  };

  const cancelTransaction = () => {
    resetForm();
    navigate(ROUTES.HOME);
  };

  const form = useForm<z.infer<typeof FormSchema>>({
    resolver: zodResolver(FormSchema),
    mode: "onChange",
    reValidateMode: "onChange",
    defaultValues: async () => {
      const storedTransactionValues = await StorageUtil.getTransactionValues();
      return {
        amount: storedTransactionValues?.amount ?? 0,
        receiverAddress: storedTransactionValues?.receiverAddress ?? "",
      };
    },
  });
  const {
    reset,
    handleSubmit,
    control,
    watch,
    formState: { isSubmitting, isValid },
  } = form;

  // The field holds the amount as the text that was typed. The number the
  // schema makes of it rounds an amount of more than 15 significant digits,
  // so an amount is converted from the text.
  const typedAmount = () => String(watch("amount"));

  useEffect(() => {
    (async () => {
      const shouldStartFresh = state?.shouldStartFresh;
      if (shouldStartFresh) {
        await resetForm();
      } else {
        const storedTransactionValues =
          await StorageUtil.getTransactionValues();
        const tokenDetailsFromStorage = storedTransactionValues?.tokenDetails;
        const tokenDetailsFromState = state?.tokenDetails;
        let tokenDetails = {
          isQrc20Token,
          tokenContractAddress,
          tokenDecimals,
          tokenImage,
          tokenBalance,
          tokenName,
          tokenSymbol,
        };

        if (tokenDetailsFromState) {
          await resetForm();
          setIsQrc20Token(tokenDetailsFromState?.isQrc20Token);
          setTokenContractAddress(tokenDetailsFromState?.tokenContractAddress);
          setTokenDecimals(tokenDetailsFromState?.tokenDecimals);
          setTokenImage(tokenDetailsFromState?.tokenImage);
          setTokenBalance(tokenDetailsFromState?.tokenBalance);
          setTokenName(tokenDetailsFromState?.tokenName);
          setTokenSymbol(tokenDetailsFromState?.tokenSymbol);
          tokenDetails = { ...tokenDetailsFromState };
        } else if (tokenDetailsFromStorage) {
          setIsQrc20Token(tokenDetailsFromStorage?.isQrc20Token ?? false);
          setTokenContractAddress(
            tokenDetailsFromStorage?.tokenContractAddress,
          );
          setTokenDecimals(tokenDetailsFromStorage?.tokenDecimals);
          setTokenImage(tokenDetailsFromStorage?.tokenImage);
          setTokenBalance(tokenDetailsFromStorage?.tokenBalance);
          setTokenName(tokenDetailsFromStorage?.tokenName);
          setTokenSymbol(tokenDetailsFromStorage?.tokenSymbol);
          tokenDetails = { ...tokenDetailsFromStorage };
        }

        await StorageUtil.setTransactionValues({
          amount: watch().amount,
          receiverAddress: watch().receiverAddress,
          tokenDetails,
        });
      }
    })();
  }, []);

  useEffect(() => {
    const formWatchSubscription = watch(async (value) => {
      await StorageUtil.setTransactionValues({
        ...value,
        tokenDetails: {
          isQrc20Token,
          tokenContractAddress,
          tokenDecimals,
          tokenImage,
          tokenBalance,
          tokenName,
          tokenSymbol,
        },
      });
    });
    return () => formWatchSubscription.unsubscribe();
  }, [
    watch,
    isQrc20Token,
    tokenContractAddress,
    tokenDecimals,
    tokenImage,
    tokenBalance,
    tokenName,
    tokenSymbol,
  ]);

  const watchedAmount = watch("amount");
  useEffect(() => {
    if (isBalanceUnavailable) {
      setBalanceError(t("transfer.errorBalanceUnavailable"));
      return;
    }
    if (!watchedAmount || watchedAmount <= 0 || !estimatedGasFee) {
      setBalanceError("");
      return;
    }

    const gasFee = new BigNumber(estimatedGasFee);
    const sendAmount = new BigNumber(watchedAmount);
    const nativeBalance = parseBalanceValue(accountBalance);

    if (isQrc20Token) {
      const tokenBal = parseBalanceValue(tokenBalance);
      if (sendAmount.isGreaterThan(tokenBal)) {
        setBalanceError(t("transfer.errorInsufficientToken", { tokenSymbol }));
        return;
      }
      if (gasFee.isGreaterThan(nativeBalance)) {
        setBalanceError(t("transfer.errorInsufficientGas"));
        return;
      }
    } else {
      const totalCost = sendAmount.plus(gasFee);
      if (totalCost.isGreaterThan(nativeBalance)) {
        setBalanceError(t("transfer.errorInsufficientBalance"));
        return;
      }
    }

    setBalanceError("");
  }, [
    watchedAmount,
    estimatedGasFee,
    tokenBalance,
    isQrc20Token,
    accountAddress,
    accountBalance,
    isBalanceUnavailable,
    t,
  ]);

  const watchedReceiver = watch("receiverAddress");
  // Tokens sent to the token's own contract are, as a rule, lost.
  const isReceiverTokenContract =
    isQrc20Token &&
    !!tokenContractAddress &&
    AddressUtil.isSameQrlAddress(
      resolvedAddress ?? watchedReceiver ?? "",
      tokenContractAddress,
    );
  // The fee is estimated for the address that will be signed: the field's
  // address or, for a name, the address resolved from the name now in the
  // field. Until a name has resolved there is no address to estimate for.
  const trimmedReceiver = (watchedReceiver ?? "").trim();
  const feeReceiver = isQrnsName(trimmedReceiver)
    ? resolvedAddress && resolvedName === trimmedReceiver
      ? resolvedAddress
      : ""
    : trimmedReceiver;
  useEffect(() => {
    setFeeRefreshMessage("");
  }, [feeReceiver, watchedAmount]);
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

  return (
    <Form {...form}>
      <form className="w-full" onSubmit={handleSubmit(onSubmit)}>
        <CircuitBackground />
        <div className="relative z-10 p-8">
          <BackButton />
          <Card className="w-full">
            <CardHeader className="flex flex-col gap-4 pb-4">
              <TokenDisplaySection
                tokenImage={tokenImage}
                tokenName={tokenName}
                tokenSymbol={tokenSymbol}
              />
            </CardHeader>
            <CardContent className="flex flex-col gap-8 pt-6">
              <div className="flex flex-col gap-1">
                <Label className="text-lg">{t("transfer.activeAccount")}</Label>
                <AccountAddressSection tokenBalance={tokenBalance} />
              </div>
              <div className="flex flex-col gap-2">
                <Label className="text-lg">
                  {t("transfer.makeTransaction")}
                </Label>
                <div className="flex flex-col gap-4">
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
                          <p className="text-xs text-destructive">
                            {qrnsError}
                          </p>
                        )}
                        {isReceiverTokenContract && (
                          <p
                            role="alert"
                            className="text-xs font-medium text-amber-500"
                          >
                            {t("transfer.warningReceiverIsTokenContract", {
                              tokenSymbol,
                            })}
                          </p>
                        )}
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <div className="flex items-start gap-4">
                    <FormField
                      control={control}
                      name="amount"
                      render={({ field }) => (
                        <FormItem>
                          <Label>{t("transfer.amountLabel")}</Label>
                          <FormControl>
                            <Input
                              {...field}
                              aria-label={field.name}
                              autoComplete="off"
                              disabled={isSubmitting}
                              placeholder={t("transfer.amountPlaceholder")}
                              type="number"
                              step="any"
                              onWheel={(e) =>
                                (e.target as HTMLInputElement).blur()
                              }
                            />
                          </FormControl>
                          <FormDescription>
                            {t("transfer.amountDescription")}
                            {!isQrc20Token &&
                              settingsStore.showBalanceAndPrice &&
                              priceStore.getPrice(settingsStore.currency) > 0 &&
                              field.value > 0 && (
                                <span className="ml-1 text-muted-foreground">
                                  {formatFiatCompact(
                                    field.value,
                                    priceStore.getPrice(settingsStore.currency),
                                    settingsStore.currency,
                                  )}
                                </span>
                              )}
                          </FormDescription>
                          <FormMessage />
                          {balanceError && (
                            <p className="text-sm font-medium text-destructive">
                              {balanceError}
                            </p>
                          )}
                        </FormItem>
                      )}
                    />
                    <div className="w-8 pt-8 text-lg">{tokenSymbol}</div>
                  </div>
                  <GasFeeSelector
                    isQrc20Token={isQrc20Token}
                    tokenContractAddress={tokenContractAddress}
                    tokenDecimals={tokenDecimals}
                    from={accountAddress}
                    to={feeReceiver}
                    value={watch().amount}
                    disabled={isSubmitting}
                    onOverridesChange={setGasFeeOverrides}
                    onGasFeeCalculated={setEstimatedGasFee}
                    onFeeQuoteChange={setFeeQuote}
                    refreshKey={feeRefreshKey}
                  />
                  {feeRefreshMessage && (
                    <p
                      role="alert"
                      className="text-sm font-medium text-destructive"
                    >
                      {feeRefreshMessage}
                    </p>
                  )}
                  {highFeeToConfirm !== undefined && (
                    <p
                      role="alert"
                      className="text-sm font-medium text-destructive"
                    >
                      {t("transfer.highFeeConfirm", {
                        fee: planckToQuantaText(highFeeToConfirm),
                      })}
                    </p>
                  )}
                </div>
              </div>
            </CardContent>
            <CardFooter className="gap-4">
              <Button
                className="w-full"
                type="button"
                variant="outline"
                onClick={() => cancelTransaction()}
              >
                <X className="mr-2 h-4 w-4" />
                {t("transfer.cancelButton")}
              </Button>
              <Button
                disabled={
                  isSubmitting ||
                  !isValid ||
                  !!balanceError ||
                  isBalanceUnavailable ||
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
                {isSubmitting
                  ? t("transfer.sendingButton", { tokenSymbol })
                  : t("transfer.sendButton", { tokenSymbol })}
              </Button>
            </CardFooter>
          </Card>
        </div>
      </form>
    </Form>
  );
});

export default TokenTransfer;

import { Button } from "@/components/UI/Button";
import { Label } from "@/components/UI/Label";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/UI/Tooltip";
import { useStore } from "@/stores/store";
import StringUtil, { sanitizeForDisplay } from "@/utilities/stringUtil";
import { MLDSA87, ExtendedSeed } from "@theqrl/wallet.js";
import { bytesToHex } from "@theqrl/web3-utils";
import { parseAndValidateSeed } from "@theqrl/web3-qrl-accounts";
import { Copy } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useTranslation } from "react-i18next";
import { useEffect, useMemo, useState } from "react";
import { readPersonalSignMessage } from "@/scripts/utils/personalSignMessage";
import { revalidateAuthorizedDAppRequest } from "@/scripts/utils/restrictedMethodsMiddlewareUtils";

const PersonalSign = observer(() => {
  const { t } = useTranslation();
  const { lockStore, qrlStore, dAppRequestStore } = useStore();
  const { getAccountSeed } = lockStore;
  const { qrlInstance, qrlConnection } = qrlStore;
  const { isConnected } = qrlConnection;
  const {
    dAppRequestData,
    setOnPermissionCallBack,
    setCanProceed,
    addToResponseData,
  } = dAppRequestStore;

  const params = dAppRequestData?.params;
  // One reading of the message, by the signer's own rule, for the screen
  // and for the signature: the bytes shown are the bytes signed.
  // CIPH-QRLWEXT-8.
  const rawMessage: unknown = params?.[0];
  const message = useMemo(() => readPersonalSignMessage(rawMessage), [rawMessage]);
  const [isHexViewChosen, setIsHexViewChosen] = useState(false);
  // Bytes that do not read as text are shown as hex, with no text view.
  const isBinary = message?.isBinary ?? false;
  const isHexView = isBinary || isHexViewChosen;
  const { sanitized: sanitizedText, hadHidden: hasHiddenChars } =
    sanitizeForDisplay(message?.text ?? "");
  const challenge = isHexView ? (message?.hex ?? "") : sanitizedText;
  const byteCount = message?.bytes.length ?? 0;
  const rawFromAddress: unknown = params?.[1];
  const fromAddress = typeof rawFromAddress === "string" ? rawFromAddress : "";
  const { prefix: prefixFromAddress, addressSplit: addressSplitFromAddress } =
    StringUtil.getSplitAddress(fromAddress);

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
          await personalSign();
        }
      };
      setOnPermissionCallBack(
        onPermissionCallBack,
        dAppRequestData?.requestId,
      );
    }
  }, [isConnected, dAppRequestData]);

  const copyMessage = () => {
    navigator.clipboard.writeText(challenge);
  };

  const personalSign = async () => {
    try {
      const seed = await getAccountSeed(fromAddress ?? "");
      const addressFromSeed =
        qrlInstance?.accounts.seedToAccount(seed)?.address;
      if (fromAddress.toLowerCase() !== addressFromSeed?.toLowerCase()) {
        throw new Error("Account seed did not match with the address");
      }
      // Read again from the request at signing time, by the same rule, and
      // handed to the signer as the hex of the bytes that were shown.
      const messageToSign = readPersonalSignMessage(dAppRequestData?.params?.[0]);
      if (!messageToSign) {
        throw new Error("The message of the request cannot be signed");
      }
      const signature = qrlInstance?.accounts.sign(
        messageToSign.hex,
        seed,
      )?.signature;

      const seedUint8Array = parseAndValidateSeed(seed);
      const extSeed = new ExtendedSeed(seedUint8Array);
      const acc = MLDSA87.newWalletFromExtendedSeed(extSeed);
      const publicKey = bytesToHex(acc.getPK());

      if (signature && publicKey) {
        addToResponseData({
          signature,
          publicKey,
        });
      } else {
        throw new Error("Message data could not be signed");
      }
    } catch (error) {
      addToResponseData({ error });
    }
  };

  const canSign = message !== undefined;
  useEffect(() => {
    setCanProceed(canSign);
  }, [canSign]);

  return (
    <div className="flex flex-col gap-2 rounded-md p-2">
      <div className="flex flex-col gap-1">
        <div>{t('dapp.signature.fromAddress')}</div>
        <div className="w-64 font-bold text-secondary">{`${prefixFromAddress} ${addressSplitFromAddress.join(" ")}`}</div>
      </div>
      <div className="flex flex-col gap-1">
        <div>{t('dapp.signature.message')}</div>
        {!message && (
          <div className="text-xs text-destructive" role="alert">
            {t('dapp.signature.unsignable')}
          </div>
        )}
        {message && (
          <div className="text-xs opacity-80">
            {t('dapp.signature.byteCount', { count: byteCount })}
          </div>
        )}
        {isBinary && (
          <div className="text-xs text-yellow-600">
            {t('dapp.signature.binary')}
          </div>
        )}
        {!isHexView && hasHiddenChars && (
          <div className="text-xs text-red-600">
            Warning: this message contained hidden formatting characters
            (bidirectional, zero-width, or control); they have been removed
            from the display. The bytes signed will still include them.
          </div>
        )}
        <div className="flex justify-between gap-2">
          {/* The whole message can be read: line breaks are kept and the
              box scrolls, it does not cut off. */}
          <div
            className={
              isHexView
                ? "max-h-[8rem] w-full overflow-y-auto whitespace-pre-wrap break-all font-mono font-bold text-secondary"
                : "max-h-[8rem] w-full overflow-y-auto whitespace-pre-wrap break-words font-bold text-secondary"
            }
            tabIndex={0}
            aria-label={t('dapp.signature.message')}
            data-testid="personal-sign-message"
          >
            {challenge}
          </div>
          <Tooltip delayDuration={0}>
            <TooltipTrigger asChild>
              <Button
                className="h-7 w-8 hover:text-secondary"
                variant="outline"
                size="icon"
                aria-label="Copy message"
                onClick={copyMessage}
              >
                <Copy size="16" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">
              <Label>{t('dapp.signature.copyMessage')}</Label>
            </TooltipContent>
          </Tooltip>
        </div>
        {message && !isBinary && (
          <Button
            className="h-7 w-fit px-2 text-xs"
            variant="outline"
            type="button"
            onClick={() => {
              setIsHexViewChosen((chosen) => !chosen);
            }}
          >
            {isHexViewChosen
              ? t('dapp.signature.showText')
              : t('dapp.signature.showHex')}
          </Button>
        )}
      </div>
    </div>
  );
});

export default PersonalSign;

import { Button } from "@/components/UI/Button";
import { Card, CardContent, CardFooter } from "@/components/UI/Card";
import { useApprovalArming } from "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/useApprovalArming";
import { useStore } from "@/stores/store";
import { Check, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useTranslation } from "react-i18next";
import ChainBadge from "../../../Wallet/Header/ChainBadge/ChainBadge";
import WatchAssetInfo from "./WatchAssetInfo/WatchAssetInfo";
import StorageUtil from "@/utilities/storageUtil";
import WatchAssetVerification from "./WatchAssetVerification/WatchAssetVerification";

const WatchAssetContent = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore, qrlStore } = useStore();
  const { activeAccount } = qrlStore;
  const { accountAddress } = activeAccount;
  const {
    onPermission,
    approvalProcessingStatus,
    setOnPermissionCallBack,
    dAppRequestData,
    addToResponseData,
  } = dAppRequestStore;
  const { isProcessing } = approvalProcessingStatus;
  // The confirm button stays disabled for a moment after the request
  // appears and after the window regains focus. CIPH-QRLWEXT-16.
  const { isArmed, isArmedNow } = useApprovalArming(dAppRequestData?.requestId);

  const paramsObject = dAppRequestData?.params?.[0];
  const tokenContract = paramsObject?.options;

  const addBlockchain = async () => {
    const onPermissionCallBack = async (hasApproved: boolean) => {
      if (hasApproved) {
        // The service worker stores checked parameters. A stored request
        // of another shape adds nothing.
        const decimals: unknown = tokenContract?.decimals;
        if (
          typeof tokenContract?.address !== "string" ||
          typeof tokenContract?.symbol !== "string" ||
          typeof decimals !== "number" ||
          !Number.isInteger(decimals) ||
          decimals < 0 ||
          decimals > 36
        ) {
          return;
        }
        await StorageUtil.setTokenContractsList(accountAddress, {
          address: tokenContract.address,
          symbol: tokenContract.symbol,
          decimals,
          image:
            typeof tokenContract?.image === "string" ? tokenContract.image : "",
        });
        addToResponseData({ result: true });
      }
    };
    setOnPermissionCallBack(
      onPermissionCallBack,
      dAppRequestData?.requestId,
    );
    await onPermission(true);
  };

  return (
    <Card className="w-full">
      <div className="flex justify-center pt-6">
        <ChainBadge isDisabled={true} />
      </div>
      <div className="p-6">
        <div>{t('dapp.watchAsset.description')}</div>
      </div>
      <CardContent className="space-y-6">
        <WatchAssetInfo />
        <WatchAssetVerification />
        <div className="font-bold">{t('dapp.watchAsset.question')}</div>
      </CardContent>
      <CardFooter className="grid grid-cols-2 gap-4">
        <Button
          className="w-full"
          variant="outline"
          type="button"
          disabled={isProcessing}
          aria-label="No"
          onClick={() => onPermission(false)}
        >
          <X className="mr-2 h-4 w-4" />
          {t('dapp.no')}
        </Button>
        <Button
          className="w-full"
          type="button"
          disabled={isProcessing || !isArmed}
          aria-label="Yes"
          onClick={() => {
            if (isArmedNow()) void addBlockchain();
          }}
        >
          <Check className="mr-2 h-4 w-4" />
          {t('dapp.yes')}
        </Button>
      </CardFooter>
    </Card>
  );
});

export default WatchAssetContent;

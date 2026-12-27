import { Button } from "@/components/UI/Button";
import { Card, CardContent, CardFooter } from "@/components/UI/Card";
import { useApprovalArming } from "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/useApprovalArming";
import { useStore } from "@/stores/store";
import { Check, X } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useTranslation } from "react-i18next";
import AddQrlChainInfo from "./AddQrlChainInfo/AddQrlChainInfo";
import { BlockchainBaseDataType } from "@/configuration/qrlBlockchainConfig";
import { isSafeImageUrl } from "@/utilities/remoteUrlUtil";
import StorageUtil from "@/utilities/storageUtil";
import {
  firstAcceptableUrl,
  includeChainForUrlOrigin,
  parseAcceptableUrl,
} from "@/scripts/utils/restrictedMethodsMiddlewareUtils";

const AddQrlChainContent = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore, qrlStore } = useStore();
  const { addChain } = qrlStore;
  const {
    dAppRequestData,
    onPermission,
    approvalProcessingStatus,
    setOnPermissionCallBack,
    addToResponseData,
  } = dAppRequestStore;
  const { isProcessing } = approvalProcessingStatus;
  // The confirm button stays disabled for a moment after the request
  // appears and after the window regains focus. CIPH-QRLWEXT-16.
  const { isArmed, isArmedNow } = useApprovalArming(dAppRequestData?.requestId);

  const addBlockchain = async () => {
    const onPermissionCallBack = async (hasApproved: boolean) => {
      if (hasApproved) {
        const blockchain = dAppRequestData
          ?.params?.[0] as BlockchainBaseDataType;
        // Only RPC URLs that pass the URL policy are stored, in their
        // normalised form: any stored URL can later be made the endpoint in
        // use. The service worker refuses a request with a URL that does
        // not pass; this is the second check. CIPH-QRLWEXT-19.
        const acceptableRpcUrls = (blockchain?.rpcUrls ?? [])
          .map((rpcUrl) => parseAcceptableUrl(rpcUrl))
          .filter((rpcUrl): rpcUrl is string => rpcUrl !== undefined);
        // Icon URLs the wallet would not request are not stored. The
        // service worker drops them from the request; this is the second
        // check. CIPH-QRLWEXT-18.
        const safeIconUrls = (blockchain?.iconUrls ?? []).filter((iconUrl) =>
          isSafeImageUrl(iconUrl),
        );
        const { chainFound, updatedChainList } = await addChain({
          chainName: blockchain?.chainName,
          chainId: blockchain?.chainId,
          nativeCurrency: blockchain?.nativeCurrency,
          rpcUrls: Array.from(new Set(acceptableRpcUrls)),
          blockExplorerUrls: blockchain?.blockExplorerUrls,
          iconUrls: safeIconUrls,
          // The live endpoint is the first URL that passes the URL policy,
          // in the normalised form the check parsed (the HTTP provider
          // refuses the surrounding whitespace that the check itself
          // ignores). The approval shows this URL.
          defaultRpcUrl: firstAcceptableUrl(blockchain?.rpcUrls) ?? "",
          defaultBlockExplorerUrl: blockchain?.blockExplorerUrls?.[0] ?? "",
          defaultIconUrl: safeIconUrls[0] ?? "",
          isTestnet: false,
          isCustomChain: true,
        });
        if (!chainFound) {
          await StorageUtil.setAllBlockChains(updatedChainList);
          await includeChainForUrlOrigin({
            urlOrigin: dAppRequestData?.requestData?.senderData?.url ?? "",
            chainId: blockchain?.chainId,
          });
          // The chain is added, not made the active chain: the approval
          // asked about adding it. A site that wants the wallet on it calls
          // wallet_switchQRLChain, which asks the user. CIPH-QRLWEXT-1.
        }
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
      <div className="p-6">
        <div className="mb-1 text-xs font-bold">{t('dapp.addChain.title')}</div>
        <div>
          {t('dapp.addChain.description')}
        </div>
      </div>
      <CardContent className="space-y-6">
        <AddQrlChainInfo />
        <div className="text-xs opacity-80">{t('dapp.addChain.noSwitch')}</div>
        <div className="font-bold">{t('dapp.addChain.question')}</div>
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

export default AddQrlChainContent;

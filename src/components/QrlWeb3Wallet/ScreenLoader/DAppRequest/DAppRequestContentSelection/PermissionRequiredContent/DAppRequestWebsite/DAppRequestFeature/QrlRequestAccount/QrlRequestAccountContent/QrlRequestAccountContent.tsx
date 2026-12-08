import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/UI/tabs";
import { useStore } from "@/stores/store";
import { observer } from "mobx-react-lite";
import { useTranslation } from "react-i18next";
import { useEffect, useRef, useState } from "react";
import QrlRequestAccountAccountSelection from "./QrlRequestAccountAccountSelection/QrlRequestAccountAccountSelection";
import QrlRequestAccountBlockchainSelection from "./QrlRequestAccountBlockchainSelection/QrlRequestAccountBlockchainSelection";
import StorageUtil from "@/utilities/storageUtil";
import { BlockchainDataType } from "@/configuration/qrlBlockchainConfig";

const QrlRequestAccountContent = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore } = useStore();
  const {
    addToResponseData,
    setCanProceed,
    setOnPermissionCallBack,
  } = dAppRequestStore;

  const [isLoadingBlockchains, setIsLoadingBlockchains] = useState(true);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [allBlockchains, setAllBlockchains] = useState<BlockchainDataType[]>(
    [],
  );
  const [selectedBlockchains, setSelectedBlockchains] = useState<
    BlockchainDataType[]
  >([]);
  // Set once the user ticks or unticks an entry: the origin's grants only
  // seed a selection the user has not touched yet, so a slow read cannot
  // undo their choice.
  const accountsEditedRef = useRef(false);
  const blockchainsEditedRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      let allBlockchains: BlockchainDataType[] = [];
      try {
        allBlockchains = await StorageUtil.getAllBlockChains();
      } catch (error) {
        console.warn("QrlWeb3Wallet: could not read the blockchains", error);
      }
      // Seed from the grants held by the origin that made *this* request, not by
      // whatever tab happens to be active. A request from a cross-origin iframe or
      // a background tab used to arrive pre-ticked with the victim dApp's accounts,
      // turning the grant into a single frictionless click. See CIPH-QRLW326-6.
      // Grants that cannot be read seed nothing: the user picks from scratch.
      let grants: { accounts: string[]; blockchains: BlockchainDataType[] } = {
        accounts: [],
        blockchains: [],
      };
      try {
        grants = await dAppRequestStore.getRequestingOriginGrants();
      } catch (error) {
        console.warn("QrlWeb3Wallet: could not read the site's grants", error);
      }
      if (controller.signal.aborted) return;
      if (!accountsEditedRef.current) setSelectedAccounts(grants.accounts);
      setAllBlockchains(allBlockchains);
      if (!blockchainsEditedRef.current) {
        setSelectedBlockchains(grants.blockchains);
      }
      setIsLoadingBlockchains(false);
    })();
    return () => {
      controller.abort();
    };
  }, [dAppRequestStore, dAppRequestStore.dAppRequestData]);

  useEffect(() => {
    addToResponseData({
      accounts: selectedAccounts,
      blockchains: selectedBlockchains,
    });
    setCanProceed(!!selectedAccounts.length && !!selectedBlockchains.length);
  }, [selectedAccounts, selectedBlockchains]);

  // Register an explicit no-op handler for this request.
  //
  // Granting the connection is done by the service worker's post-approval branch
  // from `responseData`, so there is genuinely nothing for this screen to do on
  // approval. Registering anyway is the point: this was the only approval screen
  // that installed no handler, so whatever the previous request had installed
  // stayed live and was executed by the user's click on *this* prompt.
  useEffect(() => {
    setOnPermissionCallBack(
      () => Promise.resolve(),
      dAppRequestStore.dAppRequestData?.requestId,
    );
  }, [setOnPermissionCallBack, dAppRequestStore.dAppRequestData]);

  const onAccountSelection = (selectedAccount: string, checked: boolean) => {
    accountsEditedRef.current = true;
    let updatedAccounts = selectedAccounts;
    if (checked) {
      updatedAccounts = Array.from(
        new Set([...updatedAccounts, selectedAccount]),
      );
    } else {
      updatedAccounts = updatedAccounts.filter(
        (account) => account !== selectedAccount,
      );
    }
    setSelectedAccounts(updatedAccounts);
  };

  const onBlockchainSelection = (
    selectedBlockchain: BlockchainDataType,
    checked: boolean,
  ) => {
    blockchainsEditedRef.current = true;
    let updatedBlockchains = selectedBlockchains;
    if (checked) {
      updatedBlockchains = Array.from(
        new Set([...updatedBlockchains, selectedBlockchain]),
      );
    } else {
      updatedBlockchains = updatedBlockchains.filter(
        (blockchain) => blockchain.chainId !== selectedBlockchain.chainId,
      );
    }
    setSelectedBlockchains(updatedBlockchains);
  };

  return (
    <Tabs defaultValue="accounts">
      <TabsList className="w-full">
        <TabsTrigger
          value="accounts"
          className="w-full data-[state=active]:text-secondary"
        >
          {t('dapp.requestAccount.tabAccounts')}
        </TabsTrigger>
        <TabsTrigger
          value="blockchains"
          className="w-full data-[state=active]:text-secondary"
        >
          {t('dapp.requestAccount.tabBlockchains')}
        </TabsTrigger>
      </TabsList>
      <TabsContent value="accounts" className="rounded-md p-2">
        <QrlRequestAccountAccountSelection
          selectedAccounts={selectedAccounts}
          onAccountSelection={onAccountSelection}
        />
      </TabsContent>
      <TabsContent value="blockchains" className="rounded-md p-2">
        <QrlRequestAccountBlockchainSelection
          isLoading={isLoadingBlockchains}
          allBlockchains={allBlockchains}
          selectedBlockchains={selectedBlockchains}
          onBlockchainSelection={onBlockchainSelection}
        />
      </TabsContent>
    </Tabs>
  );
});

export default QrlRequestAccountContent;

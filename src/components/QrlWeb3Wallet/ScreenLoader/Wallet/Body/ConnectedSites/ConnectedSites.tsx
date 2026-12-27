import { Button } from "@/components/UI/Button";
import { Card } from "@/components/UI/Card";
import { Label } from "@/components/UI/Label";
import type { ConnectedAccountsDataType } from "@/scripts/middlewares/middlewareTypes";
import { useStore } from "@/stores/store";
import GrantUtil from "@/utilities/grantUtil";
import { Unlink } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import BackButton from "../../../Shared/BackButton/BackButton";

/**
 * Every site that holds a grant, whatever tab is in front, each with a way
 * to revoke it. The connectivity screen shows the grant of the active tab
 * only, so a grant given to a site that is not open could not be seen or
 * withdrawn. CIPH-QRLWEXT-26.
 */
const ConnectedSites = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore } = useStore();
  const [grants, setGrants] = useState<ConnectedAccountsDataType[]>();
  const [loadFailed, setLoadFailed] = useState(false);
  const [revokingOrigin, setRevokingOrigin] = useState("");
  const [revokeFailedOrigin, setRevokeFailedOrigin] = useState("");

  // A read that fails is not an empty list: the grants are still there, so
  // the screen must not say that no site is connected.
  const loadGrants = useCallback(async () => {
    try {
      const allGrants = await GrantUtil.getAllGrants();
      setGrants(allGrants);
      setLoadFailed(false);
      return allGrants;
    } catch {
      setGrants(undefined);
      setLoadFailed(true);
      return undefined;
    }
  }, []);

  useEffect(() => {
    void loadGrants();
  }, [loadGrants]);

  const revoke = async (urlOrigin: string) => {
    setRevokingOrigin(urlOrigin);
    setRevokeFailedOrigin("");
    let failed = false;
    try {
      await dAppRequestStore.revokeOrigin(urlOrigin);
    } catch {
      failed = true;
    }
    const remaining = await loadGrants();
    // The stored grants decide: a revocation that failed after the grant
    // was removed has still disconnected the site.
    if (failed && remaining?.some((grant) => grant.urlOrigin === urlOrigin)) {
      setRevokeFailedOrigin(urlOrigin);
    }
    setRevokingOrigin("");
  };

  return (
    <div className="flex w-full flex-col gap-2 p-8">
      <BackButton />
      <div className="flex flex-col gap-2">
        <Label className="text-lg">{t("dapp.connectedSites.title")}</Label>
        <div className="text-sm opacity-80">
          {t("dapp.connectedSites.description")}
        </div>
        {loadFailed && (
          <Card className="flex flex-col gap-2 p-4">
            <p role="alert" className="text-sm font-medium text-destructive">
              {t("dapp.connectedSites.loadError")}
            </p>
            <Button
              className="w-full"
              variant="outline"
              type="button"
              onClick={() => {
                void loadGrants();
              }}
            >
              {t("dapp.connectedSites.retry")}
            </Button>
          </Card>
        )}
        {revokeFailedOrigin !== "" && (
          <p role="alert" className="text-sm font-medium text-destructive">
            {t("dapp.connectedSites.revokeError", {
              origin: revokeFailedOrigin,
            })}
          </p>
        )}
        {grants?.length === 0 && (
          <Card className="p-4">{t("dapp.connectedSites.none")}</Card>
        )}
        {grants?.map((grant) => (
          <Card
            key={grant.urlOrigin}
            className="flex flex-col gap-2 p-4"
            data-testid="connected-site"
          >
            <div className="break-all font-bold">{grant.urlOrigin}</div>
            <div className="flex flex-col gap-1 text-xs">
              <div className="opacity-80">
                {t("dapp.connectedSites.accounts", {
                  count: grant.accounts.length,
                })}
              </div>
              {grant.accounts.map((account) => (
                <div key={account} className="break-all font-mono">
                  {account}
                </div>
              ))}
              <div className="opacity-80">
                {t("dapp.connectedSites.chains", {
                  count: grant.blockchains.length,
                })}
              </div>
              {grant.blockchains.map((blockchain) => (
                <div key={blockchain.chainId} className="break-all">
                  {blockchain.chainName
                    ? `${blockchain.chainName} (${blockchain.chainId})`
                    : blockchain.chainId}
                </div>
              ))}
            </div>
            <Button
              className="w-full"
              variant="outline"
              type="button"
              disabled={revokingOrigin !== ""}
              aria-label={t("dapp.connectedSites.revokeLabel", {
                origin: grant.urlOrigin,
              })}
              onClick={() => {
                void revoke(grant.urlOrigin);
              }}
            >
              <Unlink className="mr-2 h-4 w-4" />
              {t("dapp.connectedSites.revoke")}
            </Button>
          </Card>
        ))}
      </div>
    </div>
  );
});

export default ConnectedSites;

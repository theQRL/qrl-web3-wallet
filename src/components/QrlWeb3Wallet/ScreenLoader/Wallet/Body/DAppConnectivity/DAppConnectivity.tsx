import { ROUTES } from "@/router/router";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import BackButton from "../../../Shared/BackButton/BackButton";
import ActiveBrowserTab from "./ActiveBrowserTab/ActiveBrowserTab";
import ConnectivityWithWallet from "./ConnectivityWithWallet/ConnectivityWithWallet";

const DAppConnectivity = () => {
  const { t } = useTranslation();
  return (
    <div className="flex w-full flex-col gap-2 p-8">
      <BackButton navigationRoute={ROUTES.HOME} />
      <div className="flex flex-col gap-8">
        <ActiveBrowserTab />
        <ConnectivityWithWallet />
        {/* Every site that holds a grant, not only the one in the active
            tab. CIPH-QRLWEXT-26. */}
        <Link
          className="text-sm text-secondary underline"
          to={ROUTES.CONNECTED_SITES}
        >
          {t("dapp.connectedSites.link")}
        </Link>
      </div>
    </div>
  );
};

export default DAppConnectivity;

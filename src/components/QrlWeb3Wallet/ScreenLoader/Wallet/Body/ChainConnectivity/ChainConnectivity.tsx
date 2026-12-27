import { ROUTES } from "@/router/router";
import { useTranslation } from "react-i18next";
import { Link } from "react-router-dom";
import BackButton from "../../../Shared/BackButton/BackButton";
import ActiveChain from "./ActiveChain/ActiveChain";
import NewChain from "./NewChain/NewChain";
import OtherChains from "./OtherChains/OtherChains";

const ChainConnectivity = () => {
  const { t } = useTranslation();
  return (
    <div className="flex w-full flex-col gap-2 p-8">
      <BackButton navigationRoute={ROUTES.HOME} />
      <div className="flex flex-col gap-8">
        <NewChain />
        <ActiveChain />
        <OtherChains />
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

export default ChainConnectivity;

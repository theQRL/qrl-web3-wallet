import { Card } from "@/components/UI/Card";
import { useStore } from "@/stores/store";
import StringUtil from "@/utilities/stringUtil";
import { useTranslation } from "react-i18next";
import CurrencyImagePreload from "../../AddQrlChainContent/AddQrlChainInfo/AddQrlChainDetails/CurrencyImagePreload/CurrencyImagePreload";

const WatchAssetInfo = () => {
  const { t } = useTranslation();
  const { dAppRequestStore } = useStore();
  const { dAppRequestData } = dAppRequestStore;

  const paramsObject = dAppRequestData?.params?.[0];
  const asset = paramsObject?.options;

  const { prefix, addressSplit } = StringUtil.getSplitAddress(
    typeof asset?.address === "string" ? asset.address : "",
  );

  return (
    <Card className="flex flex-col gap-4 p-4">
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div>{t('dapp.watchAsset.tokenAddress')}</div>
          <div className="flex flex-wrap gap-1 font-bold text-secondary">
            {`${prefix} ${addressSplit.join(" ")}`}
          </div>
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex gap-4">
            <div className="flex flex-col gap-1 transition-all duration-1000">
              <div>{t('dapp.watchAsset.symbol')}</div>
              <div className="break-all font-bold text-secondary">
                {String(asset?.symbol ?? "")}
              </div>
            </div>
            <CurrencyImagePreload
              iconUrls={[typeof asset?.image === "string" ? asset.image : ""]}
            />
          </div>
          <div className="flex flex-col gap-1">
            <div>{t('dapp.watchAsset.decimals')}</div>
            <div className="font-bold text-secondary">
              {String(asset?.decimals ?? "")}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
};

export default WatchAssetInfo;

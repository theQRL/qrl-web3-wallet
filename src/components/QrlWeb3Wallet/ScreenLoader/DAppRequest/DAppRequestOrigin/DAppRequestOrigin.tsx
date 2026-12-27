import { Card } from "@/components/UI/Card";
import { useStore } from "@/stores/store";
import { getRequestOrigin } from "@/utilities/originUtil";
import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { observer } from "mobx-react-lite";
import { Trans, useTranslation } from "react-i18next";

/**
 * Who is asking. Shown above every approval, whatever the request: the
 * origin of the frame that made it, and a banner when that frame is embedded
 * in a page of another origin. CIPH-QRLWEXT-9.
 */
const DAppRequestOrigin = observer(() => {
  const { t } = useTranslation();
  const { dAppRequestStore } = useStore();
  const { dAppRequestData } = dAppRequestStore;

  // The sender data is read field by field as text: it is stored data, and
  // mainFrameOrigin is not part of the upstream senderData type.
  const senderData: unknown = dAppRequestData?.requestData?.senderData;
  const textField = (name: string) => {
    const value: unknown =
      typeof senderData === "object" && senderData !== null
        ? Reflect.get(senderData, name)
        : undefined;
    return typeof value === "string" ? value : undefined;
  };
  const urlOrigin = getRequestOrigin(textField("url"));
  const parentOrigin = getRequestOrigin(textField("mainFrameOrigin"));
  const isCrossOriginIframe = parentOrigin !== "" && parentOrigin !== urlOrigin;
  // The favicon URL is the page's own. It is requested from the extension
  // origin, so only a public https:, ipfs: or data:image URL is rendered.
  // CIPH-QRLWEXT-18.
  const favIconUrl = toSafeImageUrl(textField("favIconUrl"));
  const title = textField("title") ?? "";

  return (
    <Card className="flex w-full flex-col gap-4 p-4" data-testid="dapp-request-origin">
      <div className="flex items-center gap-4">
        {favIconUrl && (
          <img
            className="h-6 w-6 shrink-0 opacity-70"
            src={favIconUrl}
            alt=""
            title={t("dapp.origin.pageSuppliedIcon")}
            referrerPolicy="no-referrer"
          />
        )}
        <div className="flex min-w-0 flex-col">
          <span className="text-xs opacity-80">
            {t("dapp.origin.requestFrom")}
          </span>
          <span className="break-all font-bold">
            {urlOrigin || t("dapp.origin.unknown")}
          </span>
          {title && (
            <span
              className="text-xm break-words opacity-60"
              title={t("dapp.origin.pageSuppliedTitle")}
            >
              {title}{" "}
              <span className="text-[10px] uppercase tracking-wide">
                {t("dapp.origin.pageSupplied")}
              </span>
            </span>
          )}
        </div>
      </div>
      {isCrossOriginIframe && (
        <div className="rounded-md border border-yellow-500 bg-yellow-50 p-2 text-xs text-yellow-900 dark:bg-yellow-900/30 dark:text-yellow-200">
          {/* The origin is the element's own child, not part of the
              translated text: no markup is read from it. */}
          <Trans
            i18nKey="dapp.origin.embeddedRequest"
            components={{
              strong: <strong />,
              origin: (
                <span className="break-all font-mono">{parentOrigin}</span>
              ),
            }}
          />
        </div>
      )}
    </Card>
  );
});

export default DAppRequestOrigin;

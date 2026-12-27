import {
  RELEASES_PAGE_URL,
  checkForUpdate,
  type UpdateStatus,
} from "@/utilities/versionCheck";
import { ArrowUpCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

/**
 * Tells the user that a newer release exists. The wallet is installed with
 * "Load unpacked" and never updates itself, so without this notice a fixed
 * defect stays in every installed copy. CIPH-QRLWEXT-10.
 *
 * Renders nothing until a newer version is known. The check runs at most once
 * a day (see versionCheck.ts); the link target is a constant, not a value
 * from the network.
 */
const UpdateNotice = () => {
  const { t } = useTranslation();
  const [status, setStatus] = useState<UpdateStatus | null>(null);

  useEffect(() => {
    let cancelled = false;
    void checkForUpdate().then((result) => {
      if (!cancelled) setStatus(result);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  if (!status?.updateAvailable || status.latestVersion === null) return null;

  return (
    <div
      role="status"
      data-testid="update-notice"
      className="relative z-20 flex items-start gap-2 border-b border-yellow-500 bg-yellow-50 p-2 text-xs text-yellow-900 dark:bg-yellow-900/30 dark:text-yellow-200"
    >
      <ArrowUpCircle className="mt-0.5 h-4 w-4 flex-shrink-0" />
      <div className="flex flex-col gap-1">
        <span className="font-bold">{t("updateNotice.title")}</span>
        <span>
          {t("updateNotice.description", {
            latest: status.latestVersion,
            current: status.currentVersion,
          })}
        </span>
        <a
          className="font-medium underline"
          href={RELEASES_PAGE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          {t("updateNotice.link")}
        </a>
      </div>
    </div>
  );
};

export default UpdateNotice;

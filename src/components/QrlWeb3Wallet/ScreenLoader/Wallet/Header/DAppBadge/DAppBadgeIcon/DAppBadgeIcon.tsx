import { useStore } from "@/stores/store";
import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { Unlink } from "lucide-react";
import { observer } from "mobx-react-lite";

const DAppBadgeIcon = observer(() => {
  const { dAppRequestStore } = useStore();
  const { hasDAppConnected, currentTabData } = dAppRequestStore;
  // The tab's favicon URL is the page's own. Only a public https:, ipfs: or
  // data:image URL is requested from the extension. CIPH-QRLWEXT-18.
  const favIconUrl = toSafeImageUrl(currentTabData?.favIconUrl);
  const favIconTitle = currentTabData?.title;

  return hasDAppConnected && favIconUrl ? (
    <img
      className="h-3 w-3"
      src={favIconUrl}
      alt={favIconTitle}
      referrerPolicy="no-referrer"
    />
  ) : (
    <Unlink className="h-3 w-3" data-testid="unlink-icon" />
  );
});

export default DAppBadgeIcon;

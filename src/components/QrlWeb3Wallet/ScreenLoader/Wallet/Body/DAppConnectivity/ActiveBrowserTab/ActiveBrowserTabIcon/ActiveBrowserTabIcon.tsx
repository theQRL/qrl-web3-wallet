import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { Earth } from "lucide-react";

type ActiveBrowserTabIconProps = {
  favIconUrl?: string;
  altText?: string;
};

const ActiveBrowserTabIcon = ({
  favIconUrl,
  altText,
}: ActiveBrowserTabIconProps) => {
  // The tab's favicon URL is the page's own. Only a public https:, ipfs: or
  // data:image URL is requested from the extension. CIPH-QRLWEXT-18.
  const safeFavIconUrl = toSafeImageUrl(favIconUrl);
  if (!safeFavIconUrl) {
    return <Earth className="h-6 w-6" data-testid="earth-icon" />;
  }

  return (
    <div className="h-6 w-6">
      <img src={safeFavIconUrl} alt={altText} referrerPolicy="no-referrer" />
    </div>
  );
};

export default ActiveBrowserTabIcon;

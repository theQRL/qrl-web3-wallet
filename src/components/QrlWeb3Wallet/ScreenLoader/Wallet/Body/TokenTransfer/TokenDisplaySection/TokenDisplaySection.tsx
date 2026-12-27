import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { getRandomTailwindTextColor } from "@/utilities/stylingUtil";
import { FileBox } from "lucide-react";

type TokenDisplaySectionProps = {
  tokenImage: string;
  tokenSymbol: string;
  tokenName: string;
};

const TokenDisplaySection = ({
  tokenImage,
  tokenSymbol,
  tokenName,
}: TokenDisplaySectionProps) => {
  // The image URL of a watched token can come from a dApp. CIPH-QRLWEXT-18.
  const safeTokenImage = toSafeImageUrl(tokenImage, {
    allowBundledAsset: true,
  });
  return (
    <div className="flex gap-6">
      {safeTokenImage ? (
        <img
          className="h-16 w-16"
          src={safeTokenImage}
          referrerPolicy="no-referrer"
        />
      ) : (
        <FileBox
          className={`shrink-0 ${getRandomTailwindTextColor(tokenSymbol)}`}
          size={64}
        />
      )}
      <div className="flex flex-col">
        <div className="text-2xl font-bold">{tokenSymbol}</div>
        <div className="text-lg">{tokenName}</div>
      </div>
    </div>
  );
};

export default TokenDisplaySection;

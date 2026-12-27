import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { getRandomTailwindTextColor } from "@/utilities/stylingUtil";
import { cva } from "class-variance-authority";
import { FileBox } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useMemo, useState } from "react";

const tokenIconClasses = cva("h-8 w-8 flex-shrink-0", {
  variants: {
    shouldDisplayFallback: {
      true: ["hidden"],
      false: ["block"],
    },
  },
  defaultVariants: {
    shouldDisplayFallback: false,
  },
});

type TokenListItemIconProps = {
  icon: string;
  symbol: string;
};

const TokenListItemIcon = observer(
  ({ icon, symbol }: TokenListItemIconProps) => {
    const [isLoading, setIsLoading] = useState(true);
    const [hasSrcError, setHasSrcError] = useState(false);

    useEffect(() => {
      setIsLoading(true);
      setHasSrcError(false);
    }, [icon, symbol]);

    // A token's image URL comes from whoever asked to watch the token, which
    // can be a dApp, and it is shown on every open of the wallet. Only a
    // packaged icon, a public https: URL, an ipfs: reference or a data:image
    // URL is requested; anything else shows the fallback. CIPH-QRLWEXT-18.
    const safeIcon = useMemo(
      () => toSafeImageUrl(icon, { allowBundledAsset: true }),
      [icon],
    );

    const shouldDisplayFallback = useMemo(
      () => isLoading || hasSrcError || safeIcon === "",
      [isLoading, hasSrcError, safeIcon],
    );

    return (
      <>
        {shouldDisplayFallback && (
          <FileBox
            className={`shrink-0 ${getRandomTailwindTextColor(symbol)}`}
            size={32}
            data-testid="filebox-icon"
          />
        )}
        <img
          className={tokenIconClasses({ shouldDisplayFallback })}
          src={safeIcon || undefined}
          alt={symbol}
          referrerPolicy="no-referrer"
          onLoad={() => setIsLoading(false)}
          onError={() => {
            setIsLoading(false);
            setHasSrcError(true);
          }}
        />
      </>
    );
  },
);

export default TokenListItemIcon;

import { toSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { cva } from "class-variance-authority";
import { useEffect, useState } from "react";

type CurrencyImagePreloadProps = {
  iconUrls: string[];
};

const currencyImageClasses = cva("mt-1 transition-all duration-1000", {
  variants: {
    hasValidUrl: {
      true: ["h-8 w-8 mr-4 opacity-100"],
      false: ["h-8 w-0 opacity-0"],
    },
  },
  defaultVariants: {
    hasValidUrl: false,
  },
});

// Only inline data URIs are allowed for pre-approval preview, so the dApp
// cannot use the icon URL as a network ping that fires before the user
// approves the request (F-11). The data URI itself must pass the wallet's
// image policy (type and size). CIPH-QRLWEXT-18.
const toInlineImageDataUri = (url: unknown): string => {
  const safeUrl = toSafeImageUrl(url);
  return /^data:/i.test(safeUrl) ? safeUrl : "";
};

const CurrencyImagePreload = ({ iconUrls }: CurrencyImagePreloadProps) => {
  const [validUrl, setValidUrl] = useState<string | undefined>();

  useEffect(() => {
    let hasUnmounted = false;

    (async () => {
      for (const iconUrl of iconUrls) {
        const url = toInlineImageDataUri(iconUrl);
        if (!url) {
          continue;
        }
        try {
          await new Promise<void>((resolve, reject) => {
            const img = new Image();
            img.onload = () => resolve();
            img.onerror = () => reject();
            img.src = url;
          });

          if (!hasUnmounted) {
            setValidUrl(url);
            break;
          }
        } catch {
          continue;
        }
      }
    })();

    return () => {
      hasUnmounted = true;
    };
  }, [iconUrls]);

  return (
    <img
      src={validUrl}
      alt="Currency icon"
      referrerPolicy="no-referrer"
      className={currencyImageClasses({ hasValidUrl: !!validUrl })}
    />
  );
};

export default CurrencyImagePreload;

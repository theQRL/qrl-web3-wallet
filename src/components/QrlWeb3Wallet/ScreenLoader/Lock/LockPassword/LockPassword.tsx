import { APP_INDEX_FILE } from "@/constants/qrlWeb3Wallet";
import { useStore } from "@/stores/store";
import { observer } from "mobx-react-lite";
import { useEffect, useRef, useState } from "react";
import browser from "webextension-polyfill";
import LockPasswordCheck from "./LockPasswordCheck/LockPasswordCheck";
import Onboarding from "./Onboarding/Onboarding";

const LockPassword = observer(() => {
  const { lockStore, settingsStore } = useStore();
  const { isPopupWindow } = settingsStore;
  const { hasPasswordSet, isLocked } = lockStore;

  const [isOnboarding, setIsOnboarding] = useState(false);

  useEffect(() => {
    if (!hasPasswordSet) {
      if (isPopupWindow) {
        browser.tabs.create({
          url: browser.runtime.getURL(APP_INDEX_FILE),
        });
      } else {
        setIsOnboarding(true);
      }
    }
  }, []);

  // The onboarding holds the first account it created, so its recovery step
  // can export that account's seed and mnemonic without a password. That is
  // only safe while the session that created it is unlocked. When the
  // wallet locks (the auto-lock, or a lock from another window) the
  // onboarding ends here: unmounting it drops the account it held, and the
  // password check takes its place. Before the first keystore is written
  // the wallet reads as locked, so only a change from unlocked counts.
  const wasUnlockedRef = useRef(!isLocked);
  useEffect(() => {
    if (isLocked && wasUnlockedRef.current && isOnboarding) {
      setIsOnboarding(false);
      lockStore.setOnboarding(false);
    }
    wasUnlockedRef.current = !isLocked;
  }, [isLocked, isOnboarding, lockStore]);

  if (isOnboarding) return <Onboarding />;

  if (!isLocked || !hasPasswordSet) return;

  if (hasPasswordSet) return <LockPasswordCheck />;

  return;
});

export default LockPassword;

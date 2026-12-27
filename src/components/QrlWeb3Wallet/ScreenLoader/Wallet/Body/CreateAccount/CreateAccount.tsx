import { Alert, AlertDescription } from "@/components/UI/Alert";
import withSuspense from "@/functions/withSuspense";
import { WalletSessionExpiredError } from "@/stores/lockStore";
import { useStore } from "@/stores/store";
import { Web3BaseWalletAccount } from "@theqrl/web3";
import { observer } from "mobx-react-lite";
import { lazy, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import StartAccountCreation from "./StartAccountCreation/StartAccountCreation";
import AccountCreationSuccess from "./AccountCreationSuccess/AccountCreationSuccess";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";

const MnemonicDisplay = withSuspense(
  lazy(
    () =>
      import(
        "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/MnemonicDisplay/MnemonicDisplay"
      ),
  ),
);

const CreateAccount = observer(() => {
  const { t } = useTranslation();
  const { lockStore, qrlStore } = useStore();
  const { encryptAccount } = lockStore;
  const { setActiveAccount } = qrlStore;

  const [account, setAccount] = useState<Web3BaseWalletAccount>();
  const [hasAccountCreated, setHasAccountCreated] = useState(false);
  const [hasMnemonicNoted, setHasMnemonicNoted] = useState(false);
  const [finalizeError, setFinalizeError] = useState("");
  // One account at a time. Taken before the first await, so a second click
  // cannot start another account whose setAccount lands while the first is
  // still being stored; the screen would then show one account's recovery
  // phrases for another. Released on failure, so the user can try again.
  const isFinalizingRef = useRef(false);
  const [isFinalizing, setIsFinalizing] = useState(false);
  // An account that was stored but could not be made the active one. Its
  // keystore is written, so trying again must finish this account, not
  // create another one whose recovery phrases would be shown in its place.
  const [savedAccount, setSavedAccount] = useState<Web3BaseWalletAccount>();

  const takeGuard = () => {
    if (isFinalizingRef.current) return false;
    isFinalizingRef.current = true;
    setIsFinalizing(true);
    return true;
  };
  const release = () => {
    isFinalizingRef.current = false;
    setIsFinalizing(false);
  };

  // Makes a stored account the active one, then shows its recovery phrases.
  const activate = async (account: Web3BaseWalletAccount) => {
    try {
      await setActiveAccount(account.address);
    } catch {
      // The account is stored; only making it the active one failed, and
      // the password is still good. Say so, and let the user try again.
      setSavedAccount(account);
      setFinalizeError(t("account.activationFailed"));
      release();
      return;
    }
    setSavedAccount(undefined);
    setFinalizeError("");
    setHasAccountCreated(true);
  };

  const onRetryActivation = async () => {
    window.scrollTo(0, 0);
    if (!savedAccount || !takeGuard()) return;
    await activate(savedAccount);
  };

  const onAccountCreated = async (account?: Web3BaseWalletAccount) => {
    window.scrollTo(0, 0);
    if (!account || !takeGuard()) return;
    // Fail closed before touching storage: the wallet can read as
    // unlocked (its decrypted keys self-healed from session storage
    // after a service-worker restart) while the memory-only wallet
    // password is gone. The service worker stores the account under its
    // own copy of that password and refuses when it has none, so a spent
    // session never gets as far as setActiveAccount, and the new account
    // is never left pointing at a keystore that was never written.
    setAccount(account);
    try {
      await encryptAccount(account);
    } catch (error) {
      // An expired session wrote nothing. Otherwise storing the account
      // failed, and whether any of it was written is unknown.
      setFinalizeError(
        t(
          error instanceof WalletSessionExpiredError
            ? "account.passwordUnavailable"
            : "account.saveFailed",
        ),
      );
      release();
      return;
    }
    await activate(account);
  };

  const onMnemonicNoted = () => {
    window.scrollTo(0, 0);
    setHasMnemonicNoted(true);
  };

  return (
    <>
      <CircuitBackground />
      <div className="relative z-10 w-full p-8">
        {hasAccountCreated ? (
          hasMnemonicNoted ? (
            <AccountCreationSuccess account={account} />
          ) : (
            <MnemonicDisplay
              account={account}
              onMnemonicNoted={onMnemonicNoted}
            />
          )
        ) : (
          <>
            {finalizeError && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{finalizeError}</AlertDescription>
              </Alert>
            )}
            <StartAccountCreation
              onAccountCreated={onAccountCreated}
              onRetryActivation={savedAccount ? onRetryActivation : undefined}
              isCreating={isFinalizing}
            />
          </>
        )}
      </div>
    </>
  );
});

export default CreateAccount;

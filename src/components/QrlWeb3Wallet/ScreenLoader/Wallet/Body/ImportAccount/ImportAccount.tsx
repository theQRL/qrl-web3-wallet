import {
  importRecoveryText,
  isHexSeedText,
} from "@/functions/importRecoveryText";
import {
  WalletFileDialog,
  WalletImportError,
} from "@/components/QrlWeb3Wallet/ScreenLoader/Shared/WalletFile";
import { Alert, AlertDescription } from "@/components/UI/Alert";
import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/UI/Form";
import { Input } from "@/components/UI/Input";
import { getHexSeedFromMnemonic } from "@/functions/getHexSeedFromMnemonic";
import withSuspense from "@/functions/withSuspense";
import { WalletSessionExpiredError } from "@/stores/lockStore";
import { useStore } from "@/stores/store";
import { zodResolver } from "@hookform/resolvers/zod";
import { Web3BaseWalletAccount } from "@theqrl/web3";
import { Download, Loader, Undo } from "lucide-react";
import { observer } from "mobx-react-lite";
import { lazy, useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import BackButton from "../../../Shared/BackButton/BackButton";
import FullAddress from "../../../Shared/FullAddress/FullAddress";
import CircuitBackground from "../../../Shared/CircuitBackground/CircuitBackground";

const MnemonicWordListing = withSuspense(
  lazy(
    () =>
      import(
        "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/MnemonicDisplay/MnemonicWordListing/MnemonicWordListing"
      ),
  ),
);
const AccountImportSuccess = withSuspense(
  lazy(
    () =>
      import(
        "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportAccount/AccountImportSuccess/AccountImportSuccess"
      ),
  ),
);

const FormSchema = z.object({
  mnemonicPhrases: z.string().min(1, "Mnemonic phrases are required"),
});

const ImportAccount = observer(() => {
  const { t } = useTranslation();
  const [account, setAccount] = useState<Web3BaseWalletAccount>();
  const [finalizeError, setFinalizeError] = useState("");
  // The account the typed mnemonic phrases give, shown for confirmation and
  // not stored yet. The mnemonic has no checksum: one wrong word that is
  // in the word list gives another, valid account. See CIPH-QRLWEXT-33.
  const [pendingAccount, setPendingAccount] =
    useState<Web3BaseWalletAccount>();
  const [saving, setSaving] = useState(false);
  // Whether the account was entered as a hex seed, not as recovery words.
  const [enteredHexSeed, setEnteredHexSeed] = useState(false);
  const { lockStore, qrlStore } = useStore();
  const { encryptAccount } = lockStore;
  const { qrlInstance, setActiveAccount } = qrlStore;

  async function saveAccount(
    account: Web3BaseWalletAccount,
  ): Promise<{ success: true } | { success: false; message: string }> {
    setFinalizeError("");
    window.scrollTo(0, 0);
    // Fail closed before touching storage: the wallet can read as
    // unlocked (its decrypted keys self-healed from session storage
    // after a service-worker restart) while the memory-only wallet
    // password is gone. The service worker stores the account under its
    // own copy of that password and refuses when it has none. Persisting
    // the keystore before setActiveAccount means a spent session never
    // leaves the imported address in the accounts list pointing at a
    // keystore that was never written.
    try {
      await encryptAccount(account);
    } catch (error) {
      if (error instanceof WalletSessionExpiredError) {
        return { success: false, message: t("account.passwordUnavailable") };
      }
      // The session has not expired: storing the account failed, and
      // whether any of it was written is unknown.
      return { success: false, message: t("account.saveFailed") };
    }
    try {
      await setActiveAccount(account.address);
    } catch {
      return { success: false, message: t("account.activationFailed") };
    }
    setAccount(account);
    return { success: true };
  }

  async function importFile(account: Web3BaseWalletAccount) {
    const result = await saveAccount(account);
    if (!result.success) throw new WalletImportError(result.message);
  }

  function onSubmit(formData: z.infer<typeof FormSchema>) {
    setFinalizeError("");
    try {
      const account = qrlInstance?.accounts.seedToAccount(
        getHexSeedFromMnemonic(formData.mnemonicPhrases.trim()),
      );
      if (account) {
        // Nothing is stored yet: the derived address is shown first.
        window.scrollTo(0, 0);
        setPendingAccount(account);
      } else {
        control.setError("mnemonicPhrases", {
          message: t('importAccount.importFailed'),
        });
      }
    } catch (error) {
      control.setError("mnemonicPhrases", {
        message: `${t('importAccount.readError')} ${error}`,
      });
    }
  }

  async function confirmImport() {
    if (!pendingAccount || saving) return;
    setSaving(true);
    try {
      const result = await saveAccount(pendingAccount);
      if (!result.success) setFinalizeError(result.message);
    } finally {
      setSaving(false);
    }
  }

  function cancelImport() {
    setFinalizeError("");
    setPendingAccount(undefined);
  }

  const form = useForm<z.infer<typeof FormSchema>>({
    resolver: zodResolver(FormSchema),
    mode: "onChange",
    reValidateMode: "onSubmit",
    defaultValues: {
      mnemonicPhrases: "",
    },
  });
  const {
    handleSubmit,
    watch,
    control,
    formState: { isSubmitting, isValid },
  } = form;

  return (
    <>
      <CircuitBackground />
      <div className="relative z-10 p-8">
        {account ? (
          <AccountImportSuccess account={account} />
        ) : pendingAccount ? (
          <>
            {finalizeError && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{finalizeError}</AlertDescription>
              </Alert>
            )}
            <Card>
              <CardHeader>
                <CardTitle>{t('importAccount.confirmTitle')}</CardTitle>
                <CardDescription>
                  {t(
                    enteredHexSeed
                      ? "importAccount.confirmDescriptionHexSeed"
                      : "importAccount.confirmDescription",
                  )}
                </CardDescription>
              </CardHeader>
              <CardContent>
                <FullAddress
                  address={pendingAccount.address}
                  className="font-mono text-xs"
                />
              </CardContent>
              <CardFooter className="flex-col gap-3">
                <Button
                  className="w-full"
                  type="button"
                  disabled={saving}
                  onClick={() => void confirmImport()}
                >
                  {saving ? (
                    <Loader className="mr-2 h-4 w-4 animate-spin" />
                  ) : (
                    <Download className="mr-2 h-4 w-4" />
                  )}
                  {saving
                    ? t('importAccount.importing')
                    : t('importAccount.confirmButton')}
                </Button>
                <Button
                  className="w-full"
                  type="button"
                  variant="outline"
                  disabled={saving}
                  onClick={cancelImport}
                >
                  <Undo className="mr-2 h-4 w-4" />
                  {t('importAccount.confirmBack')}
                </Button>
              </CardFooter>
            </Card>
          </>
        ) : (
          <Form {...form}>
            <BackButton />
            {finalizeError && (
              <Alert variant="destructive" className="mb-4">
                <AlertDescription>{finalizeError}</AlertDescription>
              </Alert>
            )}
            <form
              name="importAccount"
              aria-label="importAccount"
              className="w-full"
              onSubmit={handleSubmit(onSubmit)}
            >
              <Card>
                <CardHeader>
                  <CardTitle>{t('importAccount.title')}</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                  <FormField
                    control={control}
                    name="mnemonicPhrases"
                    render={({ field }) => (
                      <FormItem>
                        <FormControl>
                          <Input
                            {...field}
                            onChange={(event) => {
                              // The field shows the words either way; remember
                                  // what was entered, so the confirmation
                                  // names it.
                                  setEnteredHexSeed(
                                    isHexSeedText(event.target.value),
                                  );
                                  field.onChange(importRecoveryText(event.target.value));
                            }}
                            aria-label={field.name}
                            autoComplete="off"
                            autoCorrect="off"
                            autoCapitalize="off"
                            spellCheck={false}
                            disabled={isSubmitting}
                            placeholder={t('onboarding.account.importPlaceholder')}
                          />
                        </FormControl>
                        <FormDescription>
                          {t('importAccount.pasteMnemonic')}
                        </FormDescription>
                        <FormMessage />
                      </FormItem>
                    )}
                  />
                  <MnemonicWordListing mnemonic={watch().mnemonicPhrases} />
                </CardContent>
                <CardFooter className="flex-col gap-3">
                  <Button
                    disabled={isSubmitting || !isValid}
                    className="w-full"
                    type="submit"
                  >
                    {isSubmitting ? (
                      <Loader className="mr-2 h-4 w-4 animate-spin" />
                    ) : (
                      <Download className="mr-2 h-4 w-4" />
                    )}
                    {isSubmitting ? t('importAccount.importing') : t('importAccount.button')}
                  </Button>
                  <WalletFileDialog onImport={importFile} />
                </CardFooter>
              </Card>
            </form>
          </Form>
        )}
      </div>
    </>
  );
});

export default ImportAccount;

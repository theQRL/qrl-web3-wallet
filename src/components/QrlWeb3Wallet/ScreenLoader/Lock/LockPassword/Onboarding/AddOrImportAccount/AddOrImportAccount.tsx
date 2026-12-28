import {
  importRecoveryText,
  isHexSeedText,
} from "@/functions/importRecoveryText";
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
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/UI/Dialog";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormMessage,
} from "@/components/UI/Form";
import { Input } from "@/components/UI/Input";
import { Label } from "@/components/UI/Label";
import MnemonicWordListing from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/MnemonicDisplay/MnemonicWordListing/MnemonicWordListing";
import { getHexSeedFromMnemonic } from "@/functions/getHexSeedFromMnemonic";
import { useStore } from "@/stores/store";
import FullAddress from "@/components/QrlWeb3Wallet/ScreenLoader/Shared/FullAddress/FullAddress";
import { WalletFileDialog } from "@/components/QrlWeb3Wallet/ScreenLoader/Shared/WalletFile";
import { zodResolver } from "@hookform/resolvers/zod";
import { TFunction } from "i18next";
import Web3, { Web3BaseWalletAccount } from "@theqrl/web3";
import {
  Download,
  MoveRight,
  Plus,
  Undo,
  X,
} from "lucide-react";
import { observer } from "mobx-react-lite";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { useTranslation } from "react-i18next";
import { z } from "zod";
import { ONBOARDING_STEPS, OnboardingStepType } from "../Onboarding";
import AccountAddressDisplay from "./AccountAddressDisplay/AccountAddressDisplay";

const createFormSchema = (t: TFunction) =>
  z.object({
    mnemonicPhrases: z.string().min(1, t("validation.mnemonicRequired")),
  });

type AddOrImportAccountProps = {
  activating?: boolean;
  retryActivation?: () => void;
  selectStep: (step: OnboardingStepType) => void;
  addAnAccountToWallet: (account: Web3BaseWalletAccount) => Promise<void>;
};

const AddOrImportAccount = observer(
  ({
    selectStep,
    addAnAccountToWallet,
    activating,
    retryActivation,
  }: AddOrImportAccountProps) => {
    const { qrlStore } = useStore();
    const { activeAccount } = qrlStore;
    const { accountAddress } = activeAccount;
    const hasAccount = !!accountAddress;
    const { t } = useTranslation();
    const FormSchema = createFormSchema(t);

    const [creating, setCreating] = useState(false);
    const [createError, setCreateError] = useState(false);
    const [open, setOpen] = useState(false);
    const [addedAccount, setAddedAccount] = useState<
      Web3BaseWalletAccount | undefined
    >();
    // The account the typed mnemonic phrases give, shown for confirmation
    // and not stored yet. The mnemonic has no checksum: one wrong word that
    // is in the word list gives another, valid account. See
    // CIPH-QRLWEXT-33.
    const [pendingAccount, setPendingAccount] = useState<
      Web3BaseWalletAccount | undefined
    >();
    const [confirming, setConfirming] = useState(false);
    // Whether the account was entered as a hex seed, not as recovery words.
    const [enteredHexSeed, setEnteredHexSeed] = useState(false);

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
      control,
      watch,
      formState: { isSubmitting, isValid },
    } = form;

    const onAddAccount = async () => {
      setCreating(true);
      setCreateError(false);
      try {
        const account = new Web3().qrl.accounts.create();
        setAddedAccount(account);
        await addAnAccountToWallet(account);
      } catch {
        setAddedAccount(undefined);
        setCreateError(true);
      } finally {
        setCreating(false);
      }
    };

    const onImportAccount = async (account: Web3BaseWalletAccount) => {
      await addAnAccountToWallet(account);
    };

    async function onSubmit(formData: z.infer<typeof FormSchema>) {
      try {
        const { qrl } = new Web3();
        const account = qrl.accounts.seedToAccount(
          getHexSeedFromMnemonic(formData.mnemonicPhrases.trim()),
        );
        if (account) {
          // Nothing is stored yet: the derived address is shown first.
          setPendingAccount(account);
        } else {
          control.setError("mnemonicPhrases", {
            message: t("onboarding.account.importError"),
          });
        }
      } catch (error) {
        control.setError("mnemonicPhrases", {
          message: t("onboarding.account.importMnemonicError", { error: String(error) }),
        });
      }
    }

    async function onConfirmImport() {
      if (!pendingAccount || confirming) return;
      setConfirming(true);
      try {
        await onImportAccount(pendingAccount);
        setOpen(false);
        setPendingAccount(undefined);
        form.reset();
      } catch (error) {
        setPendingAccount(undefined);
        control.setError("mnemonicPhrases", {
          message: t("onboarding.account.importMnemonicError", { error: String(error) }),
        });
      } finally {
        setConfirming(false);
      }
    }

    if (activating) return <Card aria-busy="true">{t("walletFile.busy")}</Card>;
    if (retryActivation)
      return (
        <Card>
          <CardContent role="alert">{t("account.activationFailed")}</CardContent>
          <CardFooter>
            <Button type="button" onClick={retryActivation}>
              {t("account.retryActivation")}
            </Button>
          </CardFooter>
        </Card>
      );

    const recoveryDescription = t("onboarding.account.recoveryDescription");
    const continueWarning = t("onboarding.account.continueDialogWarning");

    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("onboarding.account.title")}</CardTitle>
          <CardDescription>
            {t("onboarding.account.description")}
          </CardDescription>
        </CardHeader>
        {hasAccount && (
          <CardContent>
            <AccountAddressDisplay />
          </CardContent>
        )}
        <CardFooter className="flex-col gap-4">
          {hasAccount ? (
            <>
              {addedAccount ? (
                <div className="flex w-full flex-col gap-4">
                  <div className="flex flex-col gap-2">
                    <div>{recoveryDescription}</div>
                    <WalletFileDialog address={addedAccount.address} seed={addedAccount.seed} />
                  </div>
                  <Dialog>
                    <DialogTrigger asChild>
                      <Button className="w-full" type="button">
                        <MoveRight className="mr-2 h-4 w-4" />
                        {t("onboarding.account.continueButton")}
                      </Button>
                    </DialogTrigger>
                    <DialogContent className="w-80 rounded-md">
                      <DialogHeader className="text-left">
                        <DialogTitle>{t("onboarding.account.continueDialogTitle")}</DialogTitle>
                        <DialogDescription>{continueWarning}</DialogDescription>
                      </DialogHeader>
                      <DialogFooter className="flex flex-row gap-4">
                        <DialogClose asChild>
                          <Button
                            className="w-full"
                            type="button"
                            variant="outline"
                          >
                            <Undo className="mr-2 h-4 w-4" />
                            {t("onboarding.account.goBack")}
                          </Button>
                        </DialogClose>
                        <Button
                          className="w-full"
                          type="button"
                          onClick={() => {
                            selectStep(ONBOARDING_STEPS.COMPLETED);
                          }}
                        >
                          <MoveRight className="mr-2 h-4 w-4" />
                          {t("onboarding.account.continueButton")}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              ) : (
                <Button
                  className="w-full"
                  onClick={() => {
                    selectStep(ONBOARDING_STEPS.COMPLETED);
                  }}
                >
                  <MoveRight className="mr-2 h-4 w-4" />
                  {t("onboarding.account.continueButton")}
                </Button>
              )}
            </>
          ) : (
            <>
              {createError && <p role="alert" className="text-destructive">{t("account.saveFailed")}</p>}
              <Button className="w-full" disabled={creating} onClick={onAddAccount}>
                <Plus className="mr-2 h-4 w-4" />
                {t("onboarding.account.createButton")}
              </Button>
              <Form {...form}>
                <form
                  className="w-full"
                  name="importAccountForm"
                  aria-label="importAccountForm"
                >
                  <Dialog
                    open={open}
                    onOpenChange={(next) => {
                      if (confirming) return;
                      setPendingAccount(undefined);
                      setOpen(next);
                    }}
                  >
                    <Button
                      className="w-full"
                      type="button"
                      disabled={creating}
                      onClick={() => {
                        form.reset();
                        setEnteredHexSeed(false);
                        setPendingAccount(undefined);
                        setOpen(true);
                      }}
                    >
                      <Download className="mr-2 h-4 w-4" />
                      {t("onboarding.account.importButton")}
                    </Button>
                    <DialogContent className="max-h-[90vh] w-80 max-w-[calc(100vw-2rem)] grid-cols-1 overflow-y-auto rounded-md">
                      <DialogHeader className="text-left">
                        <DialogTitle>{t("onboarding.account.importDialogTitle")}</DialogTitle>
                      </DialogHeader>
                      {pendingAccount ? (
                        <>
                          <DialogDescription>
                            {t(
                              enteredHexSeed
                                ? "importAccount.confirmDescriptionHexSeed"
                                : "importAccount.confirmDescription",
                            )}
                          </DialogDescription>
                          <FullAddress
                            address={pendingAccount.address}
                            className="font-mono text-xs"
                          />
                          {/* Stacked, the confirming button first: side by
                              side the two labels do not fit the dialog. */}
                          <DialogFooter className="flex-col-reverse gap-2 sm:flex-col-reverse sm:space-x-0">
                            <Button
                              className="w-full"
                              type="button"
                              variant="outline"
                              disabled={confirming}
                              onClick={() => {
                                setPendingAccount(undefined);
                              }}
                            >
                              <Undo className="mr-2 h-4 w-4" />
                              {t("importAccount.confirmBack")}
                            </Button>
                            <Button
                              className="w-full"
                              type="button"
                              disabled={confirming}
                              onClick={() => void onConfirmImport()}
                            >
                              <Download className="mr-2 h-4 w-4" />
                              {t("importAccount.confirmButton")}
                            </Button>
                          </DialogFooter>
                        </>
                      ) : (
                        <>
                      <FormField
                        control={control}
                        name="mnemonicPhrases"
                        render={({ field }) => (
                          <FormItem>
                            <Label></Label>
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
                                placeholder={t("onboarding.account.importPlaceholder")}
                                type="text"
                              />
                            </FormControl>
                            <FormDescription>
                              {t("onboarding.account.importDescription")}
                            </FormDescription>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                      <MnemonicWordListing mnemonic={watch().mnemonicPhrases} />
                      <DialogFooter className="flex flex-row gap-2">
                        <DialogClose asChild>
                          <Button
                            className="w-full"
                            type="button"
                            variant="outline"
                            aria-label="Cancel"
                          >
                            <X className="mr-2 h-4 w-4" />
                            {t("onboarding.account.importCancel")}
                          </Button>
                        </DialogClose>
                        <Button
                          className="w-full"
                          type="button"
                          disabled={isSubmitting || !isValid}
                          aria-label="Import"
                          onClick={handleSubmit(onSubmit)}
                        >
                          <Download className="mr-2 h-4 w-4" />
                          {t("onboarding.account.importSubmit")}
                        </Button>
                      </DialogFooter>
                        </>
                      )}
                    </DialogContent>
                  </Dialog>
                </form>
              </Form>
              {!creating && <WalletFileDialog onImport={onImportAccount} />}
            </>
          )}
        </CardFooter>
      </Card>
    );
  },
);

export default AddOrImportAccount;

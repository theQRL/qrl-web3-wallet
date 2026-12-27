/**
 * ImportLedger - Main component for importing accounts from Ledger device.
 *
 * This component provides a step-by-step wizard for:
 * 1. Connecting to a Ledger device via WebHID
 * 2. Selecting accounts to import (with pagination)
 * 3. Confirming successful import
 *
 * The component uses ledgerStore for state management and automatically
 * handles device connection/disconnection events.
 *
 * The page of device addresses shown here is ledgerStore.pageAccounts, which
 * is kept apart from the imported accounts. Importing goes through
 * ledgerStore.importAccounts, which reads each account's public key from the
 * device, checks it against the address, and merges into the stored list.
 * Each address can be shown on the device for comparison before it is
 * imported. See CIPH-QRLWEXT-21 and CIPH-QRLWEXT-23.
 */

import { Button } from "@/components/UI/Button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/UI/Card";
import BackButton from "@/components/QrlWeb3Wallet/ScreenLoader/Shared/BackButton/BackButton";
import FullAddress from "@/components/QrlWeb3Wallet/ScreenLoader/Shared/FullAddress/FullAddress";
import { LEDGER_ERROR_MESSAGES } from "@/constants/ledger";
import { ROUTES } from "@/router/router";
import { LedgerAccount } from "@/services/ledger/ledgerTypes";
import { useStore } from "@/stores/store";
import StorageUtil from "@/utilities/storageUtil";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Loader,
  ShieldCheck,
  Usb,
} from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";

type ImportStep = "connect" | "select" | "success";

/** The outcome of showing one address on the device. */
type Verification = "pending" | "match" | "mismatch" | "failed";

const ACCOUNTS_PER_PAGE = 5;

const ImportLedger = observer(() => {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { ledgerStore, qrlStore } = useStore();
  const {
    connectionError,
    isConnected,
    isConnecting,
    pageAccounts: accounts,
    isLoadingAccounts,
    deviceInfo,
  } = ledgerStore;

  const [step, setStep] = useState<ImportStep>("connect");
  const [currentPage, setCurrentPage] = useState<number>(0);
  const [selectedAccountsMap, setSelectedAccountsMap] = useState<
    Map<string, LedgerAccount>
  >(new Map());
  const [alreadyImportedAddresses, setAlreadyImportedAddresses] = useState<
    Set<string>
  >(new Set());
  const [importError, setImportError] = useState<string>("");
  const [importing, setImporting] = useState(false);
  const [importedCount, setImportedCount] = useState(0);
  const [verifications, setVerifications] = useState<
    Record<string, Verification>
  >({});
  const verifying = Object.values(verifications).includes("pending");
  const deviceBusy = isLoadingAccounts || importing || verifying;

  const newlySelectedCount = selectedAccountsMap.size;

  const handleConnect = async () => {
    setImportError("");
    try {
      await ledgerStore.connect();
    } catch (error) {
      setImportError(
        error instanceof Error
          ? error.message
          : LEDGER_ERROR_MESSAGES.CONNECTION_FAILED
      );
    }
  };

  // Load previously imported Ledger account addresses from storage. Only an
  // address with a valid Ledger record that is also in the wallet's account
  // list counts. One that is merely in the account list (its record was
  // lost or failed validation) can be imported again, which restores it;
  // so can one that only has a record, whose import did not finish.
  useEffect(() => {
    if (step === "select") {
      Promise.all([
        StorageUtil.getLedgerAccounts(),
        StorageUtil.getAllAccounts(),
      ]).then(([ledgerAccounts, allAccounts]) => {
        const walletAddresses = new Set(
          allAccounts.map((address) => address.toLowerCase())
        );
        const addressSet = new Set(
          ledgerAccounts
            .map((a) => a.address.toLowerCase())
            .filter((address) => walletAddresses.has(address))
        );
        setAlreadyImportedAddresses(addressSet);
      });
    }
  }, [step]);

  // Move to account selection after successful connection
  useEffect(() => {
    if (isConnected && step === "connect") {
      setStep("select");
      setCurrentPage(0);
      ledgerStore.fetchPageAccounts(ACCOUNTS_PER_PAGE, 0).catch((error) => {
        setImportError(
          error instanceof Error
            ? error.message
            : t('ledger.failedToLoadFromDevice')
        );
      });
    }
  }, [isConnected, step]);

  const isAlreadyImported = (address: string): boolean => {
    return alreadyImportedAddresses.has(address.toLowerCase());
  };

  const isSelected = (address: string): boolean => {
    return selectedAccountsMap.has(address.toLowerCase());
  };

  // Handle account selection toggle
  const toggleAccountSelection = (account: LedgerAccount) => {
    if (importing || isAlreadyImported(account.address)) return;

    setSelectedAccountsMap((prev) => {
      const next = new Map(prev);
      const key = account.address.toLowerCase();
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.set(key, account);
      }
      return next;
    });
  };

  // Show one address on the device, and compare what the device reports
  // with the address listed here.
  const verifyOnDevice = async (account: LedgerAccount) => {
    if (deviceBusy) return;
    const key = account.address.toLowerCase();
    setImportError("");
    setVerifications((prev) => ({ ...prev, [key]: "pending" }));
    let outcome: Verification;
    try {
      outcome = (await ledgerStore.verifyAddress(account.address))
        ? "match"
        : "mismatch";
    } catch (error) {
      outcome = "failed";
      setImportError(
        error instanceof Error ? error.message : t('ledger.verifyFailed')
      );
    }
    setVerifications((prev) => ({ ...prev, [key]: outcome }));
  };

  // Navigate to a specific page
  const goToPage = async (page: number) => {
    if (page < 0) return;
    setImportError("");
    try {
      setCurrentPage(page);
      await ledgerStore.fetchPageAccounts(
        ACCOUNTS_PER_PAGE,
        page * ACCOUNTS_PER_PAGE
      );
    } catch (error) {
      setImportError(
        error instanceof Error ? error.message : t('ledger.failedToLoadAccounts')
      );
    }
  };

  const handlePrevPage = () => goToPage(currentPage - 1);
  const handleNextPage = () => goToPage(currentPage + 1);

  // Handle import confirmation
  const handleImportSelected = async () => {
    if (selectedAccountsMap.size === 0) {
      setImportError(t('ledger.selectAtLeastOne'));
      return;
    }

    setImportError("");
    setImporting(true);

    try {
      const newAccounts = Array.from(selectedAccountsMap.values());

      // The store reads each public key from the device, checks that it
      // derives the address, merges the accounts into the stored list and
      // reloads itself from storage.
      const imported = await ledgerStore.importAccounts(newAccounts);

      // Refresh the main account list in qrlStore
      await qrlStore.fetchAccounts();

      console.log("[ImportLedger] Imported accounts:", imported.length);
      setImportedCount(imported.length);
      setStep("success");
    } catch (error) {
      console.error("[ImportLedger] Failed to import accounts:", error);
      setImportError(
        error instanceof Error ? error.message : t('ledger.failedToImport')
      );
    } finally {
      setImporting(false);
    }
  };

  // Handle finishing the import
  const handleFinish = () => {
    navigate(ROUTES.HOME);
  };

  // Disconnect Ledger when leaving the page
  useEffect(() => {
    return () => {
      ledgerStore.clearPageAccounts();
      ledgerStore.disconnect();
    };
  }, []);

  return (
    <div className="flex flex-col gap-4 p-8">
      <BackButton />

      {/* Step 1: Connect Device */}
      {step === "connect" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Usb className="h-5 w-5" />
              {t('ledger.connectTitle')}
            </CardTitle>
            <CardDescription>
              {t('ledger.connectDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg bg-muted p-4 text-sm">
              <p className="font-medium">{t('ledger.beforeConnecting')}</p>
              <ul className="mt-2 list-inside list-disc space-y-1 text-muted-foreground">
                <li>{t('ledger.stepUsb')}</li>
                <li>{t('ledger.stepPin')}</li>
                <li>{t('ledger.stepApp')}</li>
              </ul>
            </div>

            {(connectionError || importError) && (
              <div className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{connectionError || importError}</span>
              </div>
            )}
          </CardContent>
          <CardFooter>
            <Button
              onClick={handleConnect}
              disabled={isConnecting}
              className="w-full"
            >
              {isConnecting ? (
                <>
                  <Loader className="mr-2 h-4 w-4 animate-spin" />
                  {t('ledger.connecting')}
                </>
              ) : (
                <>
                  <Usb className="mr-2 h-4 w-4" />
                  {t('ledger.connectButton')}
                </>
              )}
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* Step 2: Select Accounts */}
      {step === "select" && (
        <Card>
          <CardHeader>
            <CardTitle>{t('ledger.selectTitle')}</CardTitle>
            <CardDescription>
              {deviceInfo && (
                <span className="text-xs text-muted-foreground">
                  {t('ledger.connectedTo', { model: deviceInfo.model, version: deviceInfo.version })}
                </span>
              )}
              <br />
              {t('ledger.selectDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {isLoadingAccounts && accounts.length === 0 ? (
              <div className="flex items-center justify-center py-8">
                <Loader className="h-6 w-6 animate-spin text-muted-foreground" />
                <span className="ml-2 text-sm text-muted-foreground">
                  {t('ledger.loadingAccounts')}
                </span>
              </div>
            ) : (
              <div className="space-y-2">
                {accounts.map((account) => {
                  const imported = isAlreadyImported(account.address);
                  const selected = isSelected(account.address);
                  const verification =
                    verifications[account.address.toLowerCase()];

                  return (
                    <div
                      key={account.address}
                      className={`flex items-center justify-between rounded-lg border p-3 transition-colors ${
                        imported
                          ? "border-muted bg-muted/30 cursor-default"
                          : selected
                            ? "border-primary bg-primary/5 cursor-pointer"
                            : "border-border hover:bg-muted/50 cursor-pointer"
                      }`}
                      onClick={() => toggleAccountSelection(account)}
                    >
                      <div className="flex min-w-0 flex-col gap-1">
                        {/*
                          Rendered in full. This list is where the user decides
                          which accounts to import, and a head-8/tail-6 rendering
                          is not an identity — two accounts agreeing on those 14
                          characters would be indistinguishable here. See
                          SECURITY.md, "Addresses".
                        */}
                        <FullAddress
                          address={account.address}
                          className="font-mono text-xs"
                        />
                        <span className="text-xs text-muted-foreground">
                          {t('ledger.accountIndex', { index: account.index + 1 })}
                          {imported && (
                            <span className="ml-2 text-xs font-medium text-green-600">
                              {t('ledger.alreadyImported')}
                            </span>
                          )}
                        </span>
                        <div className="flex flex-wrap items-center gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-7 px-2 text-xs"
                            disabled={deviceBusy}
                            onClick={(event) => {
                              // The row itself toggles the selection.
                              event.stopPropagation();
                              void verifyOnDevice(account);
                            }}
                          >
                            <ShieldCheck className="mr-1 h-3.5 w-3.5" />
                            {t('ledger.verifyOnDevice')}
                          </Button>
                          {verification === "pending" && (
                            <span className="text-xs text-muted-foreground">
                              {t('ledger.verifyPrompt')}
                            </span>
                          )}
                          {verification === "match" && (
                            <span className="text-xs font-medium text-green-600">
                              {t('ledger.verifyMatch')}
                            </span>
                          )}
                          {verification === "mismatch" && (
                            <span
                              role="alert"
                              className="text-xs font-medium text-destructive"
                            >
                              {t('ledger.verifyMismatch')}
                            </span>
                          )}
                        </div>
                      </div>
                      <div
                        className={`flex h-5 w-5 items-center justify-center rounded-full border ${
                          imported
                            ? "border-green-600 bg-green-600 text-white"
                            : selected
                              ? "border-primary bg-primary text-primary-foreground"
                              : "border-muted-foreground"
                        }`}
                      >
                        {(imported || selected) && (
                          <CheckCircle2 className="h-4 w-4" />
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {importError && (
              <div className="flex items-center gap-2 rounded-lg bg-destructive/10 p-3 text-sm text-destructive">
                <AlertCircle className="h-4 w-4 flex-shrink-0" />
                <span>{importError}</span>
              </div>
            )}
          </CardContent>
          <CardFooter className="flex-col gap-2">
            <div className="flex w-full gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={handlePrevPage}
                disabled={currentPage === 0 || deviceBusy}
                className="flex-1"
              >
                <ChevronLeft className="mr-1 h-4 w-4" />
                {t('ledger.previous')}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={handleNextPage}
                disabled={deviceBusy}
                className="flex-1"
              >
                {t('ledger.next')}
                <ChevronRight className="ml-1 h-4 w-4" />
              </Button>
            </div>
            <Button
              onClick={handleImportSelected}
              disabled={newlySelectedCount === 0 || deviceBusy}
              className="w-full"
            >
              {importing ? (
                <>
                  <Loader className="mr-2 h-4 w-4 animate-spin" />
                  {t('ledger.importingKeys')}
                </>
              ) : newlySelectedCount !== 1 ? (
                t('ledger.importButtonPlural', { count: newlySelectedCount })
              ) : (
                t('ledger.importButton', { count: newlySelectedCount })
              )}
            </Button>
          </CardFooter>
        </Card>
      )}

      {/* Step 3: Success */}
      {step === "success" && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-green-600">
              <CheckCircle2 className="h-5 w-5" />
              {t('ledger.successTitle')}
            </CardTitle>
            <CardDescription>
              {t('ledger.successDescription')}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="rounded-lg bg-muted p-4">
              <p className="text-sm font-medium">
                {importedCount !== 1
                  ? t('ledger.accountsImportedPlural', { count: importedCount })
                  : t('ledger.accountsImported', { count: importedCount })}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {t('ledger.successInfo')}
              </p>
            </div>
          </CardContent>
          <CardFooter>
            <Button onClick={handleFinish} className="w-full">
              {t('ledger.done')}
            </Button>
          </CardFooter>
        </Card>
      )}
    </div>
  );
});

export default ImportLedger;

import { Button } from "@/components/UI/Button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/UI/Dialog";
import { Input } from "@/components/UI/Input";
import {
  decryptWalletFile,
  downloadWalletFile,
  encryptWalletFile,
  readWalletFile,
} from "@/functions/walletFile";
import { KeystoreKdfMemoryError } from "@/scripts/lockManager/kdfFailure";
import { Web3BaseWalletAccount } from "@theqrl/web3";
import { seedToAccount } from "@theqrl/web3-qrl-accounts";
import { Download, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import FullAddress from "./FullAddress/FullAddress";

type ExportProps =
  | {
      address: string;
      seed: string;
    }
  | {
      address: string;
      getSeed: (walletPassword: string) => Promise<string>;
    };

// Only display translated import failures, never raw storage errors.
export class WalletImportError extends Error {}

type ImportProps = {
  onImport: (account: Web3BaseWalletAccount) => Promise<void>;
};

export function WalletFileDialog(props: ExportProps | ImportProps) {
  const { t } = useTranslation();
  const importing = "onImport" in props;
  const title = t(importing ? "walletFile.import" : "walletFile.export");
  const [open, setOpen] = useState(false);
  const [file, setFile] =
    useState<Awaited<ReturnType<typeof readWalletFile>>>();
  const [backupIndex, setBackupIndex] = useState(0);
  const backup =
    file?.encrypted && "keystores" in file.file
      ? file.file.keystores
      : undefined;
  const [password, setPassword] = useState("");
  const [confirmation, setConfirmation] = useState("");
  const [walletPassword, setWalletPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  function changeOpen(next: boolean) {
    setOpen(next);
    setFile(undefined);
    setPassword("");
    setConfirmation("");
    setWalletPassword("");
    setError("");
  }

  async function selectFile(selected?: File) {
    setFile(undefined);
    setPassword("");
    setError("");
    setBackupIndex(0);
    if (!selected) return;
    setBusy(true);
    try {
      setFile(await readWalletFile(selected));
    } catch {
      setError(t("walletFile.invalid"));
    } finally {
      setBusy(false);
    }
  }

  async function submit() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      if ("onImport" in props) {
        if (!file) return;
        const seed = file.encrypted
          ? backup
            ? // Stored wallet passwords were normalized before encryption.
              await decryptWalletFile(
                backup[backupIndex],
                password.normalize("NFC"),
              )
            : await decryptWalletFile(file.file, password)
          : file.hexSeed;
        if (!mounted.current) return;
        const account = seedToAccount(seed);
        if (
          !file.encrypted &&
          file.address.toLowerCase() !== account.address.toLowerCase()
        ) {
          setError(t("walletFile.invalid"));
          return;
        }
        try {
          await props.onImport(account);
        } catch (error) {
          setError(
            error instanceof WalletImportError
              ? error.message
              : t("account.saveFailed"),
          );
          return;
        }
      } else {
        let seed: string;
        if ("getSeed" in props) {
          try {
            seed = await props.getSeed(walletPassword);
          } catch {
            setError(t("account.passwordUnavailable"));
            return;
          }
          if (!seed) {
            setError(t("settings.security.incorrectPassword"));
            return;
          }
        } else {
          seed = props.seed;
        }
        if (
          seedToAccount(seed).address.toLowerCase() !==
          props.address.toLowerCase()
        ) {
          setError(t("walletFile.exportError"));
          return;
        }
        const encrypted = await encryptWalletFile(seed, password);
        if (!mounted.current) return;
        downloadWalletFile(encrypted);
      }
      changeOpen(false);
    } catch (error) {
      setError(
        t(
          error instanceof KeystoreKdfMemoryError
            ? "walletFile.memory"
            : importing
              ? "walletFile.openError"
              : "walletFile.exportError",
        ),
      );
    } finally {
      setBusy(false);
    }
  }

  const mismatch =
    !importing && confirmation.length > 0 && password !== confirmation;
  const ready = importing
    ? file && (!file.encrypted || password.length > 0)
    : password.length >= 16 &&
      confirmation === password &&
      (!("getSeed" in props) || !!walletPassword);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!busy) changeOpen(next);
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant={importing ? "outline" : "constructive"}
          className="w-full"
        >
          {importing ? (
            <Upload className="mr-2 h-4 w-4" />
          ) : (
            <Download className="mr-2 h-4 w-4" />
          )}
          {title}
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90vh] w-80 overflow-y-auto rounded-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {t(importing ? "walletFile.importHelp" : "walletFile.exportHelp")}
          </DialogDescription>
        </DialogHeader>
        {importing ? (
          <Input
            type="file"
            aria-label={title}
            disabled={busy}
            onChange={(event) => void selectFile(event.target.files?.[0])}
          />
        ) : (
          <FullAddress address={props.address} className="font-mono text-xs" />
        )}
        {backup && (
          <div className="flex flex-col gap-2 text-sm">
            <p>{t("walletFile.backupHelp")}</p>
            {backup.length > 1 && (
              <label>
                {t("walletFile.backupAccount")}
                <select
                  className="block w-full rounded border bg-background p-2"
                  value={backupIndex}
                  disabled={busy}
                  onChange={(event) => {
                    setBackupIndex(Number(event.target.value));
                    setError("");
                  }}
                >
                  {backup.map((entry, index) => (
                    <option key={`${String(index)}-${entry.id}`} value={index}>
                      {index + 1} / {backup.length}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <FullAddress
              address={backup[backupIndex].address}
              className="font-mono text-xs"
            />
          </div>
        )}
        {file && !file.encrypted && (
          <p className="text-sm">{t("walletFile.plaintext")}</p>
        )}
        {"getSeed" in props && (
          <label className="text-sm">
            {t("lock.unlock.passwordDescription")}
            <Input
              type="password"
              autoComplete="current-password"
              disabled={busy}
              value={walletPassword}
              onChange={(e) => {
                setWalletPassword(e.target.value);
              }}
            />
          </label>
        )}
        {(!importing || file?.encrypted) && (
          <label className="text-sm">
            {t(backup ? "walletFile.backupPassword" : "walletFile.passphrase")}
            <Input
              type="password"
              autoComplete={importing ? "off" : "new-password"}
              disabled={busy}
              maxLength={1024}
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
              }}
            />
          </label>
        )}
        {!importing && (
          <label className="text-sm">
            {t("walletFile.confirm")}
            <Input
              type="password"
              autoComplete="new-password"
              disabled={busy}
              maxLength={1024}
              value={confirmation}
              onChange={(e) => {
                setConfirmation(e.target.value);
              }}
            />
          </label>
        )}
        {(error || mismatch) && (
          <p role="alert" className="text-sm text-destructive">
            {error || t("onboarding.password.validationMismatch")}
          </p>
        )}
        <Button
          type="button"
          disabled={!ready || busy}
          onClick={() => void submit()}
        >
          {busy
            ? t("walletFile.busy")
            : importing
              ? t("onboarding.account.importSubmit")
              : t("mnemonic.download")}
        </Button>
      </DialogContent>
    </Dialog>
  );
}

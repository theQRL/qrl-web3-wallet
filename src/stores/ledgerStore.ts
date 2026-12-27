/**
 * Ledger Store - MobX state management for Ledger Hardware Wallet.
 *
 * This store centralizes all Ledger-related state in one place, providing:
 * 1. Reactive UI updates - MobX observables automatically trigger re-renders
 * 2. Single source of truth - all components read from the same state
 * 3. Separation of concerns - UI components don't need to know about Ledger internals
 * 4. Persistence integration - syncs with browser storage for Ledger accounts
 *
 * ARCHITECTURE:
 * ┌─────────────────────────────────────────────────────────────────┐
 * │  UI Components (React)                                          │
 * │      ↓ observe                                                  │
 * │  ledgerStore (this file - MobX observable state)                │
 * │      ↓ calls                                                    │
 * │  ledgerService (business logic)                                 │
 * │      ↓ calls                                                    │
 * │  ledgerTransport (WebHID communication)                         │
 * │      ↓ USB                                                      │
 * │  Ledger Device                                                  │
 * └─────────────────────────────────────────────────────────────────┘
 *
 * STATE FLOW:
 * - User clicks "Connect Ledger" → action triggers → state updates → UI re-renders
 * - Device disconnects → callback triggers → state updates → UI shows disconnected
 * - Signing starts → state.signingStatus changes → UI shows "Check your device"
 */

import { action, computed, makeAutoObservable, observable, runInAction } from "mobx";
import { ledgerService } from "@/services/ledger/ledgerService";
import { ledgerTransport } from "@/services/ledger/ledgerTransport";
import type { LedgerAccount, LedgerDeviceInfo } from "@/services/ledger/ledgerTypes";
import StorageUtil from "@/utilities/storageUtil";
import GrantUtil from "@/utilities/grantUtil";
import { assertSignedTransactionSender } from "@/utilities/signedTransactionGuard";
import { LEDGER_ERROR_MESSAGES } from "@/constants/ledger";
import { getDerivationPath } from "@/services/ledger/ledgerApdu";
import { publicKeyMatchesAddress } from "@/services/ledger/ledgerPublicKey";
import { Common, FeeMarketEIP1559Transaction } from "@theqrl/web3-qrl-accounts";
import { newMLDSA87Descriptor } from "@theqrl/wallet.js";

/**
 * Possible states for Ledger connection.
 */
export type LedgerConnectionState =
  | "disconnected"
  | "connecting"
  | "connected"
  | "error";

/**
 * Possible states for Ledger signing operations.
 */
export type LedgerSigningState =
  | "idle"
  | "awaiting_confirmation"
  | "signing"
  | "completed"
  | "error";

/**
 * Signing status for UI display.
 */
export interface SigningStatusInfo {
  state: LedgerSigningState;
  message: string;
}

/**
 * Result of a signing operation (store-specific type).
 */
export interface StoreSignResult {
  success: boolean;
  signature?: string;
  rawTransaction?: string;
  error?: string;
}

/**
 * The chain a Ledger transaction is signed for: the chain ID of the wallet's
 * stored active chain ("0x7e7e", "32382", 32382 or 32382n), or a Common
 * built from it. It never comes from the node. See CIPH-QRLWEXT-1.
 */
export type LedgerSigningChain =
  | string
  | number
  | bigint
  | { chainId: () => bigint | number | string };

/** A chain ID as a number, or undefined when the value is not one. */
const plainChainIdValue = (chainId: unknown): bigint | undefined => {
  try {
    let value: bigint | undefined;
    if (typeof chainId === "bigint") {
      value = chainId;
    } else if (typeof chainId === "number" && Number.isSafeInteger(chainId)) {
      value = BigInt(chainId);
    } else if (typeof chainId === "string" && chainId.trim() !== "") {
      value = BigInt(chainId.trim());
    }
    return value !== undefined && value > 0n ? value : undefined;
  } catch {
    // Not a number: no chain ID.
    return undefined;
  }
};

/** The chain ID of a signing chain; a Common is asked for its own. */
const chainIdValue = (chain: LedgerSigningChain): bigint | undefined => {
  try {
    return plainChainIdValue(
      typeof chain === "object" ? chain.chainId() : chain,
    );
  } catch {
    // Not a Common, or one that fails: no chain ID.
    return undefined;
  }
};

const sameAddress = (first: string, second: string) =>
  first.toLowerCase() === second.toLowerCase();

/**
 * LedgerStore - Central state management for Ledger integration.
 */
class LedgerStore {
  connectionState: LedgerConnectionState = "disconnected";
  deviceInfo: LedgerDeviceInfo | null = null;
  connectionError: string = "";

  /**
   * The imported Ledger accounts, as stored. Only ever a copy of what
   * storage holds: every change goes to storage first and is read back.
   */
  accounts: LedgerAccount[] = [];
  /**
   * The page of device addresses the import wizard is showing. Never
   * stored, and never part of `accounts`. See CIPH-QRLWEXT-21.
   */
  pageAccounts: LedgerAccount[] = [];
  isLoadingAccounts: boolean = false;
  private nextAccountIndex: number = 0;

  /**
   * True from the moment a signature is asked for until it has settled,
   * including the time it takes to connect. Not observable.
   */
  private signatureUnderWay = false;

  signingState: LedgerSigningState = "idle";
  signingStatus: SigningStatusInfo | null = null;
  signResult: StoreSignResult | null = null;

  constructor() {
    makeAutoObservable<LedgerStore, "signatureUnderWay">(this, {
      signatureUnderWay: false,
      connectionState: observable,
      deviceInfo: observable.struct,
      connectionError: observable,
      accounts: observable.struct,
      pageAccounts: observable.struct,
      isLoadingAccounts: observable,
      signingState: observable,
      signingStatus: observable.struct,
      signResult: observable.struct,
      isConnected: computed,
      isConnecting: computed,
      hasError: computed,
      hasAccounts: computed,
      isSigning: computed,
      isAwaitingConfirmation: computed,
      connect: action.bound,
      disconnect: action.bound,
      reloadAccounts: action.bound,
      fetchPageAccounts: action.bound,
      clearPageAccounts: action.bound,
      importAccounts: action.bound,
      addAccount: action.bound,
      removeAccount: action.bound,
      verifyAddress: action.bound,
      signTransaction: action.bound,
      signAndSerializeTransaction: action.bound,
      clearSigningState: action.bound,
      clearError: action.bound,
    });

    ledgerTransport.onDisconnect(() => {
      this.handleDeviceDisconnect();
    });

    void this.reloadAccounts();
  }

  get isConnected(): boolean {
    return this.connectionState === "connected";
  }

  get isConnecting(): boolean {
    return this.connectionState === "connecting";
  }

  get hasError(): boolean {
    return this.connectionState === "error" && this.connectionError !== "";
  }

  get hasAccounts(): boolean {
    return this.accounts.length > 0;
  }

  get isSigning(): boolean {
    return (
      this.signingState === "signing" ||
      this.signingState === "awaiting_confirmation"
    );
  }

  get isAwaitingConfirmation(): boolean {
    return this.signingState === "awaiting_confirmation";
  }

  async connect(): Promise<void> {
    if (this.connectionState === "connecting") {
      return;
    }

    runInAction(() => {
      this.connectionState = "connecting";
      this.connectionError = "";
    });

    try {
      // ledgerService.connect() handles both transport connection and device info fetching
      const deviceInfo = await ledgerService.connect();

      runInAction(() => {
        this.connectionState = "connected";
        this.deviceInfo = deviceInfo;
        this.connectionError = "";
      });

      console.log("[LedgerStore] Connected successfully:", deviceInfo);
    } catch (error) {
      const errorMessage =
        error instanceof Error ? error.message : LEDGER_ERROR_MESSAGES.CONNECTION_FAILED;

      runInAction(() => {
        this.connectionState = "error";
        this.connectionError = errorMessage;
        this.deviceInfo = null;
      });

      console.error("[LedgerStore] Connection failed:", errorMessage);
    }
  }

  async disconnect(): Promise<void> {
    try {
      await ledgerTransport.disconnect();
    } catch (error) {
      console.error("[LedgerStore] Error during disconnect:", error);
    } finally {
      runInAction(() => {
        this.connectionState = "disconnected";
        this.deviceInfo = null;
        this.connectionError = "";
      });

      console.log("[LedgerStore] Disconnected");
    }
  }

  private handleDeviceDisconnect(): void {
    runInAction(() => {
      this.connectionState = "disconnected";
      this.deviceInfo = null;

      if (this.isSigning) {
        this.signingState = "error";
        this.signResult = {
          success: false,
          error: LEDGER_ERROR_MESSAGES.DEVICE_DISCONNECTED,
        };
      }
    });

    console.log("[LedgerStore] Device disconnected unexpectedly");
  }

  clearError(): void {
    this.connectionError = "";
    if (this.connectionState === "error") {
      this.connectionState = "disconnected";
    }
  }

  /**
   * Reads the imported Ledger accounts from storage into this store.
   * StorageUtil returns valid records only (address format, canonical
   * path), so a record that was tampered with is not a Ledger account here.
   * A read that fails is logged and leaves the store as it was.
   */
  async reloadAccounts(): Promise<void> {
    try {
      await this.readStoredAccounts();
    } catch (error) {
      console.error("[LedgerStore] Failed to load accounts from storage:", error);
    }
  }

  /** reloadAccounts() for callers that must know that the read failed. */
  private async readStoredAccounts(): Promise<void> {
    const storedAccounts = await StorageUtil.getLedgerAccounts();
    runInAction(() => {
      this.accounts = storedAccounts;
      this.nextAccountIndex =
        storedAccounts.length > 0
          ? Math.max(...storedAccounts.map((a) => a.index)) + 1
          : 0;
    });
    console.log(
      "[LedgerStore] Loaded accounts from storage:",
      storedAccounts.length
    );
  }

  /**
   * Changes the stored Ledger account list and reads the result back into
   * this store. The stored list is the one that is changed, never the copy
   * held here, which can be older than what another window has written;
   * it is read and written under one lock, so that no change made in
   * between is lost. A read back that fails is thrown: the store would
   * otherwise report a change it does not show. The caller can run the
   * same change again.
   */
  private async updateStoredAccounts(
    change: (stored: LedgerAccount[]) => LedgerAccount[]
  ): Promise<void> {
    await StorageUtil.updateLedgerAccounts(change);
    await this.readStoredAccounts();
  }

  /** Connects when no device is connected, and throws when that fails. */
  private async ensureConnected(): Promise<void> {
    if (!this.isConnected) {
      await this.connect();
    }
    if (!this.isConnected) {
      throw new Error(
        this.connectionError || LEDGER_ERROR_MESSAGES.NOT_CONNECTED
      );
    }
  }

  /**
   * The store follows a connection the service has dropped (a timeout on
   * the device, a disconnect in the middle of a sequence).
   */
  private syncConnectionState(): void {
    if (this.connectionState === "connected" && !ledgerService.isConnected()) {
      runInAction(() => {
        this.connectionState = "disconnected";
        this.deviceInfo = null;
      });
    }
  }

  /**
   * Fetches one page of addresses from the device for the import wizard.
   * The page is kept apart from the imported accounts.
   */
  async fetchPageAccounts(
    count: number = 5,
    startIndex: number = 0
  ): Promise<void> {
    if (!this.isConnected) {
      throw new Error(LEDGER_ERROR_MESSAGES.NOT_CONNECTED);
    }

    runInAction(() => {
      this.isLoadingAccounts = true;
    });

    try {
      const accounts = await ledgerService.getAccounts(startIndex, count);

      runInAction(() => {
        this.pageAccounts = accounts;
      });

      console.log(
        "[LedgerStore] Fetched page accounts:",
        accounts.length,
        "startIndex:",
        startIndex
      );
    } catch (error) {
      this.syncConnectionState();
      console.error("[LedgerStore] Failed to fetch page accounts:", error);
      throw error;
    } finally {
      runInAction(() => {
        this.isLoadingAccounts = false;
      });
    }
  }

  clearPageAccounts(): void {
    this.pageAccounts = [];
  }

  /**
   * Reads the public key of a path from the device and checks that it is
   * the key of the expected address: the device must report that address
   * for the path, and the key must derive it. A device unlocked on another
   * seed or passphrase, or another device, fails here, before anything is
   * stored. See CIPH-QRLWEXT-22.
   */
  private async fetchVerifiedPublicKey(
    address: string,
    derivationPath: string
  ): Promise<string> {
    const fetched = await ledgerService.getPublicKey(derivationPath);
    if (
      typeof fetched.address !== "string" ||
      !sameAddress(fetched.address, address) ||
      !publicKeyMatchesAddress(fetched.publicKey, address)
    ) {
      throw new Error(LEDGER_ERROR_MESSAGES.WRONG_DEVICE);
    }
    return fetched.publicKey;
  }

  /**
   * Imports accounts chosen in the import wizard. For each one the public
   * key is read from the device and checked against the address, so an
   * account is stored only together with a key that belongs to it. The
   * stored list is merged, never replaced, and the store is read back from
   * storage afterwards. See CIPH-QRLWEXT-21 and CIPH-QRLWEXT-23.
   *
   * @returns the accounts as they were stored.
   */
  async importAccounts(selected: LedgerAccount[]): Promise<LedgerAccount[]> {
    await this.ensureConnected();

    runInAction(() => {
      this.isLoadingAccounts = true;
    });

    try {
      const imported: LedgerAccount[] = [];
      for (const account of selected) {
        // Rebuilt from the index: the path that is stored is the one the
        // wallet generates, whatever the caller handed over.
        const derivationPath = getDerivationPath(account.index);
        const publicKey = await this.fetchVerifiedPublicKey(
          account.address,
          derivationPath
        );
        imported.push({
          address: account.address,
          derivationPath,
          publicKey,
          index: account.index,
        });
      }

      // The Ledger records first: an address in the wallet's account list
      // without one would be taken for an account with a local key.
      await this.updateStoredAccounts((stored) => [
        ...stored.filter(
          (existing) =>
            !imported.some((account) =>
              sameAddress(account.address, existing.address)
            )
        ),
        ...imported,
      ]);
      for (const account of imported) {
        await StorageUtil.addLedgerAccountToAllAccounts(account.address);
      }

      console.log("[LedgerStore] Imported accounts:", imported.length);
      return imported;
    } catch (error) {
      this.syncConnectionState();
      console.error("[LedgerStore] Failed to import accounts:", error);
      throw error;
    } finally {
      runInAction(() => {
        this.isLoadingAccounts = false;
      });
    }
  }

  async addAccount(verify: boolean = true): Promise<LedgerAccount> {
    if (!this.isConnected) {
      throw new Error(LEDGER_ERROR_MESSAGES.NOT_CONNECTED);
    }

    runInAction(() => {
      this.isLoadingAccounts = true;
    });

    try {
      const index = this.nextAccountIndex;
      const derivationPath = getDerivationPath(index);

      // verifyAddress returns just the address string, getAddress returns full account data
      const address = verify
        ? await ledgerService.verifyAddress(derivationPath)
        : (await ledgerService.getAddress(derivationPath, false)).address;

      const publicKey = await this.fetchVerifiedPublicKey(
        address,
        derivationPath
      );

      const newAccount: LedgerAccount = {
        address,
        derivationPath,
        publicKey,
        index,
      };

      await this.updateStoredAccounts((stored) => [
        ...stored.filter((a) => !sameAddress(a.address, address)),
        newAccount,
      ]);
      await StorageUtil.addLedgerAccountToAllAccounts(address);

      console.log("[LedgerStore] Added account:", newAccount.address);
      return newAccount;
    } catch (error) {
      this.syncConnectionState();
      console.error("[LedgerStore] Failed to add account:", error);
      throw error;
    } finally {
      runInAction(() => {
        this.isLoadingAccounts = false;
      });
    }
  }

  async removeAccount(address: string): Promise<void> {
    await this.updateStoredAccounts((stored) =>
      stored.filter((a) => !sameAddress(a.address, address))
    );
    await StorageUtil.removeLedgerAccountFromAllAccounts(address);
    // A site keeps no grant for an account the wallet no longer holds.
    // CIPH-QRLWEXT-26.
    await GrantUtil.removeAccountFromAllGrants(address);

    console.log("[LedgerStore] Removed account:", address);
  }

  /**
   * Shows the address of an account on the device and compares what the
   * device reports with the address the wallet holds. The account is an
   * imported one, or one on the import wizard's page. The device is
   * connected first when it is not (call this from a user gesture).
   *
   * @returns true when the device shows this address for the account's
   *   path; false when the device holds another address there, which
   *   means the address in the wallet is not the one on this device.
   * @throws when the user rejects on the device, or the device fails.
   */
  async verifyAddress(address: string): Promise<boolean> {
    const account =
      this.getAccountByAddress(address) ??
      this.pageAccounts.find(
        (a) => typeof address === "string" && sameAddress(a.address, address)
      );

    if (!account) {
      console.warn("[LedgerStore] Account not found for verification:", address);
      return false;
    }

    await this.ensureConnected();

    try {
      const deviceAddress = await ledgerService.verifyAddress(
        account.derivationPath
      );
      return (
        typeof deviceAddress === "string" &&
        sameAddress(deviceAddress, account.address)
      );
    } catch (error) {
      this.syncConnectionState();
      console.error("[LedgerStore] Address verification failed:", error);
      throw error;
    }
  }

  getAccountByAddress(address: string): LedgerAccount | undefined {
    // The argument can come from a stored record; anything that is not a
    // string is no account, and must not throw while a screen renders.
    if (typeof address !== "string" || !address) return undefined;
    return this.accounts.find(
      (a) => typeof a.address === "string" && sameAddress(a.address, address)
    );
  }

  isLedgerAccount(address: string): boolean {
    return this.getAccountByAddress(address) !== undefined;
  }

  /**
   * Fetch and store the public key of a Ledger account. This is needed for
   * accounts that were imported without one, and for an account whose
   * stored key turned out not to be its own.
   *
   * The key is stored only when it derives the account's address, and only
   * this account's record is written. See CIPH-QRLWEXT-21 and -22.
   */
  async fetchPublicKey(address: string): Promise<{ publicKey: string }> {
    const account = this.getAccountByAddress(address);
    if (!account) {
      throw new Error(`Account ${address} not found`);
    }

    await this.ensureConnected();

    let publicKey: string;
    try {
      publicKey = await this.fetchVerifiedPublicKey(
        account.address,
        account.derivationPath
      );
    } catch (error) {
      this.syncConnectionState();
      throw error;
    }

    await this.updateStoredAccounts((stored) =>
      stored.map((a) =>
        sameAddress(a.address, account.address) ? { ...a, publicKey } : a
      )
    );

    console.log("[LedgerStore] Fetched and stored public key for:", address);
    return { publicKey };
  }

  /**
   * Forgets the stored public key of an account, so the next signature
   * fetches and checks it again.
   */
  private async clearStoredPublicKey(address: string): Promise<void> {
    await this.updateStoredAccounts((stored) =>
      stored.map((a) =>
        sameAddress(a.address, address) ? { ...a, publicKey: "" } : a
      )
    );
  }

  /**
   * Sign a transaction using Ledger device.
   *
   * @param fromAddress - Address of the Ledger account to sign with
   * @param rlpEncodedTx - RLP-encoded transaction as hex string (with or without 0x prefix)
   *
   * NOTE: The caller is responsible for RLP-encoding the transaction before passing it here.
   * Use @theqrl/web3 or similar library for transaction serialization.
   */
  async signTransaction(
    fromAddress: string,
    rlpEncodedTx: string
  ): Promise<StoreSignResult> {
    // One signature at a time: a second request must not put another
    // prompt on the device behind the one the user is looking at, nor
    // overwrite the state of the signature under way.
    if (this.signatureUnderWay || this.isSigning) {
      return {
        success: false,
        error: LEDGER_ERROR_MESSAGES.OPERATION_IN_PROGRESS,
      };
    }
    this.signatureUnderWay = true;
    try {
      return await this.performSignTransaction(fromAddress, rlpEncodedTx);
    } finally {
      this.signatureUnderWay = false;
    }
  }

  private async performSignTransaction(
    fromAddress: string,
    rlpEncodedTx: string
  ): Promise<StoreSignResult> {
    const account = this.getAccountByAddress(fromAddress);
    console.log("[LedgerStore] Signing transaction for account:", fromAddress);
    if (!account) {
      const result: StoreSignResult = {
        success: false,
        error: `Account ${fromAddress} is not a Ledger account`,
      };
      runInAction(() => {
        this.signResult = result;
      });
      return result;
    }

    console.log("[LedgerStore] Preparing to sign RLP-encoded transaction");
    if (!this.isConnected) {
      try {
        await this.connect();
      } catch {
        const result: StoreSignResult = {
          success: false,
          error: LEDGER_ERROR_MESSAGES.NOT_CONNECTED,
        };
        runInAction(() => {
          this.signResult = result;
        });
        return result;
      }

      if (!this.isConnected) {
        const result: StoreSignResult = {
          success: false,
          error: LEDGER_ERROR_MESSAGES.NOT_CONNECTED,
        };
        runInAction(() => {
          this.signResult = result;
        });
        return result;
      }
    }

    console.log("[LedgerStore] Connected to Ledger, starting signing process");
    runInAction(() => {
      this.signingState = "awaiting_confirmation";
      this.signingStatus = {
        state: "awaiting_confirmation",
        message: "Please review and confirm the transaction on your Ledger device",
      };
      this.signResult = null;
    });

    try {
      console.log("[LedgerStore] Awaiting user confirmation on device");
      runInAction(() => {
        this.signingState = "signing";
        this.signingStatus = {
          state: "signing",
          message: "Signing transaction...",
        };
      });

      const signedResult = await ledgerService.signTransaction(
        account.derivationPath,
        rlpEncodedTx
      );

      console.log("[LedgerStore] Transaction signed, preparing result");
      const result: StoreSignResult = {
        success: true,
        signature: signedResult.signature,
        rawTransaction: signedResult.rawTransaction,
      };

      runInAction(() => {
        this.signingState = "completed";
        this.signingStatus = {
          state: "completed",
          message: "Transaction signed successfully",
        };
        this.signResult = result;
      });

      console.log("[LedgerStore] Transaction signed successfully");
      return result;
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : LEDGER_ERROR_MESSAGES.SIGNING_FAILED;

      const result: StoreSignResult = {
        success: false,
        error: errorMessage,
      };

      runInAction(() => {
        this.signingState = "error";
        this.signingStatus = {
          state: "error",
          message: errorMessage,
        };
        this.signResult = result;
      });

      this.syncConnectionState();
      console.error("[LedgerStore] Signing failed:", errorMessage);
      return result;
    }
  }

  /**
   * Signs a transaction on Ledger and returns the serialized signed transaction hex.
   * Handles the full flow: check the chain → make sure the account's public
   * key is known and its own → create unsigned tx → sign on Ledger → serialize
   * → verify signature and sender.
   *
   * @param fromAddress - Address of the Ledger account to sign with
   * @param txData - Type-2 transaction fields (nonce, fees, gasLimit, to, value, data)
   * @param chainId - The chain ID of the wallet's stored active chain, as the
   *   caller read it from the wallet (qrlStore.getSigningChainId()), or a
   *   Common built from it. Never a value the node returned. It is required,
   *   and it is compared here with the stored active chain: a transaction
   *   for any other chain is refused before the device is asked to sign.
   *   See CIPH-QRLWEXT-1.
   */
  async signAndSerializeTransaction(
    fromAddress: string,
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    txData: Record<string, any>,
    chainId: LedgerSigningChain,
  ): Promise<string> {
    const signingChainId = chainIdValue(chainId);
    if (signingChainId === undefined) {
      throw new Error(
        "No valid chain ID was given for the Ledger transaction. Nothing was signed.",
      );
    }
    const { chainId: activeChainId } = await StorageUtil.getActiveBlockChain();
    if (chainIdValue(activeChainId) !== signingChainId) {
      throw new Error(
        `The transaction is for chain ID ${signingChainId.toString()}, but the wallet's active chain is ${activeChainId}. Nothing was signed.`,
      );
    }
    const common = Common.custom({ chainId: signingChainId });

    const account = this.getAccountByAddress(fromAddress);
    if (!account) {
      throw new Error(`Account ${fromAddress} is not a Ledger account`);
    }

    // The public key goes into the signed transaction. It is fetched, and
    // checked against the account's address, before the device is asked to
    // sign: a device on another seed or passphrase is found out here and
    // not after the user has approved. A stored key that is not this
    // account's own (stored by an earlier build) is replaced the same way.
    let publicKey = account.publicKey;
    if (!publicKeyMatchesAddress(publicKey, account.address)) {
      publicKey = (await this.fetchPublicKey(fromAddress)).publicKey;
    }

    const unsignedTx = FeeMarketEIP1559Transaction.fromTxData(txData, { common });
    const descriptor = newMLDSA87Descriptor().toBytes();
    const extraParams = new Uint8Array([]);
    const messageToSign = unsignedTx.getMessageToSign(descriptor, extraParams, false);
    const serializedTx = Buffer.from(messageToSign).toString("hex");

    const signResult = await this.signTransaction(fromAddress, serializedTx);
    if (!signResult.success) {
      throw new Error(signResult.error || "Ledger signing failed");
    }

    const rawValues = unsignedTx.raw();
    const signatureBytes = Uint8Array.from(
      Buffer.from(signResult.signature!.replace("0x", ""), "hex"),
    );
    const publicKeyBytes = Uint8Array.from(
      Buffer.from(publicKey.replace("0x", ""), "hex"),
    );

    const signedTxValues = [
      ...rawValues.slice(0, 9),
      descriptor,
      extraParams,
      signatureBytes,
      publicKeyBytes,
    ];
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const signedTx = FeeMarketEIP1559Transaction.fromValuesArray(signedTxValues as any, { common });
    const signedRawTx = signedTx.serialize();
    const rawTransaction = "0x" + Buffer.from(signedRawTx).toString("hex");
    // The software signing path has always verified this; the Ledger path did
    // not. Without it a stale stored address broadcasts successfully while the
    // wallet records the transaction against an account that is not the on-chain
    // sender. See CIPH-QRLW326-26.
    //
    // `signTransaction` above has already recorded `completed` / `success: true`,
    // because as far as the device is concerned the signing did succeed. Throwing
    // from here without correcting that leaves the store advertising a successful
    // signature for a transaction the wallet has just refused, so any observer of
    // `signingState` — a spinner, a retry button, a success toast — disagrees with
    // what actually happened.
    try {
      assertSignedTransactionSender(rawTransaction, fromAddress);
    } catch (error) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : LEDGER_ERROR_MESSAGES.SIGNING_FAILED;
      runInAction(() => {
        this.signingState = "error";
        this.signingStatus = { state: "error", message: errorMessage };
        this.signResult = { success: false, error: errorMessage };
      });
      // The signature does not verify under the stored key, or the key is
      // not this address's. Either way the stored key is not kept: the next
      // attempt reads it from the device again. See CIPH-QRLWEXT-22.
      try {
        await this.clearStoredPublicKey(fromAddress);
      } catch (clearError) {
        console.error(
          "[LedgerStore] Failed to clear the stored public key:",
          clearError,
        );
      }
      throw error;
    }
    return rawTransaction;
  }

  clearSigningState(): void {
    this.signingState = "idle";
    this.signingStatus = null;
    this.signResult = null;
  }
}

export const ledgerStore = new LedgerStore();
export default LedgerStore;

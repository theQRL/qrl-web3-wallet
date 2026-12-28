import StorageUtil, { LockState } from "@/utilities/storageUtil";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { Bytes, KeyStore } from "@theqrl/web3";
import { decrypt, encrypt } from "./keystore";
import { KeystoreKdfMemoryError } from "./kdfFailure";
import { getMnemonicFromHexSeed } from "@/functions/getMnemonicFromHexSeed";
import { EXTENSION_MESSAGES } from "../constants/streamConstants";
import browser from "webextension-polyfill";

const isMessageObject = (message: unknown): message is MessageType =>
  typeof message === "object" && message !== null;

type MessageType = {
  name?: string;
  // A dApp approval/rejection response uses this `action` field as its
  // discriminator. See EXTENSION_MESSAGES.DAPP_RESPONSE in
  // dAppRequestStore.ts.
  action?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  data?: any;
};

// Session-storage keys that are automated background traffic: LockStore's
// own storage-change listener needs to recognise these so it can leave
// them out of what counts as user activity (see
// AUTO_LOCK_ACTIVITY_MESSAGE_NAMES below for the message-based half of the
// same guarantee).
export const SESSION_KEYS_STORAGE_KEY = "_LM_CACHED_KEYS";
export const KEEP_ALIVE_SESSION_KEY = "keepAlive";

// ENCRYPT_ACCOUNT payload. The password is given for the first account of a
// new wallet only, where it becomes the wallet's password. Every later
// account is stored under the copy this worker holds from the unlock; a
// window neither receives that copy nor has to send one. See
// CIPH-QRLWEXT-24.
export type EncryptAccountType = {
  seed: Bytes;
  password?: string;
};

// VERIFY_PASSWORD_AND_GET_SEED payload: the account whose seed is asked for,
// and the wallet password as the user typed it into the export prompt.
export type VerifyPasswordAndGetSeedPayload = {
  address: string;
  password: string;
};

// Its answer. The seed is present only when the typed password decrypted
// that account's stored keystore.
export type VerifyPasswordAndGetSeedResult = {
  verified: boolean;
  seed?: string;
};

// REPLACE_KEYSTORES payload. With `expected`, the stored list is replaced
// only while it is still exactly `expected`, the list the window read before
// its key derivations; without it, the list is replaced as it stands.
export type ReplaceKeystoresPayload = {
  keystores: KeyStore[];
  expected?: KeyStore[];
};

// RECORD_PENDING_TRANSACTION payload: a dApp transaction the node has
// accepted, stored as pending for the account that sent it.
export type RecordPendingTransactionPayload = {
  accountAddress: string;
  entry: TransactionHistoryEntry;
};

export type DecryptedKeyType = {
  address: string;
  seed: string;
  mnemonicPhrases: string;
};

// SET_DECRYPTED_KEYS payload: keys are stored alongside the wallet password
// so the SW can re-encrypt new accounts during the unlock session, but the
// password is held in a separate field (not interleaved with each key) and
// is excluded from the session-storage backup.
export type SetDecryptedKeysPayload = {
  keys: DecryptedKeyType[];
  walletPassword: string;
};

export const LOCK_MANAGER_MESSAGES = {
  PORT: "LOCK_MANGER_PORT",
  IS_LOCK_MANAGER_READY: "IS_LOCK_MANAGER_READY",
  IS_LOCKED: "LOCK_MANAGER_IS_LOCKED",
  ENCRYPT_ACCOUNT: "ENCRYPT_ACCOUNT",
  LOCK: "LOCK_MANAGER_LOCK",
  UNLOCK: "LOCK_MANAGER_UNLOCK",
  LOCK_MANAGER_KEEP_LIVE: "LOCK_MANAGER_KEEP_LIVE",
  GET_DECRYPTED_KEYS: "GET_DECRYPTED_KEYS",
  // The export prompt: the worker decrypts the account's stored keystore
  // with the typed password and releases the seed only when that succeeds.
  // There is no message that returns the wallet password itself.
  VERIFY_PASSWORD_AND_GET_SEED: "LOCK_MANAGER_VERIFY_PASSWORD_AND_GET_SEED",
  SET_DECRYPTED_KEYS: "SET_DECRYPTED_KEYS",
  // An open window offers the keys it still holds to a worker that has
  // none, to carry an unlocked wallet over a restart of the worker. A
  // worker that has locked the wallet refuses them.
  RESTORE_DECRYPTED_KEYS: "RESTORE_DECRYPTED_KEYS",
  UPDATE_AUTO_LOCK: "LOCK_MANAGER_UPDATE_AUTO_LOCK",
  SEND_TX_NOTIFICATION: "SEND_TX_NOTIFICATION",
  RESET_OUTDATED_STORAGE: "RESET_OUTDATED_STORAGE",
  // A window writes a whole new keystore list (a password change, or the
  // stronger KDF parameters an unlock applies) through the same queue as
  // new accounts. See replaceKeystores().
  REPLACE_KEYSTORES: "LOCK_MANAGER_REPLACE_KEYSTORES",
  // An approval window hands over the pending history entry of a dApp
  // transaction the node has accepted. The worker writes it, so the entry is
  // kept when the window closes right after answering the dApp.
  RECORD_PENDING_TRANSACTION: "LOCK_MANAGER_RECORD_PENDING_TRANSACTION",
  // A throttled ping the open surfaces send on pointer/keyboard/focus
  // activity, purely so the auto-lock timer can tell "the user is actively
  // using an open surface" apart from automated traffic (keep-alive ticks,
  // IS_LOCKED polling). Carries no data.
  USER_ACTIVITY: "LOCK_MANAGER_USER_ACTIVITY",
} as const;

// How the report of a lock whose cleanup failed begins; the popup tells it
// from a request that never arrived.
export const LOCK_CLEANUP_FAILED =
  "The wallet is locked, but a cleanup step failed";

// The errors of a request that needs an unlocked session, or the password
// of one. The windows tell them from a failed write; see LockStore.
export const WALLET_LOCKED_MESSAGE = "QRL Web3 Wallet is locked";
export const WALLET_PASSWORD_UNAVAILABLE_MESSAGE =
  "QRL Web3 Wallet password is unavailable";

export const OUTDATED_STORAGE_MESSAGE =
  "QRL Web3 Wallet needs a fresh wallet before it can be used. Open the extension to continue.";

// Message names that represent a deliberate user action or a user-initiated
// write, and therefore postpone the inactivity auto-lock. Everything else,
// reads (GET_*, IS_LOCKED) and automated background traffic, must not
// postpone it, or the wallet never locks while any surface is left open.
// See lockManagerListener() below for the dApp approval/rejection
// exception, which is keyed by its own `action` field.
const AUTO_LOCK_ACTIVITY_MESSAGE_NAMES: ReadonlySet<string> = new Set([
  LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS,
  LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT,
  // VERIFY_PASSWORD_AND_GET_SEED is deliberately not here: a page that
  // guesses the export password must not keep the wallet unlocked with its
  // guesses. The export prompt's own typing and clicks arrive as
  // USER_ACTIVITY.
  LOCK_MANAGER_MESSAGES.UPDATE_AUTO_LOCK,
  LOCK_MANAGER_MESSAGES.USER_ACTIVITY,
]);

/**
 * The lock manager, which is part of the extension service worker handles lock related data and functions.
 *
 * IMPORTANT: CPU-heavy cryptographic operations (decrypt / encrypt via scrypt)
 * are performed in the popup, NOT in the service worker.  The popup sends the
 * resulting keys to the SW via the SET_DECRYPTED_KEYS message so that the SW
 * only stores them in memory.  This avoids Chrome killing the SW mid-decrypt.
 */
class LockManager {
  private static decryptedKeys?: DecryptedKeyType[];
  // Held in memory only — never written to session storage, and never
  // returned to a window. Separating the password from `decryptedKeys`
  // reduces blast radius if either store leaks.
  private static walletPassword?: string;
  // Counts the keystores this worker has stored since the last lock; see
  // isLocked.
  private static keystoreWrites = 0;
  // The number of locks in this worker's life. A lock ends a session. Every
  // flow that puts keys into memory or into session storage notes the
  // session it starts in, and writes nothing once a lock has ended it.
  private static session = 0;
  // Set by a lock, cleared when the wallet is unlocked or set up again.
  // While it is set nothing is restored: neither a session copy that a
  // failed removal left behind, nor the keys an open window still holds.
  private static lockedHere = false;
  // The operations on the session copy of the keys, run one after the
  // other in the order they were asked for.
  private static sessionOps: Promise<unknown> = Promise.resolve();
  // The same for the stored keystores: each account reads the list and
  // writes it back as one step.
  private static keystoreOps: Promise<unknown> = Promise.resolve();
  static readonly AUTO_LOCK_ALARM = "QRL_AUTO_LOCK";
  static readonly KEEP_ALIVE_ALARM = "QRL_KEEP_ALIVE";
  private static readonly SESSION_KEYS_KEY = SESSION_KEYS_STORAGE_KEY;

  /**
   * Locks the wallet. The session ends first, in the same turn: from here on
   * no key is readable, and nothing that started earlier writes one back.
   * Then every cleanup step runs, whatever happens to the others. A step
   * that failed is reported once all of them are through.
   */
  static async lock() {
    this.session += 1;
    this.lockedHere = true;
    this.clearDecryptedKeys();
    this.walletPassword = undefined;
    this.keystoreWrites = 0;
    const steps = {
      "the LOCKED timestamp": StorageUtil.updateLockStateTimeStamp(
        LockState.LOCKED,
      ),
      "the session copy of the keys": this.clearSessionKeys(),
      "the keep-alive alarm": this.stopKeepAlive(),
      "the auto-lock alarm": this.clearAutoLockAlarm(),
    };
    const outcomes = await Promise.allSettled(Object.values(steps));
    const failed = Object.keys(steps).filter(
      (_step, index) => outcomes[index]?.status === "rejected",
    );
    if (failed.length > 0) {
      throw new Error(`${LOCK_CLEANUP_FAILED}: ${failed.join(", ")}`);
    }
  }

  /**
   * Removes a wallet that an earlier build stored: the keys in memory, their
   * session copy, and everything in local and session storage. It runs for an
   * outdated store only, when the user asks for it on the fresh-wallet
   * screen. A store that is current, or a newer build's, is left untouched;
   * that is the answer when another window has removed the wallet already.
   */
  static async resetOutdatedStorage() {
    if ((await StorageUtil.getStorageSchemaState()) !== "outdated") {
      return { removed: false };
    }
    try {
      await this.lock();
    } catch (error) {
      // The keys are out of memory. What a failed step left behind in
      // storage is removed right below.
      console.warn("QrlWeb3Wallet: lock before the removal", error);
    }
    await browser.storage.session.clear();
    await StorageUtil.clearAllData();
    await StorageUtil.markStorageSchemaCurrent();
    return { removed: true };
  }

  static async startKeepAlive() {
    await browser.alarms.create(this.KEEP_ALIVE_ALARM, {
      // 30 seconds, the shortest period Chrome accepts: it raises anything
      // lower to this (CIPH-QRLWEXT-39).
      periodInMinutes: 0.5,
    });
  }

  static async stopKeepAlive() {
    await browser.alarms.clear(this.KEEP_ALIVE_ALARM);
  }

  /**
   * Called when the keep-alive alarm fires.
   * Writes to session storage to reset Chrome's inactivity timer.
   * Also restores keys from session backup if SW was restarted.
   */
  static async handleKeepAliveAlarm() {
    // Restore keys from session backup if SW restarted (lost in-memory keys)
    if (this.decryptedKeys === undefined) {
      await this.restoreKeysFromSession();
    }
    // Write to session storage to keep the SW alive
    await browser.storage.session.set({ [KEEP_ALIVE_SESSION_KEY]: Date.now() });
  }

  static async setupAutoLockAlarm() {
    const settings = await StorageUtil.getSettings();
    const minutes = settings.autoLockMinutes ?? 15;
    if (minutes > 0) {
      await browser.alarms.create(this.AUTO_LOCK_ALARM, {
        delayInMinutes: minutes,
      });
    } else {
      await this.clearAutoLockAlarm();
    }
  }

  static async clearAutoLockAlarm() {
    await browser.alarms.clear(this.AUTO_LOCK_ALARM);
  }

  static async handleAutoLockAlarm() {
    try {
      await this.lock();
    } catch (error) {
      // The keys are gone from memory either way; see lock().
      console.error("QrlWeb3Wallet: auto-lock", error);
    }
  }

  /** Makes sure the auto-lock alarm exists, without postponing a running one. */
  private static async ensureAutoLockAlarm() {
    if (!(await browser.alarms.get(this.AUTO_LOCK_ALARM))) {
      await this.setupAutoLockAlarm();
    }
  }

  /**
   * Runs an operation on the session copy of the keys after every one asked
   * for before it. A write that is still under way when a lock removes the
   * copy can then never land after the removal.
   */
  private static queueSessionOp<Result>(
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const result = this.sessionOps.then(operation);
    this.sessionOps = result.catch(() => undefined);
    return result;
  }

  /**
   * Backup decrypted keys to session storage.
   * Session storage survives SW restarts but clears on browser close.
   * The backup is best effort: without it the wallet asks for the password
   * again after a restart of this worker.
   */
  private static async backupKeysToSession(session: number) {
    try {
      await this.queueSessionOp(async () => {
        // A lock since then ended that session. Its keys are not written.
        if (session !== this.session || !this.decryptedKeys) return;
        await browser.storage.session.set({
          [this.SESSION_KEYS_KEY]: this.decryptedKeys,
        });
      });
    } catch (error) {
      console.warn(
        "QrlWeb3Wallet: the session copy of the keys was not written",
        error,
      );
    }
  }

  private static clearSessionKeys() {
    return this.queueSessionOp(() =>
      browser.storage.session.remove(this.SESSION_KEYS_KEY),
    );
  }

  /**
   * Restore keys from session storage after SW restart.
   * Returns true if keys were restored.
   */
  static async restoreKeysFromSession(): Promise<boolean> {
    // A wallet that this worker locked stays locked. A session copy found
    // now is one that a failed removal left behind.
    if (this.lockedHere) return false;
    const session = this.session;
    try {
      const keys = await this.queueSessionOp(async () => {
        const data = await browser.storage.session.get(this.SESSION_KEYS_KEY);
        return data?.[this.SESSION_KEYS_KEY] as DecryptedKeyType[] | undefined;
      });
      if (!keys?.length) return false;
      // The same holds across a restart of this worker: the copy of a
      // wallet that was locked after its last unlock should not exist.
      const locked = await this.lockedSinceLastUnlock();
      // A lock during these reads ended the session the keys belong to.
      if (session !== this.session) return false;
      // An unlock or a new account during these reads set newer keys.
      // They stay, and so does the session copy written for them.
      if (this.decryptedKeys !== undefined) return true;
      if (locked) {
        await this.clearSessionKeys();
        return false;
      }
      this.decryptedKeys = keys;
      return true;
    } catch {
      // Session storage read failed — accept locked state
    }
    return false;
  }

  /**
   * Whether the wallet was locked after its last unlock, by the two
   * timestamps this worker writes. A tie counts as locked.
   */
  private static async lockedSinceLastUnlock(): Promise<boolean> {
    const lockedAt = await StorageUtil.getLockStateTimeStamp(LockState.LOCKED);
    const unlockedAt = await StorageUtil.getLockStateTimeStamp(
      LockState.UNLOCKED,
    );
    return lockedAt > 0 && lockedAt >= unlockedAt;
  }

  /**
   * Decrypt all keystores with the given password.
   * Called via a dedicated port connection so there is no message-channel
   * timeout — the port stays open as long as needed.
   * Returns true on success, false on wrong password or empty keystores.
   */
  static async unlock(password: string): Promise<boolean> {
    try {
      // Normalise to NFC so the same visual password yields the same bytes
      // regardless of the platform / IME the user typed it on.
      const normalisedPassword = password.normalize("NFC");
      const session = this.session;
      const keyStores = await StorageUtil.getKeystores();
      if (!keyStores.length) return false;
      const decryptedKeys: DecryptedKeyType[] = [];
      for (const keyStore of keyStores) {
        // Yield the event loop between decryptions so Chrome
        // doesn't consider the service worker unresponsive.
        await new Promise((r) => setTimeout(r, 0));
        const { address, seed } = await decrypt(keyStore, normalisedPassword);
        decryptedKeys.push({
          address,
          seed,
          mnemonicPhrases: getMnemonicFromHexSeed(seed),
        });
      }
      // A lock during the decryption ended the session it started in.
      if (session !== this.session) return false;
      this.walletPassword = normalisedPassword;
      const keys = Array.from(
        new Map(
          decryptedKeys.map((item) => [item.address.toLowerCase(), item]),
        ).values(),
      );
      await this.setDecryptedKeys(keys);
      await this.restoreAccountList(keys);
      return true;
    } catch {
      this.clearDecryptedKeys();
      this.walletPassword = undefined;
      return false;
    }
  }

  static async isLocked(): Promise<{
    isLocked: boolean;
    hasPasswordSet: boolean;
  }> {
    const keystoreWrites = this.keystoreWrites;
    const keyStores = await StorageUtil.getKeystores();
    if (keystoreWrites !== this.keystoreWrites) {
      // encryptAccount stored a keystore while this read was under way. The
      // list above can predate it, and judging by it would take the first
      // account of a new wallet for "no wallet" and drop the session that
      // was set a moment ago. Read again.
      return this.isLocked();
    }
    // A stored keystore is a wallet, whether or not the account list has
    // been written. The window writes that list on its own, after the
    // keystore this worker stores for the first account; a window that went
    // away in between leaves a keystore and no list. That wallet is
    // unlocked with its password like any other, and the unlock writes the
    // list again (see restoreAccountList). Judging by the list as well
    // would offer the onboarding for it, where no account can be stored
    // under any password. See CIPH-QRLWEXT-32.
    const hasPasswordSet = keyStores.length > 0;
    if (!hasPasswordSet) {
      // No keystore: a first run, or storage that was cleared. Drop any
      // in-memory keys, but do NOT wipe persistent storage from a query
      // path; the onboarding guides the user from here. The wallet has no
      // reset action of its own: stored data is removed only for a store
      // of an earlier build (resetOutdatedStorage), or by removing the
      // extension.
      this.clearDecryptedKeys();
      this.walletPassword = undefined;
    }
    // If SW restarted (lost in-memory keys), try restoring from session backup.
    if (this.decryptedKeys === undefined && hasPasswordSet) {
      await this.restoreKeysFromSession();
    }
    return {
      isLocked: this.decryptedKeys === undefined,
      hasPasswordSet,
    };
  }

  /**
   * Accept pre-decrypted keys from the popup.
   * The popup performs the CPU-heavy decrypt, then sends the results here.
   * This is the unlock itself, and a password change while unlocked. The
   * keys a window offers after a restart of this worker go to
   * restoreKeysFromPopup.
   */
  static async setDecryptedKeysFromPopup(
    payload: SetDecryptedKeysPayload | DecryptedKeyType[],
  ) {
    const keys = Array.isArray(payload) ? payload : payload.keys;
    if (!Array.isArray(payload) && payload.walletPassword) {
      this.walletPassword = payload.walletPassword;
    }
    const uniqueKeys = Array.from(
      new Map(keys.map((item) => [item.address.toLowerCase(), item])).values(),
    );
    await this.setDecryptedKeys(uniqueKeys);
    await this.restoreAccountList(uniqueKeys);
  }

  /**
   * Writes the wallet's account list again when an unlock finds none: the
   * addresses of the keys that were just decrypted, and those of the stored
   * Ledger accounts. This is the wallet whose first-run page went away
   * between the keystore and the account list (see isLocked). A list that
   * holds anything is left alone, and so is an active account that is set.
   * The two are looked at separately: a list that was written without its
   * active account, because that write failed, gets one on the next unlock.
   * Best effort: a failed write leaves the wallet unlocked, and the next
   * unlock tries again.
   */
  private static async restoreAccountList(keys: DecryptedKeyType[]) {
    try {
      if (keys.length === 0) return;
      const hasAccountList = (await StorageUtil.getAllAccounts()).length > 0;
      if (hasAccountList && (await StorageUtil.getActiveAccount())) return;
      const ledgerAccounts = await StorageUtil.getLedgerAccounts();
      const addresses = Array.from(
        new Map(
          [
            ...keys.map((key) => key.address),
            ...ledgerAccounts.map((account) => account.address),
          ].map((address) => [address.toLowerCase(), address]),
        ).values(),
      );
      if (!hasAccountList) {
        // The check is made again under the lock of the accounts record: a
        // list another window wrote since the read above is kept as it is.
        await StorageUtil.updateAllAccounts((accountList) =>
          accountList.length > 0 ? accountList : addresses,
        );
      }
      // The first account of the stored list that this unlock knows, so that
      // the active account is always one of the list. The check for a stored
      // selection and the write are one locked operation: a selection another
      // window makes meanwhile is kept.
      const known = new Set(addresses.map((address) => address.toLowerCase()));
      await StorageUtil.setActiveAccountIfNone((accountList) =>
        accountList.find((address) => known.has(address.toLowerCase())),
      );
    } catch (error) {
      console.warn(
        "QrlWeb3Wallet: the account list was not written again",
        error,
      );
    }
  }

  /**
   * Takes the keys an open window still holds from its own unlock, for a
   * worker that restarted and finds no session copy. This continues a
   * session and starts no new one. A wallet that was locked after its last
   * unlock stays locked, whatever the window believes: the worker that
   * locked it knows, and a later one reads the timestamps.
   *
   * The worker's own session copy comes first. It is the newer record:
   * another window may have added an account since this window took its
   * copy. A password is not taken from a window at all. This worker cannot
   * check one, and an account stored under a password that was changed in
   * another window since would make the next unlock fail for every account.
   * After a restart the password comes from the next unlock.
   * Returns true when the session goes on.
   */
  static async restoreKeysFromPopup(
    payload: SetDecryptedKeysPayload | DecryptedKeyType[],
  ): Promise<boolean> {
    if (this.lockedHere) return false;
    const session = this.session;
    if (this.decryptedKeys === undefined) {
      await this.restoreKeysFromSession();
    }
    // A lock during that read ended the session.
    if (session !== this.session) return false;
    if (this.decryptedKeys !== undefined) return true;
    const locked = await this.lockedSinceLastUnlock();
    if (locked || session !== this.session) return false;
    const keys = Array.from(
      new Map(
        (Array.isArray(payload) ? payload : payload.keys).map((item) => [
          item.address.toLowerCase(),
          item,
        ]),
      ).values(),
    );
    // No keys, no session.
    if (keys.length === 0) return false;
    // Keys that arrived during the read above are the newer ones.
    if (this.decryptedKeys === undefined) {
      this.decryptedKeys = keys;
      await this.backupKeysToSession(session);
    }
    // A lock while the copy was being written ended the session.
    return session === this.session;
  }

  /**
   * A wallet has one password. Once a keystore is stored, another account
   * goes under the password of the unlocked session and no other: with one
   * keystore under a second password, the next unlock fails for every
   * account.
   */
  private static assertWalletPassword(keystoreCount: number, password: string) {
    if (keystoreCount > 0 && password !== this.walletPassword) {
      throw new Error(
        "Refusing to store an account under a password that is not the wallet's",
      );
    }
  }

  /**
   * Runs a read and write of the stored keystores after every one asked for
   * before it, so two accounts stored at the same time are both kept.
   */
  private static queueKeystoreOp<Result>(
    operation: () => Promise<Result>,
  ): Promise<Result> {
    const result = this.keystoreOps.then(operation);
    this.keystoreOps = result.catch(() => undefined);
    return result;
  }

  /**
   * Replaces the stored keystore list in the keystore queue, so it is
   * ordered with new accounts and with every other replacement.
   *
   * An unlock that re-encrypted keystores with stronger KDF parameters
   * passes the list it decrypted as `expected`. Its derivations take
   * seconds, and meanwhile another window may have changed the password or
   * added an account; writing the upgraded list then would put the wallet
   * back under the old password or drop the account. So the list is written
   * only while storage still holds exactly what the unlock read, and is
   * otherwise left alone: the unlock itself has succeeded either way, and
   * the upgrade is tried again at the next one.
   */
  static async replaceKeystores(
    payload: ReplaceKeystoresPayload,
  ): Promise<{ replaced: boolean }> {
    const { keystores, expected } = payload ?? {};
    if (!Array.isArray(keystores) || keystores.length === 0) {
      throw new Error("Refusing to replace the keystores with an empty list");
    }
    if (expected !== undefined && !Array.isArray(expected)) {
      throw new Error("The expected keystore list is not a list");
    }
    return this.queueKeystoreOp(async () => {
      if (expected !== undefined) {
        const stored = await StorageUtil.getKeystores();
        if (JSON.stringify(stored) !== JSON.stringify(expected)) {
          return { replaced: false };
        }
      }
      await StorageUtil.setKeystores(keystores);
      return { replaced: true };
    });
  }

  /**
   * Stores the pending history entry of a dApp transaction. Only a pending
   * entry is taken: its outcome is filled in later by the window, or by the
   * history's own poller.
   */
  static async recordPendingTransaction(
    payload: RecordPendingTransactionPayload,
  ) {
    const { accountAddress, entry } = payload ?? {};
    if (
      typeof accountAddress !== "string" ||
      !accountAddress ||
      typeof entry?.transactionHash !== "string" ||
      !entry.transactionHash ||
      entry.pendingStatus !== "pending"
    ) {
      throw new Error("Refusing a pending transaction entry that is not one");
    }
    await StorageUtil.setTransactionHistoryEntry(accountAddress, entry);
    return { success: true };
  }

  /**
   * The password a new account is stored under.
   *
   * For a wallet that exists it is the copy this worker holds from the
   * unlock, and nothing else: the wallet must be unlocked, and a window
   * does not send the password (nor can it ask for it). A password that is
   * sent all the same must be the wallet's, as before. For the first
   * account of a new wallet it is the password the onboarding sends.
   */
  private static async passwordForNewAccount(offered: unknown) {
    const offeredPassword =
      typeof offered === "string" ? offered.normalize("NFC") : "";
    if ((await StorageUtil.getKeystores()).length > 0) {
      const walletPassword = this.getWalletPassword();
      if (offeredPassword && offeredPassword !== walletPassword) {
        throw new Error(
          "Refusing to store an account under a password that is not the wallet's",
        );
      }
      return walletPassword;
    }
    // Never persist a keystore under an empty password: the KDF accepts ""
    // and the ciphertext is then trivially recomputable from the cleartext
    // salt stored beside it.
    if (!offeredPassword) {
      throw new Error("Refusing to encrypt an account without a password");
    }
    return offeredPassword;
  }

  static async encryptAccount(accountData: EncryptAccountType) {
    const { password: offeredPassword, seed } = accountData;
    // Noted before the first await: a lock while the stored keystores are
    // read ends this session too, and the first account of a new wallet is
    // then stored with the wallet left locked.
    const session = this.session;
    const password = await this.passwordForNewAccount(offeredPassword);
    // The password was checked above, before the derivation is paid for,
    // and is checked once more below against the wallet as it is when the
    // keystore is written.
    const encryptedKeyStore = await encrypt(seed, password);
    // The stored list is read after the derivation and written back in the
    // same step of the queue, so an account stored meanwhile, from this
    // window or another, is kept.
    await this.queueKeystoreOp(async () => {
      const keystores = await StorageUtil.getKeystores();
      this.assertWalletPassword(keystores.length, password);
      await StorageUtil.setKeystores(
        Array.from(
          new Map(
            [...keystores, encryptedKeyStore].map((item) => [
              item.address.toLowerCase(),
              item,
            ]),
          ).values(),
        ),
      );
      // A lock while a first account was being stored ended the session it
      // started in: the account is stored, and the wallet stays locked.
      // With a keystore stored before, the check above has refused the
      // account by now, since a locked wallet holds no password.
      if (session === this.session) {
        // Known from here on, also to the next account in this queue.
        this.walletPassword = password;
        this.keystoreWrites += 1;
      }
    });
    if (session !== this.session) return;
    // Add the new account key directly to in-memory keys
    // instead of re-decrypting everything (which would block the SW).
    const newKey: DecryptedKeyType = {
      address: encryptedKeyStore.address,
      seed: seed as string,
      mnemonicPhrases: getMnemonicFromHexSeed(seed as string),
    };
    const existingKeys = this.decryptedKeys ?? [];
    await this.setDecryptedKeys(
      Array.from(
        new Map(
          [...existingKeys, newKey].map((item) => [
            item.address.toLowerCase(),
            item,
          ]),
        ).values(),
      ),
    );
  }

  /**
   * Takes the keys of an unlock or of a new account. The keys are readable
   * at once; the UNLOCKED timestamp of a session that starts here and the
   * session copy follow, and both are best effort.
   */
  private static async setDecryptedKeys(decryptedKeys: DecryptedKeyType[]) {
    const session = this.session;
    const startsSession = this.decryptedKeys === undefined;
    this.lockedHere = false;
    this.decryptedKeys = decryptedKeys;
    if (startsSession) {
      try {
        await StorageUtil.updateLockStateTimeStamp(LockState.UNLOCKED);
      } catch (error) {
        // With an UNLOCKED timestamp older than the LOCKED one, the wallet
        // asks for the password again after a restart of this worker.
        console.warn(
          "QrlWeb3Wallet: the UNLOCKED timestamp was not written",
          error,
        );
      }
    }
    await this.backupKeysToSession(session);
  }

  /**
   * The wallet password of the unlocked session, for this worker's own use
   * (storing a new account). No message returns it to a window: see
   * lockManagerListener and CIPH-QRLWEXT-24.
   */
  static getWalletPassword() {
    // Force the locked-state error if keys are gone.
    this.getDecryptedKeys();
    // After a service-worker restart the decrypted keys self-heal from
    // session storage, but the password does not: it is held in memory
    // only (see the field comment above). Using "" here would silently
    // encrypt a new account's keystore under an empty password. Fail
    // closed: the caller asks the user to unlock again. No password is
    // taken from a window; see restoreKeysFromPopup().
    if (!this.walletPassword) {
      throw new Error(WALLET_PASSWORD_UNAVAILABLE_MESSAGE);
    }
    return this.walletPassword;
  }

  /**
   * The export prompt. The wallet must be unlocked. The typed password is
   * checked by decrypting the stored keystore of the account that is asked
   * for, which costs one key derivation per attempt, and the seed is the
   * one that decryption yields. A wrong password, or an address without a
   * keystore, gets no seed. See CIPH-QRLWEXT-24.
   */
  static async verifyPasswordAndGetSeed(
    payload: VerifyPasswordAndGetSeedPayload,
  ): Promise<VerifyPasswordAndGetSeedResult> {
    const { address, password } = payload ?? {};
    // A locked wallet releases nothing, whatever is typed.
    this.getDecryptedKeys();
    if (
      typeof address !== "string" ||
      !address ||
      typeof password !== "string" ||
      !password
    ) {
      return { verified: false };
    }
    const session = this.session;
    const keystore = (await StorageUtil.getKeystores()).find(
      (stored) =>
        typeof stored?.address === "string" &&
        stored.address.toLowerCase() === address.toLowerCase(),
    );
    if (!keystore) return { verified: false };
    let seed: string;
    try {
      ({ seed } = await decrypt(keystore, password.normalize("NFC")));
    } catch (error) {
      // Not a wrong password: the derivation could not run at all.
      if (error instanceof KeystoreKdfMemoryError) throw error;
      return { verified: false };
    }
    // A lock during the derivation ended the session that asked.
    if (session !== this.session || this.decryptedKeys === undefined) {
      throw new Error(WALLET_LOCKED_MESSAGE);
    }
    return { verified: true, seed };
  }

  static getDecryptedKeys() {
    if (!this.decryptedKeys) {
      this.clearDecryptedKeys();
      throw new Error(WALLET_LOCKED_MESSAGE);
    }
    return this.decryptedKeys;
  }

  private static clearDecryptedKeys() {
    this.decryptedKeys = undefined;
  }

  /**
   * Whether a message comes from a page of this extension: the sender
   * carries this extension's id and a URL under the extension's own origin.
   * Anything missing counts as "no".
   */
  private static isExtensionPageSender(
    sender?: browser.Runtime.MessageSender,
  ): boolean {
    const extensionId = browser.runtime.id;
    const extensionUrlPrefix = browser.runtime.getURL("");
    return (
      sender !== undefined &&
      typeof extensionId === "string" &&
      extensionId !== "" &&
      sender.id === extensionId &&
      typeof sender.url === "string" &&
      typeof extensionUrlPrefix === "string" &&
      extensionUrlPrefix !== "" &&
      sender.url.startsWith(extensionUrlPrefix)
    );
  }

  static async lockManagerListener(
    received: unknown,
    sender?: browser.Runtime.MessageSender,
  ) {
    // A message is whatever the sender put on the channel. Anything that is
    // not an object has no name and matches none of the messages below.
    const message: MessageType = isMessageObject(received) ? received : {};
    // Only an extension page (popup, options, side panel, tab) of this
    // extension is answered. Content scripts are part of the same extension
    // but run with `sender.url === <page-url>`; the only legitimate callers
    // for these messages are extension pages, whose `sender.url` starts with
    // the extension's own origin. Defence in depth: today no content script
    // sends LOCK_MANAGER messages, but a future code-path that forwards
    // arbitrary messages should not be able to read decrypted keys.
    //
    // The check fails closed: a message without a sender, without this
    // extension's id, or without a URL is refused like one from elsewhere.
    // See CIPH-QRLWEXT-34.
    if (!LockManager.isExtensionPageSender(sender)) {
      return undefined;
    }
    if (message.name === LOCK_MANAGER_MESSAGES.RESET_OUTDATED_STORAGE) {
      return await LockManager.resetOutdatedStorage();
    }
    // While a wallet stored by an earlier build waits for its removal, this
    // listener refuses every other message from an extension page. The
    // fresh-wallet screen is the only screen then, and it sends the removal
    // request alone.
    if ((await StorageUtil.getStorageSchemaState()) === "outdated") {
      throw new Error(OUTDATED_STORAGE_MESSAGE);
    }
    let result;
    if (message.name === LOCK_MANAGER_MESSAGES.IS_LOCKED) {
      result = await LockManager.isLocked();
    } else if (message.name === LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS) {
      // The popup decrypted the keystores locally and is sending us the results.
      const session = LockManager.session;
      await LockManager.setDecryptedKeysFromPopup(message?.data ?? []);
      // No alarm for a session that a lock has ended meanwhile. The
      // auto-lock alarm is set below, with the other user activity.
      if (session === LockManager.session) {
        await LockManager.startKeepAlive();
      }
      result = { success: true };
    } else if (message.name === LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS) {
      const restored = await LockManager.restoreKeysFromPopup(
        message?.data ?? [],
      );
      if (restored) {
        await LockManager.startKeepAlive();
        await LockManager.ensureAutoLockAlarm();
      }
      result = { success: restored };
    } else if (message.name === LOCK_MANAGER_MESSAGES.LOCK) {
      result = await LockManager.lock();
    } else if (message.name === LOCK_MANAGER_MESSAGES.UPDATE_AUTO_LOCK) {
      await LockManager.setupAutoLockAlarm();
      result = { success: true };
    } else if (message.name === LOCK_MANAGER_MESSAGES.GET_DECRYPTED_KEYS) {
      result = LockManager.getDecryptedKeys();
    } else if (
      message.name === LOCK_MANAGER_MESSAGES.VERIFY_PASSWORD_AND_GET_SEED
    ) {
      result = await LockManager.verifyPasswordAndGetSeed(message?.data);
    } else if (message.name === LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT) {
      result = await LockManager.encryptAccount(message?.data ?? {});
    } else if (message.name === LOCK_MANAGER_MESSAGES.REPLACE_KEYSTORES) {
      result = await LockManager.replaceKeystores(message?.data);
    } else if (
      message.name === LOCK_MANAGER_MESSAGES.RECORD_PENDING_TRANSACTION
    ) {
      result = await LockManager.recordPendingTransaction(message?.data);
    } else if (message.name === LOCK_MANAGER_MESSAGES.USER_ACTIVITY) {
      result = { success: true };
    }

    // Only a deliberate user action or user-initiated write postpones the
    // inactivity auto-lock: the allow-list above, plus the dApp
    // approval/rejection response, the one activity signal carrying an
    // `action` field (see MessageType above) as its discriminator.
    // Everything else this global listener happens to overhear, reads
    // (IS_LOCKED, GET_*) and any other message, leaves the timer alone.
    const isUserActivity =
      (typeof message.name === "string" &&
        AUTO_LOCK_ACTIVITY_MESSAGE_NAMES.has(message.name)) ||
      message.action === EXTENSION_MESSAGES.DAPP_RESPONSE;
    if (isUserActivity && LockManager.decryptedKeys === undefined) {
      // After a restart of this worker the keys come back with the first
      // lock-state read. Activity that arrives before it counts as well.
      await LockManager.restoreKeysFromSession();
    }
    if (isUserActivity && LockManager.decryptedKeys !== undefined) {
      await LockManager.setupAutoLockAlarm();
    }

    return result;
  }
}

export default LockManager;

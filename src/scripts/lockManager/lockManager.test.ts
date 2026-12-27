import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// ── Plain object stores (hoisting-safe) ────────────────────────────
const localStore: Record<string, any> = {};
const sessionStore: Record<string, any> = {};
const alarmsStore: Record<string, any> = {};

vi.mock("webextension-polyfill", () => ({
  __esModule: true,
  default: {
    storage: {
      local: {
        get: vi.fn((key: string) =>
          Promise.resolve(
            key in localStore ? { [key]: localStore[key] } : {},
          ),
        ),
        set: vi.fn((data: Record<string, any>) => {
          Object.assign(localStore, data);
          return Promise.resolve();
        }),
        remove: vi.fn((key: string) => {
          delete localStore[key];
          return Promise.resolve();
        }),
        clear: vi.fn(() => {
          for (const k of Object.keys(localStore)) delete localStore[k];
          return Promise.resolve();
        }),
      },
      session: {
        get: vi.fn((key: string) =>
          Promise.resolve(
            key in sessionStore ? { [key]: sessionStore[key] } : {},
          ),
        ),
        set: vi.fn((data: Record<string, any>) => {
          Object.assign(sessionStore, data);
          return Promise.resolve();
        }),
        remove: vi.fn((key: string) => {
          delete sessionStore[key];
          return Promise.resolve();
        }),
      },
    },
    runtime: {
      id: "test-wallet",
      getURL: (path: string) => `chrome-extension://test-wallet/${path}`,
    },
    alarms: {
      create: vi.fn((name: string, info: any) => {
        alarmsStore[name] = info;
        return Promise.resolve();
      }),
      clear: vi.fn((name: string) => {
        delete alarmsStore[name];
        return Promise.resolve(true);
      }),
      get: vi.fn((name: string) =>
        Promise.resolve(alarmsStore[name] ?? null),
      ),
    },
  },
}));

vi.mock("@theqrl/web3", () => ({ Bytes: class {} }));
vi.mock("./keystore", () => ({
  decrypt: vi.fn(),
  encrypt: vi.fn(),
}));
vi.mock("@/functions/getMnemonicFromHexSeed", () => ({
  getMnemonicFromHexSeed: vi.fn(() => "mocked mnemonic"),
}));

import browser from "webextension-polyfill";
import { decrypt, encrypt } from "./keystore";
import { KeystoreKdfMemoryError } from "./kdfFailure";
import StorageUtil, { STORAGE_SCHEMA_VERSION } from "@/utilities/storageUtil";
import LockManager, {
  LOCK_MANAGER_MESSAGES,
  WALLET_LOCKED_MESSAGE,
  WALLET_PASSWORD_UNAVAILABLE_MESSAGE,
} from "./lockManager";
import type { DecryptedKeyType } from "./lockManager";

// The sender Chrome stamps on a message from one of the wallet's own pages.
// The listener answers no other (CIPH-QRLWEXT-34).
const EXTENSION_PAGE = {
  id: "test-wallet",
  url: "chrome-extension://test-wallet/index.html",
};
type ListenerMessage = Parameters<typeof LockManager.lockManagerListener>[0];
const fromPage = (message: ListenerMessage) =>
  LockManager.lockManagerListener(message, EXTENSION_PAGE);

const mockEncrypt = encrypt as unknown as ReturnType<typeof vi.fn>;
const mockDecrypt = decrypt as unknown as ReturnType<typeof vi.fn>;

const mockAlarms = browser.alarms as any;

const clearStore = (store: Record<string, any>) => {
  for (const k of Object.keys(store)) delete store[k];
};

// A restart of the service worker: its memory starts empty, and storage is
// what the last worker left.
const restartWorker = () => {
  Object.assign(LockManager, {
    decryptedKeys: undefined,
    walletPassword: undefined,
    keystoreWrites: 0,
    session: 0,
    lockedHere: false,
    sessionOps: Promise.resolve(),
    keystoreOps: Promise.resolve(),
  });
};

const MOCK_KEYS: DecryptedKeyType[] = [
  {
    address: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000",
    seed: "0x010000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    mnemonicPhrases: "mocked mnemonic",
  },
];

describe("LockManager – keep-alive & auto-lock", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearStore(localStore);
    clearStore(sessionStore);
    clearStore(alarmsStore);
    // Every test starts on a store this build wrote, in a worker that has
    // just started.
    localStore["STORAGE_SCHEMA_VERSION"] = STORAGE_SCHEMA_VERSION;
    restartWorker();
  });

  // ── startKeepAlive / stopKeepAlive (periodic alarm) ────────────

  describe("startKeepAlive", () => {
    it("should create a periodic alarm", async () => {
      await LockManager.startKeepAlive();

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.KEEP_ALIVE_ALARM, {
        // 30 seconds: the shortest period Chrome honours (CIPH-QRLWEXT-39).
        periodInMinutes: 0.5,
      });
    });
  });

  describe("stopKeepAlive", () => {
    it("should clear the keep-alive alarm", async () => {
      await LockManager.stopKeepAlive();

      expect(mockAlarms.clear).toHaveBeenCalledWith(LockManager.KEEP_ALIVE_ALARM);
    });
  });

  // ── handleKeepAliveAlarm ───────────────────────────────────────

  describe("handleKeepAliveAlarm", () => {
    it("should write to session storage", async () => {
      await LockManager.handleKeepAliveAlarm();

      expect(sessionStore.keepAlive).toBeDefined();
      expect(typeof sessionStore.keepAlive).toBe("number");
    });

    it("should restore keys from session if SW restarted", async () => {
      // Simulate: keys backed up in session, but in-memory is empty (SW restart)
      sessionStore["_LM_CACHED_KEYS"] = MOCK_KEYS;

      await LockManager.handleKeepAliveAlarm();

      // Keys should be restored — wallet unlocked
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
      const { isLocked } = await LockManager.isLocked();
      expect(isLocked).toBe(false);

      await LockManager.lock();
    });
  });

  // ── Session key backup / restore ───────────────────────────────

  describe("session key backup", () => {
    it("should backup keys to session storage when keys are set", async () => {
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);

      expect(sessionStore["_LM_CACHED_KEYS"]).toEqual(MOCK_KEYS);
    });

    it("should clear session keys on lock", async () => {
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      expect(sessionStore["_LM_CACHED_KEYS"]).toBeDefined();

      await LockManager.lock();

      expect(sessionStore["_LM_CACHED_KEYS"]).toBeUndefined();
    });

    it("should restore keys from session in isLocked()", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
      sessionStore["_LM_CACHED_KEYS"] = MOCK_KEYS;

      const { isLocked } = await LockManager.isLocked();
      expect(isLocked).toBe(false);

      await LockManager.lock();
    });

    it("should NOT restore from session when no keystores exist", async () => {
      // No keystores → clearAllData path → hasPasswordSet = false
      sessionStore["_LM_CACHED_KEYS"] = MOCK_KEYS;

      const { isLocked, hasPasswordSet } = await LockManager.isLocked();
      expect(isLocked).toBe(true);
      expect(hasPasswordSet).toBe(false);
    });
  });

  // ── setupAutoLockAlarm / clearAutoLockAlarm ────────────────────

  describe("setupAutoLockAlarm", () => {
    it("should create an alarm with the configured minutes", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };

      await LockManager.setupAutoLockAlarm();

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 5,
      });
    });

    it("should use default of 15 minutes when not configured", async () => {
      await LockManager.setupAutoLockAlarm();

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 15,
      });
    });

    it("should clear alarm when autoLockMinutes is 0 (Never)", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 0 };

      await LockManager.setupAutoLockAlarm();

      expect(mockAlarms.create).not.toHaveBeenCalled();
      expect(mockAlarms.clear).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM);
    });
  });

  // ── handleAutoLockAlarm ────────────────────────────────────────

  describe("handleAutoLockAlarm", () => {
    it("should lock the wallet, save LOCKED timestamp, and clear session keys", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };

      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.startKeepAlive();

      await LockManager.handleAutoLockAlarm();

      const { isLocked } = await LockManager.isLocked();
      expect(isLocked).toBe(true);
      expect(localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"]).toBeDefined();
      // Session keys should be cleared so restore doesn't re-unlock
      expect(sessionStore["_LM_CACHED_KEYS"]).toBeUndefined();
    });
  });

  // ── lock() cleanup ─────────────────────────────────────────────

  describe("lock", () => {
    it("should clear keys, session backup, keep-alive alarm, and auto-lock alarm", async () => {
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.startKeepAlive();
      alarmsStore[LockManager.AUTO_LOCK_ALARM] = { delayInMinutes: 5 };

      await LockManager.lock();

      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
      const { isLocked } = await LockManager.isLocked();
      expect(isLocked).toBe(true);

      expect(mockAlarms.clear).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM);
      expect(mockAlarms.clear).toHaveBeenCalledWith(LockManager.KEEP_ALIVE_ALARM);
      expect(sessionStore["_LM_CACHED_KEYS"]).toBeUndefined();
    });
  });

  // ── lockManagerListener ────────────────────────────────────────

  describe("lockManagerListener", () => {
    it("should start keep-alive and alarm on SET_DECRYPTED_KEYS", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 10 };

      const result = await fromPage({
        name: LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });

      expect(result).toEqual({ success: true });

      // Keep-alive alarm created
      expect(mockAlarms.create).toHaveBeenCalledWith(
        LockManager.KEEP_ALIVE_ALARM,
        expect.any(Object),
      );
      // Auto-lock alarm created, once
      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 10,
      });
      expect(
        mockAlarms.create.mock.calls.filter(
          (call: any) => call[0] === LockManager.AUTO_LOCK_ALARM,
        ),
      ).toHaveLength(1);
      // Keys backed up to session
      expect(sessionStore["_LM_CACHED_KEYS"]).toEqual(MOCK_KEYS);

      await LockManager.lock();
    });

    it("should handle UPDATE_AUTO_LOCK by recreating alarm", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 30 };

      const result = await fromPage({
        name: LOCK_MANAGER_MESSAGES.UPDATE_AUTO_LOCK,
        data: undefined,
      });

      expect(result).toEqual({ success: true });
      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 30,
      });
    });

    it("should reset auto-lock timer on an activity message (USER_ACTIVITY) while unlocked", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };

      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      mockAlarms.create.mockClear();

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.USER_ACTIVITY,
        data: undefined,
      });

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 5,
      });

      await LockManager.lock();
    });

    it("should reset auto-lock timer on a dApp approval/rejection response (keyed by `action`) while unlocked", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };

      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      mockAlarms.create.mockClear();

      await fromPage({
        action: "QRL_WALLET_DAPP_RESPONSE",
        data: undefined,
      });

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 5,
      });

      await LockManager.lock();
    });

    it("should reset auto-lock timer on activity that arrives before the first lock-state read after a restart", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      // The worker restarts. Its keys are in the session copy, and nothing
      // has asked for the lock state yet.
      restartWorker();
      mockAlarms.create.mockClear();

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.USER_ACTIVITY,
        data: undefined,
      });

      expect(mockAlarms.create).toHaveBeenCalledWith(LockManager.AUTO_LOCK_ALARM, {
        delayInMinutes: 5,
      });
      expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);

      await LockManager.lock();
    });

    it("should NOT reset auto-lock timer on a read (IS_LOCKED) while unlocked", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };

      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      mockAlarms.create.mockClear();

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.IS_LOCKED,
        data: undefined,
      });

      expect(mockAlarms.create).not.toHaveBeenCalled();

      await LockManager.lock();
    });

    it("should NOT reset auto-lock timer when wallet is locked", async () => {
      localStore["SETTINGS"] = { autoLockMinutes: 5 };

      mockAlarms.create.mockClear();

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.IS_LOCKED,
        data: undefined,
      });

      expect(mockAlarms.create).not.toHaveBeenCalled();
    });

    it("should lock wallet on LOCK message", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.LOCK,
        data: undefined,
      });

      const { isLocked } = await LockManager.isLocked();
      expect(isLocked).toBe(true);
      // Session keys cleared — no restore after intentional lock
      expect(sessionStore["_LM_CACHED_KEYS"]).toBeUndefined();
    });
  });

  // ── getWalletPassword / encryptAccount (empty-password guard) ──

  describe("getWalletPassword", () => {
    it("should return the password after a normal unlock", async () => {
      await LockManager.setDecryptedKeysFromPopup({
        keys: MOCK_KEYS,
        walletPassword: "correct horse battery staple",
      });

      expect(LockManager.getWalletPassword()).toBe(
        "correct horse battery staple",
      );

      await LockManager.lock();
    });

    it("should throw when the decrypted keys self-healed from session storage but the password did not", async () => {
      // Simulate a service-worker restart: the popup offers only the
      // bare keys array (its SW-restart path), so decryptedKeys is
      // populated but walletPassword stays unset.
      expect(await LockManager.restoreKeysFromPopup(MOCK_KEYS)).toBe(true);

      expect(() => LockManager.getWalletPassword()).toThrow(
        "QRL Web3 Wallet password is unavailable",
      );

      await LockManager.lock();
    });
  });

  describe("isLocked while the first keystore is being stored", () => {
    it("keeps the session of an account stored during its storage read", async () => {
      // First start: no keystore yet.
      mockEncrypt.mockResolvedValueOnce({
        address: "Q20B714091cF2a62DADda2847803e3f1B9D2D3779",
      });

      // A lock-state read that waits for the keystores, and will be given
      // the list as it was before the first account was stored.
      let releaseKeystores: () => void = () => undefined;
      const keystoresRead = new Promise<void>((resolve) => {
        releaseKeystores = resolve;
      });
      const spy = vi
        .spyOn(StorageUtil, "getKeystores")
        .mockImplementationOnce(async () => {
          await keystoresRead;
          return [];
        });
      const staleRead = LockManager.isLocked();

      // Meanwhile the first account is stored and the session gets its
      // password.
      await LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      expect(LockManager.getWalletPassword()).toBe(
        "correct horse battery staple",
      );

      releaseKeystores();
      expect(await staleRead).toEqual({ isLocked: false, hasPasswordSet: true });
      expect(LockManager.getWalletPassword()).toBe(
        "correct horse battery staple",
      );
      spy.mockRestore();
      await LockManager.lock();
    });

    it("still drops the session when storage really holds no wallet", async () => {
      await LockManager.setDecryptedKeysFromPopup({
        keys: MOCK_KEYS,
        walletPassword: "correct horse battery staple",
      });
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: false,
      });
      expect(() => LockManager.getWalletPassword()).toThrow();
    });
  });

  // CIPH-QRLWEXT-32: a keystore is a wallet, with or without an account list.
  describe("a keystore without an account list", () => {
    const ORPHAN = "Q20B714091cF2a62DADda2847803e3f1B9D2D3779";

    it("is a wallet while the account list of a new wallet has not arrived", async () => {
      // The popup writes the account list on its own; the keystore of the
      // first account is stored before it.
      mockEncrypt.mockResolvedValueOnce({ address: ORPHAN });
      await LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });

      expect(await LockManager.isLocked()).toEqual({
        isLocked: false,
        hasPasswordSet: true,
      });
      expect(LockManager.getWalletPassword()).toBe(
        "correct horse battery staple",
      );
      await LockManager.lock();
    });

    it("is offered the unlock, not the onboarding, in a worker that stored none of it", async () => {
      // The first-run page went away between the keystore and the list.
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);

      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      // The read removed nothing.
      expect(JSON.parse(localStore["KEYSTORES"])).toEqual([{ address: ORPHAN }]);
    });

    it("gets its account list and active account back from the worker's unlock", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      mockDecrypt.mockResolvedValueOnce({ address: ORPHAN, seed: "0xseed" });

      expect(await LockManager.unlock("correct horse battery staple")).toBe(true);

      expect(await StorageUtil.getAllAccounts()).toEqual([ORPHAN]);
      expect(await StorageUtil.getActiveAccount()).toBe(ORPHAN);
      expect(await LockManager.isLocked()).toEqual({
        isLocked: false,
        hasPasswordSet: true,
      });
      await LockManager.lock();
    });

    it("gets its account list back from the keys a window decrypted", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);

      await LockManager.setDecryptedKeysFromPopup({
        keys: [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }],
        walletPassword: "correct horse battery staple",
      });

      expect(await StorageUtil.getAllAccounts()).toEqual([ORPHAN]);
      expect(await StorageUtil.getActiveAccount()).toBe(ORPHAN);
      await LockManager.lock();
    });

    it("leaves an account list that holds anything as it is", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      await StorageUtil.setAllAccounts(["Qother"]);
      await StorageUtil.setActiveAccount("Qother");

      await LockManager.setDecryptedKeysFromPopup({
        keys: [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }],
        walletPassword: "correct horse battery staple",
      });

      expect(await StorageUtil.getAllAccounts()).toEqual(["Qother"]);
      expect(await StorageUtil.getActiveAccount()).toBe("Qother");
      await LockManager.lock();
    });

    it("stays unlocked when the list cannot be written", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      const spy = vi
        .spyOn(StorageUtil, "updateAllAccounts")
        .mockRejectedValueOnce(new Error("storage failed"));

      await LockManager.setDecryptedKeysFromPopup({
        keys: [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }],
        walletPassword: "correct horse battery staple",
      });

      expect((await LockManager.isLocked()).isLocked).toBe(false);
      spy.mockRestore();
      await LockManager.lock();
    });

    it("sets the active account on the next unlock when only its write failed", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      const keys = [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }];
      const spy = vi
        .spyOn(StorageUtil, "setActiveAccountIfNone")
        .mockRejectedValueOnce(new Error("storage failed"));

      await LockManager.setDecryptedKeysFromPopup({
        keys,
        walletPassword: "correct horse battery staple",
      });
      // The list was written, the active account was not.
      expect(await StorageUtil.getAllAccounts()).toEqual([ORPHAN]);
      expect(await StorageUtil.getActiveAccount()).toBe("");
      spy.mockRestore();

      await LockManager.lock();
      await LockManager.setDecryptedKeysFromPopup({
        keys,
        walletPassword: "correct horse battery staple",
      });

      expect(await StorageUtil.getAllAccounts()).toEqual([ORPHAN]);
      expect(await StorageUtil.getActiveAccount()).toBe(ORPHAN);
      await LockManager.lock();
    });

    it("makes no account active that is not in the stored list", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      await StorageUtil.setAllAccounts(["Qother"]);

      await LockManager.setDecryptedKeysFromPopup({
        keys: [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }],
        walletPassword: "correct horse battery staple",
      });

      expect(await StorageUtil.getAllAccounts()).toEqual(["Qother"]);
      expect(await StorageUtil.getActiveAccount()).toBe("");
      await LockManager.lock();
    });

    it("keeps an account another window adds while the list is restored", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ORPHAN }]);
      // The other window's write lands after this unlock has seen an empty
      // list, while it reads the Ledger accounts.
      const spy = vi
        .spyOn(StorageUtil, "getLedgerAccounts")
        .mockImplementationOnce(async () => {
          await StorageUtil.setAllAccounts(["Qadded"]);
          await StorageUtil.setActiveAccount("Qadded");
          return [];
        });

      await LockManager.setDecryptedKeysFromPopup({
        keys: [{ address: ORPHAN, seed: "0xseed", mnemonicPhrases: "words" }],
        walletPassword: "correct horse battery staple",
      });

      expect(await StorageUtil.getAllAccounts()).toEqual(["Qadded"]);
      expect(await StorageUtil.getActiveAccount()).toBe("Qadded");
      spy.mockRestore();
      await LockManager.lock();
    });
  });

  describe("encryptAccount", () => {
    it("should refuse an empty password and persist no keystore", async () => {
      await expect(
        LockManager.encryptAccount({ seed: "" as any, password: "" }),
      ).rejects.toThrow(
        "Refusing to encrypt an account without a password",
      );

      expect(mockEncrypt).not.toHaveBeenCalled();
      expect(localStore["KEYSTORES"]).toBeUndefined();
    });

    it("refuses an account under another password once the wallet has a keystore", async () => {
      mockEncrypt.mockResolvedValueOnce({ address: "Qfirst" });
      await LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      mockEncrypt.mockClear();

      await expect(
        LockManager.encryptAccount({ seed: "" as any, password: "another" }),
      ).rejects.toThrow(
        "Refusing to store an account under a password that is not the wallet's",
      );

      // Refused before the derivation is paid for, and nothing is stored.
      expect(mockEncrypt).not.toHaveBeenCalled();
      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual(["Qfirst"]);
      await LockManager.lock();
    });

    it("refuses an account for a wallet whose password this worker does not hold", async () => {
      // A wallet is stored, and this worker has just started: it holds no
      // password, whatever a caller sends along.
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Qfirst" }]);

      await expect(
        LockManager.encryptAccount({
          seed: "" as any,
          password: "correct horse battery staple",
        }),
      ).rejects.toThrow(WALLET_LOCKED_MESSAGE);
      expect(mockEncrypt).not.toHaveBeenCalled();
    });

    it("refuses an account, and stores nothing, when a lock arrives while it is being encrypted and the wallet has a keystore", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Qfirst" }]);
      await LockManager.setDecryptedKeysFromPopup({
        keys: MOCK_KEYS,
        walletPassword: "correct horse battery staple",
      });
      let finish: (keystore: { address: string }) => void = () => undefined;
      mockEncrypt.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );

      const adding = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      expect(mockEncrypt).toHaveBeenCalledTimes(1);
      await LockManager.lock();
      finish({ address: "Qnew" });

      // The locked wallet holds no password any more, so the account that
      // was on its way is not written under one that can no longer be
      // compared.
      await expect(adding).rejects.toThrow(
        "Refusing to store an account under a password that is not the wallet's",
      );
      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual(["Qfirst"]);
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
    });

    it("stores one of two first accounts that arrive with different passwords at the same moment", async () => {
      // Two onboarding pages, each with a password of its own. Both pass
      // the first check, since no keystore is stored yet.
      let finishFirst: (keystore: { address: string }) => void = () =>
        undefined;
      mockEncrypt
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishFirst = resolve;
            }),
        )
        .mockResolvedValueOnce({ address: "Qsecond" });

      const first = LockManager.encryptAccount({
        seed: "" as any,
        password: "password of the first page",
      });
      await LockManager.encryptAccount({
        seed: "" as any,
        password: "password of the second page",
      });
      finishFirst({ address: "Qfirst" });

      await expect(first).rejects.toThrow(
        "Refusing to store an account under a password that is not the wallet's",
      );
      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual(["Qsecond"]);
      expect(LockManager.getWalletPassword()).toBe(
        "password of the second page",
      );
      await LockManager.lock();
    });

    it("keeps both accounts when two are written at the same moment", async () => {
      mockEncrypt
        .mockResolvedValueOnce({ address: "Qaaa" })
        .mockResolvedValueOnce({ address: "Qbbb" });
      // The first write is held, so the second account is ready to read
      // the stored list while the first has not written it back.
      let releaseWrite: () => void = () => undefined;
      const writeGate = new Promise<void>((resolve) => {
        releaseWrite = resolve;
      });
      const original = StorageUtil.setKeystores.bind(StorageUtil);
      const spy = vi
        .spyOn(StorageUtil, "setKeystores")
        .mockImplementationOnce(async (keystores) => {
          await writeGate;
          return original(keystores);
        });

      const first = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      const second = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
      releaseWrite();
      await Promise.all([first, second]);

      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual([
        "Qaaa",
        "Qbbb",
      ]);
      spy.mockRestore();
      await LockManager.lock();
    });

    it("keeps a keystore that was stored while another account was being encrypted", async () => {
      let finishFirst: (keystore: { address: string }) => void = () =>
        undefined;
      mockEncrypt
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              finishFirst = resolve;
            }),
        )
        .mockResolvedValueOnce({ address: "Qbbb" });

      const first = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      await LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      finishFirst({ address: "Qaaa" });
      await first;

      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual([
        "Qbbb",
        "Qaaa",
      ]);
      await LockManager.lock();
    });

    it("should encrypt and persist the keystore with a non-empty password", async () => {
      mockEncrypt.mockResolvedValueOnce({
        address: "Q20B714091cF2a62DADda2847803e3f1B9D2D3779",
      });

      await LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });

      expect(mockEncrypt).toHaveBeenCalledWith(
        "",
        "correct horse battery staple",
      );
      expect(localStore["KEYSTORES"]).toBeDefined();

      await LockManager.lock();
    });
  });

  // ── Lock and restore lifecycle ─────────────────────────────────

  describe("lock and restore lifecycle", () => {
    const SESSION_COPY = "_LM_CACHED_KEYS";
    const mockSession = browser.storage.session as any;
    const mockLocal = browser.storage.local as any;

    // A storage call that waits until the test lets it go on.
    const held = () => {
      let release: () => void = () => undefined;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      return { gate, release };
    };

    // Lets the calls that are already under way reach their next storage call.
    const settle = async () => {
      for (let turn = 0; turn < 20; turn++) await Promise.resolve();
    };

    // The same for a call with several storage reads before the one that
    // is held.
    const reach = async () => {
      for (let step = 0; step < 6; step++) await settle();
    };

    const storeWallet = () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "0x123" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["0x123"] };
    };

    // Each timestamp is later than the one before, as it is between a lock
    // and an unlock by hand.
    beforeEach(() => {
      let now = 1_800_000_000_000;
      vi.spyOn(Date, "now").mockImplementation(() => (now += 1000));
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("keeps the wallet locked when a lock arrives during a restore from the session copy", async () => {
      storeWallet();
      sessionStore[SESSION_COPY] = MOCK_KEYS;
      // The restore reads the copy before the lock removes it, and the read
      // answers after the lock has cleared memory.
      const read = held();
      mockSession.get.mockImplementationOnce(async (key: string) => {
        const seen = { [key]: sessionStore[key] };
        await read.gate;
        return seen;
      });

      const restoring = LockManager.isLocked();
      await settle();
      const locking = LockManager.lock();
      read.release();
      await locking;

      expect(await restoring).toEqual({ isLocked: true, hasPasswordSet: true });
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("removes the session copy when a lock arrives while the keys are still being written to it", async () => {
      const write = held();
      mockSession.set.mockImplementationOnce(
        async (data: Record<string, unknown>) => {
          await write.gate;
          Object.assign(sessionStore, data);
        },
      );

      const unlocking = LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await settle();
      const locking = LockManager.lock();
      write.release();
      await Promise.all([unlocking, locking]);

      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
    });

    it("writes no session copy for keys whose session a lock ended before the write began", async () => {
      storeWallet();
      // The queue is busy with a read, so the copy of the keys waits behind it.
      const read = held();
      mockSession.get.mockImplementationOnce(async () => {
        await read.gate;
        return {};
      });
      const restoring = LockManager.isLocked();
      await settle();

      const unlocking = LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await settle();
      const locking = LockManager.lock();
      read.release();
      await Promise.all([restoring, unlocking, locking]);

      expect(mockSession.set).not.toHaveBeenCalledWith(
        expect.objectContaining({ [SESSION_COPY]: expect.anything() }),
      );
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
    });

    it("keeps the keys and the session copy of an unlock that follows a lock still at work", async () => {
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      const removal = held();
      mockSession.remove.mockImplementationOnce(async (key: string) => {
        await removal.gate;
        delete sessionStore[key];
      });

      const locking = LockManager.lock();
      await settle();
      const unlocking = LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await settle();
      removal.release();
      await Promise.all([locking, unlocking]);

      expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);
      expect(sessionStore[SESSION_COPY]).toEqual(MOCK_KEYS);
    });

    it("clears the keys and runs every other step when the LOCKED timestamp cannot be written", async () => {
      await LockManager.setDecryptedKeysFromPopup({
        keys: MOCK_KEYS,
        walletPassword: "correct horse battery staple",
      });
      await LockManager.startKeepAlive();
      alarmsStore[LockManager.AUTO_LOCK_ALARM] = { delayInMinutes: 5 };
      mockLocal.set.mockRejectedValueOnce(new Error("storage failed"));

      await expect(LockManager.lock()).rejects.toThrow(
        "The wallet is locked, but a cleanup step failed: the LOCKED timestamp",
      );

      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(() => LockManager.getWalletPassword()).toThrow();
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
      expect(alarmsStore[LockManager.AUTO_LOCK_ALARM]).toBeUndefined();
    });

    it("stays locked, in this worker and in the next, when the session copy cannot be removed", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.startKeepAlive();
      mockSession.remove.mockRejectedValueOnce(new Error("storage failed"));

      await expect(LockManager.lock()).rejects.toThrow(
        "The wallet is locked, but a cleanup step failed: the session copy of the keys",
      );

      // The copy is still there, and every other step ran.
      expect(sessionStore[SESSION_COPY]).toEqual(MOCK_KEYS);
      expect(localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"]).toBeDefined();
      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
      // The worker that locked the wallet does not restore it.
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      await LockManager.handleKeepAliveAlarm();
      expect(() => LockManager.getDecryptedKeys()).toThrow();

      // A worker that starts later reads the timestamps, leaves the wallet
      // locked and removes the copy.
      restartWorker();
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("stays locked in the worker that locked it when neither the LOCKED timestamp nor the removal of the session copy went through", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      mockLocal.set.mockRejectedValueOnce(new Error("storage failed"));
      mockSession.remove.mockRejectedValueOnce(new Error("storage failed"));

      await expect(LockManager.lock()).rejects.toThrow(
        "The wallet is locked, but a cleanup step failed: the LOCKED timestamp, the session copy of the keys",
      );

      // Storage reads as an unlocked session now: the copy is there, and no
      // LOCKED timestamp says otherwise. This worker knows better.
      expect(sessionStore[SESSION_COPY]).toEqual(MOCK_KEYS);
      expect(localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"]).toBeUndefined();
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      await LockManager.handleKeepAliveAlarm();
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      // The same for the keys a window still holds.
      expect(
        await fromPage({
          name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
          data: MOCK_KEYS,
        }),
      ).toEqual({ success: false });
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
    });

    it("keeps the wallet locked when a lock arrives while a restore reads the timestamps and the LOCKED timestamp cannot be written", async () => {
      storeWallet();
      sessionStore[SESSION_COPY] = MOCK_KEYS;
      // The restore has read the copy and waits for the second timestamp.
      // Both will say the wallet is unlocked: the lock's own LOCKED write
      // fails, so nothing but the ended session tells the restore.
      const read = held();
      vi.spyOn(StorageUtil, "getLockStateTimeStamp")
        .mockImplementationOnce(async () => 1000)
        .mockImplementationOnce(async () => {
          await read.gate;
          return 2000;
        });

      const restoring = LockManager.isLocked();
      await reach();
      mockLocal.set.mockRejectedValueOnce(new Error("storage failed"));
      await expect(LockManager.lock()).rejects.toThrow(
        "The wallet is locked, but a cleanup step failed: the LOCKED timestamp",
      );
      read.release();

      expect(await restoring).toEqual({ isLocked: true, hasPasswordSet: true });
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
    });

    it("refuses a window's keys when a lock arrives while the offer waits for the timestamps and the LOCKED timestamp cannot be written", async () => {
      storeWallet();
      const read = held();
      vi.spyOn(StorageUtil, "getLockStateTimeStamp")
        .mockImplementationOnce(async () => 1000)
        .mockImplementationOnce(async () => {
          await read.gate;
          return 2000;
        });

      const offering = fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });
      await reach();
      mockLocal.set.mockRejectedValueOnce(new Error("storage failed"));
      await expect(LockManager.lock()).rejects.toThrow(
        "The wallet is locked, but a cleanup step failed: the LOCKED timestamp",
      );
      read.release();

      expect(await offering).toEqual({ success: false });
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
    });

    it("refuses a window's keys, and starts no alarm, when a lock arrives while they are being written to the session copy", async () => {
      storeWallet();
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 2000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 1000;
      const write = held();
      mockSession.set.mockImplementationOnce(
        async (data: Record<string, unknown>) => {
          await write.gate;
          Object.assign(sessionStore, data);
        },
      );

      const offering = fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });
      await reach();
      expect(mockSession.set).toHaveBeenCalledTimes(1);
      const locking = LockManager.lock();
      write.release();
      await locking;

      expect(await offering).toEqual({ success: false });
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
      expect(alarmsStore[LockManager.AUTO_LOCK_ALARM]).toBeUndefined();
    });

    it("reads a lock in the same millisecond as the unlock as a lock", async () => {
      storeWallet();
      sessionStore[SESSION_COPY] = MOCK_KEYS;
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 5000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 5000;

      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("lets a session go on in a worker that locked the wallet and has unlocked it since", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.lock();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);

      expect(
        await fromPage({
          name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
          data: MOCK_KEYS,
        }),
      ).toEqual({ success: true });
      expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);
    });

    it("restores an unlocked session in a worker that starts later", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.lock();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);

      restartWorker();

      expect(await LockManager.isLocked()).toEqual({
        isLocked: false,
        hasPasswordSet: true,
      });
      expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);
    });

    it("writes the UNLOCKED timestamp when a session starts, and once", async () => {
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      const startedAt = localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"];
      expect(startedAt).toBeDefined();

      // New keys for a wallet that is unlocked already, as a password change
      // sends them.
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);

      expect(localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"]).toBe(startedAt);
    });

    it("refuses the keys a window still holds once this worker has locked the wallet", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.lock();
      mockAlarms.create.mockClear();

      const answer = await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: { keys: MOCK_KEYS, walletPassword: "correct horse battery staple" },
      });

      expect(answer).toEqual({ success: false });
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      expect(() => LockManager.getWalletPassword()).toThrow();
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(mockAlarms.create).not.toHaveBeenCalled();
    });

    it("refuses the keys a window still holds in a worker that started after the lock", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      await LockManager.lock();
      restartWorker();

      const answer = await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: { keys: MOCK_KEYS, walletPassword: "correct horse battery staple" },
      });

      expect(answer).toEqual({ success: false });
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("keeps the keys it holds when a window offers an older copy, and takes no password from it", async () => {
      storeWallet();
      const withNewAccount: DecryptedKeyType[] = [
        ...MOCK_KEYS,
        { address: "Qadded", seed: "0x02", mnemonicPhrases: "mocked mnemonic" },
      ];
      await LockManager.setDecryptedKeysFromPopup(withNewAccount);
      // The worker restarts and restores its keys from the session copy.
      // Its password is gone.
      restartWorker();
      expect((await LockManager.isLocked()).isLocked).toBe(false);
      expect(() => LockManager.getWalletPassword()).toThrow(
        "QRL Web3 Wallet password is unavailable",
      );

      // A window that unlocked before the account was added offers its copy.
      const answer = await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: { keys: MOCK_KEYS, walletPassword: "correct horse battery staple" },
      });

      expect(answer).toEqual({ success: true });
      expect(LockManager.getDecryptedKeys()).toEqual(withNewAccount);
      expect(() => LockManager.getWalletPassword()).toThrow(
        "QRL Web3 Wallet password is unavailable",
      );
      expect(sessionStore[SESSION_COPY]).toEqual(withNewAccount);
    });

    it("restores its own session copy before it looks at a window's older copy", async () => {
      storeWallet();
      const withNewAccount: DecryptedKeyType[] = [
        ...MOCK_KEYS,
        { address: "Qadded", seed: "0x02", mnemonicPhrases: "mocked mnemonic" },
      ];
      await LockManager.setDecryptedKeysFromPopup(withNewAccount);
      // The worker restarts. Nothing has read the lock state yet, so its
      // memory is empty and the session copy holds the three keys.
      restartWorker();

      const answer = await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });

      expect(answer).toEqual({ success: true });
      expect(LockManager.getDecryptedKeys()).toEqual(withNewAccount);
      expect(sessionStore[SESSION_COPY]).toEqual(withNewAccount);
    });

    it("refuses an offer without keys", async () => {
      storeWallet();

      for (const data of [[], { keys: [], walletPassword: "pw" }, undefined]) {
        const answer = await fromPage({
          name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
          data,
        });
        expect(answer).toEqual({ success: false });
      }

      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
    });

    it("leaves the session copy of an unlock that arrives while a restore has read the wallet as locked", async () => {
      storeWallet();
      // A copy that a failed removal left behind, and timestamps that say
      // locked. The restore waits at its second timestamp read.
      sessionStore[SESSION_COPY] = MOCK_KEYS;
      const afterUnlock: DecryptedKeyType[] = [
        ...MOCK_KEYS,
        { address: "Qadded", seed: "0x02", mnemonicPhrases: "mocked mnemonic" },
      ];
      const read = held();
      vi.spyOn(StorageUtil, "getLockStateTimeStamp")
        .mockImplementationOnce(async () => 2000)
        .mockImplementationOnce(async () => {
          await read.gate;
          return 1000;
        });

      const restoring = LockManager.isLocked();
      await settle();
      await LockManager.setDecryptedKeysFromPopup(afterUnlock);
      read.release();
      await restoring;

      expect(LockManager.getDecryptedKeys()).toEqual(afterUnlock);
      expect(sessionStore[SESSION_COPY]).toEqual(afterUnlock);
    });

    it("keeps the keys of an unlock that arrives during a restore from the session copy", async () => {
      storeWallet();
      sessionStore[SESSION_COPY] = MOCK_KEYS;
      const afterUnlock: DecryptedKeyType[] = [
        ...MOCK_KEYS,
        { address: "Qadded", seed: "0x02", mnemonicPhrases: "mocked mnemonic" },
      ];
      const read = held();
      mockSession.get.mockImplementationOnce(async (key: string) => {
        const seen = { [key]: sessionStore[key] };
        await read.gate;
        return seen;
      });

      const restoring = LockManager.isLocked();
      await settle();
      const unlocking = LockManager.setDecryptedKeysFromPopup(afterUnlock);
      await settle();
      read.release();
      await Promise.all([restoring, unlocking]);

      expect(LockManager.getDecryptedKeys()).toEqual(afterUnlock);
      expect(sessionStore[SESSION_COPY]).toEqual(afterUnlock);
    });

    it("takes the keys a window still holds in a worker that restarted, without postponing the auto-lock", async () => {
      storeWallet();
      alarmsStore[LockManager.AUTO_LOCK_ALARM] = { delayInMinutes: 5 };

      const answer = await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: { keys: MOCK_KEYS, walletPassword: "correct horse battery staple" },
      });

      expect(answer).toEqual({ success: true });
      expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);
      // The window's password is not taken: this worker cannot check it.
      expect(() => LockManager.getWalletPassword()).toThrow(
        "QRL Web3 Wallet password is unavailable",
      );
      expect(sessionStore[SESSION_COPY]).toEqual(MOCK_KEYS);
      expect(mockAlarms.create).toHaveBeenCalledWith(
        LockManager.KEEP_ALIVE_ALARM,
        expect.any(Object),
      );
      // The running auto-lock alarm is left as it is.
      expect(mockAlarms.create).not.toHaveBeenCalledWith(
        LockManager.AUTO_LOCK_ALARM,
        expect.any(Object),
      );
    });

    it("sets the auto-lock alarm for keys a window still holds when none is running", async () => {
      storeWallet();
      localStore["SETTINGS"] = { autoLockMinutes: 5 };

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.RESTORE_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });

      expect(mockAlarms.create).toHaveBeenCalledWith(
        LockManager.AUTO_LOCK_ALARM,
        { delayInMinutes: 5 },
      );
    });

    it("stores a first account and stays locked when a lock arrives while the stored keystores are read", async () => {
      // The first read of the keystores, the one that picks the password,
      // is held back until the wallet has been locked.
      let finishRead: (keystores: never[]) => void = () => undefined;
      const read = vi.spyOn(StorageUtil, "getKeystores").mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishRead = resolve;
          }),
      );
      mockEncrypt.mockImplementationOnce(() =>
        Promise.resolve({ address: "Qnew" }),
      );

      const adding = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      await settle();
      await LockManager.lock();
      finishRead([]);
      await adding;
      read.mockRestore();

      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual(["Qnew"]);
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(Reflect.get(LockManager, "walletPassword")).toBeUndefined();
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("stores a first account and stays locked when a lock arrives while it is being encrypted", async () => {
      await LockManager.setDecryptedKeysFromPopup({
        keys: MOCK_KEYS,
        walletPassword: "correct horse battery staple",
      });
      let finish: (keystore: { address: string }) => void = () => undefined;
      mockEncrypt.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );

      const adding = LockManager.encryptAccount({
        seed: "" as any,
        password: "correct horse battery staple",
      });
      await settle();
      await LockManager.lock();
      finish({ address: "Qnew" });
      await adding;

      const stored: { address: string }[] = JSON.parse(localStore["KEYSTORES"]);
      expect(stored.map((keystore) => keystore.address)).toEqual(["Qnew"]);
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(() => LockManager.getWalletPassword()).toThrow();
      // The password the account came with is not kept for a locked wallet.
      expect(Reflect.get(LockManager, "walletPassword")).toBeUndefined();
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
    });

    it("starts no alarm for an unlock whose session a lock ended meanwhile", async () => {
      storeWallet();
      // The unlock waits at its UNLOCKED timestamp while the lock runs.
      const stamp = held();
      mockLocal.set.mockImplementationOnce(
        async (data: Record<string, unknown>) => {
          await stamp.gate;
          Object.assign(localStore, data);
        },
      );

      const unlocking = fromPage({
        name: LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS,
        data: MOCK_KEYS,
      });
      await settle();
      await LockManager.lock();
      stamp.release();
      await unlocking;

      expect(alarmsStore[LockManager.KEEP_ALIVE_ALARM]).toBeUndefined();
      expect(alarmsStore[LockManager.AUTO_LOCK_ALARM]).toBeUndefined();
      expect(sessionStore[SESSION_COPY]).toBeUndefined();
      expect(await LockManager.isLocked()).toEqual({
        isLocked: true,
        hasPasswordSet: true,
      });
    });

    it("locks on the auto-lock alarm even when a cleanup step fails", async () => {
      storeWallet();
      await LockManager.setDecryptedKeysFromPopup(MOCK_KEYS);
      mockSession.remove.mockRejectedValueOnce(new Error("storage failed"));
      const reported = vi.spyOn(console, "error").mockImplementation(() => undefined);

      await expect(LockManager.handleAutoLockAlarm()).resolves.toBeUndefined();

      expect(reported).toHaveBeenCalled();
      expect(() => LockManager.getDecryptedKeys()).toThrow(
        "QRL Web3 Wallet is locked",
      );
      expect(localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"]).toBeDefined();
    });
  });

  // ── Constants ──────────────────────────────────────────────────

  describe("AUTO_LOCK_ALARM", () => {
    it("should be publicly accessible", () => {
      expect(LockManager.AUTO_LOCK_ALARM).toBe("QRL_AUTO_LOCK");
    });
  });

  describe("KEEP_ALIVE_ALARM", () => {
    it("should be publicly accessible", () => {
      expect(LockManager.KEEP_ALIVE_ALARM).toBe("QRL_KEEP_ALIVE");
    });
  });

  describe("LOCK_MANAGER_MESSAGES", () => {
    it("should include UPDATE_AUTO_LOCK", () => {
      expect(LOCK_MANAGER_MESSAGES.UPDATE_AUTO_LOCK).toBe(
        "LOCK_MANAGER_UPDATE_AUTO_LOCK",
      );
    });
  });
});

describe("LockManager – keystore replacement", () => {
  const put = (addresses: string[]) => {
    localStore["KEYSTORES"] = JSON.stringify(
      addresses.map((address) => ({ address })),
    );
  };
  const storedAddresses = () =>
    (JSON.parse(localStore["KEYSTORES"]) as { address: string }[]).map(
      (keystore) => keystore.address,
    );

  beforeEach(() => {
    clearStore(localStore);
    clearStore(sessionStore);
    localStore["STORAGE_SCHEMA_VERSION"] = STORAGE_SCHEMA_VERSION;
    restartWorker();
  });

  it("writes an unlock's upgraded keystores while storage still holds what it read", async () => {
    put(["Qaaa", "Qbbb"]);
    const read = await StorageUtil.getKeystores();

    const result = await fromPage({
      name: LOCK_MANAGER_MESSAGES.REPLACE_KEYSTORES,
      data: {
        keystores: [{ address: "Qaaa-upgraded" }, { address: "Qbbb" }],
        expected: read,
      },
    });

    expect(result).toEqual({ replaced: true });
    expect(storedAddresses()).toEqual(["Qaaa-upgraded", "Qbbb"]);
  });

  it("leaves a password change made during the unlock in place", async () => {
    // Both keystores opened under the old password; meanwhile another
    // window saved them under a new one. Writing the upgrade now would put
    // the wallet back under the old password.
    put(["Qaaa", "Qbbb"]);
    const read = await StorageUtil.getKeystores();
    await LockManager.replaceKeystores({
      keystores: [{ address: "Qaaa-new-password" }, { address: "Qbbb-new-password" }] as any,
    });

    const result = await LockManager.replaceKeystores({
      keystores: [{ address: "Qaaa-upgraded" }, { address: "Qbbb" }] as any,
      expected: read,
    });

    expect(result).toEqual({ replaced: false });
    expect(storedAddresses()).toEqual(["Qaaa-new-password", "Qbbb-new-password"]);
  });

  it("keeps an account added during the unlock", async () => {
    put(["Qaaa"]);
    const read = await StorageUtil.getKeystores();
    mockEncrypt.mockResolvedValueOnce({ address: "Qnew" });
    await LockManager.setDecryptedKeysFromPopup({
      keys: MOCK_KEYS,
      walletPassword: "pw",
    });
    await LockManager.encryptAccount({ seed: "" as any, password: "pw" });

    const result = await LockManager.replaceKeystores({
      keystores: [{ address: "Qaaa-upgraded" }] as any,
      expected: read,
    });

    expect(result).toEqual({ replaced: false });
    expect(storedAddresses()).toEqual(["Qaaa", "Qnew"]);
    await LockManager.lock();
  });

  it("waits for an account write already in the queue, then sees its account", async () => {
    put(["Qaaa"]);
    const read = await StorageUtil.getKeystores();
    mockEncrypt.mockResolvedValueOnce({ address: "Qnew" });
    // The account write is held inside the queue, between its read of the
    // stored list and its write.
    let releaseWrite: () => void = () => undefined;
    const writeGate = new Promise<void>((resolve) => {
      releaseWrite = resolve;
    });
    let writeStarted: () => void = () => undefined;
    const started = new Promise<void>((resolve) => {
      writeStarted = resolve;
    });
    const original = StorageUtil.setKeystores.bind(StorageUtil);
    const spy = vi
      .spyOn(StorageUtil, "setKeystores")
      .mockImplementationOnce(async (keystores) => {
        writeStarted();
        await writeGate;
        return original(keystores);
      });
    await LockManager.setDecryptedKeysFromPopup({
      keys: MOCK_KEYS,
      walletPassword: "pw",
    });
    const adding = LockManager.encryptAccount({ seed: "" as any, password: "pw" });
    await started;

    const replacing = LockManager.replaceKeystores({
      keystores: [{ address: "Qaaa-upgraded" }] as any,
      expected: read,
    });
    releaseWrite();
    await adding;

    await expect(replacing).resolves.toEqual({ replaced: false });
    expect(storedAddresses()).toEqual(["Qaaa", "Qnew"]);
    spy.mockRestore();
    await LockManager.lock();
  });

  it("refuses to replace the keystores with an empty list", async () => {
    put(["Qaaa"]);

    await expect(
      LockManager.replaceKeystores({ keystores: [] }),
    ).rejects.toThrow("Refusing to replace the keystores with an empty list");
    expect(storedAddresses()).toEqual(["Qaaa"]);
  });
});

describe("LockManager – pending dApp transactions", () => {
  beforeEach(() => {
    clearStore(localStore);
    restartWorker();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const entry = {
    id: "0xhash",
    transactionHash: "0xhash",
    pendingStatus: "pending",
  } as any;

  it("stores a pending entry for the account that sent it", async () => {
    const write = vi
      .spyOn(StorageUtil, "setTransactionHistoryEntry")
      .mockResolvedValue(undefined);

    const result = await fromPage({
      name: LOCK_MANAGER_MESSAGES.RECORD_PENDING_TRANSACTION,
      data: { accountAddress: "Qsender", entry },
    });

    expect(result).toEqual({ success: true });
    expect(write).toHaveBeenCalledWith("Qsender", entry);
  });

  it.each([
    ["a settled entry", { accountAddress: "Qsender", entry: { ...entry, pendingStatus: "confirmed" } }],
    ["no account", { accountAddress: "", entry }],
    ["no hash", { accountAddress: "Qsender", entry: { ...entry, transactionHash: "" } }],
  ])("refuses %s", async (_label, data) => {
    const write = vi
      .spyOn(StorageUtil, "setTransactionHistoryEntry")
      .mockResolvedValue(undefined);

    await expect(
      LockManager.recordPendingTransaction(data as any),
    ).rejects.toThrow("Refusing a pending transaction entry that is not one");
    expect(write).not.toHaveBeenCalled();
  });
});

// CIPH-QRLWEXT-34: the listener answers a page of this extension and
// nothing else, and a sender it cannot identify is not one.
describe("LockManager – who the listener answers", () => {
  const PASSWORD = "correct horse battery staple";

  beforeEach(async () => {
    vi.clearAllMocks();
    clearStore(localStore);
    clearStore(sessionStore);
    clearStore(alarmsStore);
    localStore["STORAGE_SCHEMA_VERSION"] = STORAGE_SCHEMA_VERSION;
    restartWorker();
    localStore["KEYSTORES"] = JSON.stringify([{ address: MOCK_KEYS[0].address }]);
    await LockManager.setDecryptedKeysFromPopup({
      keys: MOCK_KEYS,
      walletPassword: PASSWORD,
    });
  });
  afterEach(async () => {
    await LockManager.lock();
  });

  const NOT_A_PAGE: [string, unknown][] = [
    ["no sender", undefined],
    ["a sender without an id", { url: EXTENSION_PAGE.url }],
    ["a sender without a URL", { id: EXTENSION_PAGE.id }],
    ["another extension", { id: "another-extension", url: EXTENSION_PAGE.url }],
    [
      "another extension's page",
      { id: "another-extension", url: "chrome-extension://another-extension/index.html" },
    ],
    [
      "a content script of this extension on a web page",
      { id: EXTENSION_PAGE.id, url: "https://dapp.example/", tab: { id: 1 } },
    ],
    [
      "a web page whose URL only contains the extension's",
      {
        id: EXTENSION_PAGE.id,
        url: "https://dapp.example/?chrome-extension://test-wallet/index.html",
      },
    ],
    [
      "an extension id that only starts like this one's",
      { id: EXTENSION_PAGE.id, url: "chrome-extension://test-wallet-evil/index.html" },
    ],
    ["a URL that is not a string", { id: EXTENSION_PAGE.id, url: 42 }],
  ];

  it.each(NOT_A_PAGE)("gives %s no keys", async (_who, sender) => {
    expect(
      await LockManager.lockManagerListener(
        { name: LOCK_MANAGER_MESSAGES.GET_DECRYPTED_KEYS, data: undefined },
        sender as any,
      ),
    ).toBeUndefined();
  });

  it.each(NOT_A_PAGE)("lets %s neither lock nor replace the session", async (_who, sender) => {
    for (const message of [
      { name: LOCK_MANAGER_MESSAGES.LOCK, data: undefined },
      {
        name: LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS,
        data: { keys: [], walletPassword: "theirs" },
      },
      {
        name: LOCK_MANAGER_MESSAGES.VERIFY_PASSWORD_AND_GET_SEED,
        data: { address: MOCK_KEYS[0].address, password: PASSWORD },
      },
      { name: LOCK_MANAGER_MESSAGES.USER_ACTIVITY, data: undefined },
    ]) {
      expect(
        await LockManager.lockManagerListener(message, sender as any),
      ).toBeUndefined();
    }

    expect(LockManager.getDecryptedKeys()).toEqual(MOCK_KEYS);
    expect(LockManager.getWalletPassword()).toBe(PASSWORD);
    expect(mockDecrypt).not.toHaveBeenCalled();
  });

  it("answers a page of this extension", async () => {
    expect(
      await LockManager.lockManagerListener(
        { name: LOCK_MANAGER_MESSAGES.GET_DECRYPTED_KEYS, data: undefined },
        EXTENSION_PAGE,
      ),
    ).toEqual(MOCK_KEYS);
  });

  it("answers no one when the extension's own id cannot be read", async () => {
    const runtime = browser.runtime as unknown as { id?: string };
    const id = runtime.id;
    runtime.id = undefined;
    try {
      expect(
        await LockManager.lockManagerListener(
          { name: LOCK_MANAGER_MESSAGES.GET_DECRYPTED_KEYS, data: undefined },
          { url: EXTENSION_PAGE.url } as any,
        ),
      ).toBeUndefined();
    } finally {
      runtime.id = id;
    }
  });
});

// CIPH-QRLWEXT-24: the wallet password stays in the service worker.
describe("LockManager – the wallet password", () => {
  const PASSWORD = "correct horse battery staple";
  const ADDRESS = MOCK_KEYS[0].address;
  const unlockWith = async (walletPassword?: string) => {
    localStore["KEYSTORES"] = JSON.stringify([{ address: ADDRESS }]);
    await LockManager.setDecryptedKeysFromPopup(
      walletPassword ? { keys: MOCK_KEYS, walletPassword } : MOCK_KEYS,
    );
  };
  const storedAddresses = () =>
    (JSON.parse(localStore["KEYSTORES"]) as { address: string }[]).map(
      (keystore) => keystore.address,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    clearStore(localStore);
    clearStore(sessionStore);
    clearStore(alarmsStore);
    localStore["STORAGE_SCHEMA_VERSION"] = STORAGE_SCHEMA_VERSION;
    restartWorker();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await LockManager.lock();
  });

  it("has no message that returns it", async () => {
    await unlockWith(PASSWORD);

    expect(Object.keys(LOCK_MANAGER_MESSAGES)).not.toContain(
      "GET_WALLET_PASSWORD",
    );
    // The name an earlier build answered with the password.
    for (const name of [
      "LOCK_MANAGER_GET_WALLET_PASSWORD",
      "GET_WALLET_PASSWORD",
    ]) {
      expect(await fromPage({ name, data: undefined })).toBeUndefined();
    }
    // And no answer of the listener carries it.
    for (const name of Object.values(LOCK_MANAGER_MESSAGES)) {
      if (
        name === LOCK_MANAGER_MESSAGES.LOCK ||
        name === LOCK_MANAGER_MESSAGES.SET_DECRYPTED_KEYS ||
        name === LOCK_MANAGER_MESSAGES.RESET_OUTDATED_STORAGE
      ) {
        continue;
      }
      const answer = await fromPage({ name, data: undefined }).catch(
        (error: unknown) => String(error),
      );
      expect(JSON.stringify(answer ?? null)).not.toContain(PASSWORD);
    }
  });

  describe("ENCRYPT_ACCOUNT", () => {
    it("stores a further account under the worker's own copy, with none sent", async () => {
      await unlockWith(PASSWORD);
      mockEncrypt.mockResolvedValueOnce({ address: "Qsecond" });

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT,
        data: { seed: "0xseed" },
      });

      expect(mockEncrypt).toHaveBeenCalledWith("0xseed", PASSWORD);
      expect(storedAddresses()).toEqual([ADDRESS, "Qsecond"]);
    });

    it("refuses a further account while the wallet is locked", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ADDRESS }]);

      await expect(
        fromPage({
          name: LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT,
          data: { seed: "0xseed" },
        }),
      ).rejects.toThrow(WALLET_LOCKED_MESSAGE);
      expect(mockEncrypt).not.toHaveBeenCalled();
      expect(storedAddresses()).toEqual([ADDRESS]);
    });

    it("refuses a further account when the worker restarted and lost the password, whatever is sent", async () => {
      // The keys came back from the session copy; the password did not.
      await unlockWith();

      for (const data of [
        { seed: "0xseed" },
        { seed: "0xseed", password: PASSWORD },
        { seed: "0xseed", password: "" },
      ]) {
        await expect(
          fromPage({ name: LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT, data }),
        ).rejects.toThrow(WALLET_PASSWORD_UNAVAILABLE_MESSAGE);
      }
      expect(mockEncrypt).not.toHaveBeenCalled();
      expect(storedAddresses()).toEqual([ADDRESS]);
    });

    it("takes the password of the first account from the onboarding", async () => {
      mockEncrypt.mockResolvedValueOnce({ address: "Qfirst" });

      await fromPage({
        name: LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT,
        data: { seed: "0xseed", password: PASSWORD },
      });

      expect(mockEncrypt).toHaveBeenCalledWith("0xseed", PASSWORD);
      expect(storedAddresses()).toEqual(["Qfirst"]);
      expect(LockManager.getWalletPassword()).toBe(PASSWORD);
    });

    it("refuses a first account without a password", async () => {
      for (const data of [
        { seed: "0xseed" },
        { seed: "0xseed", password: "" },
        { seed: "0xseed", password: 42 },
      ]) {
        await expect(
          fromPage({ name: LOCK_MANAGER_MESSAGES.ENCRYPT_ACCOUNT, data: data as any }),
        ).rejects.toThrow("Refusing to encrypt an account without a password");
      }
      expect(mockEncrypt).not.toHaveBeenCalled();
      expect(localStore["KEYSTORES"]).toBeUndefined();
    });
  });

  describe("VERIFY_PASSWORD_AND_GET_SEED", () => {
    const ask = (data: unknown) =>
      fromPage({
        name: LOCK_MANAGER_MESSAGES.VERIFY_PASSWORD_AND_GET_SEED,
        data: data as any,
      });
    // The keystore of ADDRESS opens with PASSWORD only.
    const keystoreOpensWith = (password: string) => {
      mockDecrypt.mockImplementation(async (_keystore: unknown, typed: string) => {
        if (typed !== password) throw new Error("Decryption failed");
        return { address: ADDRESS, seed: "0xtheseed" };
      });
    };

    it("returns the seed of the account for the right password", async () => {
      await unlockWith(PASSWORD);
      keystoreOpensWith(PASSWORD);

      expect(await ask({ address: ADDRESS.toLowerCase(), password: PASSWORD })).toEqual({
        verified: true,
        seed: "0xtheseed",
      });
      expect(mockDecrypt).toHaveBeenCalledWith({ address: ADDRESS }, PASSWORD);
    });

    it("checks the password against the stored keystore, not against what the worker or a window holds", async () => {
      // A worker that restarted holds no password at all, and still checks.
      await unlockWith();
      keystoreOpensWith(PASSWORD);

      expect(await ask({ address: ADDRESS, password: PASSWORD })).toEqual({
        verified: true,
        seed: "0xtheseed",
      });
      expect(await ask({ address: ADDRESS, password: "guess" })).toEqual({
        verified: false,
      });
    });

    it("returns no seed for a wrong password", async () => {
      await unlockWith(PASSWORD);
      keystoreOpensWith(PASSWORD);

      const answer = await ask({ address: ADDRESS, password: "wrong" });

      expect(answer).toEqual({ verified: false });
      expect(JSON.stringify(answer)).not.toContain("0xtheseed");
    });

    it("normalises the typed password as the unlock does", async () => {
      await unlockWith("café");
      keystoreOpensWith("café");

      expect(await ask({ address: ADDRESS, password: "cafe\u0301" })).toEqual({
        verified: true,
        seed: "0xtheseed",
      });
    });

    it("returns no seed for an address without a keystore, and derives nothing", async () => {
      await unlockWith(PASSWORD);
      keystoreOpensWith(PASSWORD);

      expect(await ask({ address: "Qunknown", password: PASSWORD })).toEqual({
        verified: false,
      });
      expect(mockDecrypt).not.toHaveBeenCalled();
    });

    it.each([
      ["no payload", undefined],
      ["no password", { address: ADDRESS }],
      ["an empty password", { address: ADDRESS, password: "" }],
      ["a password that is not a string", { address: ADDRESS, password: 42 }],
      ["no address", { password: PASSWORD }],
      ["an address that is not a string", { address: 42, password: PASSWORD }],
    ])("returns no seed for %s", async (_what, data) => {
      await unlockWith(PASSWORD);
      keystoreOpensWith(PASSWORD);

      expect(await ask(data)).toEqual({ verified: false });
      expect(mockDecrypt).not.toHaveBeenCalled();
    });

    it("refuses while the wallet is locked, even with the right password", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: ADDRESS }]);
      keystoreOpensWith(PASSWORD);

      await expect(ask({ address: ADDRESS, password: PASSWORD })).rejects.toThrow(
        WALLET_LOCKED_MESSAGE,
      );
      expect(mockDecrypt).not.toHaveBeenCalled();
    });

    it("returns no seed when the wallet is locked while the password is being checked", async () => {
      await unlockWith(PASSWORD);
      let finish: (value: { address: string; seed: string }) => void = () =>
        undefined;
      mockDecrypt.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );

      const asking = ask({ address: ADDRESS, password: PASSWORD });
      await vi.waitFor(() => {
        expect(mockDecrypt).toHaveBeenCalled();
      });
      await LockManager.lock();
      finish({ address: ADDRESS, seed: "0xtheseed" });

      await expect(asking).rejects.toThrow(WALLET_LOCKED_MESSAGE);
    });

    it("reports a derivation that could not run as that, not as a wrong password", async () => {
      await unlockWith(PASSWORD);
      mockDecrypt.mockRejectedValueOnce(new KeystoreKdfMemoryError());

      await expect(ask({ address: ADDRESS, password: PASSWORD })).rejects.toThrow(
        KeystoreKdfMemoryError,
      );
    });

    it.each([
      ["a wrong password", "guess"],
      ["the right password", PASSWORD],
    ])(
      "does not postpone the auto-lock with %s: a guess is not user activity",
      async (_label, password) => {
        await unlockWith(PASSWORD);
        keystoreOpensWith(PASSWORD);
        mockAlarms.create.mockClear();

        await ask({ address: ADDRESS, password });

        expect(mockAlarms.create).not.toHaveBeenCalledWith(
          LockManager.AUTO_LOCK_ALARM,
          expect.anything(),
        );
      },
    );
  });
});

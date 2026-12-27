import { beforeEach, describe, expect, it, vi } from "vitest";

// ── Plain object stores (hoisting-safe) ────────────────────────────
const localStore: Record<string, any> = {};

const { mockSendMessage, mockOnChangedListeners } = vi.hoisted(() => ({
  mockSendMessage: vi.fn(() => Promise.resolve({} as any)),
  mockOnChangedListeners: [] as ((
    changes: Record<string, unknown>,
    areaName: string,
  ) => Promise<void>)[],
}));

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
        get: vi.fn(() => Promise.resolve({})),
        set: vi.fn(() => Promise.resolve()),
      },
      onChanged: {
        addListener: vi.fn((cb) => {
          mockOnChangedListeners.push(cb);
        }),
      },
    },
    runtime: {
      sendMessage: mockSendMessage,
      connect: vi.fn(() => ({
        onDisconnect: { addListener: vi.fn() },
        disconnect: vi.fn(),
      })),
    },
  },
}));

vi.mock("@theqrl/web3", () => ({
  Web3BaseWalletAccount: class {},
}));

const clearStore = (store: Record<string, any>) => {
  for (const k of Object.keys(store)) delete store[k];
};

import type { DecryptedKeyType } from "@/scripts/lockManager/lockManager";

const MOCK_KEYS: DecryptedKeyType[] = [
  {
    address: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000",
    seed: "0x010000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    mnemonicPhrases: "mocked mnemonic",
  },
];

describe("LockStore – readLockState timestamp check", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    clearStore(localStore);
    mockOnChangedListeners.length = 0;
  });

  function fireStorageChange(
    changes: Record<string, unknown>,
    areaName: string,
  ) {
    const listener = mockOnChangedListeners.at(-1);
    return listener?.(changes, areaName);
  }

  async function createLockStore() {
    // Mock initial IS_LOCKED response for the constructor's initialize()
    mockSendMessage.mockResolvedValueOnce({
      isLocked: false,
      hasPasswordSet: true,
    });

    const module = await import("./lockStore");
    const store = new module.default();

    // Wait for async constructor initialization
    await new Promise((r) => setTimeout(r, 300));

    return store;
  }

  // Runs first in this file, deliberately: registerActivityPing() adds
  // document-level event listeners that this test file has no way to
  // remove again (LockStore exposes no teardown), so every LockStore
  // created anywhere in this file keeps listening for the rest of the run.
  // Placed first, before any other describe block creates a store, so the
  // very first dispatched event here is answered by exactly one listener.
  // Every later dispatch in this block still only produces one call: any
  // still-listening store from an earlier test in this block already
  // consumed its one free ping and is now inside its own 30s throttle
  // window (real time, since these tests do not use fake timers), so it
  // stays silent. Stores created by the *other* describe blocks below
  // never dispatch a DOM event at all, so they never interfere either.
  describe("registerActivityPing", () => {
    // First in the file on purpose: a store on a wallet of an earlier build
    // never pings, so it cannot answer an event of the tests below either.
    it("sends no ping from the screen of a wallet stored by an earlier build", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Qab" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["Qab"] };
      const module = await import("./lockStore");
      const store = new module.default();
      await new Promise((r) => setTimeout(r, 300));
      expect(store.storageState).toBe("outdated");

      document.dispatchEvent(new Event("pointerdown"));
      document.dispatchEvent(new Event("keydown"));
      await Promise.resolve();

      expect(mockSendMessage).not.toHaveBeenCalled();
    });

    it("should send a USER_ACTIVITY ping on pointerdown", async () => {
      await createLockStore();
      mockSendMessage.mockClear();

      document.dispatchEvent(new Event("pointerdown"));
      await Promise.resolve();

      const activityCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
      );
      expect(activityCalls).toHaveLength(1);
    });

    it("should send no USER_ACTIVITY ping on scroll or focus, which also fire with nobody at the keyboard", async () => {
      const store = await createLockStore();

      for (const eventName of ["scroll", "focus"] as const) {
        (store as any).lastActivityPingAt = 0;
        mockSendMessage.mockClear();

        document.dispatchEvent(new Event(eventName));
        await Promise.resolve();

        const activityCalls = mockSendMessage.mock.calls.filter(
          (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
        );
        expect(activityCalls).toHaveLength(0);
      }
      // This store sent no ping, so its throttle is still open. Close it:
      // its listeners stay on the document for the tests that follow.
      (store as any).lastActivityPingAt = Date.now();
    });

    it("should send a USER_ACTIVITY ping on keydown and wheel", async () => {
      const store = await createLockStore();

      for (const eventName of ["keydown", "wheel"] as const) {
        // Bypass this store's own throttle deterministically: avoids
        // waiting out 30 real seconds per iteration.
        (store as any).lastActivityPingAt = 0;
        mockSendMessage.mockClear();

        document.dispatchEvent(new Event(eventName));
        await Promise.resolve();

        const activityCalls = mockSendMessage.mock.calls.filter(
          (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
        );
        expect(activityCalls).toHaveLength(1);
      }
    });

    it("should send a USER_ACTIVITY ping when the document becomes visible", async () => {
      const store = await createLockStore();
      (store as any).lastActivityPingAt = 0;
      mockSendMessage.mockClear();
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });

      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      // Back to the document's own value for the tests that follow.
      Reflect.deleteProperty(document, "visibilityState");

      const activityCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
      );
      expect(activityCalls).toHaveLength(1);
    });

    it("should throttle repeated pings to at most one per 30s", async () => {
      const store = await createLockStore();
      (store as any).lastActivityPingAt = 0;
      mockSendMessage.mockClear();

      document.dispatchEvent(new Event("pointerdown"));
      await Promise.resolve();
      document.dispatchEvent(new Event("keydown"));
      await Promise.resolve();
      document.dispatchEvent(new Event("keydown"));
      await Promise.resolve();

      let activityCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
      );
      expect(activityCalls).toHaveLength(1);

      // Simulate the 30s throttle window having elapsed.
      (store as any).lastActivityPingAt = Date.now() - 31_000;
      document.dispatchEvent(new Event("keydown"));
      await Promise.resolve();

      activityCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
      );
      expect(activityCalls).toHaveLength(2);
    });
  });

  describe("stored wallet's version at start", () => {
    it("reports a current store and reads the lock state", async () => {
      const store = await createLockStore();

      expect(store.storageState).toBe("current");
      expect(store.isLocked).toBe(false);
      expect(mockSendMessage).toHaveBeenCalledWith({
        name: "LOCK_MANAGER_IS_LOCKED",
      });
    });

    it("reports a wallet of an earlier build and asks the service worker nothing", async () => {
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Qab" }]);
      localStore["ACCOUNTS"] = { ALL_ACCOUNTS: ["Qab"] };

      const module = await import("./lockStore");
      const store = new module.default();
      await new Promise((r) => setTimeout(r, 300));

      expect(store.storageState).toBe("outdated");
      expect(store.isLoading).toBe(false);
      expect(store.isLocked).toBe(true);
      expect(mockSendMessage).not.toHaveBeenCalled();
    });

    it("carries on as current when the store cannot be read", async () => {
      const browser = (await import("webextension-polyfill")).default;
      vi.mocked(browser.storage.local.get).mockRejectedValueOnce(
        new Error("storage unavailable"),
      );

      const store = await createLockStore();

      expect(store.storageState).toBe("current");
      expect(store.isLocked).toBe(false);
    });
  });

  describe("readLockState with cachedKeys", () => {
    it("should clear cachedKeys when LOCKED timestamp > UNLOCKED timestamp (intentional lock)", async () => {
      const store = await createLockStore();

      // Simulate having cached keys (from a previous unlock)
      (store as any).cachedKeys = MOCK_KEYS;

      // Set timestamps: locked AFTER unlocked = intentional lock
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 1000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 2000;

      // SW reports locked
      mockSendMessage.mockResolvedValueOnce({
        isLocked: true,
        hasPasswordSet: true,
      });

      await store.readLockState();

      // cachedKeys should be cleared (not re-sent)
      expect((store as any).cachedKeys).toBeUndefined();
      expect(store.isLocked).toBe(true);

      // The keys should NOT have been offered to the service worker
      const setKeysCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "RESTORE_DECRYPTED_KEYS",
      );
      expect(setKeysCalls).toHaveLength(0);
    });

    it("should re-send cachedKeys when UNLOCKED timestamp > LOCKED timestamp (SW restart)", async () => {
      const store = await createLockStore();

      (store as any).cachedKeys = MOCK_KEYS;

      // Set timestamps: unlocked AFTER locked = SW restart
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 2000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 1000;

      // First call: IS_LOCKED returns locked
      // Second call: RESTORE_DECRYPTED_KEYS, the keys are taken
      // Third call: IS_LOCKED recheck returns unlocked
      mockSendMessage
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true })
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ isLocked: false, hasPasswordSet: true });

      await store.readLockState();

      // Keys should have been re-sent
      const setKeysCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "RESTORE_DECRYPTED_KEYS",
      );
      expect(setKeysCalls).toHaveLength(1);
      expect((setKeysCalls[0] as any)[0].data).toEqual(MOCK_KEYS);

      // Wallet should now be unlocked
      expect(store.isLocked).toBe(false);
    });

    it("should re-send cachedKeys when no timestamps exist (both are 0)", async () => {
      const store = await createLockStore();

      (store as any).cachedKeys = MOCK_KEYS;

      // No timestamps in storage — both default to 0
      // lockedTs (0) is NOT > unlockedTs (0), so keys should be re-sent

      mockSendMessage
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true })
        .mockResolvedValueOnce({ success: true })
        .mockResolvedValueOnce({ isLocked: false, hasPasswordSet: true });

      await store.readLockState();

      const setKeysCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "RESTORE_DECRYPTED_KEYS",
      );
      expect(setKeysCalls).toHaveLength(1);
    });

    it("should not re-send keys when there are no cachedKeys", async () => {
      const store = await createLockStore();

      (store as any).cachedKeys = undefined;

      mockSendMessage.mockResolvedValueOnce({
        isLocked: true,
        hasPasswordSet: true,
      });

      await store.readLockState();

      const setKeysCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "RESTORE_DECRYPTED_KEYS",
      );
      expect(setKeysCalls).toHaveLength(0);
      expect(store.isLocked).toBe(true);
    });

    it("should drop cachedKeys when the service worker refuses them (it locked the wallet itself)", async () => {
      const store = await createLockStore();

      (store as any).cachedKeys = MOCK_KEYS;

      // The timestamps read as a restart here: the LOCKED one is not
      // written yet, or could not be written.
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 2000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 1000;

      // IS_LOCKED returns locked, RESTORE_DECRYPTED_KEYS is refused
      mockSendMessage
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true })
        .mockResolvedValueOnce({ success: false });

      await store.readLockState();

      expect(store.isLocked).toBe(true);
      expect((store as any).cachedKeys).toBeUndefined();

      // Nothing is offered a second time.
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({
        isLocked: true,
        hasPasswordSet: true,
      });
      await store.readLockState();
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it("should accept locked state when re-send fails", async () => {
      const store = await createLockStore();

      (store as any).cachedKeys = MOCK_KEYS;

      // Timestamps indicate SW restart
      localStore["LOCK_MANAGER_UNLOCKED_TIMESTAMP"] = 2000;
      localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"] = 1000;

      // IS_LOCKED returns locked, RESTORE_DECRYPTED_KEYS fails
      mockSendMessage
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true })
        .mockRejectedValueOnce(new Error("SW not reachable"));

      await store.readLockState();

      expect(store.isLocked).toBe(true);
    });
  });

  describe("initializeStorageListener (automated-traffic filter)", () => {
    it("should ignore a local-storage change limited to the price cache", async () => {
      await createLockStore();
      mockSendMessage.mockClear();

      await fireStorageChange({ PRICE_CACHE: { newValue: {} } }, "local");

      const isLockedCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_IS_LOCKED",
      );
      expect(isLockedCalls).toHaveLength(0);
    });

    it("should ignore a session-storage change limited to the keep-alive key", async () => {
      await createLockStore();
      mockSendMessage.mockClear();

      await fireStorageChange({ keepAlive: { newValue: 123 } }, "session");

      const isLockedCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_IS_LOCKED",
      );
      expect(isLockedCalls).toHaveLength(0);
    });

    it("should still react to a local-storage change outside the automated set", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({
        isLocked: false,
        hasPasswordSet: true,
      });

      await fireStorageChange(
        { LOCK_MANAGER_LOCKED_TIMESTAMP: { newValue: 123 } },
        "local",
      );

      expect(store.readLockState).toBeDefined();
      const isLockedCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_IS_LOCKED",
      );
      expect(isLockedCalls).toHaveLength(1);
    });

    it("should still react to a session-storage change outside the automated set (the decrypted-keys backup)", async () => {
      await createLockStore();
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({
        isLocked: false,
        hasPasswordSet: true,
      });

      await fireStorageChange(
        { _LM_CACHED_KEYS: { newValue: MOCK_KEYS } },
        "session",
      );

      const isLockedCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_IS_LOCKED",
      );
      expect(isLockedCalls).toHaveLength(1);
    });

    it("should react when a mixed change includes a non-automated key", async () => {
      await createLockStore();
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({
        isLocked: false,
        hasPasswordSet: true,
      });

      await fireStorageChange(
        { keepAlive: { newValue: 1 }, LOCK_MANAGER_LOCKED_TIMESTAMP: { newValue: 2 } },
        "session",
      );

      const isLockedCalls = mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_IS_LOCKED",
      );
      expect(isLockedCalls).toHaveLength(1);
    });
  });

  // CIPH-QRLWEXT-24
  describe("the wallet password", () => {
    it("cannot be asked for", async () => {
      const store = await createLockStore();

      expect("getWalletPassword" in store).toBe(false);
    });
  });

  describe("getAccountSeedWithPassword", () => {
    const ADDRESS = MOCK_KEYS[0].address;
    const verifyCalls = () =>
      mockSendMessage.mock.calls
        .map((call: any) => call[0])
        .filter(
          (message: any) =>
            message?.name === "LOCK_MANAGER_VERIFY_PASSWORD_AND_GET_SEED",
        );

    it("has the service worker check the typed password and returns the seed it releases", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({ verified: true, seed: "0xseed" });

      await expect(
        store.getAccountSeedWithPassword(ADDRESS, "typed password"),
      ).resolves.toBe("0xseed");

      expect(verifyCalls()).toEqual([
        {
          name: "LOCK_MANAGER_VERIFY_PASSWORD_AND_GET_SEED",
          data: { address: ADDRESS, password: "typed password" },
        },
      ]);
    });

    it("returns no seed for a wrong password, also when this window holds the account's key", async () => {
      const store = await createLockStore();
      (store as any).cachedKeys = MOCK_KEYS;
      mockSendMessage.mockClear();
      mockSendMessage.mockResolvedValueOnce({ verified: false });

      await expect(
        store.getAccountSeedWithPassword(ADDRESS, "wrong"),
      ).resolves.toBe("");
      // One request: the check. The keys are not asked for instead.
      expect(
        mockSendMessage.mock.calls.map((call: any) => call[0]?.name),
      ).toEqual(["LOCK_MANAGER_VERIFY_PASSWORD_AND_GET_SEED"]);
    });

    it("returns no seed for an empty password without asking", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();

      await expect(store.getAccountSeedWithPassword(ADDRESS, "")).resolves.toBe(
        "",
      );
      expect(verifyCalls()).toHaveLength(0);
    });

    it("returns no seed for an answer that claims success and carries none", async () => {
      const store = await createLockStore();
      mockSendMessage.mockResolvedValueOnce({ verified: true });

      await expect(
        store.getAccountSeedWithPassword(ADDRESS, "typed password"),
      ).resolves.toBe("");
    });

    it.each([
      ["nothing (a worker of an earlier build)", undefined],
      ["an empty object", {}],
      ["a bare seed", "0xseed"],
    ])("throws when the answer is %s", async (_what, answer) => {
      const store = await createLockStore();
      mockSendMessage.mockResolvedValueOnce(answer as any);

      await expect(
        store.getAccountSeedWithPassword(ADDRESS, "typed password"),
      ).rejects.toThrow("The wallet password could not be checked");
    });

    it("passes on the service worker's refusal of a locked wallet", async () => {
      const store = await createLockStore();
      mockSendMessage.mockRejectedValueOnce(
        new Error("QRL Web3 Wallet is locked"),
      );

      await expect(
        store.getAccountSeedWithPassword(ADDRESS, "typed password"),
      ).rejects.toThrow("QRL Web3 Wallet is locked");
    });
  });

  describe("changePassword", () => {
    // The window's Web Worker, answered by the test when the change is done.
    class WorkerDouble {
      static last: WorkerDouble | undefined;
      onmessage: ((event: { data: unknown }) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        WorkerDouble.last = this;
      }
      postMessage() {}
      terminate() {}
    }
    const activityPings = () =>
      mockSendMessage.mock.calls.filter(
        (call: any) => call[0]?.name === "LOCK_MANAGER_USER_ACTIVITY",
      ).length;

    it("should tell the service worker that the wallet is at work until the change is done", async () => {
      const store = await createLockStore();
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Q01" }]);
      vi.stubGlobal("Worker", WorkerDouble);
      vi.useFakeTimers();
      try {
        mockSendMessage.mockClear();
        mockSendMessage.mockImplementation(((message: any) =>
          Promise.resolve(
            message?.name === "LOCK_MANAGER_REPLACE_KEYSTORES"
              ? { replaced: true }
              : {},
          )) as any);

        const changing = store.changePassword("old", "new");
        await vi.advanceTimersByTimeAsync(0);
        // One at the start, whatever the last ping of the window was.
        expect(activityPings()).toBe(1);

        // Three derivations per account take far longer than the shortest
        // auto-lock setting of one minute.
        await vi.advanceTimersByTimeAsync(95_000);
        expect(activityPings()).toBe(4);

        WorkerDouble.last?.onmessage?.({
          data: { success: true, newKeystores: [{ address: "Q01" }], newKeys: MOCK_KEYS },
        });
        await vi.advanceTimersByTimeAsync(0);
        expect(await changing).toBe(true);

        // Done: the result goes to the service worker, and the pings stop.
        expect(
          mockSendMessage.mock.calls.map((call: any) => call[0]?.name),
        ).toContain("SET_DECRYPTED_KEYS");
        const afterTheChange = activityPings();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(activityPings()).toBe(afterTheChange);
      } finally {
        mockSendMessage.mockImplementation(() => Promise.resolve({} as any));
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });

    it("should replace only the keystores it read, and keep the old password when the service worker refuses", async () => {
      const store = await createLockStore();
      const read = [{ address: "Q01" }];
      localStore["KEYSTORES"] = JSON.stringify(read);
      WorkerDouble.last = undefined;
      vi.stubGlobal("Worker", WorkerDouble);
      try {
        mockSendMessage.mockClear();
        // Another window stored an account while the keys were derived.
        mockSendMessage.mockImplementation(((message: any) =>
          Promise.resolve(
            message?.name === "LOCK_MANAGER_REPLACE_KEYSTORES"
              ? { replaced: false }
              : {},
          )) as any);

        const changing = store.changePassword("old", "new");
        await vi.waitFor(() => { expect(WorkerDouble.last).toBeDefined(); });
        (WorkerDouble.last as WorkerDouble | undefined)?.onmessage?.({
          data: { success: true, newKeystores: [{ address: "Q01", v: 2 }], newKeys: MOCK_KEYS },
        });

        const { PASSWORD_CHANGE_INTERRUPTED } = await import("./lockStore");
        await expect(changing).rejects.toThrow(PASSWORD_CHANGE_INTERRUPTED);
        const replace = mockSendMessage.mock.calls.find(
          (call: any) => call[0]?.name === "LOCK_MANAGER_REPLACE_KEYSTORES",
        ) as any;
        expect(replace[0].data.expected).toEqual(read);
        expect(
          mockSendMessage.mock.calls.map((call: any) => call[0]?.name),
        ).not.toContain("SET_DECRYPTED_KEYS");
      } finally {
        mockSendMessage.mockImplementation(() => Promise.resolve({} as any));
        WorkerDouble.last = undefined;
        vi.unstubAllGlobals();
      }
    });

    it("should stop telling it when the change fails", async () => {
      const store = await createLockStore();
      localStore["KEYSTORES"] = JSON.stringify([{ address: "Q01" }]);
      vi.stubGlobal("Worker", WorkerDouble);
      vi.useFakeTimers();
      try {
        mockSendMessage.mockClear();

        const changing = store.changePassword("wrong", "new");
        await vi.advanceTimersByTimeAsync(0);
        WorkerDouble.last?.onerror?.();
        expect(await changing).toBe(false);

        const afterTheChange = activityPings();
        await vi.advanceTimersByTimeAsync(120_000);
        expect(activityPings()).toBe(afterTheChange);
        expect(
          mockSendMessage.mock.calls.map((call: any) => call[0]?.name),
        ).not.toContain("SET_DECRYPTED_KEYS");
      } finally {
        vi.useRealTimers();
        vi.unstubAllGlobals();
      }
    });
  });

  describe("lock", () => {
    it("should lock through the service worker and write no timestamp itself", async () => {
      const store = await createLockStore();
      (store as any).cachedKeys = MOCK_KEYS;
      mockSendMessage.mockClear();
      mockSendMessage
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true });

      await store.lock();

      expect(mockSendMessage.mock.calls.map((call: any) => call[0]?.name)).toEqual(
        ["LOCK_MANAGER_LOCK", "LOCK_MANAGER_IS_LOCKED"],
      );
      // The service worker writes the LOCKED timestamp as a step of its lock.
      expect(localStore["LOCK_MANAGER_LOCKED_TIMESTAMP"]).toBeUndefined();
      expect(store.isLocked).toBe(true);
      expect((store as any).cachedKeys).toBeUndefined();
    });

    it("should show the wallet locked when the service worker reports a failed cleanup step", async () => {
      const store = await createLockStore();
      expect(store.isLocked).toBe(false);
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const report = new Error(
        "The wallet is locked, but a cleanup step failed: the LOCKED timestamp",
      );
      mockSendMessage.mockClear();
      // The report says the lock was carried out, so it is not sent again:
      // another lock could end a session unlocked meanwhile in another
      // window.
      mockSendMessage
        .mockRejectedValueOnce(report)
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true });

      // The report does not reach the click handler as a rejection.
      await expect(store.lock()).resolves.toBeUndefined();

      expect(mockSendMessage.mock.calls.map((call: any) => call[0]?.name)).toEqual(
        ["LOCK_MANAGER_LOCK", "LOCK_MANAGER_IS_LOCKED"],
      );
      expect(store.isLocked).toBe(true);
      expect(logged).toHaveBeenCalledWith(
        "QrlWeb3Wallet: lock",
        expect.objectContaining({
          message: expect.stringContaining("a cleanup step failed"),
        }),
      );
      logged.mockRestore();
    }, 10000);

    it("should lock on a later try when the first request does not arrive", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();
      mockSendMessage
        .mockRejectedValueOnce(new Error("Receiving end does not exist."))
        .mockResolvedValueOnce(undefined)
        .mockResolvedValueOnce({ isLocked: true, hasPasswordSet: true });

      await store.lock();

      expect(
        mockSendMessage.mock.calls.map((call: any) => call[0]?.name),
      ).toEqual([
        "LOCK_MANAGER_LOCK",
        "LOCK_MANAGER_LOCK",
        "LOCK_MANAGER_IS_LOCKED",
      ]);
      expect(store.isLocked).toBe(true);
    }, 10000);

    it("should say so when the lock request never arrives", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();
      const unreachable = new Error("Receiving end does not exist.");
      mockSendMessage
        .mockRejectedValueOnce(unreachable)
        .mockRejectedValueOnce(unreachable)
        .mockRejectedValueOnce(unreachable);

      await expect(store.lock()).rejects.toThrow("Receiving end does not exist.");
    }, 10000);
  });

  describe("encryptAccount", () => {
    const encryptCalls = () =>
      mockSendMessage.mock.calls
        .map((call: any) => call[0])
        .filter((message: any) => message?.name === "ENCRYPT_ACCOUNT");

    it("should refuse an empty password without sending a message", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();

      await expect(
        store.encryptAccount(
          { seed: "" } as any,
          "",
        ),
      ).rejects.toThrow("Refusing to encrypt an account without a password");

      expect(encryptCalls()).toHaveLength(0);
    });

    it("sends a further account without any password (CIPH-QRLWEXT-24)", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();

      await store.encryptAccount({ seed: "0xseed" } as any);

      expect(encryptCalls()).toEqual([
        { name: "ENCRYPT_ACCOUNT", data: { seed: "0xseed" } },
      ]);
      // And asks for nothing first.
      expect(mockSendMessage).toHaveBeenCalledTimes(1);
    });

    it("sends the onboarding's password with the first account", async () => {
      const store = await createLockStore();
      mockSendMessage.mockClear();

      await store.encryptAccount({ seed: "0xseed" } as any, "new password");

      expect(encryptCalls()).toEqual([
        {
          name: "ENCRYPT_ACCOUNT",
          data: { seed: "0xseed", password: "new password" },
        },
      ]);
    });

    it.each([
      "QRL Web3 Wallet is locked",
      "QRL Web3 Wallet password is unavailable",
    ])("reports '%s' as an expired session", async (message) => {
      const store = await createLockStore();
      mockSendMessage.mockRejectedValueOnce(new Error(message));

      await expect(
        store.encryptAccount({ seed: "0xseed" } as any),
      ).rejects.toMatchObject({ name: "WalletSessionExpiredError" });
    });

    it("passes on any other refusal as it is", async () => {
      const store = await createLockStore();
      mockSendMessage.mockRejectedValueOnce(
        new Error("Refusing to store an account under a password that is not the wallet's"),
      );

      await expect(
        store.encryptAccount({ seed: "0xseed" } as any, "another"),
      ).rejects.toThrow("Refusing to store an account under a password");
    });
  });
});

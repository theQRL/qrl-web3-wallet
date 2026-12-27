import { describe, expect, it, vi, beforeEach } from "vitest";
import { LEDGER_ERROR_MESSAGES } from "@/constants/ledger";
import type { LedgerAccount, LedgerDeviceInfo } from "@/services/ledger/ledgerTypes";

describe("LedgerStore", () => {
  // Mock functions - using 'any' to avoid complex generic typing issues with Jest mocks
  // Transport mocks
  const mockConnect = vi.fn<any>();  // Used for both transport and service connect
  const mockDisconnect = vi.fn<any>();
  const mockIsConnected = vi.fn<any>();
  const mockOnDisconnect = vi.fn<any>();

  // Service mocks
  const mockGetAccounts = vi.fn<any>();
  const mockGetAddress = vi.fn<any>();
  const mockGetPublicKey = vi.fn<any>();
  const mockVerifyAddress = vi.fn<any>();
  const mockSignTransaction = vi.fn<any>();

  const mockServiceIsConnected = vi.fn<any>();
  // The key-to-address check. The fixtures are not real ML-DSA-87 keys: a
  // key belongs to an address here when it is `pk:<address in lower case>`.
  const pk = (address: string) => `pk:${address.toLowerCase()}`;
  const mockPublicKeyMatchesAddress = vi.fn<any>();
  const mockCommonCustom = vi.fn<any>();
  const mockGetActiveBlockChain = vi.fn<any>();

  // Storage mocks. The Ledger account list is held here as storage holds
  // it: what the store writes is what the next read returns.
  let storedLedgerAccounts: LedgerAccount[] = [];
  const mockGetLedgerAccounts = vi.fn<any>();
  const mockSetLedgerAccounts = vi.fn<any>();
  const mockUpdateLedgerAccounts = vi.fn<any>();
  const mockAddLedgerAccountToAllAccounts = vi.fn<any>();
  const mockRemoveLedgerAccountFromAllAccounts = vi.fn<any>();
  const mockRemoveAccountFromAllGrants = vi.fn<any>();

  // FeeMarketEIP1559Transaction mocks
  const mockSerialize = vi.fn<any>();
  const mockRaw = vi.fn<any>();
  const mockGetMessageToSign = vi.fn<any>();
  const mockFromTxData = vi.fn<any>();
  const mockFromValuesArray = vi.fn<any>();
  // Recovery agrees with whatever `from` the test signs for; the guard's
  // rejection path is covered in signedTransactionGuard.test.ts.
  const mockRecoverTransaction = vi.fn<any>();

  // Store instance will be dynamically imported
  let LedgerStore: typeof import("./ledgerStore").default;
  let store: InstanceType<typeof LedgerStore>;

  const mockDeviceInfo: LedgerDeviceInfo = {
    model: "Ledger Nano S",
    version: "1.0.0",
    connected: true,
  };

  const mockAccounts: LedgerAccount[] = [
    {
      address: "Q00000000000000000000000000000000000000000000000000000000123456789012345678901234567890123456789000000000000000000000000000000000",
      derivationPath: "m/44'/238'/0'/0/0",
      publicKey: "pk:q00000000000000000000000000000000000000000000000000000000123456789012345678901234567890123456789000000000000000000000000000000000",
      index: 0,
    },
    {
      address: "Q00000000000000000000000000000000000000000000000000000000098765432109876543210987654321098765432100000000000000000000000000000000",
      derivationPath: "m/44'/238'/0'/0/1",
      publicKey: "pk:q00000000000000000000000000000000000000000000000000000000098765432109876543210987654321098765432100000000000000000000000000000000",
      index: 1,
    },
  ];

  beforeEach(async () => {
    // Reset all mocks
    vi.clearAllMocks();
    vi.resetModules();

    // Default mock implementations
    storedLedgerAccounts = [];
    mockGetLedgerAccounts.mockImplementation(async () =>
      storedLedgerAccounts.map((account) => ({ ...account })),
    );
    mockSetLedgerAccounts.mockImplementation(
      async (...args: any[]) => {
        const accounts: LedgerAccount[] = args[0];
        storedLedgerAccounts = accounts.map((account) => ({ ...account }));
      },
    );
    // The locked read-and-write of StorageUtil: it reads what is stored
    // itself, and writes through the mock above.
    mockUpdateLedgerAccounts.mockImplementation(async (...args: any[]) => {
      const update: (accounts: LedgerAccount[]) => LedgerAccount[] = args[0];
      await mockSetLedgerAccounts(
        update(storedLedgerAccounts.map((account) => ({ ...account }))),
      );
    });
    mockGetActiveBlockChain.mockResolvedValue({ chainId: "0x7e7e" });
    mockServiceIsConnected.mockReturnValue(true);
    mockPublicKeyMatchesAddress.mockImplementation(
      (publicKey: unknown, address: unknown) =>
        typeof address === "string" && publicKey === pk(address),
    );
    mockCommonCustom.mockImplementation((...args: any[]) => ({
      custom: true,
      chainId: (): bigint => args[0].chainId,
    }));
    mockAddLedgerAccountToAllAccounts.mockResolvedValue(undefined);
    mockRemoveLedgerAccountFromAllAccounts.mockResolvedValue(undefined);
    mockIsConnected.mockReturnValue(false);

    // Set up mocks using doMock (not hoisted)
    vi.doMock("@/services/ledger/ledgerTransport", () => ({
      ledgerTransport: {
        connect: mockConnect,
        disconnect: mockDisconnect,
        isConnected: mockIsConnected,
        onDisconnect: mockOnDisconnect,
      },
    }));

    vi.doMock("@/services/ledger/ledgerService", () => ({
      ledgerService: {
        connect: mockConnect,  // ledgerService.connect() returns LedgerDeviceInfo
        isConnected: mockServiceIsConnected,
        getAccounts: mockGetAccounts,
        getAddress: mockGetAddress,
        getPublicKey: mockGetPublicKey,
        verifyAddress: mockVerifyAddress,
        signTransaction: mockSignTransaction,
      },
    }));

    // Mock @theqrl/web3 for FeeMarketEIP1559Transaction
    mockSerialize.mockReturnValue(new Uint8Array([0x02, 0xab, 0xcd]));
    mockRaw.mockReturnValue([
      new Uint8Array([1]), // chainId
      new Uint8Array([0]), // nonce
      new Uint8Array([1]), // maxPriorityFeePerGas
      new Uint8Array([2]), // maxFeePerGas
      new Uint8Array([0x52, 0x08]), // gasLimit
      new Uint8Array([0xaa]), // to
      new Uint8Array([0x01]), // value
      new Uint8Array([]),   // data
      [],                   // accessList
      new Uint8Array([]),   // descriptor (empty for unsigned)
      new Uint8Array([]),   // extraParams (empty for unsigned)
      new Uint8Array([]),   // signature (empty for unsigned)
      new Uint8Array([]),   // publicKey (empty for unsigned)
    ]);
    mockGetMessageToSign.mockReturnValue(new Uint8Array([0x02, 0xf8, 0x50]));
    mockFromTxData.mockReturnValue({
      getMessageToSign: mockGetMessageToSign,
      raw: mockRaw,
      serialize: mockSerialize,
    });
    mockFromValuesArray.mockReturnValue({
      serialize: mockSerialize,
    });

    vi.doMock("@/services/ledger/ledgerPublicKey", () => ({
      publicKeyMatchesAddress: mockPublicKeyMatchesAddress,
    }));

    vi.doMock("@theqrl/web3-qrl-accounts", () => ({
      Common: { custom: mockCommonCustom },
      FeeMarketEIP1559Transaction: {
        fromTxData: mockFromTxData,
        fromValuesArray: mockFromValuesArray,
      },
      // Used by the shared sender-consistency guard the Ledger path now applies
      // (CIPH-QRLW326-26). These tests cover serialisation, not signature
      // recovery, so recovery is stubbed to agree; the guard's rejection path has
      // its own tests in signedTransactionGuard.test.ts.
      recoverTransaction: mockRecoverTransaction,
    }));

    vi.doMock("@/utilities/grantUtil", () => ({
      __esModule: true,
      default: {
        removeAccountFromAllGrants: mockRemoveAccountFromAllGrants,
      },
    }));

    vi.doMock("@/utilities/storageUtil", () => ({
      __esModule: true,
      default: {
        getActiveBlockChain: mockGetActiveBlockChain,
        getLedgerAccounts: mockGetLedgerAccounts,
        setLedgerAccounts: mockSetLedgerAccounts,
        updateLedgerAccounts: mockUpdateLedgerAccounts,
        addLedgerAccountToAllAccounts: mockAddLedgerAccountToAllAccounts,
        removeLedgerAccountFromAllAccounts: mockRemoveLedgerAccountFromAllAccounts,
      },
    }));

    // Dynamically import the store after mocks are set up
    const module = await import("./ledgerStore");
    LedgerStore = module.default;
    store = new LedgerStore();
  });

  describe("initial state", () => {
    it("should have disconnected connection state", () => {
      expect(store.connectionState).toBe("disconnected");
    });

    it("should have no device info", () => {
      expect(store.deviceInfo).toBeNull();
    });

    it("should have empty connection error", () => {
      expect(store.connectionError).toBe("");
    });

    it("should have empty accounts array", () => {
      expect(store.accounts).toEqual([]);
    });

    it("should have idle signing state", () => {
      expect(store.signingState).toBe("idle");
    });

    it("should not be loading accounts", () => {
      expect(store.isLoadingAccounts).toBe(false);
    });
  });

  describe("computed properties", () => {
    it("isConnected should return false when disconnected", () => {
      store.connectionState = "disconnected";
      expect(store.isConnected).toBe(false);
    });

    it("isConnected should return true when connected", () => {
      store.connectionState = "connected";
      expect(store.isConnected).toBe(true);
    });

    it("isConnecting should return true when connecting", () => {
      store.connectionState = "connecting";
      expect(store.isConnecting).toBe(true);
    });

    it("hasError should return true when in error state with message", () => {
      store.connectionState = "error";
      store.connectionError = "Test error";
      expect(store.hasError).toBe(true);
    });

    it("hasError should return false when error state but no message", () => {
      store.connectionState = "error";
      store.connectionError = "";
      expect(store.hasError).toBe(false);
    });

    it("hasAccounts should return true when accounts exist", () => {
      store.accounts = mockAccounts;
      expect(store.hasAccounts).toBe(true);
    });

    it("hasAccounts should return false when no accounts", () => {
      store.accounts = [];
      expect(store.hasAccounts).toBe(false);
    });

    it("isSigning should return true when signing", () => {
      store.signingState = "signing";
      expect(store.isSigning).toBe(true);
    });

    it("isSigning should return true when awaiting confirmation", () => {
      store.signingState = "awaiting_confirmation";
      expect(store.isSigning).toBe(true);
    });

    it("isSigning should return false when idle", () => {
      store.signingState = "idle";
      expect(store.isSigning).toBe(false);
    });

    it("isAwaitingConfirmation should return true when awaiting", () => {
      store.signingState = "awaiting_confirmation";
      expect(store.isAwaitingConfirmation).toBe(true);
    });
  });

  describe("connect", () => {
    it("should connect successfully", async () => {
      mockConnect.mockResolvedValue(undefined);
      mockConnect.mockResolvedValue(mockDeviceInfo);

      await store.connect();

      expect(mockConnect).toHaveBeenCalled();
      expect(mockConnect).toHaveBeenCalled();
      expect(store.connectionState).toBe("connected");
      expect(store.deviceInfo).toEqual(mockDeviceInfo);
      expect(store.connectionError).toBe("");
    });

    it("should set connecting state during connection", async () => {
      let resolveConnect: () => void;
      mockConnect.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveConnect = resolve;
        })
      );
      mockConnect.mockResolvedValue(mockDeviceInfo);

      const connectPromise = store.connect();
      expect(store.connectionState).toBe("connecting");

      resolveConnect!();
      await connectPromise;
    });

    it("should handle connection error", async () => {
      const errorMessage = "Connection failed";
      mockConnect.mockRejectedValue(new Error(errorMessage));

      await store.connect();

      expect(store.connectionState).toBe("error");
      expect(store.connectionError).toBe(errorMessage);
      expect(store.deviceInfo).toBeNull();
    });

    it("should not connect twice if already connecting", async () => {
      let resolveConnect: () => void;
      mockConnect.mockReturnValue(
        new Promise<void>((resolve) => {
          resolveConnect = resolve;
        })
      );
      mockConnect.mockResolvedValue(mockDeviceInfo);

      const promise1 = store.connect();
      const promise2 = store.connect();

      resolveConnect!();
      await Promise.all([promise1, promise2]);

      expect(mockConnect).toHaveBeenCalledTimes(1);
    });
  });

  describe("disconnect", () => {
    it("should disconnect successfully", async () => {
      mockDisconnect.mockResolvedValue(undefined);

      // First connect
      store.connectionState = "connected";
      store.deviceInfo = mockDeviceInfo;

      await store.disconnect();

      expect(mockDisconnect).toHaveBeenCalled();
      expect(store.connectionState).toBe("disconnected");
      expect(store.deviceInfo).toBeNull();
      expect(store.connectionError).toBe("");
    });

    it("should clear state even if disconnect throws", async () => {
      mockDisconnect.mockRejectedValue(new Error("Disconnect error"));

      store.connectionState = "connected";

      await store.disconnect();

      expect(store.connectionState).toBe("disconnected");
    });
  });

  describe("handleDeviceDisconnect", () => {
    it("should reset state when device disconnects", () => {
      // onDisconnect is called once per store construction in beforeEach,
      // but clearAllMocks resets call history. The last call is from current store.
      const lastCallIdx = mockOnDisconnect.mock.calls.length - 1;
      const disconnectCallback = mockOnDisconnect.mock.calls[lastCallIdx][0] as () => void;

      store.connectionState = "connected";
      store.deviceInfo = mockDeviceInfo;

      disconnectCallback();

      expect(store.connectionState).toBe("disconnected");
      expect(store.deviceInfo).toBeNull();
    });

    it("should set signing error if disconnected during signing", () => {
      const lastCallIdx = mockOnDisconnect.mock.calls.length - 1;
      const disconnectCallback = mockOnDisconnect.mock.calls[lastCallIdx][0] as () => void;

      store.connectionState = "connected";
      store.signingState = "signing";

      disconnectCallback();

      expect(store.connectionState).toBe("disconnected");
      expect(store.signingState).toBe("error");
      expect(store.signResult?.success).toBe(false);
    });
  });

  describe("clearError", () => {
    it("should clear connection error", () => {
      store.connectionState = "error";
      store.connectionError = "Some error";

      store.clearError();

      expect(store.connectionError).toBe("");
      expect(store.connectionState).toBe("disconnected");
    });

    it("should not change state if not in error state", () => {
      store.connectionState = "connected";
      store.connectionError = "";

      store.clearError();

      expect(store.connectionState).toBe("connected");
    });
  });


  // The imported accounts and the import wizard's page are two lists.
  // CIPH-QRLWEXT-21.
  const UNKNOWN_ADDRESS = `Q${"0".repeat(128)}`;
  const addressOf = (index: number) =>
    `Q${"0".repeat(56)}${index.toString(16).padStart(40, "a")}${"0".repeat(32)}`;
  const pageOf = (start: number): LedgerAccount[] =>
    Array.from({ length: 5 }, (_, offset) => ({
      address: addressOf(start + offset),
      derivationPath: `m/44'/238'/0'/0/${String(start + offset)}`,
      publicKey: "",
      index: start + offset,
    }));
  // The device as the service presents it: every path answers with the
  // address and key of `deviceAccounts`.
  const answerFromDevice = (deviceAccounts: LedgerAccount[]) => {
    mockGetPublicKey.mockImplementation(async (...args: any[]) => {
      const derivationPath: string = args[0];
      const account = deviceAccounts.find(
        (a) => a.derivationPath === derivationPath,
      );
      if (!account) throw new Error("no such path on the device");
      return {
        address: account.address,
        derivationPath,
        publicKey: pk(account.address),
      };
    });
  };
  const reloaded = async () => {
    await store.reloadAccounts();
  };

  describe("reloadAccounts", () => {
    it("should load accounts from storage on initialization", async () => {
      storedLedgerAccounts = [...mockAccounts];
      store = new LedgerStore();
      await vi.waitFor(() => {
        expect(store.accounts).toEqual(mockAccounts);
      });
    });

    it("should restore nextAccountIndex from stored accounts", async () => {
      storedLedgerAccounts = [{ ...mockAccounts[0], index: 6 }];
      await reloaded();
      store.connectionState = "connected";
      mockVerifyAddress.mockResolvedValue(addressOf(7));
      answerFromDevice([{ ...pageOf(7)[0] }]);

      const added = await store.addAccount();

      expect(added.index).toBe(7);
      expect(added.derivationPath).toBe("m/44'/238'/0'/0/7");
    });

    it("should handle storage error gracefully", async () => {
      mockGetLedgerAccounts.mockRejectedValue(new Error("storage failed"));
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        await expect(store.reloadAccounts()).resolves.toBeUndefined();
        expect(store.accounts).toEqual([]);
      } finally {
        error.mockRestore();
      }
    });

    it("has no loadAccounts that would store a page of device addresses", () => {
      expect("loadAccounts" in store).toBe(false);
    });
  });

  describe("fetchPageAccounts", () => {
    beforeEach(async () => {
      storedLedgerAccounts = [...mockAccounts];
      await reloaded();
      store.connectionState = "connected";
    });

    it("should put the page into pageAccounts and leave the imported accounts alone", async () => {
      mockGetAccounts.mockResolvedValue(pageOf(10));

      await store.fetchPageAccounts(5, 10);

      expect(mockGetAccounts).toHaveBeenCalledWith(10, 5);
      expect(store.pageAccounts).toEqual(pageOf(10));
      expect(store.accounts).toEqual(mockAccounts);
      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
      // An address on the page is not a Ledger account of this wallet, and
      // an imported one that is not on the page still is.
      expect(store.isLedgerAccount(addressOf(10))).toBe(false);
      expect(store.isLedgerAccount(mockAccounts[0].address)).toBe(true);
    });

    it("should throw if not connected", async () => {
      store.connectionState = "disconnected";

      await expect(store.fetchPageAccounts(5, 0)).rejects.toThrow(
        LEDGER_ERROR_MESSAGES.NOT_CONNECTED
      );
    });

    it("should set and clear loading state", async () => {
      let resolveGetAccounts: (accounts: LedgerAccount[]) => void = () =>
        undefined;
      mockGetAccounts.mockReturnValue(
        new Promise((resolve) => {
          resolveGetAccounts = resolve;
        })
      );

      const fetching = store.fetchPageAccounts(5, 0);
      expect(store.isLoadingAccounts).toBe(true);

      resolveGetAccounts(pageOf(0));
      await fetching;

      expect(store.isLoadingAccounts).toBe(false);
    });

    it("should clear loading state on error", async () => {
      mockGetAccounts.mockRejectedValue(new Error("Device error"));

      await expect(store.fetchPageAccounts(5, 0)).rejects.toThrow("Device error");
      expect(store.isLoadingAccounts).toBe(false);
    });

    it("should follow a connection the service dropped while the page was fetched", async () => {
      mockGetAccounts.mockRejectedValue(new Error("Device error"));
      mockServiceIsConnected.mockReturnValue(false);

      await expect(store.fetchPageAccounts(5, 0)).rejects.toThrow("Device error");
      expect(store.connectionState).toBe("disconnected");
      expect(store.deviceInfo).toBeNull();
    });

    it("clearPageAccounts empties the page only", async () => {
      mockGetAccounts.mockResolvedValue(pageOf(0));
      await store.fetchPageAccounts(5, 0);

      store.clearPageAccounts();

      expect(store.pageAccounts).toEqual([]);
      expect(store.accounts).toEqual(mockAccounts);
    });
  });

  describe("importAccounts", () => {
    beforeEach(() => {
      store.connectionState = "connected";
    });

    it("stores the selected accounts with a verified public key and reloads the store", async () => {
      const [first, , third] = pageOf(0);
      answerFromDevice(pageOf(0));

      const imported = await store.importAccounts([first, third]);

      const expected = [first, third].map((account) => ({
        ...account,
        publicKey: pk(account.address),
      }));
      expect(imported).toEqual(expected);
      expect(storedLedgerAccounts).toEqual(expected);
      expect(store.accounts).toEqual(expected);
      expect(mockAddLedgerAccountToAllAccounts.mock.calls).toEqual([
        [first.address],
        [third.address],
      ]);
      expect(store.isLoadingAccounts).toBe(false);
    });

    it("keeps the accounts that are stored already (the page is not the list)", async () => {
      // The audit's L-1: index 7 is imported; the wizard shows page 0 and
      // index 0 is imported from it.
      const seven = { ...pageOf(7)[0], publicKey: pk(addressOf(7)) };
      storedLedgerAccounts = [seven];
      await reloaded();
      mockGetAccounts.mockResolvedValue(pageOf(0));
      await store.fetchPageAccounts(5, 0);
      answerFromDevice(pageOf(0));

      await store.importAccounts([pageOf(0)[0]]);

      expect(storedLedgerAccounts.map((a) => a.index)).toEqual([7, 0]);
      expect(store.isLedgerAccount(addressOf(7))).toBe(true);
      expect(store.isLedgerAccount(addressOf(0))).toBe(true);
      // Never-selected rows of the page did not become accounts.
      expect(store.isLedgerAccount(addressOf(3))).toBe(false);
    });

    it("merges into what storage holds now, not into this store's older copy", async () => {
      // Another window imported index 9 after this store loaded.
      storedLedgerAccounts = [{ ...pageOf(9)[0], publicKey: pk(addressOf(9)) }];
      answerFromDevice(pageOf(0));

      await store.importAccounts([pageOf(0)[1]]);

      expect(storedLedgerAccounts.map((a) => a.index)).toEqual([9, 1]);
    });

    it("replaces the record of an address that is imported again", async () => {
      storedLedgerAccounts = [{ ...pageOf(0)[0], publicKey: "stale" }];
      answerFromDevice(pageOf(0));

      await store.importAccounts([pageOf(0)[0]]);

      expect(storedLedgerAccounts).toEqual([
        { ...pageOf(0)[0], publicKey: pk(addressOf(0)) },
      ]);
    });

    it("stores the canonical path of the index, whatever path the caller passes", async () => {
      answerFromDevice(pageOf(0));

      await store.importAccounts([
        { ...pageOf(0)[2], derivationPath: "m/44'/60'/0'/0/2" },
      ]);

      expect(mockGetPublicKey).toHaveBeenCalledWith("m/44'/238'/0'/0/2");
      expect(storedLedgerAccounts[0].derivationPath).toBe("m/44'/238'/0'/0/2");
    });

    it("imports nothing when the device reports another address for a path", async () => {
      // CIPH-QRLWEXT-23: the address listed is not the device's.
      answerFromDevice(pageOf(0));
      const forged = { ...pageOf(0)[1], address: addressOf(99) };

      await expect(
        store.importAccounts([pageOf(0)[0], forged])
      ).rejects.toThrow(LEDGER_ERROR_MESSAGES.WRONG_DEVICE);

      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
      expect(mockAddLedgerAccountToAllAccounts).not.toHaveBeenCalled();
      expect(store.accounts).toEqual([]);
      expect(store.isLoadingAccounts).toBe(false);
    });

    it("imports nothing when the public key does not derive the address", async () => {
      mockGetPublicKey.mockResolvedValue({
        address: addressOf(0),
        derivationPath: "m/44'/238'/0'/0/0",
        publicKey: pk(addressOf(5)),
      });

      await expect(store.importAccounts([pageOf(0)[0]])).rejects.toThrow(
        LEDGER_ERROR_MESSAGES.WRONG_DEVICE
      );

      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
      expect(mockAddLedgerAccountToAllAccounts).not.toHaveBeenCalled();
    });

    it("writes the Ledger record before the address joins the wallet's account list", async () => {
      answerFromDevice(pageOf(0));
      const order: string[] = [];
      mockSetLedgerAccounts.mockImplementation(async () => {
        order.push("ledger records");
      });
      mockAddLedgerAccountToAllAccounts.mockImplementation(async () => {
        order.push("account list");
      });

      await store.importAccounts([pageOf(0)[0]]);

      expect(order).toEqual(["ledger records", "account list"]);
    });

    it("connects first when no device is connected, and fails when that fails", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockRejectedValue(new Error("No device"));

      await expect(store.importAccounts([pageOf(0)[0]])).rejects.toThrow(
        "No device"
      );
      expect(mockGetPublicKey).not.toHaveBeenCalled();
    });

    it("changes the stored list in one locked read-and-write", async () => {
      answerFromDevice(pageOf(0));
      // Another window has stored an account this store has not read.
      storedLedgerAccounts = [{ ...pageOf(1)[0], publicKey: pk(addressOf(1)) }];

      await store.importAccounts([pageOf(0)[0]]);

      expect(mockUpdateLedgerAccounts).toHaveBeenCalledTimes(1);
      expect(storedLedgerAccounts.map((a) => a.index)).toEqual([1, 0]);
    });

    it("fails, and stops before the wallet's account list, when the stored records cannot be read back", async () => {
      answerFromDevice(pageOf(0));
      const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
      try {
        mockGetLedgerAccounts.mockRejectedValueOnce(new Error("storage failed"));

        await expect(store.importAccounts([pageOf(0)[0]])).rejects.toThrow(
          "storage failed"
        );

        // The record was written, but the store does not show it, and the
        // address has not joined the account list.
        expect(storedLedgerAccounts).toHaveLength(1);
        expect(store.isLedgerAccount(addressOf(0))).toBe(false);
        expect(mockAddLedgerAccountToAllAccounts).not.toHaveBeenCalled();

        // The same import can be run again, and then completes.
        await expect(store.importAccounts([pageOf(0)[0]])).resolves.toHaveLength(1);
        expect(storedLedgerAccounts).toHaveLength(1);
        expect(store.isLedgerAccount(addressOf(0))).toBe(true);
        expect(mockAddLedgerAccountToAllAccounts).toHaveBeenCalledWith(
          addressOf(0)
        );
      } finally {
        error.mockRestore();
      }
    });
  });

  describe("addAccount", () => {
    beforeEach(() => {
      store.connectionState = "connected";
    });

    it("should add new account", async () => {
      mockVerifyAddress.mockResolvedValue(addressOf(0));
      answerFromDevice(pageOf(0));

      const result = await store.addAccount();

      const expected = { ...pageOf(0)[0], publicKey: pk(addressOf(0)) };
      expect(result).toEqual(expected);
      expect(storedLedgerAccounts).toEqual([expected]);
      expect(store.accounts).toEqual([expected]);
      expect(mockAddLedgerAccountToAllAccounts).toHaveBeenCalledWith(
        addressOf(0)
      );
    });

    it("should throw if not connected", async () => {
      store.connectionState = "disconnected";

      await expect(store.addAccount()).rejects.toThrow(
        LEDGER_ERROR_MESSAGES.NOT_CONNECTED
      );
    });

    it("should increment account index after adding", async () => {
      answerFromDevice(pageOf(0));
      mockVerifyAddress
        .mockResolvedValueOnce(addressOf(0))
        .mockResolvedValueOnce(addressOf(1));

      await store.addAccount();
      const second = await store.addAccount();

      expect(second.index).toBe(1);
      expect(storedLedgerAccounts.map((a) => a.index)).toEqual([0, 1]);
    });

    it("should use getAddress when verify is false", async () => {
      mockGetAddress.mockResolvedValue({ address: addressOf(0) });
      answerFromDevice(pageOf(0));

      await store.addAccount(false);

      expect(mockGetAddress).toHaveBeenCalledWith("m/44'/238'/0'/0/0", false);
      expect(mockVerifyAddress).not.toHaveBeenCalled();
    });

    it("stores nothing when the public key is not the address's", async () => {
      mockVerifyAddress.mockResolvedValue(addressOf(0));
      answerFromDevice([{ ...pageOf(0)[0], address: addressOf(42) }]);

      await expect(store.addAccount()).rejects.toThrow(
        LEDGER_ERROR_MESSAGES.WRONG_DEVICE
      );
      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
    });

    it("should handle error during addAccount", async () => {
      mockVerifyAddress.mockRejectedValue(new Error("User rejected"));

      await expect(store.addAccount()).rejects.toThrow("User rejected");
      expect(store.isLoadingAccounts).toBe(false);
    });
  });

  describe("removeAccount", () => {
    beforeEach(async () => {
      storedLedgerAccounts = [...mockAccounts];
      await reloaded();
    });

    it("should remove account by address", async () => {
      await store.removeAccount(mockAccounts[0].address);

      expect(storedLedgerAccounts).toEqual([mockAccounts[1]]);
      expect(store.accounts).toEqual([mockAccounts[1]]);
      expect(mockRemoveLedgerAccountFromAllAccounts).toHaveBeenCalledWith(
        mockAccounts[0].address
      );
    });

    it("removes the account from the grants of every site (CIPH-QRLWEXT-26)", async () => {
      await store.removeAccount(mockAccounts[0].address);

      expect(mockRemoveAccountFromAllGrants).toHaveBeenCalledTimes(1);
      expect(mockRemoveAccountFromAllGrants).toHaveBeenCalledWith(
        mockAccounts[0].address,
      );
    });

    it("should handle case-insensitive address matching", async () => {
      await store.removeAccount(mockAccounts[0].address.toLowerCase());

      expect(store.accounts).toEqual([mockAccounts[1]]);
    });

    it("removes from what storage holds now, keeping an account another window added", async () => {
      const added = { ...pageOf(9)[0], publicKey: pk(addressOf(9)) };
      storedLedgerAccounts = [...mockAccounts, added];

      await store.removeAccount(mockAccounts[0].address);

      expect(storedLedgerAccounts).toEqual([mockAccounts[1], added]);
    });

    it("fails when the stored records cannot be read back, and can be run again", async () => {
      mockGetLedgerAccounts.mockRejectedValueOnce(new Error("storage failed"));

      await expect(
        store.removeAccount(mockAccounts[0].address)
      ).rejects.toThrow("storage failed");

      // Not reported as removed: the store still shows the account, and
      // the account list and the grants were left alone.
      expect(store.accounts).toEqual(mockAccounts);
      expect(mockRemoveLedgerAccountFromAllAccounts).not.toHaveBeenCalled();
      expect(mockRemoveAccountFromAllGrants).not.toHaveBeenCalled();

      await store.removeAccount(mockAccounts[0].address);

      expect(store.accounts).toEqual([mockAccounts[1]]);
      expect(mockRemoveLedgerAccountFromAllAccounts).toHaveBeenCalledWith(
        mockAccounts[0].address
      );
      expect(mockRemoveAccountFromAllGrants).toHaveBeenCalledTimes(1);
    });
  });

  // CIPH-QRLWEXT-23
  describe("verifyAddress", () => {
    beforeEach(() => {
      store.connectionState = "connected";
      store.accounts = [...mockAccounts];
    });

    it("should show the address on the device and report a match", async () => {
      mockVerifyAddress.mockResolvedValue(mockAccounts[0].address.toLowerCase());

      const result = await store.verifyAddress(mockAccounts[0].address);

      expect(result).toBe(true);
      expect(mockVerifyAddress).toHaveBeenCalledWith(
        mockAccounts[0].derivationPath
      );
    });

    it("reports a mismatch when the device holds another address for the path", async () => {
      // The stored address was replaced; the device shows its own.
      mockVerifyAddress.mockResolvedValue(mockAccounts[1].address);

      await expect(store.verifyAddress(mockAccounts[0].address)).resolves.toBe(
        false
      );
    });

    it("verifies an address on the import wizard's page before it is imported", async () => {
      store.accounts = [];
      mockGetAccounts.mockResolvedValue(pageOf(0));
      await store.fetchPageAccounts(5, 0);
      mockVerifyAddress.mockResolvedValue(addressOf(2));

      await expect(store.verifyAddress(addressOf(2))).resolves.toBe(true);
      expect(mockVerifyAddress).toHaveBeenCalledWith("m/44'/238'/0'/0/2");
    });

    it("should return false if account not found", async () => {
      const result = await store.verifyAddress(UNKNOWN_ADDRESS);

      expect(result).toBe(false);
      expect(mockVerifyAddress).not.toHaveBeenCalled();
    });

    it("connects first when no device is connected", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockResolvedValue(mockDeviceInfo);
      mockVerifyAddress.mockResolvedValue(mockAccounts[0].address);

      await expect(store.verifyAddress(mockAccounts[0].address)).resolves.toBe(
        true
      );
      expect(mockConnect).toHaveBeenCalled();
    });

    it("should throw if the device cannot be connected", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockRejectedValue(new Error("No device"));

      await expect(
        store.verifyAddress(mockAccounts[0].address)
      ).rejects.toThrow("No device");
      expect(mockVerifyAddress).not.toHaveBeenCalled();
    });

    it("should throw if device verification fails", async () => {
      mockVerifyAddress.mockRejectedValue(new Error("User rejected on device"));

      await expect(
        store.verifyAddress(mockAccounts[0].address)
      ).rejects.toThrow("User rejected on device");
    });
  });

  describe("getAccountByAddress", () => {
    beforeEach(() => {
      store.accounts = [...mockAccounts];
    });

    it("should find account by address", () => {
      const account = store.getAccountByAddress(mockAccounts[0].address);
      expect(account).toEqual(mockAccounts[0]);
    });

    it("should handle case-insensitive matching", () => {
      const account = store.getAccountByAddress(
        mockAccounts[0].address.toLowerCase()
      );
      expect(account).toEqual(mockAccounts[0]);
    });

    it("should return undefined if not found", () => {
      const account = store.getAccountByAddress("Q00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000");
      expect(account).toBeUndefined();
    });
  });

  describe("isLedgerAccount", () => {
    beforeEach(() => {
      store.accounts = [...mockAccounts];
    });

    it("should return true for ledger account", () => {
      expect(store.isLedgerAccount(mockAccounts[0].address)).toBe(true);
    });

    it("should return false for non-ledger account", () => {
      expect(store.isLedgerAccount("Q00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000")).toBe(false);
    });

    it("does not throw for an address that is not a string", () => {
      // CIPH-QRLWEXT-35: this used to throw while a screen rendered.
      for (const address of [undefined, null, 42, {}, ["Q00"], ""]) {
        expect(store.isLedgerAccount(address as unknown as string)).toBe(false);
        expect(
          store.getAccountByAddress(address as unknown as string),
        ).toBeUndefined();
      }
    });

    it("does not throw over a record whose address is not a string", () => {
      store.accounts = [
        { ...mockAccounts[0], address: 42 as unknown as string },
        mockAccounts[1],
      ];

      expect(store.isLedgerAccount(mockAccounts[0].address)).toBe(false);
      expect(store.isLedgerAccount(mockAccounts[1].address)).toBe(true);
    });
  });

  describe("signTransaction", () => {
    beforeEach(() => {
      store.connectionState = "connected";
      store.accounts = [...mockAccounts];
    });

    // RLP-encoded transaction (hex string) - signTransaction expects this format
    const mockRlpEncodedTx = "0xf86c0185174876e800825208940000000000000000000000000000000000000001880de0b6b3a7640000801ca0...";

    it("should sign transaction successfully", async () => {
      const mockResponseFromLedger = {
        signature: "0xsignature",
        rawTransaction: "0xrawTransactionData"
      };

      mockSignTransaction.mockResolvedValue(mockResponseFromLedger);

      const result = await store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      expect(result.success).toBe(true);
      expect(result.signature).toBe(mockResponseFromLedger.signature);
      expect(result.rawTransaction).toBe(mockResponseFromLedger.rawTransaction);
      expect(store.signingState).toBe("completed");
    });

    it("should return error for non-ledger account", async () => {
      const result = await store.signTransaction(
        "Q00000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000000",
        mockRlpEncodedTx
      );

      expect(result.success).toBe(false);
      expect(result.error).toContain("not a Ledger account");
    });

    it("should set awaiting_confirmation state", async () => {
      let resolveSign: (sig: string) => void;
      mockSignTransaction.mockReturnValue(
        new Promise((resolve) => {
          resolveSign = resolve;
        })
      );

      const signPromise = store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      // Check intermediate states
      expect(store.isSigning).toBe(true);

      resolveSign!("0xsig");
      await signPromise;

      expect(store.signingState).toBe("completed");
    });

    it("should handle signing error", async () => {
      mockSignTransaction.mockRejectedValue(new Error("User rejected"));

      const result = await store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe("User rejected");
      expect(store.signingState).toBe("error");
    });

    it("marks the store disconnected when the service dropped the connection", async () => {
      // A timeout on the device, or a disconnect in mid-sequence.
      mockSignTransaction.mockRejectedValue(
        new Error(LEDGER_ERROR_MESSAGES.TIMEOUT),
      );
      mockServiceIsConnected.mockReturnValue(false);

      const result = await store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      expect(result.error).toBe(LEDGER_ERROR_MESSAGES.TIMEOUT);
      expect(store.connectionState).toBe("disconnected");
      expect(store.deviceInfo).toBeNull();
    });

    it("refuses a second signature while one is on the device", async () => {
      // CIPH-QRLWEXT-35
      let resolveSign: (value: unknown) => void = () => undefined;
      mockSignTransaction.mockReturnValue(
        new Promise((resolve) => {
          resolveSign = resolve;
        })
      );

      const first = store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );
      const second = await store.signTransaction(
        mockAccounts[1].address,
        mockRlpEncodedTx
      );

      expect(second).toEqual({
        success: false,
        error: LEDGER_ERROR_MESSAGES.OPERATION_IN_PROGRESS,
      });
      expect(mockSignTransaction).toHaveBeenCalledTimes(1);
      // The signature under way keeps its state and still completes.
      expect(store.isSigning).toBe(true);
      resolveSign({ signature: "0xsig", rawTransaction: "0xraw" });
      expect((await first).success).toBe(true);

      // And the next one is accepted again.
      mockSignTransaction.mockResolvedValue({
        signature: "0xsig2",
        rawTransaction: "0xraw2",
      });
      const third = await store.signTransaction(
        mockAccounts[1].address,
        mockRlpEncodedTx
      );
      expect(third.success).toBe(true);
    });

    it("does not log the signature or the signed bytes", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
      try {
        mockSignTransaction.mockResolvedValue({
          signature: "0xsecretsignature",
          rawTransaction: "0xsignedbytes",
        });

        await store.signTransaction(mockAccounts[0].address, mockRlpEncodedTx);

        const logged = JSON.stringify(log.mock.calls);
        expect(logged).not.toContain("0xsecretsignature");
        expect(logged).not.toContain("0xsignedbytes");
      } finally {
        log.mockRestore();
      }
    });

    it("should try to connect if not connected", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockResolvedValue(undefined);
      mockConnect.mockResolvedValue(mockDeviceInfo);
      mockSignTransaction.mockResolvedValue("0xsig");

      const result = await store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      expect(mockConnect).toHaveBeenCalled();
      expect(result.success).toBe(true);
    });

    it("should return error if auto-connect fails", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockRejectedValue(new Error("Connection failed"));

      const result = await store.signTransaction(
        mockAccounts[0].address,
        mockRlpEncodedTx
      );

      expect(result.success).toBe(false);
      expect(result.error).toBe(LEDGER_ERROR_MESSAGES.NOT_CONNECTED);
    });
  });

  describe("clearSigningState", () => {
    it("should reset signing state to idle", () => {
      store.signingState = "completed";
      store.signingStatus = { state: "completed", message: "Done" };
      store.signResult = { success: true, signature: "0xsig" };

      store.clearSigningState();

      expect(store.signingState).toBe("idle");
      expect(store.signingStatus).toBeNull();
      expect(store.signResult).toBeNull();
    });
  });


  // CIPH-QRLWEXT-21 and CIPH-QRLWEXT-22
  describe("fetchPublicKey", () => {
    const withoutKeys = () => mockAccounts.map((a) => ({ ...a, publicKey: "" }));

    beforeEach(async () => {
      storedLedgerAccounts = withoutKeys();
      await reloaded();
      store.connectionState = "connected";
      answerFromDevice(mockAccounts);
    });

    it("should fetch the public key and store it for that account only", async () => {
      const result = await store.fetchPublicKey(mockAccounts[0].address);

      expect(mockGetPublicKey).toHaveBeenCalledWith(mockAccounts[0].derivationPath);
      expect(result).toEqual({ publicKey: mockAccounts[0].publicKey });
      expect(storedLedgerAccounts).toEqual([
        mockAccounts[0],
        { ...mockAccounts[1], publicKey: "" },
      ]);
      expect(store.accounts).toEqual(storedLedgerAccounts);
    });

    it("updates one record of the stored list and never writes the wizard's page", async () => {
      // The audit's L-1 in full: index 7 is stored; the wizard shows page 0;
      // index 0 is imported without a key (as an earlier build did) and a
      // send from it fetches the key.
      const seven = { ...pageOf(7)[0], publicKey: pk(addressOf(7)) };
      storedLedgerAccounts = [seven, pageOf(0)[0]];
      await reloaded();
      mockGetAccounts.mockResolvedValue(pageOf(0));
      await store.fetchPageAccounts(5, 0);
      answerFromDevice(pageOf(0));

      await store.fetchPublicKey(addressOf(0));

      expect(storedLedgerAccounts).toEqual([
        seven,
        { ...pageOf(0)[0], publicKey: pk(addressOf(0)) },
      ]);
      expect(store.isLedgerAccount(addressOf(7))).toBe(true);
    });

    it("keeps an account another window stored since this store loaded", async () => {
      const added = { ...pageOf(9)[0], publicKey: pk(addressOf(9)) };
      storedLedgerAccounts = [...withoutKeys(), added];

      await store.fetchPublicKey(mockAccounts[1].address);

      expect(storedLedgerAccounts).toEqual([
        { ...mockAccounts[0], publicKey: "" },
        mockAccounts[1],
        added,
      ]);
    });

    it("stores nothing when the device reports another address for the path", async () => {
      // Another seed, passphrase or device.
      answerFromDevice([{ ...mockAccounts[0], address: addressOf(77) }]);

      await expect(
        store.fetchPublicKey(mockAccounts[0].address)
      ).rejects.toThrow(LEDGER_ERROR_MESSAGES.WRONG_DEVICE);

      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
      expect(store.getAccountByAddress(mockAccounts[0].address)?.publicKey).toBe("");
    });

    it("stores nothing when the key does not derive the account's address", async () => {
      mockGetPublicKey.mockResolvedValue({
        address: mockAccounts[0].address,
        derivationPath: mockAccounts[0].derivationPath,
        publicKey: "0xWRONGSEED",
      });

      await expect(
        store.fetchPublicKey(mockAccounts[0].address)
      ).rejects.toThrow(LEDGER_ERROR_MESSAGES.WRONG_DEVICE);

      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
    });

    it("should throw if account not found", async () => {
      await expect(store.fetchPublicKey(UNKNOWN_ADDRESS)).rejects.toThrow(
        "not found"
      );
    });

    it("should auto-connect if not connected", async () => {
      store.connectionState = "disconnected";
      mockConnect.mockResolvedValue(mockDeviceInfo);

      await store.fetchPublicKey(mockAccounts[0].address);

      expect(mockConnect).toHaveBeenCalled();
      expect(mockGetPublicKey).toHaveBeenCalled();
    });

    it("should handle case-insensitive address matching", async () => {
      await store.fetchPublicKey(mockAccounts[0].address.toLowerCase());

      expect(
        store.getAccountByAddress(mockAccounts[0].address)?.publicKey
      ).toBe(mockAccounts[0].publicKey);
    });
  });

  describe("signAndSerializeTransaction", () => {
    const mockTxData = {
      nonce: "0x0",
      maxPriorityFeePerGas: "0x1",
      maxFeePerGas: "0x2",
      gasLimit: "0x5208",
      to: "Q00000000000000000000000000000000000000000000000000000000123456789012345678901234567890123456789000000000000000000000000000000000",
      value: "0x1000",
      data: "0x",
    };
    // The wallet's stored active chain (see mockGetActiveBlockChain).
    const ACTIVE_CHAIN_ID = "0x7e7e";
    const from = mockAccounts[0].address;

    beforeEach(async () => {
      storedLedgerAccounts = [...mockAccounts];
      await reloaded();
      store.connectionState = "connected";

      // signTransaction mock (ledgerService level)
      mockSignTransaction.mockResolvedValue({
        signature: "0xabcdef",
        rawTransaction: "0xrawtx",
      });
      // The sender-consistency guard recovers the signer from the assembled
      // transaction; with synthetic fixtures it must be stubbed to agree.
      mockRecoverTransaction.mockReturnValue(from);
      answerFromDevice(mockAccounts);
    });

    it("should sign and serialize transaction successfully", async () => {
      const result = await store.signAndSerializeTransaction(
        from,
        mockTxData,
        ACTIVE_CHAIN_ID,
      );

      const common = mockCommonCustom.mock.results[0].value;
      expect(mockFromTxData).toHaveBeenCalledWith(mockTxData, { common });
      expect(mockGetMessageToSign).toHaveBeenCalledWith(expect.any(Uint8Array), expect.any(Uint8Array), false);
      expect(mockRaw).toHaveBeenCalled();
      expect(mockFromValuesArray).toHaveBeenCalled();
      expect(mockSerialize).toHaveBeenCalled();
      expect(result).toMatch(/^0x/);
    });

    // CIPH-QRLWEXT-1 (Ledger part)
    describe("chain ID", () => {
      it.each([
        ["a hex string", "0x7e7e"],
        ["a hex string in upper case", "0x7E7E"],
        ["a decimal string", "32382"],
        ["a number", 32382],
        ["a bigint", 32382n],
        ["a Common built from it", { chainId: () => 32382n }],
      ])("builds the transaction for the given chain ID, as %s", async (_as, chainId) => {
        await store.signAndSerializeTransaction(from, mockTxData, chainId);

        expect(mockCommonCustom).toHaveBeenCalledTimes(1);
        expect(mockCommonCustom).toHaveBeenCalledWith({ chainId: 32382n });
        const common = mockCommonCustom.mock.results[0].value;
        expect(mockFromTxData).toHaveBeenCalledWith(mockTxData, { common });
        expect(mockFromValuesArray).toHaveBeenCalledWith(expect.anything(), {
          common,
        });
      });

      it("refuses a chain ID that is not the wallet's stored active chain, before the device is used", async () => {
        // What a lying node returned, had a caller passed it on: mainnet's
        // ID while the wallet is on 0x7e7e.
        for (const chainId of ["0x1", 1, 1n, { chainId: () => 1n }]) {
          await expect(
            store.signAndSerializeTransaction(from, mockTxData, chainId),
          ).rejects.toThrow(/active chain is 0x7e7e\. Nothing was signed/);
        }

        expect(mockCommonCustom).not.toHaveBeenCalled();
        expect(mockFromTxData).not.toHaveBeenCalled();
        expect(mockSignTransaction).not.toHaveBeenCalled();
        expect(mockGetPublicKey).not.toHaveBeenCalled();
      });

      it("refuses to sign without a valid chain ID", async () => {
        for (const chainId of [
          undefined,
          null,
          "",
          "  ",
          "mainnet",
          0,
          -1,
          1.5,
          NaN,
          {},
          { chainId: 32382 },
          { chainId: () => "not a number" },
        ]) {
          await expect(
            store.signAndSerializeTransaction(
              from,
              mockTxData,
              chainId as unknown as string,
            ),
          ).rejects.toThrow(/No valid chain ID/);
        }

        expect(mockGetActiveBlockChain).not.toHaveBeenCalled();
        expect(mockSignTransaction).not.toHaveBeenCalled();
      });

      it("reads the active chain from storage for every signature", async () => {
        await store.signAndSerializeTransaction(from, mockTxData, "0x7e7e");
        // The active chain is changed (in this window or another one).
        mockGetActiveBlockChain.mockResolvedValue({ chainId: "0x1" });

        await expect(
          store.signAndSerializeTransaction(from, mockTxData, "0x7e7e"),
        ).rejects.toThrow(/active chain is 0x1/);
        expect(mockSignTransaction).toHaveBeenCalledTimes(1);
      });
    });

    it("rejects a signed transaction whose recovered sender is not the account", async () => {
      // CIPH-QRLW326-26. The Ledger path previously serialised and broadcast with
      // no sender check, so a stale stored address would transact successfully
      // while the wallet filed it against an account that is not the on-chain
      // sender.
      mockRecoverTransaction.mockReturnValue(
        "Q" + "0".repeat(56) + "dead".repeat(10) + "0".repeat(32),
      );

      await expect(
        store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID),
      ).rejects.toThrow(/sender mismatch/i);
      expect(store.signingState).toBe("error");
      expect(store.signResult?.success).toBe(false);
    });

    it("clears the stored public key when the sender guard fails", async () => {
      // CIPH-QRLWEXT-22
      mockRecoverTransaction.mockImplementation(() => {
        throw new Error("Signature verification failed");
      });

      await expect(
        store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID),
      ).rejects.toThrow("Signature verification failed");

      expect(storedLedgerAccounts).toEqual([
        { ...mockAccounts[0], publicKey: "" },
        mockAccounts[1],
      ]);
      expect(store.getAccountByAddress(from)?.publicKey).toBe("");

      // The next attempt reads the key from the device again.
      mockRecoverTransaction.mockReturnValue(from);
      await store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID);
      expect(mockGetPublicKey).toHaveBeenCalledTimes(1);
      expect(storedLedgerAccounts[0]).toEqual(mockAccounts[0]);
    });

    it("should use existing public key from account", async () => {
      await store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID);

      // Should NOT call fetchPublicKey since account already has its publicKey
      expect(mockGetPublicKey).not.toHaveBeenCalled();
    });

    it("should fetch and store the public key before signing if the account has none", async () => {
      storedLedgerAccounts = mockAccounts.map((a) => ({ ...a, publicKey: "" }));
      await reloaded();
      const order: string[] = [];
      const fromDevice = mockGetPublicKey.getMockImplementation();
      mockGetPublicKey.mockImplementation(async (...args: any[]) => {
        order.push("public key");
        return fromDevice?.(...args);
      });
      mockSignTransaction.mockImplementation(async () => {
        order.push("signature");
        return { signature: "0xabcdef", rawTransaction: "0xrawtx" };
      });

      const result = await store.signAndSerializeTransaction(
        from,
        mockTxData,
        ACTIVE_CHAIN_ID,
      );

      expect(order).toEqual(["public key", "signature"]);
      expect(mockGetPublicKey).toHaveBeenCalledWith(mockAccounts[0].derivationPath);
      expect(storedLedgerAccounts[0].publicKey).toBe(mockAccounts[0].publicKey);
      expect(result).toMatch(/^0x/);
    });

    it("does not ask the device to sign, and stores no key, on a device that holds another account", async () => {
      // The audit's L-2: first send with the device unlocked on another seed.
      storedLedgerAccounts = mockAccounts.map((a) => ({ ...a, publicKey: "" }));
      await reloaded();
      mockGetPublicKey.mockResolvedValue({
        address: addressOf(999),
        derivationPath: mockAccounts[0].derivationPath,
        publicKey: "0xWRONGSEED",
      });

      await expect(
        store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID),
      ).rejects.toThrow(LEDGER_ERROR_MESSAGES.WRONG_DEVICE);

      expect(mockSignTransaction).not.toHaveBeenCalled();
      expect(storedLedgerAccounts[0].publicKey).toBe("");

      // With the right device the same account signs.
      answerFromDevice(mockAccounts);
      await expect(
        store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID),
      ).resolves.toMatch(/^0x/);
      expect(storedLedgerAccounts[0].publicKey).toBe(mockAccounts[0].publicKey);
    });

    it("replaces a stored public key that is not the account's own", async () => {
      // Stored by a build without the check above.
      storedLedgerAccounts = [
        { ...mockAccounts[0], publicKey: "0xWRONGSEED" },
        mockAccounts[1],
      ];
      await reloaded();

      await store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID);

      expect(mockGetPublicKey).toHaveBeenCalledTimes(1);
      expect(storedLedgerAccounts[0].publicKey).toBe(mockAccounts[0].publicKey);
      const signedValues = mockFromValuesArray.mock.calls[0][0] as Uint8Array[];
      expect(Buffer.from(signedValues[12]).toString()).not.toContain("WRONG");
    });

    it("should throw if signing fails", async () => {
      mockSignTransaction.mockRejectedValue(new Error("User rejected"));

      await expect(
        store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID),
      ).rejects.toThrow("User rejected");
      // A signature the device refused says nothing about the stored key.
      expect(storedLedgerAccounts).toEqual(mockAccounts);
    });

    it("should throw for an address that is not a Ledger account", async () => {
      await expect(
        store.signAndSerializeTransaction(
          UNKNOWN_ADDRESS,
          mockTxData,
          ACTIVE_CHAIN_ID,
        ),
      ).rejects.toThrow("is not a Ledger account");
      expect(mockSignTransaction).not.toHaveBeenCalled();
    });

    it("should pass descriptor, extraParams, signature, and publicKey to fromValuesArray", async () => {
      storedLedgerAccounts = [
        { ...mockAccounts[0], publicKey: "0xaabb" },
        mockAccounts[1],
      ];
      await reloaded();
      mockPublicKeyMatchesAddress.mockReturnValue(true);

      await store.signAndSerializeTransaction(from, mockTxData, ACTIVE_CHAIN_ID);

      const valuesArray = mockFromValuesArray.mock.calls[0][0] as Uint8Array[];
      // The first nine values are the unsigned transaction's own.
      expect(valuesArray.slice(0, 9)).toEqual(mockRaw().slice(0, 9));
      expect(valuesArray).toHaveLength(13);
      expect(valuesArray[9]).toBeInstanceOf(Uint8Array); // descriptor
      expect(valuesArray[10]).toEqual(new Uint8Array([])); // extraParams
      expect(valuesArray[11]).toEqual(new Uint8Array([0xab, 0xcd, 0xef])); // signature
      expect(valuesArray[12]).toEqual(new Uint8Array([0xaa, 0xbb])); // publicKey
    });
  });
});

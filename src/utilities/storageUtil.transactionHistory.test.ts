import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";

// In-memory mock of browser.storage.local
const localStore: Record<string, any> = {};

const mockLocal = {
  get: vi.fn((key: string) =>
    Promise.resolve(key in localStore ? { [key]: localStore[key] } : {}),
  ),
  set: vi.fn((data: Record<string, any>) => {
    Object.assign(localStore, structuredClone(data));
    return Promise.resolve();
  }),
  remove: vi.fn((key: string) => {
    delete localStore[key];
    return Promise.resolve();
  }),
};

vi.mock("webextension-polyfill", () => ({
  __esModule: true,
  default: { storage: { local: mockLocal, session: mockLocal } },
}));

vi.mock("@/configuration/qrlBlockchainConfig", () => {
  const chain = (chainId: string) => ({
    chainId,
    chainName: `Chain ${chainId}`,
    rpcUrls: ["http://localhost:8545"],
    blockExplorerUrls: [""],
    nativeCurrency: { name: "Quanta", symbol: "QRL", decimals: 18 },
    iconUrls: [],
  });
  return {
    DEFAULT_BLOCKCHAIN: chain("0x1"),
    QRL_BLOCKCHAINS: [chain("0x1"), chain("0x7e7e")],
    reconcileBlockchains: (stored: unknown[]) => stored,
  };
});

vi.mock("@theqrl/web3", () => ({
  KeyStore: vi.fn(),
}));

const ACCOUNT = `Q${"ab".repeat(64)}`;
const MAINNET = "0x1";
const TESTNET = "0x7e7e";

const makeTxEntry = (
  overrides: Partial<TransactionHistoryEntry> = {},
): TransactionHistoryEntry => ({
  id: "0xtxhash1",
  from: ACCOUNT,
  to: `Q${"cd".repeat(64)}`,
  amount: 2.5,
  tokenSymbol: "QRL",
  tokenName: "QRL",
  isQrc20Token: false,
  tokenContractAddress: "",
  tokenDecimals: 18,
  transactionHash: "0xtxhash1",
  blockNumber: "",
  gasUsed: "",
  effectiveGasPrice: "",
  status: false,
  timestamp: 1700000000000,
  chainId: MAINNET,
  pendingStatus: "pending",
  ...overrides,
});

describe("StorageUtil transaction history and chains (CIPH-QRLWEXT-20)", () => {
  let StorageUtil: typeof import("./storageUtil").default;

  beforeEach(async () => {
    for (const key of Object.keys(localStore)) delete localStore[key];
    vi.clearAllMocks();
    StorageUtil = (await import("./storageUtil")).default;
  });

  it("files an entry under the chain it was signed for, not the active one", async () => {
    // Mainnet is active; the transaction was signed for the testnet.
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ chainId: TESTNET }),
    );

    expect(await StorageUtil.getTransactionHistory(ACCOUNT)).toEqual([]);

    await StorageUtil.setActiveBlockChain(TESTNET);
    const testnetHistory = await StorageUtil.getTransactionHistory(ACCOUNT);
    expect(testnetHistory.map((tx) => tx.transactionHash)).toEqual([
      "0xtxhash1",
    ]);
  });

  it("files an entry under the chain record's own spelling of the chain ID", async () => {
    await StorageUtil.setActiveBlockChain(TESTNET);

    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ chainId: "0x7E7E" }),
    );

    expect(await StorageUtil.getTransactionHistory(ACCOUNT)).toHaveLength(1);
  });

  it("files an entry without a chain ID under the active chain", async () => {
    await StorageUtil.setActiveBlockChain(TESTNET);

    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ chainId: "" }),
    );

    expect(await StorageUtil.getTransactionHistory(ACCOUNT)).toHaveLength(1);
  });

  it("keeps the entries of the other chain when one is added", async () => {
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ transactionHash: "0xmainnet", id: "0xmainnet" }),
    );
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({
        transactionHash: "0xtestnet",
        id: "0xtestnet",
        chainId: TESTNET,
      }),
    );

    const mainnetHistory = await StorageUtil.getTransactionHistory(ACCOUNT);
    expect(mainnetHistory.map((tx) => tx.transactionHash)).toEqual([
      "0xmainnet",
    ]);
  });

  it("does not throw when the account has no history at all", async () => {
    await expect(
      StorageUtil.updateTransactionHistoryEntry(ACCOUNT, "0xmissing", {
        pendingStatus: "confirmed",
      }),
    ).resolves.toBeUndefined();
    expect(mockLocal.set).not.toHaveBeenCalled();
  });

  it("does not throw when the account has no history on the active chain", async () => {
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ chainId: TESTNET }),
    );
    mockLocal.set.mockClear();

    await expect(
      StorageUtil.updateTransactionHistoryEntry(ACCOUNT, "0xmissing", {
        pendingStatus: "confirmed",
      }),
    ).resolves.toBeUndefined();
    expect(mockLocal.set).not.toHaveBeenCalled();
  });

  it("updates an entry filed under another chain than the active one", async () => {
    // Signed for the testnet; mainnet is active when the receipt arrives.
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ chainId: TESTNET }),
    );

    await StorageUtil.updateTransactionHistoryEntry(ACCOUNT, "0xtxhash1", {
      pendingStatus: "confirmed",
      status: true,
    });

    await StorageUtil.setActiveBlockChain(TESTNET);
    const [updated] = await StorageUtil.getTransactionHistory(ACCOUNT);
    expect(updated.pendingStatus).toBe("confirmed");
    expect(updated.status).toBe(true);
  });

  it("still refuses to change a confirmed or failed entry", async () => {
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ pendingStatus: "confirmed", status: true }),
    );

    await StorageUtil.updateTransactionHistoryEntry(ACCOUNT, "0xtxhash1", {
      pendingStatus: "cancelled",
      status: false,
    });

    const [entry] = await StorageUtil.getTransactionHistory(ACCOUNT);
    expect(entry.pendingStatus).toBe("confirmed");
    expect(entry.status).toBe(true);
  });

  it("removes a field that an update sets to undefined", async () => {
    await StorageUtil.setTransactionHistoryEntry(
      ACCOUNT,
      makeTxEntry({ errorMessage: "nonce too low" }),
    );

    await StorageUtil.updateTransactionHistoryEntry(ACCOUNT, "0xtxhash1", {
      errorMessage: undefined,
    });

    const [entry] = await StorageUtil.getTransactionHistory(ACCOUNT);
    expect(entry.errorMessage).toBeUndefined();
  });
});

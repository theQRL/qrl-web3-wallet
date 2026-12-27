import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import GrantUtil from "./grantUtil";
import StorageUtil from "./storageUtil";

vi.mock("@/configuration/qrlBlockchainConfig", () => {
  const chain = { chainId: "0x1", chainName: "Test Chain" };
  return {
    DEFAULT_BLOCKCHAIN: chain,
    QRL_BLOCKCHAINS: [chain],
    // Covered by qrlBlockchainConfig.test.ts; here the saved list is used as is.
    reconcileBlockchains: (stored: unknown[]) => stored,
  };
});

/**
 * Overlapping read-modify-write updates of one storage record. The storage
 * mock answers after a delay, as the browser does, so that without the lock
 * every update below reads the record before any other has written it and
 * the last write wins. CIPH-QRLWEXT-28.
 */
let local: Record<string, unknown> = {};

const delay = () => new Promise((resolve) => setTimeout(resolve, 1));

const ALICE = `Q${"aa".repeat(64)}`;
const BOB = `Q${"bb".repeat(64)}`;

const grant = (origin: string) => ({
  urlOrigin: origin,
  accounts: [ALICE],
  blockchains: [],
  permissions: [],
});

const storedGrantOrigins = () =>
  Object.keys(
    (local.DAPPS as { ALL_DAPPS?: Record<string, unknown> } | undefined)
      ?.ALL_DAPPS ?? {},
  ).sort();

const entry = (transactionHash: string) =>
  ({
    id: transactionHash,
    transactionHash,
    chainId: "0x1",
    pendingStatus: "pending",
  }) as unknown as TransactionHistoryEntry;

describe("StorageUtil under overlapping updates", () => {
  beforeEach(() => {
    local = {};
    vi.mocked(browser.storage.local.get).mockImplementation((async (
      key: string,
    ) => {
      await delay();
      return key in local ? { [key]: structuredClone(local[key]) } : {};
    }) as never);
    vi.mocked(browser.storage.local.set).mockImplementation((async (
      items: Record<string, unknown>,
    ) => {
      await delay();
      Object.assign(local, structuredClone(items));
    }) as never);
  });

  it("keeps every grant when several origins are granted at once", async () => {
    const origins = ["https://a.example", "https://b.example", "https://c.example"];

    await Promise.all(
      origins.map((origin) =>
        StorageUtil.setDAppsConnectedAccountsData(grant(origin)),
      ),
    );

    expect(storedGrantOrigins()).toEqual(origins);
  });

  it("does not restore a revoked grant when another origin is revoked at the same time", async () => {
    await StorageUtil.setDAppsConnectedAccountsData(grant("https://a.example"));
    await StorageUtil.setDAppsConnectedAccountsData(grant("https://b.example"));
    await StorageUtil.setDAppsConnectedAccountsData(grant("https://c.example"));

    await Promise.all([
      // The wallet's own revoke, and a page revoking itself in a loop.
      GrantUtil.revokeGrant("https://a.example"),
      StorageUtil.clearDAppsConnectedAccountsData("https://b.example"),
      StorageUtil.clearDAppsConnectedAccountsData("https://b.example"),
      StorageUtil.clearDAppsConnectedAccountsData("https://b.example"),
    ]);

    expect(storedGrantOrigins()).toEqual(["https://c.example"]);
  });

  it("keeps a new grant when an account is removed from every grant at the same time", async () => {
    await StorageUtil.setDAppsConnectedAccountsData({
      ...grant("https://a.example"),
      accounts: [ALICE, BOB],
    });

    await Promise.all([
      GrantUtil.removeAccountFromAllGrants(BOB),
      StorageUtil.setDAppsConnectedAccountsData(grant("https://b.example")),
    ]);

    expect(storedGrantOrigins()).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
    expect(
      (await StorageUtil.getDAppsConnectedAccountsData("https://a.example"))
        ?.accounts,
    ).toEqual([ALICE]);
  });

  it("keeps every history entry written at once, for one account and for several", async () => {
    await Promise.all([
      StorageUtil.setTransactionHistoryEntry(ALICE, entry("0x1")),
      StorageUtil.setTransactionHistoryEntry(ALICE, entry("0x2")),
      StorageUtil.setTransactionHistoryEntry(BOB, entry("0x3")),
    ]);

    expect(
      (await StorageUtil.getTransactionHistory(ALICE))
        .map((tx) => tx.transactionHash)
        .sort(),
    ).toEqual(["0x1", "0x2"]);
    expect(
      (await StorageUtil.getTransactionHistory(BOB)).map(
        (tx) => tx.transactionHash,
      ),
    ).toEqual(["0x3"]);
  });

  it("keeps a history update and a new entry made at the same time", async () => {
    await StorageUtil.setTransactionHistoryEntry(ALICE, entry("0x1"));

    await Promise.all([
      StorageUtil.updateTransactionHistoryEntry(ALICE, "0x1", {
        pendingStatus: "confirmed",
      }),
      StorageUtil.setTransactionHistoryEntry(ALICE, entry("0x2")),
    ]);

    const history = await StorageUtil.getTransactionHistory(ALICE);
    expect(history.map((tx) => tx.transactionHash).sort()).toEqual([
      "0x1",
      "0x2",
    ]);
    expect(
      history.find((tx) => tx.transactionHash === "0x1")?.pendingStatus,
    ).toBe("confirmed");
  });

  it("keeps the account list and the active account when both are written at once", async () => {
    await Promise.all([
      StorageUtil.setAllAccounts([ALICE, BOB]),
      StorageUtil.setActiveAccount(BOB),
    ]);

    expect(await StorageUtil.getAllAccounts()).toEqual([ALICE, BOB]);
    expect(await StorageUtil.getActiveAccount()).toBe(BOB);
  });

  it("keeps every Ledger address added to the account list at once", async () => {
    await StorageUtil.setAllAccounts([ALICE]);

    await Promise.all([
      StorageUtil.addLedgerAccountToAllAccounts(BOB),
      StorageUtil.addLedgerAccountToAllAccounts(`Q${"cc".repeat(64)}`),
      StorageUtil.removeLedgerAccountFromAllAccounts(ALICE),
    ]);

    expect(await StorageUtil.getAllAccounts()).toEqual([
      BOB,
      `Q${"cc".repeat(64)}`,
    ]);
  });

  it("clears the active account without waiting for itself", async () => {
    await StorageUtil.setAllAccounts([ALICE]);
    await StorageUtil.setActiveAccount(ALICE);

    await StorageUtil.setActiveAccount(undefined);

    expect(await StorageUtil.getActiveAccount()).toBe("");
    expect(await StorageUtil.getAllAccounts()).toEqual([ALICE]);
  });

  it("keeps the chain list and the active chain when both are written at once", async () => {
    const chains = [
      { chainId: "0x1", chainName: "One" },
      { chainId: "0x2", chainName: "Two" },
    ] as never;

    await Promise.all([
      StorageUtil.setAllBlockChains(chains),
      StorageUtil.setActiveBlockChain("0x2"),
    ]);

    const stored = local.BLOCKCHAINS as Record<string, unknown>;
    expect(stored.ALL_BLOCKCHAINS).toEqual(chains);
    expect(stored.ACTIVE_BLOCKCHAIN).toBe("0x2");
  });

  it("applies overlapping chain list updates to each other's result", async () => {
    await StorageUtil.setAllBlockChains([{ chainId: "0x1" }] as never);

    await Promise.all([
      StorageUtil.updateAllBlockChains((chains) => [
        ...chains,
        { chainId: "0x2" } as never,
      ]),
      StorageUtil.updateAllBlockChains((chains) => [
        ...chains,
        { chainId: "0x3" } as never,
      ]),
    ]);

    expect(
      (
        (local.BLOCKCHAINS as Record<string, unknown>)
          .ALL_BLOCKCHAINS as { chainId: string }[]
      ).map((chain) => chain.chainId),
    ).toEqual(["0x1", "0x2", "0x3"]);
  });

  it("keeps every account label set at once", async () => {
    await Promise.all([
      StorageUtil.setAccountLabel(ALICE, "Alice"),
      StorageUtil.setAccountLabel(BOB, "Bob"),
    ]);

    expect(await StorageUtil.getAccountLabels()).toEqual({
      [ALICE]: "Alice",
      [BOB]: "Bob",
    });
  });
});

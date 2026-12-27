import { beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import {
  excludeChainForUrlOrigin,
  includeChainForUrlOrigin,
  updateAccountsAndBlockchainsForUrlOrigin,
} from "@/scripts/utils/restrictedMethodsMiddlewareUtils";
import GrantUtil, { buildGrantPermissions } from "./grantUtil";
import StorageUtil from "./storageUtil";

// An in-memory browser.storage.local, shared by GrantUtil and StorageUtil.
let local: Record<string, unknown> = {};

const ALICE = `Q${"aa".repeat(64)}`;
const BOB = `Q${"bb".repeat(64)}`;
const chain = (chainId: string) => ({ chainId, chainName: `Chain ${chainId}` }) as never;

const grant = (origin: string, accounts: string[], chainIds: string[]) => {
  const blockchains = chainIds.map(chain);
  return {
    urlOrigin: origin,
    accounts,
    blockchains,
    permissions: buildGrantPermissions(origin, accounts, blockchains),
  };
};

const seed = (...grants: ReturnType<typeof grant>[]) => {
  local = {
    DAPPS: {
      ALL_DAPPS: Object.fromEntries(grants.map((g) => [g.urlOrigin, g])),
      OTHER_DAPP_DATA: { kept: true },
    },
    UNRELATED: 1,
  };
};

const storedGrants = () =>
  (local.DAPPS as { ALL_DAPPS: Record<string, ReturnType<typeof grant>> })
    .ALL_DAPPS;

describe("GrantUtil", () => {
  beforeEach(() => {
    local = {};
    vi.mocked(browser.storage.local.get).mockImplementation((async (
      key: string,
    ) => (key in local ? { [key]: structuredClone(local[key]) } : {})) as never);
    vi.mocked(browser.storage.local.set).mockImplementation((async (
      items: Record<string, unknown>,
    ) => {
      Object.assign(local, structuredClone(items));
    }) as never);
  });

  it("reads the grants where StorageUtil writes them", async () => {
    await StorageUtil.setDAppsConnectedAccountsData(
      grant("https://a.example", [ALICE], ["0x1"]),
    );

    expect(await GrantUtil.getAllGrants()).toEqual([
      grant("https://a.example", [ALICE], ["0x1"]),
    ]);
  });

  it("lists every grant, sorted by origin", async () => {
    seed(
      grant("https://b.example", [BOB], ["0x1"]),
      grant("https://a.example", [ALICE, BOB], ["0x1", "0x2"]),
    );

    expect((await GrantUtil.getAllGrants()).map((g) => g.urlOrigin)).toEqual([
      "https://a.example",
      "https://b.example",
    ]);
  });

  it("lists nothing when nothing is stored, or what is stored is not grants", async () => {
    expect(await GrantUtil.getAllGrants()).toEqual([]);
    local = { DAPPS: { ALL_DAPPS: "broken" } };
    expect(await GrantUtil.getAllGrants()).toEqual([]);
    local = { DAPPS: [] };
    expect(await GrantUtil.getAllGrants()).toEqual([]);
  });

  it("reads a damaged grant as one with no accounts and no chains", async () => {
    local = {
      DAPPS: {
        ALL_DAPPS: {
          "https://a.example": { accounts: "all", blockchains: [null, 5] },
        },
      },
    };
    expect(await GrantUtil.getAllGrants()).toEqual([
      {
        urlOrigin: "https://a.example",
        accounts: [],
        blockchains: [],
        permissions: [],
      },
    ]);
  });

  it("revokes one origin and leaves the rest of storage as it was", async () => {
    seed(
      grant("https://a.example", [ALICE], ["0x1"]),
      grant("https://b.example", [BOB], ["0x1"]),
    );

    await GrantUtil.revokeGrant("https://a.example");

    expect(Object.keys(storedGrants())).toEqual(["https://b.example"]);
    expect(local.DAPPS).toMatchObject({ OTHER_DAPP_DATA: { kept: true } });
    expect(local.UNRELATED).toBe(1);
    expect(await StorageUtil.getDAppsConnectedAccountsData("https://a.example"))
      .toBeUndefined();
  });

  it("writes nothing when the origin to revoke holds no grant", async () => {
    seed(grant("https://a.example", [ALICE], ["0x1"]));
    vi.mocked(browser.storage.local.set).mockClear();

    await GrantUtil.revokeGrant("https://unknown.example");

    expect(browser.storage.local.set).not.toHaveBeenCalled();
  });

  it("removes a chain from the grant of every origin (CIPH-QRLWEXT-13)", async () => {
    seed(
      grant("https://a.example", [ALICE], ["0x1", "0x2a"]),
      grant("https://b.example", [BOB], ["0x2A"]),
      grant("https://c.example", [BOB], ["0x1"]),
    );

    await GrantUtil.removeChainFromAllGrants("0x2a");

    expect(storedGrants()["https://a.example"]).toEqual(
      grant("https://a.example", [ALICE], ["0x1"]),
    );
    // The grant stays, with its accounts and without the chain.
    expect(storedGrants()["https://b.example"]).toEqual(
      grant("https://b.example", [BOB], []),
    );
    expect(storedGrants()["https://c.example"]).toEqual(
      grant("https://c.example", [BOB], ["0x1"]),
    );
  });

  it("writes nothing when no grant names the removed chain", async () => {
    seed(grant("https://a.example", [ALICE], ["0x1"]));
    vi.mocked(browser.storage.local.set).mockClear();

    await GrantUtil.removeChainFromAllGrants("0x99");

    expect(browser.storage.local.set).not.toHaveBeenCalled();
  });

  it("removes an account from every grant and drops a grant left without accounts (CIPH-QRLWEXT-26)", async () => {
    seed(
      grant("https://a.example", [ALICE, BOB], ["0x1"]),
      grant("https://b.example", [ALICE.replace(/a/g, "A")], ["0x1"]),
      grant("https://c.example", [BOB], ["0x1"]),
    );

    await GrantUtil.removeAccountFromAllGrants(ALICE);

    expect(storedGrants()).toEqual({
      "https://a.example": grant("https://a.example", [BOB], ["0x1"]),
      "https://c.example": grant("https://c.example", [BOB], ["0x1"]),
    });
  });

  it("drops a stored grant that has no accounts when grants are rewritten", async () => {
    seed(
      grant("https://chains-only.example", [], ["0x1"]),
      grant("https://a.example", [ALICE], ["0x2"]),
    );

    await GrantUtil.removeChainFromAllGrants("0x2");

    expect(Object.keys(storedGrants())).toEqual(["https://a.example"]);
  });

  it("keeps the granted accounts that are still in the wallet, in granted order", () => {
    expect(
      GrantUtil.existingAccounts(
        [BOB, "Qgone", ALICE],
        [ALICE.replace(/a/g, "A"), BOB],
      ),
    ).toEqual([BOB, ALICE]);
    expect(GrantUtil.existingAccounts([ALICE], [])).toEqual([]);
  });
});

describe("grants are never written without accounts (CIPH-QRLWEXT-13)", () => {
  beforeEach(() => {
    local = {};
    vi.mocked(browser.storage.local.get).mockImplementation((async (
      key: string,
    ) => (key in local ? { [key]: structuredClone(local[key]) } : {})) as never);
    vi.mocked(browser.storage.local.set).mockImplementation((async (
      items: Record<string, unknown>,
    ) => {
      Object.assign(local, structuredClone(items));
    }) as never);
    vi.spyOn(StorageUtil, "getAllBlockChains").mockResolvedValue([
      chain("0x1"),
      chain("0x2"),
    ]);
  });

  it("stores no grant for a connection with no accounts", async () => {
    const accounts = await updateAccountsAndBlockchainsForUrlOrigin({
      urlOrigin: "https://a.example/page",
      accounts: [],
      blockchains: [chain("0x1")],
    });

    expect(accounts).toEqual([]);
    expect(await GrantUtil.getAllGrants()).toEqual([]);
  });

  it("removes an existing grant when its accounts are all deselected", async () => {
    seed(grant("https://a.example", [ALICE], ["0x1"]));

    await updateAccountsAndBlockchainsForUrlOrigin({
      urlOrigin: "https://a.example",
      accounts: [],
      blockchains: [chain("0x1")],
    });

    expect(await GrantUtil.getAllGrants()).toEqual([]);
  });

  it("gives no chain to an origin that holds no grant", async () => {
    await includeChainForUrlOrigin({
      urlOrigin: "https://never-connected.example",
      chainId: "0x1",
    });
    await excludeChainForUrlOrigin({
      urlOrigin: "https://never-connected.example",
      chainId: "0x1",
    });

    expect(await GrantUtil.getAllGrants()).toEqual([]);
  });

  it("adds a chain to, and takes it from, an origin that holds a grant", async () => {
    seed(grant("https://a.example", [ALICE], ["0x1"]));

    await includeChainForUrlOrigin({
      urlOrigin: "https://a.example",
      chainId: "0x2",
    });
    expect(storedGrants()["https://a.example"]).toEqual(
      grant("https://a.example", [ALICE], ["0x1", "0x2"]),
    );

    await excludeChainForUrlOrigin({
      urlOrigin: "https://a.example",
      chainId: "0x1",
    });
    expect(storedGrants()["https://a.example"]).toEqual(
      grant("https://a.example", [ALICE], ["0x2"]),
    );
  });
});

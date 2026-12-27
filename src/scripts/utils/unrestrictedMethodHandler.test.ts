import type { JsonRpcRequest } from "@theqrl/qrl-wallet-provider/utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { UNRESTRICTED_METHODS } from "../constants/requestConstants";

const { qrl, storage, rpcMethods, axiosPost, createdClients } = vi.hoisted(
  () => ({
    qrl: {
      getChainId: vi.fn(),
      getBlockNumber: vi.fn(),
      getBalance: vi.fn(),
      getBlock: vi.fn(),
      getNodeInfo: vi.fn(),
      net: { getId: vi.fn() },
    },
    storage: {
      getActiveBlockChain: vi.fn(),
      getDAppsConnectedAccountsData: vi.fn(),
      clearDAppsConnectedAccountsData: vi.fn(),
    },
    rpcMethods: { newBlockFilter: vi.fn() },
    axiosPost: vi.fn(),
    createdClients: [] as string[],
  }),
);

vi.mock("@/utilities/storageUtil", () => ({ default: storage }));
vi.mock("@theqrl/web3", () => {
  class HttpProvider {
    constructor(public url: string) {}
  }
  class Web3 {
    static providers = { HttpProvider };
    provider: HttpProvider;
    qrl = qrl;
    constructor({ provider }: { provider: HttpProvider }) {
      this.provider = provider;
      createdClients.push(provider.url);
    }
  }
  return {
    default: Web3,
    FMT_NUMBER: { HEX: "NUMBER_HEX" },
    FMT_BYTES: { HEX: "BYTES_HEX" },
  };
});
vi.mock("@theqrl/web3-core", () => ({
  Web3RequestManager: class {
    constructor(public provider: unknown) {}
  },
}));
vi.mock("@theqrl/web3-rpc-methods", () => ({ qrlRpcMethods: rpcMethods }));
vi.mock("axios", () => ({ default: { post: axiosPost } }));

import { getUnrestrictedMethodResult } from "./unrestrictedMethodHandler";

const DAPP_URL = "https://dapp.example/page?x=1";

const request = (
  method: string,
  params: unknown[] = [],
  sender: { url?: string } = { url: DAPP_URL },
) =>
  ({
    id: 1,
    jsonrpc: "2.0",
    method,
    params,
    senderData: { tabId: 3, frameId: 0, ...sender },
  }) as unknown as JsonRpcRequest<JsonRpcRequest>;

describe("getUnrestrictedMethodResult", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    storage.getActiveBlockChain.mockResolvedValue({
      chainId: "0x7e7e",
      defaultRpcUrl: "https://node.example",
      defaultWsRpcUrl: "https://subscriptions.example/",
    });
  });

  it("returns net_version as a decimal string", async () => {
    qrl.net.getId.mockResolvedValue(32382n);

    expect(
      await getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.NET_VERSION),
      ),
    ).toBe("32382");
  });

  it("returns the provider state with a hexadecimal chain ID and a decimal network version", async () => {
    qrl.getChainId.mockResolvedValue(32382n);
    qrl.net.getId.mockResolvedValue(32382n);

    expect(
      await getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.QRL_WEB3_WALLET_GET_PROVIDER_STATE),
      ),
    ).toEqual({ chainId: "0x7e7e", networkVersion: "32382", accounts: [] });
  });

  it("asks the node of the active chain and passes the parameters on", async () => {
    qrl.getBalance.mockResolvedValue(255n);

    expect(
      await getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.QRL_GET_BALANCE, ["Qabc", "latest"]),
      ),
    ).toBe("0xff");
    expect(qrl.getBalance).toHaveBeenCalledWith("Qabc", "latest");
    expect(createdClients.at(-1)).toBe("https://node.example");
  });

  it("makes a new client when the active chain's RPC URL changes, and only then", async () => {
    qrl.getBlockNumber.mockResolvedValue(1n);
    const blockNumber = request(UNRESTRICTED_METHODS.QRL_BLOCK_NUMBER);
    await getUnrestrictedMethodResult(blockNumber);
    const clientCount = createdClients.length;

    await getUnrestrictedMethodResult(blockNumber);
    expect(createdClients).toHaveLength(clientCount);

    storage.getActiveBlockChain.mockResolvedValue({
      chainId: "0x1",
      defaultRpcUrl: "https://other-node.example",
    });
    await getUnrestrictedMethodResult(blockNumber);
    expect(createdClients).toHaveLength(clientCount + 1);
    expect(createdClients.at(-1)).toBe("https://other-node.example");
  });

  it("turns BigInt values of a block into hexadecimal quantities", async () => {
    qrl.getBlock.mockResolvedValue({ number: 16n, hash: "0xabc" });

    expect(
      await getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.QRL_GET_BLOCK_BY_NUMBER, ["0x10", false]),
      ),
    ).toEqual({ number: "0x10", hash: "0xabc" });
    expect(qrl.getBlock).toHaveBeenCalledWith("0x10", false);
  });

  it("uses the request manager of the active chain's provider for filters", async () => {
    rpcMethods.newBlockFilter.mockResolvedValue("0x1");

    expect(
      await getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.QRL_NEW_BLOCK_FILTER),
      ),
    ).toBe("0x1");
    expect(rpcMethods.newBlockFilter).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: expect.objectContaining({ url: "https://node.example" }),
      }),
    );
  });

  it("lets a node error reach the caller", async () => {
    qrl.getBlockNumber.mockRejectedValue(new Error("node is down"));

    await expect(
      getUnrestrictedMethodResult(
        request(UNRESTRICTED_METHODS.QRL_BLOCK_NUMBER),
      ),
    ).rejects.toThrow("node is down");
  });

  describe("grants", () => {
    it("reads qrl_accounts from the grant of the sender's origin, without a node", async () => {
      storage.getDAppsConnectedAccountsData.mockResolvedValue({
        accounts: ["Qalice"],
      });

      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.QRL_ACCOUNTS, [
            { origin: "https://victim.example" },
          ]),
        ),
      ).toEqual(["Qalice"]);
      expect(storage.getDAppsConnectedAccountsData).toHaveBeenCalledWith(
        "https://dapp.example",
      );
      expect(storage.getActiveBlockChain).not.toHaveBeenCalled();
    });

    it("returns no accounts and no permissions for an origin without a grant", async () => {
      storage.getDAppsConnectedAccountsData.mockResolvedValue(undefined);

      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.QRL_ACCOUNTS),
        ),
      ).toEqual([]);
      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.WALLET_GET_PERMISSIONS),
        ),
      ).toEqual([]);
    });

    it("returns the stored permissions of the sender's origin", async () => {
      const permissions = [
        { invoker: "https://dapp.example", parentCapability: "qrl_accounts" },
      ];
      storage.getDAppsConnectedAccountsData.mockResolvedValue({ permissions });

      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.WALLET_GET_PERMISSIONS),
        ),
      ).toEqual(permissions);
    });

    it("revokes the grant of the sender's origin only", async () => {
      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.WALLET_REVOKE_PERMISSIONS, [
            { origin: "https://victim.example" },
          ]),
        ),
      ).toBeNull();
      expect(storage.clearDAppsConnectedAccountsData).toHaveBeenCalledTimes(1);
      expect(storage.clearDAppsConnectedAccountsData).toHaveBeenCalledWith(
        "https://dapp.example",
      );
    });

    it.each([undefined, "", "not a url", "data:text/html,<p>x</p>"])(
      "touches no grant for a sender without an origin (%j)",
      async (url) => {
        storage.getDAppsConnectedAccountsData.mockResolvedValue(undefined);

        expect(
          await getUnrestrictedMethodResult(
            request(UNRESTRICTED_METHODS.WALLET_REVOKE_PERMISSIONS, [], { url }),
          ),
        ).toBeNull();
        expect(storage.clearDAppsConnectedAccountsData).not.toHaveBeenCalled();
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.QRL_ACCOUNTS, [], { url }),
        );
        expect(storage.getDAppsConnectedAccountsData).toHaveBeenCalledWith("");
      },
    );
  });

  describe("subscriptions", () => {
    it("posts to the subscription endpoint of the active chain", async () => {
      axiosPost.mockResolvedValue({ data: { subscriptionId: "0x9" } });

      expect(
        await getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.QRL_SUBSCRIBE, ["newHeads"]),
        ),
      ).toBe("0x9");
      expect(axiosPost).toHaveBeenCalledWith(
        "https://subscriptions.example/qrl_subscribe",
        { params: ["newHeads"] },
      );
    });

    it("refuses when the active chain has no subscription endpoint", async () => {
      storage.getActiveBlockChain.mockResolvedValue({
        chainId: "0x1",
        defaultRpcUrl: "https://node.example",
        defaultWsRpcUrl: "",
      });

      await expect(
        getUnrestrictedMethodResult(
          request(UNRESTRICTED_METHODS.QRL_UNSUBSCRIBE, ["0x9"]),
        ),
      ).rejects.toThrow("Subscriptions are not configured for the active chain");
      expect(axiosPost).not.toHaveBeenCalled();
    });
  });
});

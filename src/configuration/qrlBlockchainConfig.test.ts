import { describe, expect, it } from "vitest";
import {
  BlockchainDataType,
  DEFAULT_BLOCKCHAIN,
  getSubscriptionRpcUrl,
  QRL_BLOCKCHAINS,
  reconcileBlockchains,
} from "./qrlBlockchainConfig";

describe("subscription endpoint configuration", () => {
  it("leaves subscriptions disabled for built-in chains", () => {
    for (const chain of QRL_BLOCKCHAINS) {
      expect(getSubscriptionRpcUrl(chain.defaultWsRpcUrl)).toBeUndefined();
    }
  });

  it.each(["http://localhost:3000", "http://127.0.0.1:8545/"])(
    "ignores the old automatically saved endpoint %s",
    (url) => {
      expect(getSubscriptionRpcUrl(url)).toBeUndefined();
    },
  );

  it("preserves an explicitly configured endpoint", () => {
    expect(getSubscriptionRpcUrl("https://rpc.example/subscriptions/")).toBe(
      "https://rpc.example/subscriptions",
    );
  });
});

describe("built-in chains", () => {
  it("defaults to the QRL v2.0 RC1 Testnet", () => {
    expect(DEFAULT_BLOCKCHAIN).toMatchObject({
      chainId: "0x7e7e",
      chainName: "QRL v2.0 RC1 Testnet",
      defaultRpcUrl: "https://rc1-rpc.qrl.dev:8545",
      isTestnet: true,
      isCustomChain: false,
    });
    expect(Number(DEFAULT_BLOCKCHAIN.chainId)).toBe(32382);
  });
});

describe("reconcileBlockchains", () => {
  const [mainnet, testnet] = QRL_BLOCKCHAINS;
  const oldTestnet: BlockchainDataType = {
    ...testnet,
    chainId: "0x539",
    chainName: "QRL 2.0 Testnet",
    rpcUrls: ["http://209.250.255.226:8545"],
    defaultRpcUrl: "http://209.250.255.226:8545",
  };
  const custom: BlockchainDataType = {
    ...testnet,
    chainId: "0xABC",
    chainName: "Local",
    isCustomChain: true,
  };

  it("replaces an earlier build's testnet with the current one", () => {
    expect(reconcileBlockchains([mainnet, oldTestnet, custom])).toEqual([
      mainnet,
      testnet,
      custom,
    ]);
  });

  it("keeps the current list, and edits to a built-in chain, as saved", () => {
    const edited = { ...testnet, defaultRpcUrl: "https://my.node.example" };
    expect(reconcileBlockchains([mainnet, edited, custom])).toEqual([
      mainnet,
      edited,
      custom,
    ]);
  });

  it("keeps a custom chain that uses a built-in chain ID or the old testnet's", () => {
    const own = { ...custom, chainId: "0x7E7E", chainName: "Mine" };
    const ownOld = { ...oldTestnet, isCustomChain: true };
    expect(reconcileBlockchains([mainnet, own, ownOld])).toEqual([
      mainnet,
      own,
      ownOld,
    ]);
  });

  it.each([
    ["only a chain ID", { chainId: testnet.chainId }],
    ["no endpoint", { ...testnet, defaultRpcUrl: undefined }],
    ["an empty endpoint", { ...testnet, defaultRpcUrl: "" }],
    ["no name", { ...testnet, chainName: 7 }],
    ["no custom-chain flag", { ...testnet, isCustomChain: undefined }],
    ["a malformed URL list", { ...testnet, rpcUrls: "https://x.example" }],
    ["a malformed currency", { ...testnet, nativeCurrency: "QRL" }],
  ])(
    "replaces a saved built-in chain with %s by the shipped one",
    (_, entry) => {
      expect(reconcileBlockchains([mainnet, entry, custom])).toEqual([
        mainnet,
        testnet,
        custom,
      ]);
    },
  );

  it("lists a block explorer, not the markets page, for the built-in chains", () => {
    for (const chain of QRL_BLOCKCHAINS) {
      expect(chain.blockExplorerUrls).toEqual(["https://explorer.theqrl.org"]);
      expect(chain.defaultBlockExplorerUrl).toBe("https://explorer.theqrl.org");
    }
  });

  it("replaces the retired explorer URL on a saved built-in chain only", () => {
    const retired = "https://www.theqrl.org/markets/";
    const savedTestnet = {
      ...testnet,
      defaultRpcUrl: "https://my.node.example",
      blockExplorerUrls: [retired, "https://other.example"],
      defaultBlockExplorerUrl: retired,
    };
    const savedCustom = {
      ...custom,
      blockExplorerUrls: [retired],
      defaultBlockExplorerUrl: retired,
    };
    expect(reconcileBlockchains([mainnet, savedTestnet, savedCustom])).toEqual([
      mainnet,
      {
        ...savedTestnet,
        blockExplorerUrls: [
          "https://explorer.theqrl.org",
          "https://other.example",
        ],
        defaultBlockExplorerUrl: "https://explorer.theqrl.org",
      },
      savedCustom,
    ]);
  });

  it("keeps an explorer URL that only contains the retired URL", () => {
    const retired = "https://www.theqrl.org/markets/";
    const savedTestnet = {
      ...testnet,
      blockExplorerUrls: [`${retired}x`, `https://other.example/?next=${retired}`],
      defaultBlockExplorerUrl: `https://other.example/?next=${retired}`,
    };
    const [, reconciled] = reconcileBlockchains([mainnet, savedTestnet]);
    expect(reconciled).toBe(savedTestnet);
  });

  it("drops an incomplete custom chain", () => {
    const { defaultRpcUrl: _omitted, ...incomplete } = custom;
    expect(reconcileBlockchains([mainnet, testnet, incomplete])).toEqual([
      mainnet,
      testnet,
    ]);
  });

  it("keeps a dApp-added chain saved without its optional details", () => {
    const fromDApp = {
      chainId: "0xabc",
      chainName: "From a dApp",
      nativeCurrency: null,
      rpcUrls: ["https://rpc.example"],
      blockExplorerUrls: undefined,
      iconUrls: undefined,
      defaultRpcUrl: "https://rpc.example",
      defaultBlockExplorerUrl: "",
      defaultIconUrl: "",
      isTestnet: false,
      isCustomChain: true,
    };
    expect(reconcileBlockchains([mainnet, testnet, fromDApp])).toEqual([
      mainnet,
      testnet,
      fromDApp,
    ]);
  });

  it("restores the built-in chains to an empty or damaged list", () => {
    expect(reconcileBlockchains([])).toEqual(QRL_BLOCKCHAINS);
    expect(
      reconcileBlockchains([null, {}] as unknown as BlockchainDataType[]),
    ).toEqual(QRL_BLOCKCHAINS);
  });
});

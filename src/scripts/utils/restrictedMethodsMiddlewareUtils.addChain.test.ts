import { beforeEach, describe, expect, it, vi } from "vitest";
import { checkWalletAddQrlChainParams } from "./restrictedMethodsMiddlewareUtils";

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: {
    getAllBlockChains: vi.fn(async () => []),
  },
}));

const validRequest = {
  chainName: "Example",
  chainId: "0x1234",
  nativeCurrency: { name: "Quanta", symbol: "QRL", decimals: 18 },
  rpcUrls: ["https://rpc.example/rpc"],
  blockExplorerUrls: ["https://explorer.example"],
  iconUrls: ["data:image/png;base64,AAAA"],
};

const check = (overrides: Record<string, unknown>) =>
  checkWalletAddQrlChainParams({ ...validRequest, ...overrides } as never);

describe("wallet_addQRLChain optional fields", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("accepts a complete request", async () => {
    expect((await check({})).canProceed).toBe(true);
  });

  it.each(["ftp://localhost/rpc", "ws://127.0.0.1/rpc", "http://rpc.example/rpc"])(
    "rejects an RPC URL outside the allowed HTTP(S) policy: %s",
    async (url) => {
      const result = await check({ rpcUrls: [url] });
      expect(result.canProceed).toBe(false);
      expect(result.proceedError?.code).toBe(-32602);
    },
  );

  it.each(["http://localhost:8545/rpc", "https://127.0.0.1/rpc"])(
    "accepts a loopback HTTP(S) endpoint: %s",
    async (url) => {
      expect((await check({ rpcUrls: [url] })).canProceed).toBe(true);
    },
  );

  it.each([
    [["https://rpc.example/rpc", 42]],
    [["https://rpc.example/rpc", {}]],
    [["https://rpc.example/rpc", null]],
    [[42, "https://rpc.example/rpc"]],
  ])("refuses rpcUrls with a non-string entry: %j", async (rpcUrls) => {
    const result = await check({ rpcUrls });
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.code).toBe(-32602);
  });

  it("accepts rpcUrls whose extra string entries are not acceptable URLs", async () => {
    const result = await check({
      rpcUrls: ["https://rpc.example/rpc", "http://rpc.example/rpc"],
    });
    expect(result.canProceed).toBe(true);
  });

  it("accepts a request without the optional lists", async () => {
    const { canProceed } = await checkWalletAddQrlChainParams({
      chainName: "Example",
      chainId: "0x1234",
      nativeCurrency: null,
      rpcUrls: ["https://rpc.example/rpc"],
    } as never);
    expect(canProceed).toBe(true);
  });

  it.each([
    ["blockExplorerUrls", "https://explorer.example"],
    ["blockExplorerUrls", [1]],
    ["blockExplorerUrls", null],
    ["iconUrls", "data:image/png;base64,AAAA"],
    ["iconUrls", [{ url: "x" }]],
  ])("refuses %s of %j", async (key, value) => {
    const result = await check({ [key]: value });
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.code).toBe(-32602);
  });

  it("drops the icon URLs the wallet would not request (CIPH-QRLWEXT-18)", async () => {
    const request = {
      ...validRequest,
      iconUrls: [
        "http://icons.example/chain.png",
        "https://127.0.0.1/chain.png",
        "https://router.local/chain.png",
        "javascript:alert(1)",
        "icons/chains/zond_mainnet.svg",
        "https://icons.example/chain.png",
        "data:image/png;base64,AAAA",
      ],
    };
    const result = await checkWalletAddQrlChainParams(request as never);
    expect(result.canProceed).toBe(true);
    expect(request.iconUrls).toEqual([
      "https://icons.example/chain.png",
      "data:image/png;base64,AAAA",
    ]);
  });

  it.each([[{ first: "Quanta" }], [7], [["Quanta"]]])(
    "refuses a nativeCurrency name of %j",
    async (name) => {
      const result = await check({
        nativeCurrency: { name, symbol: "QRL", decimals: 18 },
      });
      expect(result.canProceed).toBe(false);
      expect(result.proceedError?.code).toBe(-32602);
    },
  );
});

describe("the wallet's own chain form (CIPH-QRLWEXT-19)", () => {
  const formChain = {
    ...validRequest,
    defaultRpcUrl: "https://rpc.example/rpc",
    defaultBlockExplorerUrl: "https://explorer.example",
    defaultIconUrl: "",
    isTestnet: false,
    isCustomChain: true,
  };
  const checkForm = (overrides: Record<string, unknown>) =>
    checkWalletAddQrlChainParams({ ...formChain, ...overrides } as never, true);

  it("accepts a chain whose RPC URLs and default all pass the URL policy", async () => {
    expect((await checkForm({})).canProceed).toBe(true);
  });

  it("accepts a default that differs from its list entry only in normalisation", async () => {
    expect(
      (
        await checkForm({
          rpcUrls: ["http://127.0.0.1:8545"],
          defaultRpcUrl: "http://127.0.0.1:8545/",
        })
      ).canProceed,
    ).toBe(true);
  });

  it.each(["http://rpc.example/rpc", "https://user:pw@rpc.example/rpc", "ws://localhost/rpc"])(
    "refuses a list with %s in it, even beside an acceptable URL",
    async (url) => {
      const result = await checkForm({
        rpcUrls: ["https://rpc.example/rpc", url],
      });
      expect(result.canProceed).toBe(false);
      expect(result.proceedError?.code).toBe(-32602);
    },
  );

  it.each([
    ["is not acceptable", "http://rpc.example/rpc"],
    ["is not one of the RPC URLs", "https://other.example/rpc"],
    ["is empty", ""],
    ["is missing", undefined],
  ])("refuses a default RPC URL that %s", async (_label, defaultRpcUrl) => {
    const result = await checkForm({ defaultRpcUrl });
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.message).toContain("default RPC url");
  });
});

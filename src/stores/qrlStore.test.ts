// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Web3, { qrl as qrlLibrary } from "@theqrl/web3";
import { hexToBytes } from "@theqrl/web3-utils";
import { runInAction } from "mobx";
import { DEFAULT_BLOCKCHAIN } from "@/configuration/qrlBlockchainConfig";
import { QRL_EXAMPLE_ADDRESS } from "@/constants/address";
import {
  NFT_UNITS_OF_GAS,
  NOT_QRC_721_ERROR,
  QRC_721_CONTRACT_ABI,
} from "@/constants/nftToken";
import { QRC_20_CONTRACT_ABI } from "@/constants/qrc20Token";
import { MAX_UNCONFIRMED_FEE_PLANCK } from "@/functions/transactionFeeGuard";
import StorageUtil from "@/utilities/storageUtil";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import QrlStore, {
  BALANCE_UNAVAILABLE,
  isSameChainId,
  MAX_NFT_GAS_LIMIT,
  MAX_NFT_TOKEN_ENUMERATION,
} from "./qrlStore";

describe("QrlStore account balances", () => {
  beforeEach(() => {
    vi.spyOn(QrlStore.prototype, "initializeBlockchain").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  it("isolates a rejected balance request from the remaining accounts", async () => {
    const failedAddress = `Q${"ab".repeat(64)}`;
    vi.spyOn(StorageUtil, "getAllAccounts").mockResolvedValue([
      failedAddress,
      QRL_EXAMPLE_ADDRESS,
    ]);
    const qrl = new Web3().qrl;
    vi.spyOn(qrl, "getBalance")
      .mockRejectedValueOnce(new Error("RPC request failed"))
      .mockResolvedValueOnce(12500000000000000000n);
    const store = new QrlStore();
    runInAction(() => {
      store.qrlInstance = qrl;
    });

    await store.fetchAccounts();

    expect(store.getAccountBalance(failedAddress)).toBe(BALANCE_UNAVAILABLE);
    expect(store.getAccountBalance(QRL_EXAMPLE_ADDRESS)).toBe("12.5 QRL");
    expect(store.qrlAccounts.isLoading).toBe(false);
  });
});

describe("QrlStore token amounts", () => {
  beforeEach(() => {
    vi.spyOn(QrlStore.prototype, "initializeBlockchain").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  const token = `Q${"ef".repeat(64)}`;
  const to = `Q${"cd".repeat(64)}`;

  // The library sends a contract call's data as `input`.
  const callDataOf = (transaction: unknown) => {
    if (typeof transaction !== "object" || transaction === null) {
      return undefined;
    }
    if ("input" in transaction && typeof transaction.input === "string") {
      return transaction.input;
    }
    if ("data" in transaction && typeof transaction.data === "string") {
      return transaction.data;
    }
    return undefined;
  };

  const storeOnMockNode = () => {
    // The call data of every gas estimate the node was asked for.
    const estimated: string[] = [];
    // The parameters of every nonce the node was asked for.
    const nonceRequests: unknown[] = [];
    const { qrl } = new Web3({
      request: async ({
        method,
        params,
      }: {
        method: string;
        params?: unknown;
      }) => {
        if (method === "qrl_chainId") return "0x301825";
        if (method === "net_version") return "3151909";
        if (method === "qrl_getTransactionCount") {
          nonceRequests.push(params);
          return "0x3";
        }
        if (method === "qrl_estimateGas") {
          const [transaction]: unknown[] = Array.isArray(params) ? params : [];
          const callData = callDataOf(transaction);
          if (callData !== undefined) estimated.push(callData);
          return "0x5208";
        }
        throw new Error(`unexpected ${method}`);
      },
    });
    vi.spyOn(QrlStore.prototype, "getGasFeeData").mockResolvedValue({
      baseFeePerGas: 100n,
      maxPriorityFeePerGas: 100n,
      maxFeePerGas: 200n,
    });
    // The wallet's stored active chain is the one the node answers for.
    const blockchain = { ...DEFAULT_BLOCKCHAIN, chainId: "0x301825" };
    vi.spyOn(StorageUtil, "getActiveBlockChain").mockResolvedValue(blockchain);
    const store = new QrlStore();
    runInAction(() => {
      store.qrlInstance = qrl;
      store.qrlConnection = { ...store.qrlConnection, blockchain };
    });
    return { store, qrl, estimated, nonceRequests };
  };

  // transfer(address,uint256): the amount is the last 32 bytes of the call.
  const amountIn = (data: string | undefined) =>
    BigInt(`0x${(data ?? "").slice(-64)}`);

  it.each([
    [1.1, 18, 1100000000000000000n],
    [0.07, 2, 7n],
    [4.35, 2, 435n],
    [2.5, 18, 2500000000000000000n],
    // The send form hands the amount over as the text that was typed.
    ["1.1", 18, 1100000000000000000n],
    ["1.123456789012345678", 18, 1123456789012345678n],
  ])(
    "signs a transfer of %j with %d decimals for exactly %d base units",
    async (value, decimals, expected) => {
      const { store, qrl } = storeOnMockNode();
      // A throwaway account, made for this test run.
      const account = qrl.accounts.create();

      const result = await store.signQrc20Token(
        account.address,
        to,
        value,
        account.seed,
        token,
        decimals,
      );

      expect(result.error).toBe("");
      expect(amountIn(result.data)).toBe(expected);
      expect(result.rawTransaction).toMatch(/^0x02/);
    },
  );

  it("signs nothing for an amount with more decimal places than the token has", async () => {
    const { store, qrl } = storeOnMockNode();
    const account = qrl.accounts.create();

    const result = await store.signQrc20Token(
      account.address,
      to,
      1.234,
      account.seed,
      token,
      2,
    );

    expect(result.error).toContain("The amount has more than 2 decimal places");
    expect(result.rawTransaction).toBeUndefined();
  });

  it.each([
    [1.1, 18, 1100000000000000000n],
    [0.07, 2, 7n],
    // The fee selector passes the field's text while the user types.
    ["1.5", 18, 1500000000000000000n],
    ["0.07", 2, 7n],
  ])(
    "estimates gas for a transfer of %j with %d decimals with exactly %d base units",
    async (value, decimals, expected) => {
      const { store, estimated } = storeOnMockNode();
      const from = `Q${"ab".repeat(64)}`;

      await store.getQrc20TokenGas(from, to, value, token, decimals);

      expect(estimated.map(amountIn)).toEqual([expected]);
    },
  );

  // The value of a signed transaction, read back from its raw form.
  const valueIn = (rawTransaction: string | undefined) =>
    BigInt(
      qrlLibrary.accounts.TransactionFactory.fromSerializedData(
        hexToBytes(rawTransaction ?? ""),
      ).toJSON().value ?? "0x0",
    );

  it.each([
    ["1.1", 1100000000000000000n],
    ["0.123456789012345678", 123456789012345678n],
    // Below 0.000001 the library's own conversion refuses the number.
    ["0.0000001", 100000000000n],
    [0.0000001, 100000000000n],
    [2.5, 2500000000000000000n],
  ])(
    "signs a native transfer of %j quanta for exactly %d planck",
    async (value, expected) => {
      const { store, qrl } = storeOnMockNode();
      const account = qrl.accounts.create();

      const result = await store.signNativeToken(
        account.address,
        to,
        value,
        account.seed,
      );

      expect(result.error).toBe("");
      expect(result.value).toBe(expected.toString());
      expect(valueIn(result.rawTransaction)).toBe(expected);
    },
  );

  // A transaction still waiting for a block has to be counted, or the next
  // one signed reuses its nonce.
  describe("nonce", () => {
    const expectPendingNonceFor = (requests: unknown[], sender: string) => {
      expect(requests).toHaveLength(1);
      const [address, block]: unknown[] = Array.isArray(requests[0])
        ? requests[0]
        : [];
      expect(String(address).toLowerCase()).toBe(sender.toLowerCase());
      expect(block).toBe("pending");
    };

    it("is read at the pending block for a native transfer", async () => {
      const { store, qrl, nonceRequests } = storeOnMockNode();
      const account = qrl.accounts.create();

      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
      );

      expect(result.error).toBe("");
      expect(result.nonce).toBe(3);
      expectPendingNonceFor(nonceRequests, account.address);
    });

    it("is read at the pending block for a token transfer", async () => {
      const { store, qrl, nonceRequests } = storeOnMockNode();
      const account = qrl.accounts.create();

      const result = await store.signQrc20Token(
        account.address,
        to,
        "1",
        account.seed,
        token,
        18,
      );

      expect(result.error).toBe("");
      expect(result.nonce).toBe(3);
      expectPendingNonceFor(nonceRequests, account.address);
    });

    it("is read at the pending block for an NFT transfer", async () => {
      const { store, qrl, nonceRequests } = storeOnMockNode();
      const account = qrl.accounts.create();

      const result = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        token,
      );

      expect(result.error).toBe("");
      expect(result.nonce).toBe(3);
      expectPendingNonceFor(nonceRequests, account.address);
    });
  });

  const pendingTransfer = (
    from: string,
    fields: Partial<TransactionHistoryEntry>,
  ): TransactionHistoryEntry => ({
    id: "0xoriginal",
    from,
    to,
    amount: 0,
    tokenSymbol: "QRL",
    tokenName: "QRL",
    isQrc20Token: false,
    tokenContractAddress: "",
    tokenDecimals: 18,
    transactionHash: "0xoriginal",
    blockNumber: "",
    gasUsed: "",
    effectiveGasPrice: "",
    status: false,
    timestamp: 0,
    chainId: "0x301825",
    pendingStatus: "pending",
    nonce: 3,
    maxFeePerGas: "200",
    maxPriorityFeePerGas: "100",
    gasLimit: 21000,
    ...fields,
  });

  it("speeds a native transfer up with the value as it was signed", async () => {
    const { store, qrl } = storeOnMockNode();
    const account = qrl.accounts.create();

    // The number in the history entry has lost the last digits.
    const result = await store.signAndSendReplacementTransaction(
      pendingTransfer(account.address, {
        amount: Number("0.123456789012345678"),
        value: "123456789012345678",
      }),
      "speed-up",
      account.seed,
    );

    expect(result.error).toBe("");
    expect(valueIn(result.rawTransaction)).toBe(123456789012345678n);
  });

  it("speeds up a small native transfer of an entry that has the amount only", async () => {
    const { store, qrl } = storeOnMockNode();
    const account = qrl.accounts.create();

    const result = await store.signAndSendReplacementTransaction(
      pendingTransfer(account.address, { amount: 0.0000001 }),
      "speed-up",
      account.seed,
    );

    expect(result.error).toBe("");
    expect(valueIn(result.rawTransaction)).toBe(100000000000n);
  });

  it("returns the fees the replacement was signed with, bumped at least 10%", async () => {
    const { store, qrl } = storeOnMockNode();
    const account = qrl.accounts.create();

    const result = await store.signAndSendReplacementTransaction(
      pendingTransfer(account.address, {
        maxFeePerGas: "1000000000000",
        maxPriorityFeePerGas: "1000000000000",
      }),
      "speed-up",
      account.seed,
    );

    expect(result.error).toBe("");
    expect(BigInt(result.maxFeePerGas ?? "0")).toBeGreaterThanOrEqual(
      1100000000000n,
    );
    expect(BigInt(result.maxPriorityFeePerGas ?? "0")).toBeGreaterThanOrEqual(
      1100000000000n,
    );
  });
});

// Regression tests for the December 2026 audit: the wallet on a node whose
// every answer is the attacker's choice.
describe("QrlStore on a node that is not trusted", () => {
  beforeEach(() => {
    vi.spyOn(QrlStore.prototype, "initializeBlockchain").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  const to = `Q${"cd".repeat(64)}`;
  const contractAddress = `Q${"ef".repeat(64)}`;
  const WALLET_CHAIN_ID = "0x7e7e";

  const decode = (rawTransaction?: string) =>
    qrlLibrary.accounts.TransactionFactory.fromSerializedData(
      hexToBytes(rawTransaction ?? ""),
    ).toJSON();

  // A contract's answer of one number, encoded as the node returns it.
  const word = (value: bigint) =>
    new Web3().qrl.abi.encodeParameter("uint256", value);

  const storeOnNode = (answers: {
    chainId?: string;
    storedChainId?: string;
    connectedChainId?: string;
    nonce?: string;
    baseFee?: () => bigint;
    tip?: () => bigint;
    estimateGas?: string;
    head?: () => string;
    logs?: (params: unknown) => unknown[];
    // `block` is the block the call was made at, as the node receives it.
    call?: (data: string, block: unknown) => string;
  }) => {
    const calls: string[] = [];
    const { qrl } = new Web3({
      request: async ({
        method,
        params,
      }: {
        method: string;
        params?: unknown;
      }) => {
        calls.push(method);
        if (method === "qrl_chainId") return answers.chainId ?? WALLET_CHAIN_ID;
        if (method === "net_version") {
          return String(parseInt(answers.chainId ?? WALLET_CHAIN_ID, 16));
        }
        if (method === "qrl_getTransactionCount") return answers.nonce ?? "0x5";
        if (method === "qrl_maxPriorityFeePerGas") {
          return `0x${(answers.tip?.() ?? 2_000_000_000n).toString(16)}`;
        }
        if (method === "qrl_estimateGas") return answers.estimateGas ?? "0x5208";
        if (method === "qrl_getLogs" && answers.logs) return answers.logs(params);
        if (method === "qrl_call") {
          const [transaction]: unknown[] = Array.isArray(params) ? params : [];
          const callData =
            typeof transaction === "object" && transaction !== null
              ? "input" in transaction && typeof transaction.input === "string"
                ? transaction.input
                : "data" in transaction && typeof transaction.data === "string"
                  ? transaction.data
                  : ""
              : "";
          if (answers.call) {
            return answers.call(
              callData,
              Array.isArray(params) ? params[1] : undefined,
            );
          }
        }
        if (method === "qrl_getBlockByNumber") {
          const block = Array.isArray(params) && typeof params[0] === "string" && params[0] !== "latest"
            ? params[0]
            : answers.head?.() ?? "0x10";
          return {
            number: block,
            hash: `0x${block.slice(2).padStart(128, "0")}`,
            parentHash: `0x${"22".repeat(64)}`,
            baseFeePerGas: `0x${(answers.baseFee?.() ?? 10_000_000_000n).toString(16)}`,
            gasLimit: "0x1c9c380",
            gasUsed: "0x0",
            timestamp: "0x65000000",
            transactions: [],
          };
        }
        throw new Error(`unexpected ${method}`);
      },
    });
    vi.spyOn(StorageUtil, "getActiveBlockChain").mockResolvedValue({
      ...DEFAULT_BLOCKCHAIN,
      chainId: answers.storedChainId ?? WALLET_CHAIN_ID,
    });
    const store = new QrlStore();
    runInAction(() => {
      store.qrlInstance = qrl;
      store.qrlConnection = {
        ...store.qrlConnection,
        blockchain: {
          ...DEFAULT_BLOCKCHAIN,
          chainId: answers.connectedChainId ?? WALLET_CHAIN_ID,
        },
      };
    });
    return { store, qrl, calls, account: qrl.accounts.create() };
  };

  const historyEntry = (
    from: string,
    fields: Partial<TransactionHistoryEntry>,
  ): TransactionHistoryEntry => ({
    id: "0xoriginal",
    from,
    to,
    amount: 5,
    tokenSymbol: "QRL",
    tokenName: "QRL",
    isQrc20Token: false,
    tokenContractAddress: "",
    tokenDecimals: 18,
    transactionHash: "0xoriginal",
    blockNumber: "",
    gasUsed: "",
    effectiveGasPrice: "",
    status: false,
    timestamp: 1,
    chainId: WALLET_CHAIN_ID,
    pendingStatus: "pending",
    nonce: 9,
    maxFeePerGas: "12000000000",
    maxPriorityFeePerGas: "2000000000",
    gasLimit: 21000,
    value: "5000000000000000000",
    ...fields,
  });

  describe("chain ID (CIPH-QRLWEXT-1, -20)", () => {
    it("compares chain IDs by value, not by spelling", () => {
      expect(isSameChainId("0x7e7e", "0x7E7E")).toBe(true);
      expect(isSameChainId("0x7e7e", 32382n)).toBe(true);
      expect(isSameChainId("0x7e7e", "32382")).toBe(true);
      expect(isSameChainId("0x7e7e", "0x1")).toBe(false);
      expect(isSameChainId("", "")).toBe(false);
      expect(isSameChainId(undefined, undefined)).toBe(false);
      expect(isSameChainId("not a number", "not a number")).toBe(false);
    });

    it("signs a native transfer for the wallet's stored chain and reports it", async () => {
      const { store, account } = storeOnNode({});

      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
      );

      expect(result.error).toBe("");
      expect(result.chainId).toBe(WALLET_CHAIN_ID);
      expect(BigInt(decode(result.rawTransaction).chainId ?? "0x0")).toBe(
        BigInt(WALLET_CHAIN_ID),
      );
    });

    it("signs nothing when the node reports another chain than the wallet's", async () => {
      // The wallet is on the testnet; the node answers as mainnet.
      const { store, account } = storeOnNode({ chainId: "0x1", nonce: "0x2a" });

      const native = await store.signNativeToken(
        account.address,
        to,
        "1000",
        account.seed,
        { tier: "market" },
      );
      const token = await store.signQrc20Token(
        account.address,
        to,
        "1",
        account.seed,
        contractAddress,
        18,
      );
      const nft = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
      );
      const replacement = await store.signAndSendReplacementTransaction(
        historyEntry(account.address, {}),
        "speed-up",
        account.seed,
      );

      for (const result of [native, token, nft, replacement]) {
        expect(result.rawTransaction).toBeUndefined();
        expect(result.transactionHash).toBeUndefined();
        expect(result.error).toContain(
          "The network node reports chain ID 1, but the wallet's active chain is 0x7e7e",
        );
      }
    });

    it("signs nothing when the active chain was changed in another window", async () => {
      // Storage says mainnet; this page is still connected to the testnet.
      const { store, account } = storeOnNode({ storedChainId: "0x1" });

      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
      );

      expect(result.rawTransaction).toBeUndefined();
      expect(result.error).toContain("The active chain was changed to 0x1");
    });

    it("refuses a replacement for an entry of another chain", async () => {
      const { store, account } = storeOnNode({});

      const result = await store.signAndSendReplacementTransaction(
        historyEntry(account.address, { chainId: "0x1" }),
        "speed-up",
        account.seed,
      );

      expect(result.rawTransaction).toBeUndefined();
      expect(result.error).toContain(
        "This transaction was made on chain 0x1, but the wallet's active chain is 0x7e7e",
      );
    });

    it("signs a replacement for the entry's chain", async () => {
      const { store, account } = storeOnNode({});

      const result = await store.signAndSendReplacementTransaction(
        historyEntry(account.address, { chainId: "0x7E7E" }),
        "cancel",
        account.seed,
      );

      expect(result.error).toBe("");
      expect(result.chainId).toBe(WALLET_CHAIN_ID);
      const signed = decode(result.rawTransaction);
      expect(BigInt(signed.chainId ?? "0x0")).toBe(BigInt(WALLET_CHAIN_ID));
      expect(BigInt(signed.nonce ?? "0x0")).toBe(9n);
      expect(String(signed.to).toLowerCase()).toBe(
        account.address.toLowerCase(),
      );
      expect(BigInt(signed.value ?? "0x0")).toBe(0n);
    });
  });

  describe("fees (CIPH-QRLWEXT-3)", () => {
    it("signs nothing when the node raises the fee after it was displayed", async () => {
      let tip = 2_000_000_000n;
      const { store, account } = storeOnNode({ tip: () => tip });

      const { quote, fee } = await store.getNativeTokenFeeQuote({
        tier: "market",
      });
      expect(fee).toBe("0.000273");
      // The node now asks for a tip of 0.04 quanta per unit of gas.
      tip = 4n * 10n ** 16n;
      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
        { feeQuote: quote },
      );

      expect(result.rawTransaction).toBeUndefined();
      expect(result.errorCode).toBe("FEE_CHANGED");
    });

    it("signs the displayed fee values when the network asks no more", async () => {
      let tip = 2_000_000_000n;
      const { store, account } = storeOnNode({ tip: () => tip });

      const { quote } = await store.getNativeTokenFeeQuote({ tier: "market" });
      tip = 1_000_000_000n;
      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
        { feeQuote: quote },
      );

      expect(result.error).toBe("");
      const signed = decode(result.rawTransaction);
      expect(BigInt(signed.maxFeePerGas ?? "0x0")).toBe(quote.maxFeePerGas);
      expect(BigInt(signed.maxPriorityFeePerGas ?? "0x0")).toBe(
        quote.maxPriorityFeePerGas,
      );
      expect(BigInt(signed.gasLimit ?? "0x0")).toBe(BigInt(quote.gasLimit));
      expect(result.maxFeePerGas).toBe(quote.maxFeePerGas.toString());
    });

    it("follows a rise of the network fee only within the drift bound", async () => {
      let baseFee = 10_000_000_000n;
      const { store, account } = storeOnNode({ baseFee: () => baseFee });

      const { quote } = await store.getNativeTokenFeeQuote({ tier: "market" });
      baseFee = 15_000_000_000n;
      const result = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
        { feeQuote: quote },
      );

      expect(result.error).toBe("");
      const signedMaxFee = BigInt(
        decode(result.rawTransaction).maxFeePerGas ?? "0x0",
      );
      expect(signedMaxFee).toBeGreaterThan(quote.maxFeePerGas);
      expect(signedMaxFee).toBeLessThanOrEqual(quote.maxFeePerGas * 2n);
    });

    it("signs no fee above the bound unless that figure was confirmed", async () => {
      // No fee was displayed, and the node asks for 0.04 quanta per gas.
      const { store, account } = storeOnNode({ tip: () => 4n * 10n ** 16n });

      const refused = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
      );

      expect(refused.rawTransaction).toBeUndefined();
      expect(refused.errorCode).toBe("FEE_ABOVE_BOUND");
      const refusedMaxFee = BigInt(refused.refusedMaxFee ?? "0");
      expect(refusedMaxFee).toBeGreaterThan(MAX_UNCONFIRMED_FEE_PLANCK);

      const stillRefused = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
        { confirmedMaxFee: refusedMaxFee - 1n },
      );
      expect(stillRefused.errorCode).toBe("FEE_ABOVE_BOUND");

      const confirmed = await store.signNativeToken(
        account.address,
        to,
        "1",
        account.seed,
        { tier: "market" },
        { confirmedMaxFee: refusedMaxFee },
      );
      expect(confirmed.error).toBe("");
      expect(confirmed.rawTransaction).toMatch(/^0x02/);
    });

    it("refuses an NFT gas estimate above the cap", async () => {
      // The node estimates 30,000,000 gas.
      const { store, account } = storeOnNode({ estimateGas: "0x1c9c380" });

      const result = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
      );

      expect(result.rawTransaction).toBeUndefined();
      expect(result.error).toContain(
        `above the wallet's maximum of ${MAX_NFT_GAS_LIMIT.toString()}`,
      );
      await expect(
        store.getNftTransferFeeQuote(account.address, to, "7", contractAddress),
      ).rejects.toThrow("above the wallet's maximum");
    });

    it("signs an NFT transfer with the gas limit and fees that were displayed", async () => {
      // 100,000 gas estimated: 120,000 with the buffer.
      const { store, account } = storeOnNode({ estimateGas: "0x186a0" });

      const { quote } = await store.getNftTransferFeeQuote(
        account.address,
        to,
        "7",
        contractAddress,
      );
      expect(quote.gasLimit).toBe(120000);
      const result = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
        undefined,
        { feeQuote: quote },
      );

      expect(result.error).toBe("");
      const signed = decode(result.rawTransaction);
      expect(BigInt(signed.gasLimit ?? "0x0")).toBe(120000n);
      expect(BigInt(signed.maxFeePerGas ?? "0x0")).toBe(quote.maxFeePerGas);
      expect(String(signed.to).toLowerCase()).toBe(
        contractAddress.toLowerCase(),
      );
    });
  });

  describe("replacements (CIPH-QRLWEXT-12, -30)", () => {
    it("sends the speed-up of an NFT transfer to the contract, not to the receiver", async () => {
      const { store, account } = storeOnNode({});
      const original = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
      );
      expect(original.error).toBe("");
      // The history entry as the NFT send screen builds it.
      const entry = historyEntry(account.address, {
        amount: 0,
        tokenContractAddress: contractAddress,
        isQrc20Token: false,
        nonce: original.nonce,
        maxFeePerGas: original.maxFeePerGas,
        maxPriorityFeePerGas: original.maxPriorityFeePerGas,
        gasLimit: original.gasLimit,
        data: original.data,
        value: undefined,
      });

      const replacement = await store.signAndSendReplacementTransaction(
        entry,
        "speed-up",
        account.seed,
      );

      expect(replacement.error).toBe("");
      const signed = decode(replacement.rawTransaction);
      expect(String(signed.to).toLowerCase()).toBe(
        contractAddress.toLowerCase(),
      );
      expect(signed.data).toBe(original.data);
      expect(BigInt(signed.value ?? "0x0")).toBe(0n);
    });

    it("signs exactly the fee values the replacement quote gave", async () => {
      // The original was signed with more than the network now quotes.
      const { store, account } = storeOnNode({});
      const entry = historyEntry(account.address, {
        maxFeePerGas: "200000000000",
        maxPriorityFeePerGas: "100000000000",
      });

      const quote = await store.getReplacementFeeQuote(entry, "speed-up", {
        tier: "aggressive",
      });
      // At least 10% above the original's values, not the network's quote.
      expect(quote.maxFeePerGas).toBe(220000000000n);
      expect(quote.maxPriorityFeePerGas).toBe(110000000000n);
      expect(quote.gasLimit).toBe(21000);

      const result = await store.signAndSendReplacementTransaction(
        entry,
        "speed-up",
        account.seed,
        { tier: "aggressive" },
        { feeQuote: quote },
      );

      expect(result.error).toBe("");
      const signed = decode(result.rawTransaction);
      expect(BigInt(signed.maxFeePerGas ?? "0x0")).toBe(quote.maxFeePerGas);
      expect(BigInt(signed.maxPriorityFeePerGas ?? "0x0")).toBe(
        quote.maxPriorityFeePerGas,
      );
      expect(BigInt(signed.gasLimit ?? "0x0")).toBe(BigInt(quote.gasLimit));
      expect(result.gasLimit).toBe(quote.gasLimit);
    });

    it("signs no replacement fee above the bound unless that figure was confirmed", async () => {
      const { store, account } = storeOnNode({ tip: () => 4n * 10n ** 16n });
      const entry = historyEntry(account.address, {});
      const quote = await store.getReplacementFeeQuote(entry, "cancel");

      const refused = await store.signAndSendReplacementTransaction(
        entry,
        "cancel",
        account.seed,
        undefined,
        { feeQuote: quote },
      );
      expect(refused.rawTransaction).toBeUndefined();
      expect(refused.errorCode).toBe("FEE_ABOVE_BOUND");

      const confirmed = await store.signAndSendReplacementTransaction(
        entry,
        "cancel",
        account.seed,
        undefined,
        {
          feeQuote: quote,
          confirmedMaxFee: BigInt(quote.gasLimit) * quote.maxFeePerGas,
        },
      );
      expect(confirmed.error).toBe("");
    });
  });

  describe("recipients and senders (CIPH-QRLWEXT-29, -39)", () => {
    const zeroAddress = `Q${"0".repeat(128)}`;

    it("signs nothing for the zero address", async () => {
      const { store, account } = storeOnNode({});

      const native = await store.signNativeToken(
        account.address,
        zeroAddress,
        "1",
        account.seed,
      );
      const token = await store.signQrc20Token(
        account.address,
        zeroAddress,
        "1",
        account.seed,
        contractAddress,
        18,
      );
      const nft = await store.signNftTransfer(
        account.address,
        zeroAddress,
        "7",
        account.seed,
        contractAddress,
      );

      for (const result of [native, token, nft]) {
        expect(result.rawTransaction).toBeUndefined();
        expect(result.error).toContain(
          "The zero address cannot be a recipient",
        );
      }
    });

    it("returns no token or NFT transaction whose recovered sender is not the account", async () => {
      const { store, qrl, account } = storeOnNode({});
      vi.spyOn(qrl.accounts, "recoverTransaction").mockReturnValue(
        `Q${"ab".repeat(64)}`,
      );

      const token = await store.signQrc20Token(
        account.address,
        to,
        "1",
        account.seed,
        contractAddress,
        18,
      );
      const nft = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
      );

      for (const result of [token, nft]) {
        expect(result.rawTransaction).toBeUndefined();
        expect(result.error).toContain("Signed transaction sender mismatch");
      }
    });

    it("does not log the details of an NFT transfer", async () => {
      const log = vi.spyOn(console, "log").mockImplementation(() => {});
      const { store, account } = storeOnNode({});

      const result = await store.signNftTransfer(
        account.address,
        to,
        "7",
        account.seed,
        contractAddress,
      );

      expect(result.error).toBe("");
      expect(log).not.toHaveBeenCalled();
    });
  });

  describe("contract answers (CIPH-QRLWEXT-18, -31)", () => {
    it("finds non-Enumerable holdings from transfers and caches per owner", async () => {
      const { qrl } = new Web3();
      const collection = new qrl.Contract(QRC_721_CONTRACT_ABI, contractAddress);
      const owner = `Q${"ab".repeat(64)}`;
      const balance = collection.methods.balanceOf(owner).encodeABI().slice(0, 10);
      const ownerOf = collection.methods.ownerOf(0).encodeABI().slice(0, 10);
      const signature = qrl.abi.encodeEventSignature("Transfer(address,address,uint256)");
      const addressWord = (address: string) => qrl.abi.encodeParameter("address", address);
      const id = 2n ** 200n;
      const history = [2n, 3n, id, id, id].map((tokenId, index) => ({
        address: contractAddress,
        topics: index === 3
          ? [signature, addressWord(owner), addressWord(to), word(tokenId)]
          : [signature, addressWord(to), addressWord(owner), word(tokenId)],
        data: "0x",
        blockNumber: "0x1",
        logIndex: `0x${index.toString(16)}`,
        transactionIndex: "0x0",
        transactionHash: `0x${"33".repeat(64)}`,
        blockHash: `0x${"44".repeat(64)}`,
      }));
      const logs = vi.fn((params: unknown) => {
        const [{ topics }] = params as { topics: (string | null)[] }[];
        return history.filter((log) =>
          topics.every((topic, i) => !topic || topic === log.topics[i]),
        );
      });
      let head = "0x10";
      // The block of every balance read.
      const balanceBlocks: unknown[] = [];
      const { store } = storeOnNode({
        head: () => head,
        logs,
        call: (data, block) => {
          if (data.startsWith(balance)) {
            balanceBlocks.push(block);
            return word(1n);
          }
          if (!data.startsWith(ownerOf)) return word(0n);
          if (data.endsWith("3")) throw new Error("burned");
          return addressWord(data.endsWith("2") ? to : owner);
        },
      });
      runInAction(() => { store.activeAccount = { accountAddress: owner }; });
      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual([String(id)]);
      // One read to see whether there is anything to scan for, and one at
      // the block the scan is pinned to.
      expect(balanceBlocks).toEqual(["latest", "0x10"]);
      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual([String(id)]);
      expect(logs).toHaveBeenCalledTimes(2);
      expect(logs).toHaveBeenCalledWith([expect.objectContaining({
        fromBlock: "0x0", toBlock: "0x10",
        topics: [signature, null, addressWord(owner), null],
      })]);

      runInAction(() => { store.activeAccount = { accountAddress: to }; });
      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual([]);
      expect(logs).toHaveBeenCalledTimes(4);

      // The balance is unchanged but the held ID has changed.
      head = "0x11";
      history.splice(0, history.length,
        { ...history[3], blockNumber: head },
        { ...history[4], blockNumber: head, topics: [signature, addressWord(to), addressWord(owner), word(0n)] },
      );
      runInAction(() => { store.activeAccount = { accountAddress: owner }; });
      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual(["0"]);
      expect(logs).toHaveBeenCalledWith([expect.objectContaining({
        fromBlock: head, toBlock: head,
      })]);
    });

    it("reads balance, transfers and owners at the block it captured first", async () => {
      const { qrl } = new Web3();
      const collection = new qrl.Contract(QRC_721_CONTRACT_ABI, contractAddress);
      const owner = `Q${"ab".repeat(64)}`;
      const balance = collection.methods.balanceOf(owner).encodeABI().slice(0, 10);
      const ownerOf = collection.methods.ownerOf(0).encodeABI().slice(0, 10);
      const signature = qrl.abi.encodeEventSignature("Transfer(address,address,uint256)");
      const addressWord = (address: string) => qrl.abi.encodeParameter("address", address);
      // Token 5 arrives in block 0x10 and leaves again in block 0x11.
      const received = {
        address: contractAddress,
        topics: [signature, addressWord(to), addressWord(owner), word(5n)],
        data: "0x",
        blockNumber: "0x10",
        logIndex: "0x0",
        transactionIndex: "0x0",
        transactionHash: `0x${"33".repeat(64)}`,
        blockHash: `0x${"44".repeat(64)}`,
      };
      let head = "0x10";
      const blocks: { balance: unknown[]; ownerOf: unknown[]; logs: unknown[] } = {
        balance: [],
        ownerOf: [],
        logs: [],
      };
      const { store } = storeOnNode({
        head: () => head,
        logs: (params) => {
          const [{ topics, toBlock }] = params as {
            topics: (string | null)[];
            toBlock: string;
          }[];
          blocks.logs.push(toBlock);
          // The chain moves on while the scan is running.
          head = "0x11";
          return [received].filter((log) =>
            topics.every((topic, i) => !topic || topic === log.topics[i]),
          );
        },
        call: (data, block) => {
          const atCapturedBlock = block === "0x10";
          if (data.startsWith(balance)) {
            blocks.balance.push(block);
            // Held at 0x10, gone by 0x11 (and by "latest" after that).
            return word(atCapturedBlock || head === "0x10" ? 1n : 0n);
          }
          if (!data.startsWith(ownerOf)) return word(0n);
          blocks.ownerOf.push(block);
          return addressWord(atCapturedBlock ? owner : to);
        },
      });
      runInAction(() => { store.activeAccount = { accountAddress: owner }; });

      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual(["5"]);
      expect(blocks.balance).toEqual(["latest", "0x10"]);
      expect(blocks.logs).toEqual(["0x10", "0x10"]);
      expect(blocks.ownerOf).toEqual(["0x10"]);
    });

    it("returns nothing when the balance at the captured block is zero", async () => {
      const { qrl } = new Web3();
      const collection = new qrl.Contract(QRC_721_CONTRACT_ABI, contractAddress);
      const owner = `Q${"ab".repeat(64)}`;
      const balance = collection.methods.balanceOf(owner).encodeABI().slice(0, 10);
      const logs = vi.fn(() => []);
      const { store } = storeOnNode({
        logs,
        // One token at "latest" when first asked, none at the captured block.
        call: (data, block) =>
          word(data.startsWith(balance) && block === "latest" ? 1n : 0n),
      });
      runInAction(() => { store.activeAccount = { accountAddress: owner }; });

      expect(await store.getOwnedNftTokenIds(contractAddress)).toEqual([]);
      expect(logs).not.toHaveBeenCalled();
    });

    it("stops enumerating an NFT collection at the cap", async () => {
      const selectors = new Web3().qrl;
      const collection = new selectors.Contract(
        QRC_721_CONTRACT_ABI,
        contractAddress,
      );
      const owner = `Q${"ab".repeat(64)}`;
      const selector = (data: string) => data.slice(0, 10);
      const tokenOfOwnerByIndex = selector(
        collection.methods.tokenOfOwnerByIndex(owner, 0).encodeABI(),
      );
      const balanceOf = selector(
        collection.methods.balanceOf(owner).encodeABI(),
      );
      let enumerated = 0;
      const { store } = storeOnNode({
        call: (data) => {
          if (selector(data) === tokenOfOwnerByIndex) {
            enumerated++;
            return word(BigInt(enumerated));
          }
          // The contract claims a balance of 2 ** 200 tokens.
          if (selector(data) === balanceOf) return word(2n ** 200n);
          // supportsInterface: true.
          return word(1n);
        },
      });
      runInAction(() => {
        store.activeAccount = { accountAddress: owner };
      });

      const tokenIds = await store.getOwnedNftTokenIds(contractAddress);

      expect(tokenIds).toHaveLength(MAX_NFT_TOKEN_ENUMERATION);
      expect(enumerated).toBe(MAX_NFT_TOKEN_ENUMERATION);
    });

    const tokenNode = (decimals: bigint, balance: bigint, supply: bigint) => {
      const { qrl: encoder } = new Web3();
      const token = new encoder.Contract(QRC_20_CONTRACT_ABI, contractAddress);
      const owner = `Q${"ab".repeat(64)}`;
      const selector = (data: string) => data.slice(0, 10);
      const answersBySelector: Record<string, string> = {
        [selector(token.methods.name().encodeABI())]:
          encoder.abi.encodeParameter("string", "Token"),
        [selector(token.methods.symbol().encodeABI())]:
          encoder.abi.encodeParameter("string", "TKN"),
        [selector(token.methods.decimals().encodeABI())]: word(decimals),
        [selector(token.methods.totalSupply().encodeABI())]: word(supply),
        [selector(token.methods.balanceOf(owner).encodeABI())]: word(balance),
      };
      const { store } = storeOnNode({
        call: (data) => answersBySelector[selector(data)] ?? "0x",
      });
      runInAction(() => {
        store.activeAccount = { accountAddress: owner };
      });
      return store;
    };

    it("writes a token balance from the integer, digit for digit", async () => {
      const store = tokenNode(
        18n,
        999999999999999999n,
        1999999999999999999999n,
      );

      const details = await store.getQrc20TokenDetails(contractAddress);

      expect(details.error).toBe("");
      expect(details.token?.balance).toBe("0.999999999999999999");
      expect(details.token?.totalSupply).toBe("1999.999999999999999999");
      expect(details.token?.decimals).toBe(18n);
    });

    it("refuses a token whose decimals are out of range", async () => {
      const store = tokenNode(400n, 10n ** 30n, 10n ** 30n);

      const details = await store.getQrc20TokenDetails(contractAddress);

      expect(details.token).toBeUndefined();
      expect(details.error).not.toBe("");
    });
  });

  it("keeps the constant for an NFT gas limit the node cannot estimate", async () => {
    const { store, account } = storeOnNode({});
    const { quote } = await store.getNftTransferFeeQuote(
      account.address,
      to,
      "7",
      contractAddress,
      { tier: "advanced", gasLimit: NFT_UNITS_OF_GAS },
    );
    expect(quote.gasLimit).toBe(NFT_UNITS_OF_GAS);
  });
});

describe("QrlStore active account", () => {
  const first = `Q${"ab".repeat(64)}`;
  const second = `Q${"cd".repeat(64)}`;

  beforeEach(() => {
    vi.spyOn(QrlStore.prototype, "initializeBlockchain").mockResolvedValue();
    vi.spyOn(QrlStore.prototype, "fetchAccounts").mockResolvedValue();
    vi.spyOn(StorageUtil, "setActiveAccount").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  it("adds the account to the list in one locked update", async () => {
    // What another window stored after this one last read the list.
    const stored = [first];
    const update = vi
      .spyOn(StorageUtil, "updateAllAccounts")
      .mockImplementation((change) => {
        stored.splice(0, stored.length, ...change([...stored]));
        return Promise.resolve();
      });
    const write = vi.spyOn(StorageUtil, "setAllAccounts").mockResolvedValue();
    const store = new QrlStore();

    await store.setActiveAccount(second);
    await store.setActiveAccount(second);

    expect(stored).toEqual([first, second]);
    expect(update).toHaveBeenCalledTimes(2);
    // The list is never written from a copy read outside the lock.
    expect(write).not.toHaveBeenCalled();
    expect(store.activeAccount.accountAddress).toBe(second);
  });

  it("leaves the list alone when it cannot be read or no account is given", async () => {
    const update = vi
      .spyOn(StorageUtil, "updateAllAccounts")
      .mockRejectedValue(new Error("storage failed"));
    const write = vi.spyOn(StorageUtil, "setAllAccounts").mockResolvedValue();
    const store = new QrlStore();

    // The store wraps its methods, so the calls are read from the spy on the
    // prototype.
    const refresh = vi.mocked(QrlStore.prototype.fetchAccounts);
    const refreshesBefore = refresh.mock.calls.length;

    await expect(store.setActiveAccount(first)).rejects.toThrow(
      "storage failed",
    );
    // The accounts shown are still refreshed, and nothing was written empty.
    expect(refresh).toHaveBeenCalledTimes(refreshesBefore + 1);
    expect(write).not.toHaveBeenCalled();

    update.mockClear();
    await store.setActiveAccount(undefined);
    expect(update).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
  });
});

describe("QrlStore NFT collection lookup", () => {
  const contractAddress = `Q${"ef".repeat(64)}`;

  beforeEach(() => {
    vi.spyOn(QrlStore.prototype, "initializeBlockchain").mockResolvedValue();
  });

  afterEach(() => vi.restoreAllMocks());

  // A store whose node answers the interface check as given.
  const storeWhoseInterfaceCheck = (call: () => Promise<boolean>) => {
    const store = new QrlStore();
    runInAction(() => {
      store.qrlInstance = {
        Contract: class {
          methods = { supportsInterface: () => ({ call }) };
        },
      } as any;
    });
    return store;
  };

  it("reports the contract's own no when the interface check returns false", async () => {
    const store = storeWhoseInterfaceCheck(async () => false);

    expect(await store.getNftCollectionDetails(contractAddress)).toEqual({
      error: NOT_QRC_721_ERROR,
    });
  });

  it("reports the contract's own no when the interface check reverts", async () => {
    // What the library throws for a reverted call: a contract without
    // ERC-165, as most QRC-20 tokens are.
    const store = storeWhoseInterfaceCheck(() =>
      Promise.reject(
        Object.assign(new Error("execution reverted"), { code: 310 }),
      ),
    );

    expect(await store.getNftCollectionDetails(contractAddress)).toEqual({
      error: NOT_QRC_721_ERROR,
    });
  });

  it("does not report a no when the node could not be asked", async () => {
    const store = storeWhoseInterfaceCheck(() =>
      Promise.reject(Object.assign(new Error("fetch failed"), { code: 500 })),
    );

    const { collection, error } =
      await store.getNftCollectionDetails(contractAddress);
    expect(collection).toBeUndefined();
    expect(error).not.toBe(NOT_QRC_721_ERROR);
    expect(error).not.toBe("");
  });
});

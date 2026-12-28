import {
  BlockchainDataType,
  DEFAULT_BLOCKCHAIN,
} from "@/configuration/qrlBlockchainConfig";
import { NATIVE_TOKEN_UNITS_OF_GAS } from "@/constants/nativeToken";
import {
  QRC_721_CONTRACT_ABI,
  ERC_721_INTERFACE_ID,
  ERC_721_ENUMERABLE_INTERFACE_ID,
  NFT_UNITS_OF_GAS,
  NOT_QRC_721_ERROR,
} from "@/constants/nftToken";
import {
  QRC_20_CONTRACT_ABI,
  QRC_20_TOKEN_UNITS_OF_GAS,
} from "@/constants/qrc20Token";
import { formatTokenUnits } from "@/functions/formatTokenUnits";
import { getOptimalTokenBalance } from "@/functions/getOptimalTokenBalance";
import { quantaToPlanck, toTokenBaseUnits } from "@/functions/toTokenBaseUnits";
import {
  assertFeeWithinBound,
  FeeGuardError,
  type FeeGuardErrorCode,
  type FeeQuote,
  type FeeSigningOptions,
  resolveSigningFees,
} from "@/functions/transactionFeeGuard";
import type { GasFeeOverrides } from "@/types/gasFee";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import AddressUtil from "@/utilities/addressUtil";
import StorageUtil from "@/utilities/storageUtil";
import Web3, {
  Web3QRLInterface,
  utils,
} from "@theqrl/web3";
import { action, makeAutoObservable, observable, runInAction } from "mobx";

/** The balance of an account whose balance could not be fetched. */
export const BALANCE_UNAVAILABLE = "Unavailable";

/**
 * The largest gas limit the wallet signs for an NFT transfer from a node's
 * estimate. A node that estimates more is refused: the estimate decides how
 * much the signature lets the transfer spend.
 */
export const MAX_NFT_GAS_LIMIT = NFT_UNITS_OF_GAS * 10;

/** The most token IDs read from one collection for one account. */
export const MAX_NFT_TOKEN_ENUMERATION = 100;

/** The chain ID as a number, from "0x7e7e" or "32382". */
const chainIdValue = (chainId: unknown): bigint | undefined => {
  try {
    if (typeof chainId === "bigint") return chainId;
    if (typeof chainId === "number" && Number.isSafeInteger(chainId)) {
      return BigInt(chainId);
    }
    if (typeof chainId === "string" && chainId.trim() !== "") {
      return BigInt(chainId.trim());
    }
  } catch {
    // Not a number: no chain ID.
  }
  return undefined;
};

/** True when both name the same chain, whatever their notation or case. */
export const isSameChainId = (first: unknown, second: unknown): boolean => {
  const firstValue = chainIdValue(first);
  return firstValue !== undefined && firstValue === chainIdValue(second);
};

type SignResultType = {
  transactionHash?: string;
  rawTransaction?: string;
  error: string;
  /** Set when the fee guard refused, so the form can ask for confirmation. */
  errorCode?: FeeGuardErrorCode;
  /** The total fee in planck that the fee guard refused. */
  refusedMaxFee?: string;
  nonce?: number;
  maxFeePerGas?: string;
  maxPriorityFeePerGas?: string;
  gasLimit?: number;
  data?: string;
  value?: string;
  /** The chain ID the transaction was signed for, as the chain record has it. */
  chainId?: string;
};

const feeGuardFields = (error: unknown) =>
  error instanceof FeeGuardError
    ? { errorCode: error.code, refusedMaxFee: error.maxFee.toString() }
    : {};

type ActiveAccountType = {
  accountAddress: string;
};

type QrlAccountType = {
  accountAddress: string;
  accountBalance: string;
};

type QrlAccountsType = {
  accounts: QrlAccountType[];
  isLoading: boolean;
};

// The library's code for a call the contract reverted
// (ContractExecutionError, ERR_CONTRACT_EXECUTION_REVERTED). Read from the
// error's `code` and not with `instanceof`: more than one copy of the errors
// package is installed.
const CONTRACT_EXECUTION_REVERTED_CODE = 310;

const isContractRevert = (error: unknown): boolean =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  error.code === CONTRACT_EXECUTION_REVERTED_CODE;

// Scope the cache to this provider. A chain switch creates a fresh instance.
type NftSnapshot = {
  block: bigint;
  hash: string;
  ids: string[];
};
const nftHoldings = new WeakMap<Web3QRLInterface, Map<string, NftSnapshot>>();

class QrlStore {
  qrlInstance?: Web3QRLInterface;
  qrlConnection = {
    isConnected: false,
    isLoading: false,
    blockchain: DEFAULT_BLOCKCHAIN,
  };
  qrlAccounts: QrlAccountsType = { accounts: [], isLoading: false };
  activeAccount: ActiveAccountType = { accountAddress: "" };

  constructor() {
    makeAutoObservable(this, {
      initializeBlockchain: action.bound,
      qrlInstance: observable.struct,
      qrlConnection: observable.struct,
      qrlAccounts: observable.struct,
      activeAccount: observable.struct,
      refreshBlockchainData: action.bound,
      selectBlockchain: action.bound,
      setActiveAccount: action.bound,
      fetchQrlConnection: action.bound,
      fetchAccounts: action.bound,
      getGasFeeData: action.bound,
      getSigningChainId: action.bound,
      getSigningFees: action.bound,
      getNativeTokenFeeQuote: action.bound,
      getQrc20TokenFeeQuote: action.bound,
      getNftTransferFeeQuote: action.bound,
      getReplacementFeeQuote: action.bound,
      getAccountBalance: action.bound,
      getNativeTokenGas: action.bound,
      signNativeToken: action.bound,
      getQrc20TokenDetails: action.bound,
      getQrc20TokenGas: action.bound,
      signQrc20Token: action.bound,
      signAndSendReplacementTransaction: action.bound,
      getTransactionReceipt: action.bound,
      sendRawTransaction: action.bound,
      getNftCollectionDetails: action.bound,
      getOwnedNftTokenIds: action.bound,
      getNftTokenUri: action.bound,
      getNftTransferGas: action.bound,
      signNftTransfer: action.bound,
    });
    this.initializeBlockchain();
  }

  async initializeBlockchain() {
    await this.refreshBlockchainData();
    const qrlHttpProvider = new Web3.providers.HttpProvider(
      this.qrlConnection.blockchain.defaultRpcUrl || "http://localhost",
    );
    const { qrl } = new Web3({ provider: qrlHttpProvider });
    this.qrlInstance = qrl;

    await this.fetchQrlConnection();
    await this.fetchAccounts();
    await this.validateActiveAccount();
  }

  async addChain(chainData: BlockchainDataType) {
    const newChain: BlockchainDataType = {
      ...chainData,
      chainId: chainData?.chainId?.trim(),
      chainName: chainData?.chainName?.trim()?.substring(0, 100),
    };
    const blockchains = await StorageUtil.getAllBlockChains();
    const chainFound = !!blockchains.find(
      (chain) => chain.chainId.toLowerCase() === newChain.chainId.toLowerCase(),
    );
    return { chainFound, updatedChainList: [...blockchains, newChain] };
  }

  async editChain(chainData: BlockchainDataType) {
    const editedChain = {
      ...chainData,
      chainId: chainData?.chainId?.trim(),
      chainName: chainData?.chainName?.trim()?.substring(0, 100),
    };
    const blockchains = await StorageUtil.getAllBlockChains();
    const updatedChainList: BlockchainDataType[] = blockchains.map((chain) =>
      chain.chainId.toLowerCase() === editedChain?.chainId?.toLowerCase()
        ? { ...chain, ...editedChain }
        : chain,
    );
    return { updatedChainList };
  }

  async refreshBlockchainData() {
    const blockchain = await StorageUtil.getActiveBlockChain();
    this.qrlConnection = { ...this.qrlConnection, blockchain };
  }

  async selectBlockchain(chainId: string) {
    await StorageUtil.setActiveBlockChain(chainId);
    await this.initializeBlockchain();
  }

  async setActiveAccount(activeAccount?: string) {
    await StorageUtil.setActiveAccount(activeAccount);
    this.activeAccount = {
      ...this.activeAccount,
      accountAddress: activeAccount ?? "",
    };

    try {
      if (activeAccount) {
        // The read and the write of the list are one locked operation, so an
        // account another window adds in between is kept. A list that cannot
        // be read is left as it is, not written back empty.
        await StorageUtil.updateAllAccounts((accountList) => [
          ...new Set([...accountList, activeAccount]),
        ]);
      }
    } finally {
      await this.fetchAccounts();
    }
  }

  async fetchQrlConnection() {
    this.qrlConnection = { ...this.qrlConnection, isLoading: true };
    try {
      const isListening = (await this.qrlInstance?.net.isListening()) ?? false;
      runInAction(() => {
        this.qrlConnection = {
          ...this.qrlConnection,
          isConnected: isListening,
        };
      });
    } catch {
      runInAction(() => {
        this.qrlConnection = { ...this.qrlConnection, isConnected: false };
      });
    } finally {
      runInAction(() => {
        this.qrlConnection = { ...this.qrlConnection, isLoading: false };
      });
    }
  }

  async fetchAccounts() {
    this.qrlAccounts = { ...this.qrlAccounts, isLoading: true };

    try {
      const storedAccountsList = await StorageUtil.getAllAccounts();
      const accountsWithBalance: QrlAccountsType["accounts"] =
        await Promise.all(
          storedAccountsList.map(async (account) => {
            const unavailableAccount = {
              accountAddress: account,
              accountBalance: BALANCE_UNAVAILABLE,
            };
            try {
              const accountBalance =
                (await this.qrlInstance?.getBalance(account)) ?? BigInt(0);
              return {
                accountAddress: account,
                accountBalance: getOptimalTokenBalance(
                  utils.fromPlanck(accountBalance, "quanta"),
                ),
              };
            } catch {
              return unavailableAccount;
            }
          }),
        );
      runInAction(() => {
        this.qrlAccounts = {
          ...this.qrlAccounts,
          accounts: accountsWithBalance,
        };
      });
    } finally {
      runInAction(() => {
        this.qrlAccounts = { ...this.qrlAccounts, isLoading: false };
      });
    }
  }

  async validateActiveAccount() {
    this.activeAccount = { accountAddress: "" };
    const storedActiveAccount = await StorageUtil.getActiveAccount();

    const confirmedExistingActiveAccount =
      this.qrlAccounts.accounts.find(
        (account) => account.accountAddress === storedActiveAccount,
      )?.accountAddress ?? "";
    if (!confirmedExistingActiveAccount) {
      await StorageUtil.clearActiveAccount();
    }
    runInAction(() => {
      this.activeAccount = {
        ...this.activeAccount,
        accountAddress: confirmedExistingActiveAccount,
      };
    });
  }

  private async getBaseTip(): Promise<bigint> {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const tip = await (this.qrlInstance as any)?.requestManager?.send({
        method: "qrl_maxPriorityFeePerGas",
        params: [],
      });
      const parsed = BigInt(tip);
      if (parsed > BigInt(0)) return parsed;
    } catch {
      // RPC method not supported — fall back to default
    }
    return BigInt(utils.toPlanck("2", "shor"));
  }

  async getGasFeeData(overrides?: GasFeeOverrides) {
    const latestBlock = await this.qrlInstance?.getBlock("latest");
    const baseFeePerGas = latestBlock?.baseFeePerGas ?? BigInt(0);

    if (overrides?.tier === "advanced") {
      const maxPriorityFeePerGas =
        overrides.maxPriorityFeePerGas ?? BigInt(0);
      const maxFeePerGas =
        overrides.maxFeePerGas ?? baseFeePerGas + maxPriorityFeePerGas;
      return { baseFeePerGas, maxPriorityFeePerGas, maxFeePerGas };
    }

    const baseTip = await this.getBaseTip();
    let maxPriorityFeePerGas: bigint;

    switch (overrides?.tier) {
      case "low":
        maxPriorityFeePerGas = baseTip;
        break;
      case "aggressive":
        maxPriorityFeePerGas = baseTip * BigInt(2);
        break;
      case "market":
      default:
        // 1.5x — multiply by 3 then divide by 2, rounded up
        maxPriorityFeePerGas = (baseTip * BigInt(3) + BigInt(1)) / BigInt(2);
        break;
    }

    const maxFeePerGas = baseFeePerGas + maxPriorityFeePerGas;
    return { baseFeePerGas, maxPriorityFeePerGas, maxFeePerGas };
  }

  /**
   * The chain ID to sign for: the one of the wallet's stored active chain.
   * The node is never the source of it. Signing is refused when this page
   * is connected to another chain than the stored one (the active chain was
   * changed in another window), and when the node reports another chain ID
   * than the wallet's chain record.
   *
   * @returns the chain ID as the chain record has it.
   * @throws when a transaction must not be signed.
   */
  async getSigningChainId(): Promise<string> {
    const { chainId: storedChainId } = await StorageUtil.getActiveBlockChain();
    const connectedChainId = this.qrlConnection.blockchain.chainId;
    if (chainIdValue(storedChainId) === undefined) {
      throw new Error(
        `The active chain has no valid chain ID (${String(storedChainId)}). Nothing was signed.`,
      );
    }
    if (!isSameChainId(storedChainId, connectedChainId)) {
      throw new Error(
        `The active chain was changed to ${storedChainId} elsewhere, but this window is still connected to ${connectedChainId}. Nothing was signed; reopen the wallet and try again.`,
      );
    }
    if (!this.qrlInstance) {
      throw new Error("Blockchain connection not available");
    }
    const nodeChainId = await this.qrlInstance.getChainId();
    if (!isSameChainId(storedChainId, nodeChainId)) {
      throw new Error(
        `The network node reports chain ID ${String(nodeChainId)}, but the wallet's active chain is ${storedChainId}. Nothing was signed.`,
      );
    }
    return storedChainId;
  }

  /**
   * The fee values to sign with: the ones the screen displayed where the
   * network still accepts them, and never more than the fee guard allows.
   *
   * @throws FeeGuardError when the fee must be shown or confirmed first.
   */
  async getSigningFees(
    gasLimit: number,
    overrides?: GasFeeOverrides,
    options?: FeeSigningOptions,
  ): Promise<FeeQuote> {
    const { maxFeePerGas, maxPriorityFeePerGas } =
      await this.getGasFeeData(overrides);
    return resolveSigningFees(
      { gasLimit, maxFeePerGas, maxPriorityFeePerGas },
      options,
    );
  }

  private assertRecipient(to: string) {
    if (AddressUtil.isZeroAddress(to)) {
      throw new Error("The zero address cannot be a recipient");
    }
  }

  private assertRecoveredSender(rawTransaction: unknown, from: string) {
    const recoveredSender = this.qrlInstance?.accounts.recoverTransaction(
      String(rawTransaction),
    );
    if (recoveredSender?.toLowerCase() !== from.toLowerCase()) {
      throw new Error(
        `Signed transaction sender mismatch. expected=${from} recovered=${recoveredSender}`,
      );
    }
  }

  getAccountBalance(accountAddress: string) {
    return (
      this.qrlAccounts.accounts.find(
        (account) => account.accountAddress === accountAddress,
      )?.accountBalance ?? "0.0 QRL"
    );
  }

  /**
   * The fee values a native transfer would be signed with now, and the fee
   * to display for them. The form hands `quote` back when it signs.
   */
  async getNativeTokenFeeQuote(overrides?: GasFeeOverrides) {
    const gasLimit =
      overrides?.tier === "advanced" && overrides.gasLimit
        ? overrides.gasLimit
        : NATIVE_TOKEN_UNITS_OF_GAS;
    const { baseFeePerGas, maxPriorityFeePerGas, maxFeePerGas } =
      await this.getGasFeeData(overrides);
    const quote: FeeQuote = { gasLimit, maxFeePerGas, maxPriorityFeePerGas };
    return {
      quote,
      fee: utils.fromPlanck(
        BigInt(gasLimit) * (baseFeePerGas + maxPriorityFeePerGas),
        "quanta",
      ),
    };
  }

  async getNativeTokenGas(overrides?: GasFeeOverrides) {
    return (await this.getNativeTokenFeeQuote(overrides)).fee;
  }

  async signNativeToken(
    from: string,
    to: string,
    // The send form hands the amount over as the text that was typed.
    value: number | string,
    seed: string,
    overrides?: GasFeeOverrides,
    feeOptions?: FeeSigningOptions,
  ) {
    let result: SignResultType = { error: "" };

    try {
      this.assertRecipient(to);
      const chainId = await this.getSigningChainId();
      const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
        await this.getSigningFees(
          feeOptions?.feeQuote?.gasLimit ??
            (overrides?.tier === "advanced" && overrides.gasLimit
              ? overrides.gasLimit
              : NATIVE_TOKEN_UNITS_OF_GAS),
          overrides,
          feeOptions,
        );
      const nonce = await this.qrlInstance?.getTransactionCount(from, "pending");
      // Exact for the amount as typed. The library's own conversion takes
      // a number, which rounds a long amount, and refuses one below
      // 0.000001 because it prints as 1e-7.
      const planck = quantaToPlanck(value).toString();
      const transactionObject = {
        from,
        to,
        value: planck,
        nonce,
        gasLimit,
        maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
        maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
        type: 2,
        chainId,
      };
      const signedTransaction =
        await this.qrlInstance?.accounts.signTransaction(
          transactionObject,
          seed,
        );
      if (signedTransaction) {
        this.assertRecoveredSender(signedTransaction.rawTransaction, from);
        result = {
          transactionHash: signedTransaction.transactionHash?.toString(),
          rawTransaction: signedTransaction.rawTransaction?.toString(),
          error: "",
          nonce: Number(nonce),
          maxFeePerGas: maxFeePerGas.toString(),
          maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
          gasLimit,
          value: planck,
          chainId,
        };
      } else {
        throw new Error("Transaction could not be signed");
      }
    } catch (error) {
      result = {
        ...result,
        ...feeGuardFields(error),
        error: `Transaction could not be signed. ${error}`,
      };
    }

    return result;
  }

  async getQrc20TokenDetails(contractAddress: string) {
    const tokenDetails: {
      token?: {
        name: string;
        symbol: string;
        decimals: bigint;
        // Decimal text, exact to the last base unit.
        totalSupply: string;
        balance: string;
        image: string;
      };
      error: string;
    } = {
      token: undefined,
      error: "",
    };

    const contractAbi = QRC_20_CONTRACT_ABI;

    if (this.qrlInstance && this.qrlInstance.Contract) {
      try {
        const contract = new this.qrlInstance.Contract(
          contractAbi,
          contractAddress,
        );
        const name = (await contract.methods.name().call()) as string;
        const symbol = (await contract.methods.symbol().call()) as string;
        const decimals = (await contract.methods.decimals().call()) as bigint;
        const totalSupplyUnformatted = (await contract.methods
          .totalSupply()
          .call()) as bigint;
        const balanceUnformatted = (await contract.methods
          .balanceOf(this.activeAccount.accountAddress)
          .call()) as bigint;
        // Exact decimal text, written from the integers: a division in
        // floating point shows 0.999999999999999999 as 1. Decimals outside
        // 0 to 36 are refused here.
        const totalSupply = formatTokenUnits(
          BigInt(totalSupplyUnformatted),
          decimals,
        );
        const balance = formatTokenUnits(BigInt(balanceUnformatted), decimals);
        return {
          ...tokenDetails,
          token: { name, symbol, decimals, totalSupply, balance, image: "" },
        };
      } catch {
        return {
          ...tokenDetails,
          error:
            "Could not retreive the token with the entered contract address",
        };
      }
    }

    return tokenDetails;
  }

  async getNftCollectionDetails(contractAddress: string) {
    const result: {
      collection?: { name: string; symbol: string; balance: number };
      error: string;
    } = { error: "" };

    if (this.qrlInstance && this.qrlInstance.Contract) {
      try {
        const contract = new this.qrlInstance.Contract(
          QRC_721_CONTRACT_ABI,
          contractAddress,
        );

        // Verify it supports ERC-721 interface
        let isErc721: boolean;
        try {
          isErc721 = (await contract.methods
            .supportsInterface(ERC_721_INTERFACE_ID)
            .call()) as boolean;
        } catch (error) {
          // A revert is the contract's own answer: it has no ERC-165, which
          // QRC-721 requires. Anything else (the node did not answer, the
          // reply could not be read) is no answer and is reported below.
          if (isContractRevert(error)) {
            return { ...result, error: NOT_QRC_721_ERROR };
          }
          throw error;
        }

        if (!isErc721) {
          return { ...result, error: NOT_QRC_721_ERROR };
        }

        const name = (await contract.methods.name().call()) as string;
        const symbol = (await contract.methods.symbol().call()) as string;
        const balance = Number(
          (await contract.methods
            .balanceOf(this.activeAccount.accountAddress)
            .call()) as bigint,
        );

        return { ...result, collection: { name, symbol, balance } };
      } catch {
        return {
          ...result,
          error:
            "Could not retrieve the NFT collection with the entered contract address",
        };
      }
    }

    return result;
  }

  async getOwnedNftTokenIds(contractAddress: string) {
    const tokenIds: string[] = [];

    const qrl = this.qrlInstance;
    const owner = this.activeAccount.accountAddress;
    if (qrl && qrl.Contract) {
      try {
        const contract = new qrl.Contract(
          QRC_721_CONTRACT_ABI,
          contractAddress,
        );

        let balance = Number(
          (await contract.methods
            .balanceOf(owner)
            .call()) as bigint,
        );

        // Check if contract supports Enumerable extension
        let isEnumerable = false;
        try {
          isEnumerable = (await contract.methods
            .supportsInterface(ERC_721_ENUMERABLE_INTERFACE_ID)
            .call()) as boolean;
        } catch {
          isEnumerable = false;
        }

        if (isEnumerable) {
          // The contract names its own balance: it bounds nothing. One call
          // is made per token, so the count is capped.
          const count = Number.isFinite(balance)
            ? Math.min(Math.max(balance, 0), MAX_NFT_TOKEN_ENUMERATION)
            : MAX_NFT_TOKEN_ENUMERATION;
          for (let i = 0; i < count; i++) {
            const tokenId = (await contract.methods
              .tokenOfOwnerByIndex(owner, i)
              .call()) as bigint;
            tokenIds.push(tokenId.toString());
          }
        } else if (balance > 0) {
          // Pin the transfer scan and ownership checks to the same block.
          const head = await qrl.getBlock("latest");
          if (head.number == null || !head.hash) return [];
          // The balance above was read at whatever block was latest then.
          // Read it again at the pinned block: it decides when the snapshot
          // is complete, so it has to belong to the block the transfers and
          // owners are read at.
          balance = Number(
            (await contract.methods
              .balanceOf(owner)
              .call({}, head.number)) as bigint,
          );
          if (!(balance > 0)) return [];
          const key = [owner, contractAddress].join(":").toLowerCase();
          const cache = nftHoldings.get(qrl) ?? new Map<string, NftSnapshot>();
          nftHoldings.set(qrl, cache);
          const previous = cache.get(key);
          if (previous?.hash === head.hash && previous.ids.length === balance) {
            return [...previous.ids];
          }

          // Start at genesis on a cold scan (no deployment height is stored).
          // Only advance a complete snapshot still on the canonical chain.
          let fromBlock = 0n;
          const candidates = new Set<string>();
          if (
            previous &&
            previous.block < head.number &&
            (await qrl.getBlock(previous.block)).hash === previous.hash
          ) {
            fromBlock = previous.block + 1n;
            for (const id of previous.ids) candidates.add(id);
          }
          // Replay both directions before applying the display cap. Otherwise
          // a busy account's sold tokens could crowd out older holdings.
          const range = { fromBlock, toBlock: head.number };
          const [incoming, outgoing] = await Promise.all([
            contract.getPastEvents("Transfer", { ...range, filter: { to: owner } }),
            contract.getPastEvents("Transfer", { ...range, filter: { from: owner } }),
          ]);
          const transfers = incoming.concat(outgoing)
            .filter((event) => typeof event !== "string")
            .sort((a, b) =>
              Number(BigInt(a.blockNumber ?? 0) - BigInt(b.blockNumber ?? 0)) ||
              Number(BigInt(a.logIndex ?? 0) - BigInt(b.logIndex ?? 0)),
            );
          for (const { returnValues } of transfers) {
            const id = returnValues.tokenId;
            if (typeof id !== "bigint") continue;
            if (AddressUtil.isSameQrlAddress(String(returnValues.to), owner)) {
              candidates.add(id.toString());
            } else {
              candidates.delete(id.toString());
            }
          }
          for (const id of Array.from(candidates).slice(0, MAX_NFT_TOKEN_ENUMERATION)) {
            try {
              const current = await contract.methods.ownerOf(id).call({}, head.number);
              if (AddressUtil.isSameQrlAddress(String(current), owner)) {
                tokenIds.push(id);
              }
            } catch {
              // ownerOf can revert for a burned token.
            }
            if (tokenIds.length >= balance) break;
          }
          if (tokenIds.length === balance) {
            if (cache.size >= 100) cache.clear();
            cache.set(key, { block: head.number, hash: head.hash, ids: [...tokenIds] });
          }
        }
      } catch {
        // Silently fail — return empty array
      }
    }

    return tokenIds;
  }

  async getNftTokenUri(contractAddress: string, tokenId: string) {
    if (this.qrlInstance && this.qrlInstance.Contract) {
      try {
        const contract = new this.qrlInstance.Contract(
          QRC_721_CONTRACT_ABI,
          contractAddress,
        );
        const uri = (await contract.methods
          .tokenURI(tokenId)
          .call()) as string;
        return uri;
      } catch {
        return "";
      }
    }
    return "";
  }

  /**
   * The gas limit for an NFT transfer: the node's estimate plus 20%, the
   * constant when the node gives none, and never above MAX_NFT_GAS_LIMIT.
   * A limit the user typed in the advanced fields is taken as typed.
   */
  private async getNftGasLimit(
    estimateGas: () => Promise<unknown>,
    overrides?: GasFeeOverrides,
  ): Promise<number> {
    if (overrides?.tier === "advanced" && overrides.gasLimit) {
      return overrides.gasLimit;
    }
    let estimated: unknown = null;
    try {
      estimated = await estimateGas();
    } catch {
      estimated = null;
    }
    if (estimated === null || estimated === undefined) {
      return NFT_UNITS_OF_GAS;
    }
    // Add 20% buffer to estimated gas
    const gasLimit = Math.ceil(Number(estimated) * 1.2);
    if (!Number.isSafeInteger(gasLimit) || gasLimit <= 0) {
      throw new Error("The network node returned no usable gas estimate");
    }
    if (gasLimit > MAX_NFT_GAS_LIMIT) {
      throw new Error(
        `The gas estimate for this NFT transfer (${gasLimit.toString()}) is above the wallet's maximum of ${MAX_NFT_GAS_LIMIT.toString()}. Nothing was signed.`,
      );
    }
    return gasLimit;
  }

  /**
   * The fee values an NFT transfer would be signed with now, and the fee
   * to display for them. The form hands `quote` back when it signs.
   *
   * @throws when the connection is missing or the gas estimate is refused.
   */
  async getNftTransferFeeQuote(
    from: string,
    to: string,
    tokenId: string,
    contractAddress: string,
    overrides?: GasFeeOverrides,
  ) {
    if (!this.qrlInstance || !this.qrlInstance.Contract) {
      throw new Error("Blockchain connection not available");
    }
    const contract = new this.qrlInstance.Contract(
      QRC_721_CONTRACT_ABI,
      contractAddress,
    );
    const transferCall = contract.methods.safeTransferFrom(
      from,
      to,
      BigInt(tokenId),
    );
    const gasLimit = await this.getNftGasLimit(
      () => transferCall.estimateGas({ from }),
      overrides,
    );
    const { baseFeePerGas, maxPriorityFeePerGas, maxFeePerGas } =
      await this.getGasFeeData(overrides);
    const quote: FeeQuote = { gasLimit, maxFeePerGas, maxPriorityFeePerGas };
    return {
      quote,
      fee: utils.fromPlanck(
        BigInt(gasLimit) * (baseFeePerGas + maxPriorityFeePerGas),
        "quanta",
      ),
    };
  }

  async getNftTransferGas(
    from: string,
    to: string,
    tokenId: string,
    contractAddress: string,
    overrides?: GasFeeOverrides,
  ) {
    try {
      return (
        await this.getNftTransferFeeQuote(
          from,
          to,
          tokenId,
          contractAddress,
          overrides,
        )
      ).fee;
    } catch {
      return "";
    }
  }

  async signNftTransfer(
    from: string,
    to: string,
    tokenId: string,
    seed: string,
    contractAddress: string,
    overrides?: GasFeeOverrides,
    feeOptions?: FeeSigningOptions,
  ) {
    let result: SignResultType = { error: "" };

    if (this.qrlInstance && this.qrlInstance.Contract) {
      try {
        this.assertRecipient(to);
        const contract = new this.qrlInstance.Contract(
          QRC_721_CONTRACT_ABI,
          contractAddress,
        );
        const transferCall = contract.methods.safeTransferFrom(
          from,
          to,
          BigInt(tokenId),
        );
        const useAdvancedGas =
          overrides?.tier === "advanced" && !!overrides.gasLimit;
        const displayedGasLimit = feeOptions?.feeQuote?.gasLimit;
        if (
          displayedGasLimit !== undefined &&
          !useAdvancedGas &&
          displayedGasLimit > MAX_NFT_GAS_LIMIT
        ) {
          throw new Error(
            `The gas limit for this NFT transfer (${displayedGasLimit.toString()}) is above the wallet's maximum of ${MAX_NFT_GAS_LIMIT.toString()}. Nothing was signed.`,
          );
        }
        // Run the independent RPC calls in parallel for speed
        const [chainId, unresolvedGasLimit, nonce] = await Promise.all([
          this.getSigningChainId(),
          // The limit the form displayed is the one signed.
          displayedGasLimit ??
            this.getNftGasLimit(
              () => transferCall.estimateGas({ from }),
              overrides,
            ),
          this.qrlInstance?.getTransactionCount(from, "pending"),
        ]);
        const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
          await this.getSigningFees(unresolvedGasLimit, overrides, feeOptions);
        const encodedData = transferCall.encodeABI();
        const transactionObject = {
          from,
          to: contractAddress,
          data: encodedData,
          nonce,
          gasLimit,
          maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
          maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
          type: 2,
          chainId,
        };

        const signedTransaction =
          await this.qrlInstance?.accounts.signTransaction(
            transactionObject,
            seed,
          );

        if (signedTransaction) {
          this.assertRecoveredSender(signedTransaction.rawTransaction, from);
          result = {
            transactionHash: signedTransaction.transactionHash?.toString(),
            rawTransaction: signedTransaction.rawTransaction?.toString(),
            error: "",
            nonce: Number(nonce),
            maxFeePerGas: maxFeePerGas.toString(),
            maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
            gasLimit,
            data: encodedData,
            chainId,
          };
        } else {
          throw new Error("Transaction could not be signed");
        }
      } catch (error) {
        result = {
          ...result,
          ...feeGuardFields(error),
          error: `Transaction could not be signed. ${error}`,
        };
      }
    } else {
      result = { ...result, error: "Blockchain connection not available" };
    }

    return result;
  }

  /**
   * The fee values a token transfer would be signed with now, and the fee
   * to display for them. The form hands `quote` back when it signs.
   *
   * The fee displayed is for the gas the node estimates; the signature's
   * gas limit is the constant the wallet signs token transfers with.
   */
  async getQrc20TokenFeeQuote(
    from: string,
    to: string,
    // The send form hands the amount over as the text that was typed.
    value: number | string,
    contractAddress: string,
    decimals: number,
    overrides?: GasFeeOverrides,
  ) {
    if (!this.qrlInstance || !this.qrlInstance.Contract) {
      return undefined;
    }
    const contract = new this.qrlInstance.Contract(
      QRC_20_CONTRACT_ABI,
      contractAddress,
    );
    const contractTransfer = contract.methods.transfer(
      to,
      toTokenBaseUnits(value, decimals),
    );
    const estimatedGasLimit = Number(
      await contractTransfer.estimateGas({ from }),
    );
    const hasAdvancedGasLimit =
      overrides?.tier === "advanced" && !!overrides.gasLimit;
    const displayedGasLimit = hasAdvancedGasLimit
      ? overrides.gasLimit!
      : estimatedGasLimit;
    const { baseFeePerGas, maxPriorityFeePerGas, maxFeePerGas } =
      await this.getGasFeeData(overrides);
    const quote: FeeQuote = {
      gasLimit: hasAdvancedGasLimit
        ? overrides.gasLimit!
        : QRC_20_TOKEN_UNITS_OF_GAS,
      maxFeePerGas,
      maxPriorityFeePerGas,
    };
    return {
      quote,
      fee: utils.fromPlanck(
        BigInt(displayedGasLimit) * (baseFeePerGas + maxPriorityFeePerGas),
        "quanta",
      ),
    };
  }

  async getQrc20TokenGas(
    from: string,
    to: string,
    // The send form hands the amount over as the text that was typed.
    value: number | string,
    contractAddress: string,
    decimals: number,
    overrides?: GasFeeOverrides,
  ) {
    return (
      (
        await this.getQrc20TokenFeeQuote(
          from,
          to,
          value,
          contractAddress,
          decimals,
          overrides,
        )
      )?.fee ?? ""
    );
  }

  async signQrc20Token(
    from: string,
    to: string,
    value: number | string,
    seed: string,
    contractAddress: string,
    decimals: number,
    overrides?: GasFeeOverrides,
    feeOptions?: FeeSigningOptions,
  ) {
    let result: SignResultType = { error: "" };

    const contractAbi = QRC_20_CONTRACT_ABI;

    if (this.qrlInstance && this.qrlInstance.Contract) {
      try {
        this.assertRecipient(to);
        const contract = new this.qrlInstance.Contract(
          contractAbi,
          contractAddress,
        );
        const contractTransfer = contract.methods.transfer(
          to,
          toTokenBaseUnits(value, decimals),
        );
        const chainId = await this.getSigningChainId();
        const { gasLimit, maxFeePerGas, maxPriorityFeePerGas } =
          await this.getSigningFees(
            feeOptions?.feeQuote?.gasLimit ??
              (overrides?.tier === "advanced" && overrides.gasLimit
                ? overrides.gasLimit
                : QRC_20_TOKEN_UNITS_OF_GAS),
            overrides,
            feeOptions,
          );
        const nonce = await this.qrlInstance?.getTransactionCount(from, "pending");
        const encodedData = contractTransfer.encodeABI();
        const transactionObject = {
          from,
          to: contractAddress,
          data: encodedData,
          nonce,
          gasLimit,
          maxFeePerGas: `0x${maxFeePerGas.toString(16)}`,
          maxPriorityFeePerGas: `0x${maxPriorityFeePerGas.toString(16)}`,
          type: 2,
          chainId,
        };

        const signedTransaction =
          await this.qrlInstance?.accounts.signTransaction(
            transactionObject,
            seed,
          );

        if (signedTransaction) {
          this.assertRecoveredSender(signedTransaction.rawTransaction, from);
          result = {
            transactionHash: signedTransaction.transactionHash?.toString(),
            rawTransaction: signedTransaction.rawTransaction?.toString(),
            error: "",
            nonce: Number(nonce),
            maxFeePerGas: maxFeePerGas.toString(),
            maxPriorityFeePerGas: maxPriorityFeePerGas.toString(),
            gasLimit,
            data: encodedData,
            chainId,
          };
        } else {
          throw new Error("Transaction could not be signed");
        }
      } catch (error) {
        result = {
          ...result,
          ...feeGuardFields(error),
          error: `Transaction could not be signed. ${error}`,
        };
      }
    }

    return result;
  }

  /**
   * The fee values a cancel or speed-up of a pending transaction is signed
   * with: the network's current values, and at least 10% above the ones
   * the original was signed with. The dialog displays these values and the
   * signer signs them: there is no second place that works them out.
   */
  async getReplacementFeeQuote(
    originalTx: TransactionHistoryEntry,
    replacementAction: "speed-up" | "cancel",
    overrides?: GasFeeOverrides,
  ): Promise<FeeQuote> {
    const tier = overrides?.tier ?? "aggressive";
    const { maxFeePerGas: newMaxFee, maxPriorityFeePerGas: newPriorityFee } =
      await this.getGasFeeData({ ...overrides, tier });

    // Enforce ≥10% bump over original
    const origMaxFee = BigInt(originalTx.maxFeePerGas ?? "0");
    const origPriorityFee = BigInt(originalTx.maxPriorityFeePerGas ?? "0");
    const minBumpedMaxFee =
      origMaxFee + (origMaxFee * BigInt(10)) / BigInt(100);
    const minBumpedPriorityFee =
      origPriorityFee + (origPriorityFee * BigInt(10)) / BigInt(100);

    const maxFeePerGas =
      newMaxFee > minBumpedMaxFee ? newMaxFee : minBumpedMaxFee;
    const maxPriorityFeePerGas =
      newPriorityFee > minBumpedPriorityFee
        ? newPriorityFee
        : minBumpedPriorityFee;

    let gasLimit = NATIVE_TOKEN_UNITS_OF_GAS;
    if (replacementAction === "speed-up") {
      gasLimit =
        originalTx.gasLimit ??
        (originalTx.isQrc20Token
          ? QRC_20_TOKEN_UNITS_OF_GAS
          : originalTx.data
            ? NFT_UNITS_OF_GAS
            : NATIVE_TOKEN_UNITS_OF_GAS);
    }
    return { gasLimit, maxFeePerGas, maxPriorityFeePerGas };
  }

  /**
   * Signs the cancel or speed-up of a pending transaction. Nothing is
   * broadcast here: the caller sends the raw transaction.
   *
   * With `feeOptions.feeQuote` (from `getReplacementFeeQuote`, as the
   * dialog displayed it) exactly those fee values are signed.
   */
  async signAndSendReplacementTransaction(
    originalTx: TransactionHistoryEntry,
    replacementAction: "speed-up" | "cancel",
    seed: string,
    overrides?: GasFeeOverrides,
    feeOptions?: FeeSigningOptions,
  ) {
    let result: {
      transactionHash?: string;
      rawTransaction?: string;
      // The fees the replacement was signed with, in planck: its history
      // entry keeps them, so a later replacement bumps from these.
      maxFeePerGas?: string;
      maxPriorityFeePerGas?: string;
      gasLimit?: number;
      /** The chain ID the replacement was signed for. */
      chainId?: string;
      errorCode?: FeeGuardErrorCode;
      refusedMaxFee?: string;
      error: string;
    } = { error: "" };

    try {
      // A replacement belongs to the chain its original was signed for.
      // The entry's nonce, recipient and value mean something else on any
      // other chain.
      const chainId = await this.getSigningChainId();
      if (!isSameChainId(originalTx.chainId, chainId)) {
        throw new Error(
          `This transaction was made on chain ${String(originalTx.chainId)}, but the wallet's active chain is ${chainId}. Nothing was signed.`,
        );
      }

      const nonce = originalTx.nonce;
      if (nonce === undefined) {
        throw new Error("Original transaction nonce is not available");
      }

      const feeQuote =
        feeOptions?.feeQuote ??
        (await this.getReplacementFeeQuote(
          originalTx,
          replacementAction,
          overrides,
        ));
      assertFeeWithinBound(feeQuote, feeOptions?.confirmedMaxFee);
      const {
        gasLimit,
        maxFeePerGas: finalMaxFee,
        maxPriorityFeePerGas: finalPriorityFee,
      } = feeQuote;

      let transactionObject;
      if (replacementAction === "cancel") {
        transactionObject = {
          from: originalTx.from,
          to: originalTx.from,
          value: "0",
          nonce,
          gasLimit,
          maxFeePerGas: `0x${finalMaxFee.toString(16)}`,
          maxPriorityFeePerGas: `0x${finalPriorityFee.toString(16)}`,
          type: 2,
          chainId,
        };
      } else {
        // A transaction with call data (a token or an NFT transfer) was
        // sent to the contract; `to` in the entry is the receiver.
        const isContractCall = originalTx.isQrc20Token || !!originalTx.data;
        const to = isContractCall
          ? originalTx.tokenContractAddress || originalTx.to
          : originalTx.to;
        transactionObject = {
          from: originalTx.from,
          to,
          // The value as it was signed, where the entry has it. An entry
          // of an earlier version has the amount as a number only.
          value: isContractCall
            ? "0"
            : (originalTx.value ??
              quantaToPlanck(originalTx.amount).toString()),
          nonce,
          gasLimit,
          maxFeePerGas: `0x${finalMaxFee.toString(16)}`,
          maxPriorityFeePerGas: `0x${finalPriorityFee.toString(16)}`,
          type: 2,
          chainId,
          ...(originalTx.data && { data: originalTx.data }),
        };
      }

      const signedTransaction =
        await this.qrlInstance?.accounts.signTransaction(
          transactionObject,
          seed,
        );

      if (!signedTransaction) {
        throw new Error("Replacement transaction could not be signed");
      }
      this.assertRecoveredSender(
        signedTransaction.rawTransaction,
        originalTx.from,
      );

      result = {
        transactionHash: signedTransaction.transactionHash?.toString(),
        rawTransaction: signedTransaction.rawTransaction?.toString(),
        maxFeePerGas: finalMaxFee.toString(),
        maxPriorityFeePerGas: finalPriorityFee.toString(),
        gasLimit,
        chainId,
        error: "",
      };
    } catch (error) {
      result = {
        ...feeGuardFields(error),
        error: `Replacement transaction failed. ${error}`,
      };
    }

    return result;
  }

  async getTransactionReceipt(txHash: string) {
    return await this.qrlInstance?.getTransactionReceipt(txHash);
  }

  async sendRawTransaction(rawTransaction: string) {
    const receipt =
      await this.qrlInstance?.sendSignedTransaction(rawTransaction);
    return receipt;
  }
}

export default QrlStore;

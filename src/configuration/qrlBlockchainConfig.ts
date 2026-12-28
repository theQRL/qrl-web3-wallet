// The explorer the transaction detail screen links to. Earlier builds listed
// a page that is not a block explorer here (RETIRED_BLOCK_EXPLORER_URL).
// CIPH-QRLWEXT-39.
export const QRL_BLOCK_EXPLORER_URL = "https://explorer.theqrl.org";
const RETIRED_BLOCK_EXPLORER_URL = "https://www.theqrl.org/markets/";

const QRL_MAINNET_DATA = {
  chainId: "0x1",
  chainName: "QRL 2.0 Mainnet",
  rpcUrls: ["http://127.0.0.1:8545"],
  blockExplorerUrls: [QRL_BLOCK_EXPLORER_URL],
  nativeCurrency: {
    name: "Quanta",
    symbol: "QRL",
    decimals: 18,
  },
  iconUrls: ["icons/chains/zond_mainnet.svg"],
};

// QRL v2.0 RC1 Testnet. The chain ID is the one in the testnet's genesis.json
// (32382); the endpoint is the public RPC node.
const QRL_TESTNET_DATA = {
  chainId: "0x7e7e",
  chainName: "QRL v2.0 RC1 Testnet",
  rpcUrls: ["https://rc1-rpc.qrl.dev:8545"],
  blockExplorerUrls: [QRL_BLOCK_EXPLORER_URL],
  nativeCurrency: {
    name: "Quanta",
    symbol: "QRL",
    decimals: 18,
  },
  iconUrls: ["icons/chains/zond_testnet.svg"],
};

export type BlockchainBaseDataType = typeof QRL_MAINNET_DATA;

export type BlockchainAdditionalDataType = {
  defaultRpcUrl: string;
  defaultBlockExplorerUrl: string;
  defaultIconUrl: string;
  isTestnet: boolean;
  defaultWsRpcUrl?: string;
  isCustomChain: boolean;
  qrnsRegistryAddress?: string;
};

export type BlockchainDataType = BlockchainBaseDataType &
  BlockchainAdditionalDataType;

export const QRL_BLOCKCHAINS: BlockchainDataType[] = [
  {
    ...QRL_MAINNET_DATA,
    defaultRpcUrl: QRL_MAINNET_DATA.rpcUrls[0],
    defaultBlockExplorerUrl: QRL_MAINNET_DATA.blockExplorerUrls[0],
    defaultIconUrl: QRL_MAINNET_DATA.iconUrls[0],
    isTestnet: false,
    isCustomChain: false,
  },
  {
    ...QRL_TESTNET_DATA,
    defaultRpcUrl: QRL_TESTNET_DATA.rpcUrls[0],
    defaultBlockExplorerUrl: QRL_TESTNET_DATA.blockExplorerUrls[0],
    defaultIconUrl: QRL_TESTNET_DATA.iconUrls[0],
    isTestnet: true,
    isCustomChain: false,
  },
];

export const DEFAULT_BLOCKCHAIN = QRL_BLOCKCHAINS[1]; // Testnet

const isText = (value: unknown) => typeof value === "string" && value !== "";
const isListOrAbsent = (value: unknown) =>
  value === undefined || value === null || Array.isArray(value);

/**
 * True when a saved entry has everything the wallet needs to show the chain
 * and connect to it. The lists and the currency may be absent: a chain added
 * by a dApp is saved without the ones the dApp left out.
 */
const isCompleteChain = (chain: object) => {
  const entry: Partial<Record<keyof BlockchainDataType, unknown>> = chain;
  return (
    isText(entry.chainId) &&
    isText(entry.chainName) &&
    isText(entry.defaultRpcUrl) &&
    typeof entry.isCustomChain === "boolean" &&
    isListOrAbsent(entry.rpcUrls) &&
    isListOrAbsent(entry.blockExplorerUrls) &&
    isListOrAbsent(entry.iconUrls) &&
    (entry.nativeCurrency === undefined ||
      entry.nativeCurrency === null ||
      (typeof entry.nativeCurrency === "object" &&
        !Array.isArray(entry.nativeCurrency)))
  );
};

/**
 * Brings a chain list saved by an earlier build in line with the chains this
 * build ships with.
 *
 * - A saved built-in chain that this build no longer ships (an earlier
 *   testnet) is removed: its network is gone.
 * - A built-in chain missing from the saved list is added, in the built-in
 *   order, ahead of the custom chains.
 * - An entry that is not a complete chain is dropped; for a built-in chain
 *   the shipped definition then takes its place.
 * - A saved built-in chain that still lists the retired non-explorer page as
 *   its block explorer gets the shipped explorer URL in its place.
 * - Everything else is kept as saved, including edits to a built-in chain and
 *   a custom chain that already uses a built-in chain's ID.
 */
export const reconcileBlockchains = (
  stored: unknown[],
): BlockchainDataType[] => {
  const sameId = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const isBuiltIn = (chainId: string) =>
    QRL_BLOCKCHAINS.some((chain) => sameId(chain.chainId, chainId));
  const isChain = (chain: unknown): chain is BlockchainDataType =>
    typeof chain === "object" && chain !== null && isCompleteChain(chain);
  const currentExplorer = (url: string) =>
    url === RETIRED_BLOCK_EXPLORER_URL ? QRL_BLOCK_EXPLORER_URL : url;
  const withCurrentExplorer = (saved: BlockchainDataType) => {
    // The list may be absent on a saved entry, whatever the type says.
    const savedUrls: unknown = saved.blockExplorerUrls;
    const urls = Array.isArray(savedUrls)
      ? savedUrls.filter((url): url is string => typeof url === "string")
      : undefined;
    // Whole-URL equality on each list entry, never a substring test.
    const isRetired = (url: string) => url === RETIRED_BLOCK_EXPLORER_URL;
    const listsRetired =
      isRetired(saved.defaultBlockExplorerUrl) ||
      urls?.some(isRetired) === true;
    if (!listsRetired) return saved;
    return {
      ...saved,
      defaultBlockExplorerUrl: currentExplorer(saved.defaultBlockExplorerUrl),
      ...(urls && {
        blockExplorerUrls: Array.from(new Set(urls.map(currentExplorer))),
      }),
    };
  };
  const kept = stored
    .filter(isChain)
    .filter((chain) => chain.isCustomChain || isBuiltIn(chain.chainId))
    .map((chain) => (chain.isCustomChain ? chain : withCurrentExplorer(chain)));
  const builtIns = QRL_BLOCKCHAINS.map(
    (chain) =>
      kept.find((saved) => sameId(saved.chainId, chain.chainId)) ?? chain,
  );
  return [...builtIns, ...kept.filter((chain) => !builtIns.includes(chain))];
};

// Earlier builds wrote these placeholders into saved chains automatically.
export const getSubscriptionRpcUrl = (url?: string): string | undefined => {
  const endpoint = url?.trim().replace(/\/+$/, "");
  return endpoint === "http://localhost:3000" ||
    endpoint === "http://127.0.0.1:8545"
    ? undefined
    : endpoint || undefined;
};

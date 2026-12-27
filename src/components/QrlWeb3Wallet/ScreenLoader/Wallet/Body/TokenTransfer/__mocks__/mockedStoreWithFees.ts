import { mockedStore } from "@/__mocks__/mockedStore";
import type { FeeQuote } from "@/functions/transactionFeeGuard";

type StoreOverrides = NonNullable<Parameters<typeof mockedStore>[0]>;

/** The fee values the mocked fee quotes hand to the form. */
export const MOCKED_FEE_QUOTE: FeeQuote = {
  gasLimit: 21000,
  maxFeePerGas: 1000n,
  maxPriorityFeePerGas: 100n,
};

// As the mocked store answers by default: no fee, so no balance check.
const DEFAULT_FEE = "";
const DEFAULT_FEE_DATA = {
  baseFeePerGas: 0n,
  maxFeePerGas: MOCKED_FEE_QUOTE.maxFeePerGas,
  maxPriorityFeePerGas: MOCKED_FEE_QUOTE.maxPriorityFeePerGas,
};

/**
 * The mocked store with the fee and chain methods the send screens sign
 * with. Each is derived from the older mock a test may pass, so that a test
 * that mocks `getNativeTokenGas`, `getQrc20TokenGas`, `getGasFeeData` or
 * the instance's `getChainId` gets a matching quote, fees and chain ID. A
 * test that passes one of the new methods itself overrides the default.
 */
type LooseMock = (...args: unknown[]) => unknown;
type LooseStore = Record<string, unknown> & {
  getNativeTokenGas?: LooseMock;
  getQrc20TokenGas?: LooseMock;
  getGasFeeData?: LooseMock;
  qrlInstance?: { getChainId?: () => unknown };
};

export const mockedStoreWithFees = (overrides: StoreOverrides = {}) => {
  // The mocks are loosely typed on purpose: tests pass partial functions.
  const qrlStore = (overrides.qrlStore ?? {}) as unknown as LooseStore;
  const feeDefaults = {
    getNativeTokenFeeQuote: async (...args: unknown[]) => ({
      quote: MOCKED_FEE_QUOTE,
      fee: qrlStore.getNativeTokenGas
        ? ((await qrlStore.getNativeTokenGas(...args)) as string)
        : DEFAULT_FEE,
    }),
    getQrc20TokenFeeQuote: async (...args: unknown[]) => ({
      quote: { ...MOCKED_FEE_QUOTE, gasLimit: 65000 },
      fee: qrlStore.getQrc20TokenGas
        ? ((await qrlStore.getQrc20TokenGas(...args)) as string)
        : DEFAULT_FEE,
    }),
    getNftTransferFeeQuote: () =>
      Promise.resolve({
        quote: { ...MOCKED_FEE_QUOTE, gasLimit: 150000 },
        fee: DEFAULT_FEE,
      }),
    getSigningChainId: async () => {
      const chainId = (await qrlStore.qrlInstance?.getChainId?.()) as
        | number
        | bigint
        | undefined;
      return `0x${BigInt(chainId ?? 1).toString(16)}`;
    },
    getSigningFees: async (gasLimit: number, ...args: unknown[]) => {
      const { maxFeePerGas, maxPriorityFeePerGas } = qrlStore.getGasFeeData
        ? ((await qrlStore.getGasFeeData(...args)) as typeof DEFAULT_FEE_DATA)
        : DEFAULT_FEE_DATA;
      return { gasLimit, maxFeePerGas, maxPriorityFeePerGas };
    },
    getReplacementFeeQuote: () => Promise.resolve(MOCKED_FEE_QUOTE),
  };
  const withFees: unknown = {
    ...overrides,
    qrlStore: { ...feeDefaults, ...qrlStore },
  };
  return mockedStore(withFees as StoreOverrides);
};

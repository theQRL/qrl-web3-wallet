/**
 * The gas limit the wallet signs for a dApp transaction. A site may name
 * one; the wallet does not sign whatever it names. The node is asked for an
 * estimate first, and the site's figure is capped at a multiple of it. What
 * the signature can spend on fees is this limit times the fee per gas, and
 * that product is what the approval shows. CIPH-QRLWEXT-3.
 */

/** A site's gas limit is honoured up to this many times the node's estimate. */
export const DAPP_GAS_ESTIMATE_MULTIPLIER = 2n;

/**
 * The largest gas limit signed when the node gives no estimate to measure
 * the site's figure against.
 */
export const DAPP_GAS_LIMIT_CEILING = 30_000_000n;

export type DAppGasLimit = {
  gasLimit: bigint;
  /** True when the site asked for more than the wallet signs. */
  isCapped: boolean;
};

export const resolveDAppGasLimit = ({
  requestedGas,
  estimatedGas,
}: {
  requestedGas?: bigint;
  estimatedGas?: bigint;
}): DAppGasLimit | undefined => {
  const hasEstimate = estimatedGas !== undefined && estimatedGas > 0n;
  const hasRequest = requestedGas !== undefined && requestedGas > 0n;
  if (!hasRequest) {
    // Without a figure from the site the estimate is the limit. Without
    // either there is nothing to show and nothing to sign.
    return hasEstimate ? { gasLimit: estimatedGas, isCapped: false } : undefined;
  }
  const cap = hasEstimate
    ? estimatedGas * DAPP_GAS_ESTIMATE_MULTIPLIER
    : DAPP_GAS_LIMIT_CEILING;
  return requestedGas > cap
    ? { gasLimit: cap, isCapped: true }
    : { gasLimit: requestedGas, isCapped: false };
};

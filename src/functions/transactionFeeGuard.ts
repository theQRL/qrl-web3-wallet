/**
 * The fee values of a transaction as a screen showed them to the user: what
 * the signature may spend is `gasLimit * maxFeePerGas`.
 */
export type FeeQuote = {
  gasLimit: number;
  maxFeePerGas: bigint;
  maxPriorityFeePerGas: bigint;
};

/** What a signing call is told about the fee the user saw and agreed to. */
export type FeeSigningOptions = {
  /** The fee values the screen displayed. */
  feeQuote?: FeeQuote;
  /**
   * The largest total fee, in planck, that the user confirmed explicitly.
   * A fee above `MAX_UNCONFIRMED_FEE_PLANCK` is signed only up to this.
   */
  confirmedMaxFee?: bigint;
};

export type FeeGuardErrorCode = "FEE_ABOVE_BOUND" | "FEE_CHANGED";

/**
 * The largest total fee (`gasLimit * maxFeePerGas`) that is signed without
 * the user confirming that figure explicitly: 1 quanta, in planck. A native
 * transfer costs about 0.0003 quanta at ordinary fee levels.
 */
export const MAX_UNCONFIRMED_FEE_PLANCK = 10n ** 18n;

/**
 * How far the network's fee per gas may have risen above the displayed one
 * for the transaction still to be signed: at most this many times.
 */
export const MAX_FEE_DRIFT_MULTIPLIER = 2n;

/** Thrown when the fee guard refuses to let a transaction be signed. */
export class FeeGuardError extends Error {
  code: FeeGuardErrorCode;
  /** The total fee, in planck, that was refused. */
  maxFee: bigint;

  constructor(code: FeeGuardErrorCode, maxFee: bigint, message: string) {
    super(message);
    this.name = "FeeGuardError";
    this.code = code;
    this.maxFee = maxFee;
  }
}

const PLANCK_PER_QUANTA = 10n ** 18n;

/** Planck as a decimal number of quanta, exact, without an exponent. */
export const planckToQuantaText = (planck: bigint): string => {
  const whole = planck / PLANCK_PER_QUANTA;
  const fraction = (planck % PLANCK_PER_QUANTA)
    .toString()
    .padStart(18, "0")
    .replace(/0+$/, "");
  return fraction ? `${whole.toString()}.${fraction}` : whole.toString();
};

/** The most the signature lets the transaction spend on fees, in planck. */
export const getMaxFee = (quote: FeeQuote): bigint =>
  BigInt(quote.gasLimit) * quote.maxFeePerGas;

export const isFeeAboveBound = (quote: FeeQuote): boolean =>
  getMaxFee(quote) > MAX_UNCONFIRMED_FEE_PLANCK;

const assertValidQuote = (quote: FeeQuote) => {
  if (
    !Number.isSafeInteger(quote.gasLimit) ||
    quote.gasLimit <= 0 ||
    quote.maxFeePerGas < 0n ||
    quote.maxPriorityFeePerGas < 0n
  ) {
    throw new Error("The fee values of the transaction are not valid");
  }
};

/**
 * Refuses a fee above the bound that the user has not confirmed.
 *
 * @throws FeeGuardError with code FEE_ABOVE_BOUND.
 */
export const assertFeeWithinBound = (
  quote: FeeQuote,
  confirmedMaxFee?: bigint,
) => {
  assertValidQuote(quote);
  const maxFee = getMaxFee(quote);
  if (maxFee <= MAX_UNCONFIRMED_FEE_PLANCK) return;
  if (confirmedMaxFee !== undefined && maxFee <= confirmedMaxFee) return;
  throw new FeeGuardError(
    "FEE_ABOVE_BOUND",
    maxFee,
    `The maximum network fee of ${planckToQuantaText(maxFee)} QRL is unusually high and was not confirmed. Nothing was signed.`,
  );
};

/**
 * Decides the fee values to sign from the ones the screen displayed and the
 * ones the network quotes now.
 *
 * - The network asks no more than was displayed: the displayed values.
 * - It asks more, within `MAX_FEE_DRIFT_MULTIPLIER`: the current values, so
 *   that the transaction is not left under-priced.
 * - It asks more than that: nothing is signed (FEE_CHANGED), and the screen
 *   has to show the new fee first.
 *
 * Without displayed values the current ones are used. In every case a total
 * above the bound needs the user's explicit confirmation of that figure.
 *
 * @throws FeeGuardError
 */
export const resolveSigningFees = (
  current: FeeQuote,
  options?: FeeSigningOptions,
): FeeQuote => {
  const displayed = options?.feeQuote;
  let resolved = current;
  if (displayed) {
    assertValidQuote(displayed);
    if (current.maxFeePerGas <= displayed.maxFeePerGas) {
      resolved = displayed;
    } else if (
      current.maxFeePerGas <=
      displayed.maxFeePerGas * MAX_FEE_DRIFT_MULTIPLIER
    ) {
      resolved = { ...current, gasLimit: displayed.gasLimit };
    } else {
      const maxFee = BigInt(displayed.gasLimit) * current.maxFeePerGas;
      throw new FeeGuardError(
        "FEE_CHANGED",
        maxFee,
        `The network fee rose from ${planckToQuantaText(getMaxFee(displayed))} QRL to ${planckToQuantaText(maxFee)} QRL since it was displayed. Nothing was signed; review the new fee and send again.`,
      );
    }
  }
  assertFeeWithinBound(resolved, options?.confirmedMaxFee);
  return resolved;
};

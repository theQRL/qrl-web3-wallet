import AddressUtil from "@/utilities/addressUtil";
import { z } from "zod";
import {
  isSupportedTransactionType,
  unsupportedTransactionTypeMessage,
} from "./dappTransactionType";

/**
 * The fields of a `qrl_sendTransaction` request the wallet reads, checked and
 * brought to one form. The service worker stores this form for the approval,
 * and the approval shows and signs it, so the two cannot read a field
 * differently. See CIPH-QRLWEXT-17.
 */

export const DAPP_TRANSACTION_KINDS = {
  QRL_TRANSFER: "QRL_TRANSFER",
  CONTRACT_INTERACTION: "CONTRACT_INTERACTION",
  CONTRACT_DEPLOYMENT: "CONTRACT_DEPLOYMENT",
} as const;

export type DAppTransactionKind =
  (typeof DAPP_TRANSACTION_KINDS)[keyof typeof DAPP_TRANSACTION_KINDS];

export type CanonicalDAppTransaction = {
  from: string;
  to?: string;
  /** Hex quantity, `0x0` when the request names no value. */
  value: string;
  /** Hex quantity, absent when the request names no gas limit. */
  gas?: string;
  /** Lower-case hex bytes, absent when the request carries no call data. */
  data?: string;
  type?: "0x2";
};

const MAX_UINT256 = (1n << 256n) - 1n;
const MAX_UINT64 = (1n << 64n) - 1n;

const address = (name: string) =>
  z
    .string({ message: `"${name}" has to be a Q-prefixed address string` })
    .refine((value) => AddressUtil.isQrlAddress(value), {
      message: `"${name}" is not a valid QRL address`,
    })
    .transform((value) => AddressUtil.toChecksumQrlAddress(value));

/** A hex quantity string or a non-negative safe integer, as a bigint. */
const quantity = (name: string, max: bigint) =>
  z
    .union(
      [
        z.string().regex(/^0x[0-9a-f]+$/i),
        z
          .number()
          .int()
          .nonnegative()
          .refine((value) => Number.isSafeInteger(value)),
      ],
      {
        message: `"${name}" has to be a 0x-prefixed hex quantity or a non-negative integer`,
      },
    )
    .transform((value) => BigInt(value))
    .refine((value) => value <= max, {
      message: `"${name}" is out of range`,
    });

const DAppTransactionSchema = z
  .object({
    from: address("from"),
    to: address("to").nullish(),
    value: quantity("value", MAX_UINT256).nullish(),
    gas: quantity("gas", MAX_UINT64)
      .refine((value) => value > 0n, {
        message: '"gas" has to be greater than zero',
      })
      .nullish(),
    data: z
      .string({ message: '"data" has to be a hex string' })
      .regex(/^0x([0-9a-f]{2})*$/i, {
        message: '"data" has to be 0x-prefixed hex bytes',
      })
      .transform((value) => value.toLowerCase())
      .nullish(),
    type: z.unknown().optional(),
  })
  .passthrough();

const toHexQuantity = (value: bigint) => `0x${value.toString(16)}`;

/** What kind of transaction the checked fields describe, if any. */
export const classifyDAppTransaction = (transaction: {
  to?: string;
  data?: string;
}): DAppTransactionKind | undefined => {
  const hasTo = !!transaction.to;
  const hasData = !!transaction.data && transaction.data !== "0x";
  if (hasTo && hasData) return DAPP_TRANSACTION_KINDS.CONTRACT_INTERACTION;
  if (hasTo) return DAPP_TRANSACTION_KINDS.QRL_TRANSFER;
  if (hasData) return DAPP_TRANSACTION_KINDS.CONTRACT_DEPLOYMENT;
  return undefined;
};

export type ParsedDAppTransaction =
  | {
      ok: true;
      transaction: CanonicalDAppTransaction;
      kind: DAppTransactionKind;
    }
  | { ok: false; problem: string };

/**
 * Checks a send request and returns its canonical form. The call data is
 * read from `data`: a request that names it `input` goes through
 * `withCallDataAsData` first.
 */
export const parseDAppTransaction = (request: unknown): ParsedDAppTransaction => {
  if (typeof request !== "object" || request === null || Array.isArray(request)) {
    return { ok: false, problem: "Expected a transaction object." };
  }
  const parsed = DAppTransactionSchema.safeParse(request);
  if (!parsed.success) {
    return {
      ok: false,
      problem:
        parsed.error.issues[0]?.message ?? "The transaction is not valid.",
    };
  }
  const { from, to, value, gas, data, type } = parsed.data;
  if (!isSupportedTransactionType(type)) {
    return { ok: false, problem: unsupportedTransactionTypeMessage(type) };
  }
  const transaction: CanonicalDAppTransaction = {
    from,
    ...(to ? { to } : {}),
    value: toHexQuantity(value ?? 0n),
    ...(gas !== undefined && gas !== null ? { gas: toHexQuantity(gas) } : {}),
    ...(data && data !== "0x" ? { data } : {}),
    ...(type !== undefined && type !== null ? { type: "0x2" as const } : {}),
  };
  const kind = classifyDAppTransaction(transaction);
  if (!kind) {
    return {
      ok: false,
      problem:
        'The transaction is neither a transfer, a contract call nor a contract deployment with code: it names no "to" and no "data".',
    };
  }
  return { ok: true, transaction, kind };
};

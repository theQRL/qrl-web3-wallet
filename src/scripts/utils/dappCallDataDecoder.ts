import {
  decodeParameters,
  encodeFunctionSignature,
} from "@theqrl/web3-qrl-abi";

/**
 * Recognises the token calls a site most often asks a wallet to sign, so the
 * approval can say what the call does instead of showing hex only. The
 * selectors and the argument layout are the library's own: QRL addresses and
 * ABI words are 64 bytes wide. See CIPH-QRLWEXT-2.
 */

export const DECODED_CALL_KINDS = {
  APPROVE: "APPROVE",
  INCREASE_ALLOWANCE: "INCREASE_ALLOWANCE",
  TRANSFER: "TRANSFER",
  TRANSFER_FROM: "TRANSFER_FROM",
  SET_APPROVAL_FOR_ALL: "SET_APPROVAL_FOR_ALL",
} as const;

export type DecodedCall =
  | {
      kind: typeof DECODED_CALL_KINDS.APPROVE;
      spender: string;
      /**
       * A token amount for a QRC-20 token, a token ID for an NFT: both
       * standards share approve(address,uint256), and the call data does not
       * say which contract it goes to.
       */
      amount: bigint;
      /** Only meaningful when the contract is a QRC-20 token. */
      isUnlimited: boolean;
    }
  | {
      kind: typeof DECODED_CALL_KINDS.INCREASE_ALLOWANCE;
      spender: string;
      amount: bigint;
      isUnlimited: boolean;
    }
  | { kind: typeof DECODED_CALL_KINDS.TRANSFER; recipient: string; amount: bigint }
  | {
      kind: typeof DECODED_CALL_KINDS.TRANSFER_FROM;
      sender: string;
      recipient: string;
      /** A token amount for a QRC-20 token, a token ID for an NFT. */
      amountOrTokenId: bigint;
    }
  | {
      kind: typeof DECODED_CALL_KINDS.SET_APPROVAL_FOR_ALL;
      operator: string;
      approved: boolean;
    };

/**
 * An allowance of half the range or more cannot be a real balance: sites that
 * ask for "unlimited" pass the largest value, or one close to it.
 */
export const UNLIMITED_ALLOWANCE_THRESHOLD = 1n << 255n;

type KnownCall = {
  signature: string;
  types: string[];
  build: (values: unknown[]) => DecodedCall | undefined;
};

const asAddress = (value: unknown) =>
  typeof value === "string" ? value : undefined;
const asAmount = (value: unknown) => {
  try {
    return typeof value === "bigint"
      ? value
      : typeof value === "string" || typeof value === "number"
        ? BigInt(value)
        : undefined;
  } catch {
    return undefined;
  }
};

const allowance =
  (
    kind:
      | typeof DECODED_CALL_KINDS.APPROVE
      | typeof DECODED_CALL_KINDS.INCREASE_ALLOWANCE,
  ) =>
  (values: unknown[]): DecodedCall | undefined => {
    const spender = asAddress(values[0]);
    const amount = asAmount(values[1]);
    if (spender === undefined || amount === undefined) return undefined;
    return {
      kind,
      spender,
      amount,
      isUnlimited: amount >= UNLIMITED_ALLOWANCE_THRESHOLD,
    };
  };

const KNOWN_CALLS: KnownCall[] = [
  {
    signature: "approve(address,uint256)",
    types: ["address", "uint256"],
    build: allowance(DECODED_CALL_KINDS.APPROVE),
  },
  {
    signature: "increaseAllowance(address,uint256)",
    types: ["address", "uint256"],
    build: allowance(DECODED_CALL_KINDS.INCREASE_ALLOWANCE),
  },
  {
    signature: "transfer(address,uint256)",
    types: ["address", "uint256"],
    build: (values) => {
      const recipient = asAddress(values[0]);
      const amount = asAmount(values[1]);
      if (recipient === undefined || amount === undefined) return undefined;
      return { kind: DECODED_CALL_KINDS.TRANSFER, recipient, amount };
    },
  },
  {
    signature: "transferFrom(address,address,uint256)",
    types: ["address", "address", "uint256"],
    build: (values) => {
      const sender = asAddress(values[0]);
      const recipient = asAddress(values[1]);
      const amountOrTokenId = asAmount(values[2]);
      if (
        sender === undefined ||
        recipient === undefined ||
        amountOrTokenId === undefined
      ) {
        return undefined;
      }
      return {
        kind: DECODED_CALL_KINDS.TRANSFER_FROM,
        sender,
        recipient,
        amountOrTokenId,
      };
    },
  },
  {
    signature: "setApprovalForAll(address,bool)",
    types: ["address", "bool"],
    build: (values) => {
      const operator = asAddress(values[0]);
      if (operator === undefined || typeof values[1] !== "boolean") {
        return undefined;
      }
      return {
        kind: DECODED_CALL_KINDS.SET_APPROVAL_FOR_ALL,
        operator,
        approved: values[1],
      };
    },
  },
];

let selectors: Map<string, KnownCall> | undefined;
const knownCallFor = (selector: string) => {
  if (!selectors) {
    selectors = new Map(
      KNOWN_CALLS.map((call) => [
        encodeFunctionSignature(call.signature).toLowerCase(),
        call,
      ]),
    );
  }
  return selectors.get(selector);
};

/** The number of bytes in a hex string of call data, 0 when it is not one. */
export const callDataByteLength = (data: unknown): number =>
  typeof data === "string" && /^0x([0-9a-f]{2})*$/i.test(data)
    ? (data.length - 2) / 2
    : 0;

/**
 * Decodes the call data of a contract call when it is one of the known token
 * calls, and returns undefined for everything else, call data that carries
 * the right selector but does not decode included.
 */
export const decodeKnownCall = (data: unknown): DecodedCall | undefined => {
  if (typeof data !== "string" || callDataByteLength(data) < 4) {
    return undefined;
  }
  const normalised = data.toLowerCase();
  const call = knownCallFor(normalised.slice(0, 10));
  if (!call) return undefined;
  try {
    const decoded = decodeParameters(call.types, `0x${normalised.slice(10)}`);
    const values = call.types.map((_type, index): unknown =>
      Reflect.get(decoded, String(index)),
    );
    return call.build(values);
  } catch {
    return undefined;
  }
};

/**
 * A token amount in whole units, from the integer and the token's decimals,
 * by string arithmetic: a floating point number cannot hold these values.
 */
export const formatTokenAmount = (amount: bigint, decimals: number): string => {
  if (!Number.isInteger(decimals) || decimals <= 0) return amount.toString();
  const digits = amount.toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole;
};

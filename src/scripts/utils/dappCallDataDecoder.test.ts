import {
  encodeFunctionCall,
  encodeFunctionSignature,
} from "@theqrl/web3-qrl-abi";
import { describe, expect, it } from "vitest";
import {
  callDataByteLength,
  DECODED_CALL_KINDS,
  decodeKnownCall,
  formatTokenAmount,
} from "./dappCallDataDecoder";

const SPENDER = `Q${"ab".repeat(64)}`;
const OTHER = `Q${"cd".repeat(64)}`;
const MAX_UINT256 = (1n << 256n) - 1n;

const call = (name: string, types: string[], values: unknown[]) =>
  encodeFunctionCall(
    {
      type: "function",
      name,
      inputs: types.map((type, index) => ({
        type,
        name: `arg${String(index)}`,
      })),
    },
    values,
  );

const sameAddress = (a: string | undefined, b: string) =>
  a?.toLowerCase() === b.toLowerCase();

describe("decodeKnownCall", () => {
  it("reads an approve call", () => {
    const decoded = decodeKnownCall(
      call("approve", ["address", "uint256"], [SPENDER, "1000"]),
    );
    expect(decoded).toMatchObject({
      kind: DECODED_CALL_KINDS.APPROVE,
      amount: 1000n,
      isUnlimited: false,
    });
    expect(
      decoded?.kind === DECODED_CALL_KINDS.APPROVE &&
        sameAddress(decoded.spender, SPENDER),
    ).toBe(true);
  });

  it.each([
    ["the largest value", MAX_UINT256],
    ["half the range", 1n << 255n],
  ])("marks an approval of %s as unlimited", (_label, amount) => {
    expect(
      decodeKnownCall(
        call("approve", ["address", "uint256"], [SPENDER, amount.toString()]),
      ),
    ).toMatchObject({ kind: DECODED_CALL_KINDS.APPROVE, isUnlimited: true });
  });

  it("reads an increaseAllowance call", () => {
    expect(
      decodeKnownCall(
        call("increaseAllowance", ["address", "uint256"], [SPENDER, "7"]),
      ),
    ).toMatchObject({
      kind: DECODED_CALL_KINDS.INCREASE_ALLOWANCE,
      amount: 7n,
      isUnlimited: false,
    });
  });

  it("reads a transfer call", () => {
    const decoded = decodeKnownCall(
      call("transfer", ["address", "uint256"], [OTHER, "5"]),
    );
    expect(decoded).toMatchObject({
      kind: DECODED_CALL_KINDS.TRANSFER,
      amount: 5n,
    });
    expect(
      decoded?.kind === DECODED_CALL_KINDS.TRANSFER &&
        sameAddress(decoded.recipient, OTHER),
    ).toBe(true);
  });

  it("reads a transferFrom call", () => {
    const decoded = decodeKnownCall(
      call(
        "transferFrom",
        ["address", "address", "uint256"],
        [SPENDER, OTHER, "42"],
      ),
    );
    expect(decoded).toMatchObject({
      kind: DECODED_CALL_KINDS.TRANSFER_FROM,
      amountOrTokenId: 42n,
    });
    expect(
      decoded?.kind === DECODED_CALL_KINDS.TRANSFER_FROM &&
        sameAddress(decoded.sender, SPENDER) &&
        sameAddress(decoded.recipient, OTHER),
    ).toBe(true);
  });

  it.each([true, false])("reads setApprovalForAll(%s)", (approved) => {
    expect(
      decodeKnownCall(
        call("setApprovalForAll", ["address", "bool"], [SPENDER, approved]),
      ),
    ).toMatchObject({
      kind: DECODED_CALL_KINDS.SET_APPROVAL_FOR_ALL,
      approved,
    });
  });

  it("reads call data whatever the case of its hex digits", () => {
    const data = call("approve", ["address", "uint256"], [SPENDER, "1000"]);
    expect(
      decodeKnownCall(`0x${data.slice(2).toUpperCase()}`),
    ).toMatchObject({ kind: DECODED_CALL_KINDS.APPROVE, amount: 1000n });
  });

  it.each([
    ["an unknown selector", `0xdeadbeef${"00".repeat(128)}`],
    [
      "a known selector with arguments cut short",
      `${encodeFunctionSignature("approve(address,uint256)")}${"00".repeat(10)}`,
    ],
    ["a selector alone", encodeFunctionSignature("approve(address,uint256)")],
    ["less than a selector", "0x3828"],
    ["empty call data", "0x"],
    ["text", "approve"],
    ["no string", 5],
    ["nothing", undefined],
  ])("gives nothing for %s", (_label, data) => {
    expect(decodeKnownCall(data)).toBeUndefined();
  });
});

describe("callDataByteLength", () => {
  it.each([
    ["0x", 0],
    ["0xab", 1],
    ["0xABCDEF01", 4],
    ["abcd", 0],
    ["0xabc", 0],
    [undefined, 0],
    [12, 0],
  ])("counts %s as %i bytes", (data, length) => {
    expect(callDataByteLength(data)).toBe(length);
  });
});

describe("formatTokenAmount", () => {
  it.each([
    [1500000000000000000n, 18, "1.5"],
    [1n, 18, "0.000000000000000001"],
    [1000n, 0, "1000"],
    [0n, 18, "0"],
    [123456n, 3, "123.456"],
    [MAX_UINT256, 18, "115792089237316195423570985008687907853269984665640564039457.584007913129639935"],
  ])("writes %s with %i decimals as %s", (amount, decimals, text) => {
    expect(formatTokenAmount(amount, decimals)).toBe(text);
  });
});

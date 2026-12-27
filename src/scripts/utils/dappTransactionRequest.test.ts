import AddressUtil from "@/utilities/addressUtil";
import { describe, expect, it } from "vitest";
import {
  DAPP_TRANSACTION_KINDS,
  parseDAppTransaction,
} from "./dappTransactionRequest";

const FROM = `Q${"ab".repeat(64)}`;
const TO = `Q${"cd".repeat(64)}`;
const FROM_CHECKSUM = AddressUtil.toChecksumQrlAddress(FROM);
const TO_CHECKSUM = AddressUtil.toChecksumQrlAddress(TO);

const parsed = (request: unknown) => {
  const result = parseDAppTransaction(request);
  if (!result.ok) throw new Error(result.problem);
  return result;
};
const problem = (request: unknown) => {
  const result = parseDAppTransaction(request);
  return result.ok ? undefined : result.problem;
};

describe("parseDAppTransaction", () => {
  it("reads a transfer and brings it to canonical form", () => {
    expect(parsed({ from: FROM, to: TO, value: "0x01", gas: "0x5208" })).toEqual(
      {
        ok: true,
        kind: DAPP_TRANSACTION_KINDS.QRL_TRANSFER,
        transaction: {
          from: FROM_CHECKSUM,
          to: TO_CHECKSUM,
          value: "0x1",
          gas: "0x5208",
        },
      },
    );
  });

  it("gives a request without a value the value 0x0", () => {
    expect(parsed({ from: FROM, to: TO }).transaction.value).toBe("0x0");
    expect(parsed({ from: FROM, to: TO, value: null }).transaction.value).toBe(
      "0x0",
    );
  });

  it("accepts a number where a hex quantity is expected", () => {
    const { transaction } = parsed({ from: FROM, to: TO, value: 48, gas: 21000 });
    expect(transaction.value).toBe("0x30");
    expect(transaction.gas).toBe("0x5208");
  });

  it("reads a contract call and lower-cases its call data", () => {
    const result = parsed({ from: FROM, to: TO, data: "0xABCDEF01" });
    expect(result.kind).toBe(DAPP_TRANSACTION_KINDS.CONTRACT_INTERACTION);
    expect(result.transaction.data).toBe("0xabcdef01");
  });

  it("reads a deployment: call data and no recipient", () => {
    const result = parsed({ from: FROM, data: "0x6080", to: null });
    expect(result.kind).toBe(DAPP_TRANSACTION_KINDS.CONTRACT_DEPLOYMENT);
    expect(result.transaction).not.toHaveProperty("to");
  });

  it("treats empty call data as none: a transfer", () => {
    const result = parsed({ from: FROM, to: TO, data: "0x" });
    expect(result.kind).toBe(DAPP_TRANSACTION_KINDS.QRL_TRANSFER);
    expect(result.transaction).not.toHaveProperty("data");
  });

  it("keeps only the fields the wallet reads", () => {
    const { transaction } = parsed({
      from: FROM,
      to: TO,
      value: "0x1",
      gasPrice: "0x1",
      maxFeePerGas: "0x1",
      nonce: "0x5",
      chainId: "0x1",
      type: "0x2",
    });
    expect(transaction).toEqual({
      from: FROM_CHECKSUM,
      to: TO_CHECKSUM,
      value: "0x1",
      type: "0x2",
    });
  });

  it.each([
    ["no recipient and no call data", { from: FROM, value: "0x1" }],
    ["no recipient and empty call data", { from: FROM, data: "0x" }],
  ])("refuses a request with %s", (_label, request) => {
    expect(problem(request)).toMatch(/neither a transfer, a contract call/);
  });

  it.each([
    ["a request that is no object", "0x1"],
    ["a list", [{ from: FROM, to: TO }]],
    ["null", null],
    ["a missing from", { to: TO }],
    ["a from that is no address", { from: "Qabc", to: TO }],
    ["a to that is no address", { from: FROM, to: "0x1234" }],
    ["a to that is an object", { from: FROM, to: { toString: () => TO } }],
    ["a decimal string value", { from: FROM, to: TO, value: "100" }],
    ["a negative value", { from: FROM, to: TO, value: -1 }],
    ["a fractional value", { from: FROM, to: TO, value: 1.5 }],
    ["an empty hex value", { from: FROM, to: TO, value: "0x" }],
    ["a value above uint256", { from: FROM, to: TO, value: `0x1${"0".repeat(64)}` }],
    ["a value that is an object", { from: FROM, to: TO, value: { hex: "0x1" } }],
    ["a gas of zero", { from: FROM, to: TO, gas: "0x0" }],
    ["a gas above uint64", { from: FROM, to: TO, gas: `0x1${"0".repeat(16)}` }],
    ["a gas that is text", { from: FROM, to: TO, gas: "lots" }],
    ["call data of odd length", { from: FROM, to: TO, data: "0xabc" }],
    ["call data without 0x", { from: FROM, to: TO, data: "abcd" }],
    ["call data that is no string", { from: FROM, to: TO, data: 5 }],
    ["another transaction type", { from: FROM, to: TO, type: "0x1" }],
  ])("refuses %s", (_label, request) => {
    expect(parseDAppTransaction(request).ok).toBe(false);
  });

  it("gives the same result when its own output is read again", () => {
    const first = parsed({ from: FROM, to: TO, value: "0x30", data: "0xAB" });
    expect(parsed(first.transaction)).toEqual(first);
  });
});

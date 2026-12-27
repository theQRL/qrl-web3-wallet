import AddressUtil from "@/utilities/addressUtil";
import StorageUtil from "@/utilities/storageUtil";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { RESTRICTED_METHODS } from "../constants/requestConstants";
import {
  checkAccountAndChainHaveBeenAuthorized,
  checkAccountHasBeenAuthorized,
  checkPersonalSignMessage,
  checkTransactionFields,
} from "./restrictedMethodsMiddlewareUtils";

const ACCOUNT = AddressUtil.toChecksumQrlAddress(`Q${"ab".repeat(64)}`);
const ACCOUNT_LOWER = `Q${"ab".repeat(64)}`;
const TO = `Q${"cd".repeat(64)}`;
const ORIGIN = "https://dapp.example";

const request = (method: string, params: unknown[]) =>
  ({
    id: 1,
    jsonrpc: "2.0",
    method,
    params,
    senderData: { url: `${ORIGIN}/page` },
  }) as never;

const send = (transaction: unknown) =>
  request(RESTRICTED_METHODS.QRL_SEND_TRANSACTION, [transaction]);

describe("checkAccountHasBeenAuthorized (CIPH-QRLWEXT-39)", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.spyOn(StorageUtil, "getDAppsConnectedAccountsData").mockResolvedValue({
      urlOrigin: ORIGIN,
      accounts: [ACCOUNT],
      blockchains: [{ chainId: "0x539" } as never],
      permissions: [],
    });
    vi.spyOn(StorageUtil, "getActiveBlockChain").mockResolvedValue({
      chainId: "0x539",
    } as never);
  });

  it.each([
    ["as it is stored", ACCOUNT],
    ["in lower case", ACCOUNT_LOWER],
    ["in upper case", `Q${"AB".repeat(64)}`],
  ])("finds a granted account named %s", async (_label, from) => {
    const result = await checkAccountHasBeenAuthorized(send({ from }));
    expect(result.canProceed).toBe(true);
    // The account as the grant holds it, whatever case the site used.
    expect(result.authorizedAccount).toBe(ACCOUNT);
  });

  it.each([
    ["another account", `Q${"ef".repeat(64)}`],
    ["an empty account", ""],
    ["no account", undefined],
    ["an account that is no string", { toLowerCase: () => ACCOUNT_LOWER }],
  ])("refuses %s", async (_label, from) => {
    const result = await checkAccountHasBeenAuthorized(send({ from }));
    expect(result.canProceed).toBe(false);
    expect(result.authorizedAccount).toBeUndefined();
    expect(result.proceedError.code).toBe(4100);
  });

  it("passes the stored form of the account on with the chain", async () => {
    const result = await checkAccountAndChainHaveBeenAuthorized(
      send({ from: ACCOUNT_LOWER }),
    );
    expect(result).toMatchObject({
      canProceed: true,
      authorizedChainId: "0x539",
      authorizedAccount: ACCOUNT,
    });
  });
});

describe("checkTransactionFields (CIPH-QRLWEXT-17)", () => {
  const options = { authorizedAccount: ACCOUNT, authorizedChainId: "0x539" };

  it("returns the canonical transaction with the account as granted", () => {
    const result = checkTransactionFields(
      send({ from: ACCOUNT_LOWER, to: TO, value: 1, gas: "0x5208" }),
      options,
    );
    expect(result).toMatchObject({
      canProceed: true,
      kind: "QRL_TRANSFER",
      transaction: {
        from: ACCOUNT,
        to: AddressUtil.toChecksumQrlAddress(TO),
        value: "0x1",
        gas: "0x5208",
      },
    });
  });

  it("takes the sender from the grant, whatever case the site wrote it in", () => {
    const mixedCase = `Q${"aB".repeat(64)}`;
    const result = checkTransactionFields(
      send({ from: mixedCase, to: TO }),
      options,
    );
    expect(result).toMatchObject({
      canProceed: true,
      transaction: { from: ACCOUNT },
    });
  });

  it("refuses a recipient whose checksum is wrong", () => {
    const result = checkTransactionFields(
      send({ from: ACCOUNT, to: `Q${"cD".repeat(64)}` }),
      options,
    );
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.message).toBe(
      '"to" is not a valid QRL address',
    );
  });

  it("reads call data named input", () => {
    const result = checkTransactionFields(
      send({ from: ACCOUNT, to: TO, input: "0xABCD" }),
      options,
    );
    expect(result).toMatchObject({
      canProceed: true,
      kind: "CONTRACT_INTERACTION",
      transaction: { data: "0xabcd" },
    });
    expect(result.transaction).not.toHaveProperty("input");
  });

  it.each([
    ["neither a recipient nor call data", { from: ACCOUNT }],
    ["a value that is an object", { from: ACCOUNT, to: TO, value: {} }],
    ["a recipient that is no address", { from: ACCOUNT, to: "nobody" }],
    ["call data that is no hex", { from: ACCOUNT, to: TO, data: "call()" }],
    ["a gas limit of zero", { from: ACCOUNT, to: TO, gas: 0 }],
  ])("refuses a request with %s", (_label, transaction) => {
    const result = checkTransactionFields(send(transaction), options);
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.code).toBe(-32602);
  });

  it.each(["0x539", "1337", 1337, "0X0539"])(
    "accepts a request that names the authorized chain as %j",
    (chainId) => {
      expect(
        checkTransactionFields(send({ from: ACCOUNT, to: TO, chainId }), options)
          .canProceed,
      ).toBe(true);
    },
  );

  it.each(["0x1", 1, "not a chain", {}])(
    "refuses a request that names another chain: %j",
    (chainId) => {
      const result = checkTransactionFields(
        send({ from: ACCOUNT, to: TO, chainId }),
        options,
      );
      expect(result.canProceed).toBe(false);
      expect(result.proceedError?.message).toContain(
        "not the active wallet chain",
      );
    },
  );
});

describe("checkPersonalSignMessage (CIPH-QRLWEXT-8)", () => {
  const sign = (message: unknown) =>
    request(RESTRICTED_METHODS.PERSONAL_SIGN, [message, ACCOUNT]);

  it.each(["0x1234", "plain text", "", "0x"])("accepts %j", (message) => {
    expect(checkPersonalSignMessage(sign(message)).canProceed).toBe(true);
  });

  it.each([
    ["hex of odd length", "0x123", "The message is a hex string of odd length."],
    ["a number", 5, "Expected the message to sign as a string."],
    ["an object", { m: 1 }, "Expected the message to sign as a string."],
    ["nothing", undefined, "Expected the message to sign as a string."],
  ])("refuses %s before the user is asked", (_label, message, text) => {
    const result = checkPersonalSignMessage(sign(message));
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.message).toBe(text);
  });
});

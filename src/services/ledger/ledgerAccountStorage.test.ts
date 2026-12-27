import { beforeEach, describe, expect, it, vi } from "vitest";

const localStore: Record<string, any> = {};

vi.mock("webextension-polyfill", () => ({
  __esModule: true,
  default: {
    storage: {
      local: {
        get: vi.fn((key: string) =>
          Promise.resolve(key in localStore ? { [key]: localStore[key] } : {}),
        ),
        set: vi.fn((data: Record<string, any>) => {
          Object.assign(localStore, data);
          return Promise.resolve();
        }),
      },
    },
  },
}));

import StorageUtil from "@/utilities/storageUtil";

const address = (fill: string) => `Q${fill.repeat(64)}`;
const record = (index: number, fill: string) => ({
  address: address(fill),
  derivationPath: `m/44'/238'/0'/0/${String(index)}`,
  publicKey: "0xkey",
  index,
});

// The Ledger records are plain stored data, which the wallet does not sign.
// What is read back is checked before anything uses it (CIPH-QRLWEXT-23).
describe("StorageUtil.getLedgerAccounts", () => {
  beforeEach(() => {
    for (const key of Object.keys(localStore)) delete localStore[key];
  });

  it("returns what setLedgerAccounts stored", async () => {
    await StorageUtil.setLedgerAccounts([record(7, "ab"), record(0, "cd")]);

    expect(await StorageUtil.getLedgerAccounts()).toEqual([
      record(7, "ab"),
      record(0, "cd"),
    ]);
  });

  it("leaves out records that are not valid Ledger accounts", async () => {
    localStore["LEDGER"] = {
      LEDGER_ACCOUNTS: [
        record(1, "ab"),
        // An address that is not a string made isLedgerAccount throw.
        { ...record(2, "cd"), address: 42 },
        // A path the wallet does not generate.
        { ...record(3, "ef"), derivationPath: "m/44'/60'/0'/0/3" },
        { ...record(4, "12"), derivationPath: "m/44'/238'/0'/0/4junk" },
        // An index that is not the path's.
        { ...record(5, "34"), index: 6 },
        null,
        "Qab",
      ],
    };

    expect(await StorageUtil.getLedgerAccounts()).toEqual([record(1, "ab")]);
  });

  it.each([
    ["nothing", undefined],
    ["an object", { LEDGER_ACCOUNTS: { 0: record(0, "ab") } }],
    ["a string", { LEDGER_ACCOUNTS: "accounts" }],
  ])("returns an empty list when storage holds %s", async (_what, stored) => {
    if (stored) localStore["LEDGER"] = stored;

    expect(await StorageUtil.getLedgerAccounts()).toEqual([]);
  });
});

import { describe, expect, it } from "vitest";
import {
  isLedgerAddressFormat,
  parseStoredLedgerAccount,
  parseStoredLedgerAccounts,
} from "./ledgerAccountValidation";

const address = (fill: string) => `Q${fill.repeat(64)}`;

const record = (index: number, fill = "ab") => ({
  address: address(fill),
  derivationPath: `m/44'/238'/0'/0/${String(index)}`,
  publicKey: "0xkey",
  index,
});

describe("ledgerAccountValidation (CIPH-QRLWEXT-23, CIPH-QRLWEXT-35)", () => {
  describe("isLedgerAddressFormat", () => {
    it("accepts Q followed by 128 hex characters", () => {
      expect(isLedgerAddressFormat(address("ab"))).toBe(true);
      expect(isLedgerAddressFormat(address("AB"))).toBe(true);
    });

    it("refuses everything else", () => {
      for (const value of [
        address("ab").slice(0, -1),
        `${address("ab")}0`,
        address("ab").replace("Q", "q"),
        address("ab").replace("Q", "0x"),
        `Q${"zz".repeat(64)}`,
        ` ${address("ab")}`,
        "",
        undefined,
        null,
        42,
        {},
        [address("ab")],
      ]) {
        expect(isLedgerAddressFormat(value)).toBe(false);
      }
    });
  });

  describe("parseStoredLedgerAccount", () => {
    it("returns a valid record as it is", () => {
      expect(parseStoredLedgerAccount(record(7))).toEqual(record(7));
    });

    it("drops fields a record does not have", () => {
      expect(
        parseStoredLedgerAccount({ ...record(0), device: "x", seed: "y" }),
      ).toEqual(record(0));
    });

    it("refuses a record whose address is not an address", () => {
      for (const bad of [42, null, undefined, "", "Q1234", {}, ["Q"]]) {
        expect(
          parseStoredLedgerAccount({ ...record(0), address: bad }),
        ).toBeUndefined();
      }
    });

    it("refuses a record whose path is not the canonical path", () => {
      for (const bad of [
        "m/44'/60'/0'/0/0",
        "44/238/0/0/0",
        "m/44'/238'/0'/0/0junk",
        "m/44'/238'/1'/0/0",
        "m/44'/238'/0'/0/2147483648",
        "",
        undefined,
        7,
      ]) {
        expect(
          parseStoredLedgerAccount({ ...record(0), derivationPath: bad }),
        ).toBeUndefined();
      }
    });

    it("refuses a record whose index is not the index of its path", () => {
      for (const bad of [1, "0", undefined, null, 0.5]) {
        expect(
          parseStoredLedgerAccount({ ...record(0), index: bad }),
        ).toBeUndefined();
      }
    });

    it("keeps the record and forgets a public key that is not a string", () => {
      for (const bad of [undefined, null, 42, {}, ["0xkey"]]) {
        expect(
          parseStoredLedgerAccount({ ...record(3), publicKey: bad }),
        ).toEqual({ ...record(3), publicKey: "" });
      }
    });

    it("refuses anything that is not a record", () => {
      for (const bad of [undefined, null, "record", 42, []]) {
        expect(parseStoredLedgerAccount(bad)).toBeUndefined();
      }
    });
  });

  describe("parseStoredLedgerAccounts", () => {
    it("keeps the valid records in order and leaves the others out", () => {
      expect(
        parseStoredLedgerAccounts([
          record(7, "ab"),
          { ...record(1, "cd"), address: 42 },
          null,
          { ...record(2, "ef"), derivationPath: "m/44'/60'/0'/0/2" },
          record(0, "12"),
        ]),
      ).toEqual([record(7, "ab"), record(0, "12")]);
    });

    it("keeps one record per address, the first", () => {
      expect(
        parseStoredLedgerAccounts([
          record(1, "ab"),
          { ...record(2, "AB"), publicKey: "0xother" },
        ]),
      ).toEqual([record(1, "ab")]);
    });

    it("returns an empty list for anything that is not a list", () => {
      for (const stored of [undefined, null, {}, "accounts", 42]) {
        expect(parseStoredLedgerAccounts(stored)).toEqual([]);
      }
    });
  });
});

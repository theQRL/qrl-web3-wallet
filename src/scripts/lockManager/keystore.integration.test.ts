// @vitest-environment node
import { readFileSync } from "node:fs";
import { ExtendedSeed, Seed, newMLDSA87Descriptor } from "@theqrl/wallet.js";
import {
  KeyStoreDecryptionError,
  KeyStoreMismatchError,
} from "@theqrl/web3-errors";
import * as accounts from "@theqrl/web3-qrl-accounts";
import { bytesToHex, hexToBytes } from "@theqrl/web3-utils";
import { argon2id } from "hash-wasm";
import { describe, expect, it, vi } from "vitest";
import { KeystoreKdfMemoryError } from "./kdfFailure";
import { decrypt, deriveKey, encrypt } from "./keystore";
import { RECOMMENDED_KEYSTORE_KDF_PARAMS as profile } from "./keystoreParams";

// Spy on the real implementation so a silent fallback cannot pass as WASM.
vi.mock("hash-wasm", { spy: true });

// Throwaway test account. The NUL bytes must survive UTF-8 conversion.
const bytes = ExtendedSeed.newExtendedSeed(
  newMLDSA87Descriptor(),
  new Seed(Uint8Array.from({ length: 48 }, (_, i) => i + 1)),
).toBytes();
const seed = bytesToHex(bytes);
const password = "\u0000café\u0000";
const timeout = 120000;

describe("wallet keystores", () => {
  it(
    "opens a web3 keystore with the current settings in WebAssembly",
    async () => {
      const stored = await accounts.encrypt(seed, password);
      expect(stored.crypto.kdfparams).toMatchObject(profile);
      const account = await decrypt(stored, password);
      expect(account.seed).toBe(seed);
      expect(account.address).toBe(accounts.seedToAccount(seed).address);
      expect(
        vi.mocked(argon2id).mock.settledResults.map((r) => r.type),
      ).toEqual(["fulfilled"]);
      expect(vi.mocked(argon2id).mock.calls[0][0]).toMatchObject({
        password: new Uint8Array(new TextEncoder().encode(password).length),
      });
    },
    timeout,
  );

  it(
    "writes web3-readable accounts with independent salts and IVs and leaves the input intact",
    async () => {
      const writes = Promise.all([
        encrypt(bytes, password),
        encrypt(seed, password),
      ]);
      // Both requests have been made, but only one may start the KDF.
      await Promise.resolve();
      expect(argon2id).toHaveBeenCalledTimes(1);
      const [first, second] = await writes;
      expect(bytesToHex(bytes)).toBe(seed);
      expect(first.crypto.kdfparams).toMatchObject(profile);
      expect(first.crypto.kdfparams.salt).not.toBe(
        second.crypto.kdfparams.salt,
      );
      expect(first.crypto.cipherparams.iv).not.toBe(
        second.crypto.cipherparams.iv,
      );
      expect(first.id).not.toBe(second.id);
      expect((await accounts.decrypt(first, password)).seed).toBe(seed);
      expect(
        vi.mocked(argon2id).mock.settledResults.map((r) => r.type),
      ).toEqual(["fulfilled", "fulfilled"]);
    },
    timeout,
  );

  it(
    "rejects authentication and address failures without retrying in JavaScript",
    async () => {
      const stored = await encrypt(seed, password);
      const fallback = vi.spyOn(accounts, "decrypt");
      await expect(decrypt(stored, "café")).rejects.toBeInstanceOf(
        KeyStoreDecryptionError,
      );
      const wrongAddress = { ...stored, address: stored.address.toLowerCase() };
      await expect(decrypt(wrongAddress, password)).rejects.toBeInstanceOf(
        KeyStoreMismatchError,
      );
      const tampered = structuredClone(stored);
      tampered.crypto.ciphertext = "00".repeat(67);
      await expect(decrypt(tampered, password)).rejects.toBeInstanceOf(
        KeyStoreDecryptionError,
      );
      expect(fallback).not.toHaveBeenCalled();
      fallback.mockRestore();
      // web3 throws the same classes for the same inputs.
      await expect(accounts.decrypt(stored, "café")).rejects.toBeInstanceOf(
        KeyStoreDecryptionError,
      );
      await expect(
        accounts.decrypt(wrongAddress, password),
      ).rejects.toBeInstanceOf(KeyStoreMismatchError);
      await expect(accounts.decrypt(tampered, password)).rejects.toBeInstanceOf(
        KeyStoreDecryptionError,
      );
    },
    timeout,
  );

  it(
    "delegates older profiles and invalid inputs to web3 before allocating WASM memory",
    async () => {
      const stored = await accounts.encrypt(seed, password, { m: 19456, t: 2 });
      expect((await decrypt(stored, password)).seed).toBe(seed);
      stored.crypto.kdfparams.m = Number.MAX_SAFE_INTEGER;
      await expect(decrypt(stored, password)).rejects.toThrow();
      await expect(encrypt(seed, "")).rejects.toThrow();
      await expect(encrypt(new Uint8Array(4), password)).rejects.toThrow();
      expect(argon2id).not.toHaveBeenCalled();
    },
    timeout,
  );

  it(
    "uses web3 for writing and reading when WebAssembly is unavailable",
    async () => {
      const failure = new Error("Cannot instantiate WebAssembly");
      vi.mocked(argon2id)
        .mockRejectedValueOnce(failure)
        .mockRejectedValueOnce(failure);
      const stored = await encrypt(seed, password);
      expect(stored.crypto.kdfparams).toMatchObject(profile);
      expect((await decrypt(stored, password)).seed).toBe(seed);
      expect(argon2id).toHaveBeenCalledTimes(2);
    },
    timeout,
  );

  it("terminates each derivation worker before starting the next, including on error", async () => {
    const events: string[] = [];
    const fallback = vi
      .spyOn(accounts, "encrypt")
      .mockRejectedValueOnce(new Error("web3 fallback"));
    const failed = new Event("error", { cancelable: true });
    class DerivationWorker {
      onmessage?: (event: { data: { key: Uint8Array } }) => void;
      onerror?: (event: Event) => void;

      postMessage() {
        events.push("start");
        if (events.length === 1) {
          this.onerror?.(failed);
        } else {
          this.onmessage?.({
            data: { key: crypto.getRandomValues(new Uint8Array(32)) },
          });
        }
      }

      terminate() {
        events.push("terminate");
      }
    }
    vi.stubGlobal("Worker", DerivationWorker);
    try {
      const first = encrypt(seed, password);
      const second = encrypt(seed, password);
      await expect(first).rejects.toThrow("web3 fallback");
      await expect(second).resolves.toMatchObject({ version: 1 });
      expect(failed.defaultPrevented).toBe(true);
      expect(events).toEqual(["start", "terminate", "start", "terminate"]);
      expect(fallback).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
      fallback.mockRestore();
    }
  });

  // Known answers for the standard profile, computed by hash-wasm itself
  // (deriveKey has no JavaScript fallback: undefined would fail the match).
  const katSalt = hexToBytes(
    "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
  );
  it.each([
    [
      "QRL v2 keystore test password",
      "0x51524c207632206b657973746f726520746573742070617373776f7264",
      "77b015ea0e7a170457cde36f1cf547aa84bd55a41e8cf514631845ddcfd80bcb",
    ],
    [
      "p\u00e4ssw\u00f6rd-NFC",
      "0x70c3a4737377c3b672642d4e4643",
      "08ab2c44bc467c1c578d33ceb04b9fe97dc0096554d5743690ce6d3f5d397aee",
    ],
  ])(
    "derives the known key for %j in WebAssembly",
    async (kat, utf8, expected) => {
      expect(bytesToHex(new TextEncoder().encode(kat))).toBe(utf8);
      const key = await deriveKey(kat, katSalt);
      expect(key && bytesToHex(key)).toBe("0x" + expected);
      expect(argon2id).toHaveBeenCalledTimes(1);
      expect(vi.mocked(argon2id).mock.calls[0][0]).toMatchObject({
        memorySize: 262144,
        iterations: 8,
        parallelism: 1,
        hashLength: 32,
      });
    },
    timeout,
  );

  it(
    "reports a failed allocation without a second derivation",
    async () => {
      const stored = await accounts.encrypt(seed, password);
      const web3Decrypt = vi.spyOn(accounts, "decrypt");
      const web3Encrypt = vi.spyOn(accounts, "encrypt");
      const oom = new RangeError(
        "WebAssembly.Memory(): could not allocate memory",
      );
      vi.mocked(argon2id).mockRejectedValueOnce(oom).mockRejectedValueOnce(oom);
      await expect(decrypt(stored, password)).rejects.toBeInstanceOf(
        KeystoreKdfMemoryError,
      );
      await expect(encrypt(seed, password)).rejects.toBeInstanceOf(
        KeystoreKdfMemoryError,
      );
      expect(argon2id).toHaveBeenCalledTimes(2);
      expect(web3Decrypt).not.toHaveBeenCalled();
      expect(web3Encrypt).not.toHaveBeenCalled();
      web3Decrypt.mockRestore();
      web3Encrypt.mockRestore();
    },
    timeout,
  );

  it("reports a failed allocation in the derivation worker without a fallback", async () => {
    const events: string[] = [];
    const web3Encrypt = vi.spyOn(accounts, "encrypt");
    class DerivationWorker {
      onmessage?: (event: { data: unknown }) => void;
      postMessage() {
        events.push("start");
        this.onmessage?.({ data: { failure: "memory" } });
      }
      terminate() {
        events.push("terminate");
      }
    }
    vi.stubGlobal("Worker", DerivationWorker);
    try {
      await expect(encrypt(seed, password)).rejects.toBeInstanceOf(
        KeystoreKdfMemoryError,
      );
      expect(events).toEqual(["start", "terminate"]);
      expect(web3Encrypt).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      web3Encrypt.mockRestore();
    }
  });

  it("allows WebAssembly for packaged extension pages", () => {
    const manifest: unknown = JSON.parse(
      readFileSync(new URL("../../manifest.json", import.meta.url), "utf8"),
    );
    expect(manifest).toMatchObject({
      content_security_policy: {
        extension_pages:
          "script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      },
    });
  });
});

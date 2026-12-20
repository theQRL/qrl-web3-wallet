import {
  decrypt as open,
  encrypt as seal,
} from "@theqrl/qrl-cryptography/aes.js";
import type { Bytes, KeyStore } from "@theqrl/web3";
import {
  decrypt as decryptWithWeb3,
  encrypt as encryptWithWeb3,
  keyStoreSchema,
  parseAndValidateSeed,
  seedToAccount,
} from "@theqrl/web3-qrl-accounts";
import {
  KeyStoreDecryptionError,
  KeyStoreMismatchError,
} from "@theqrl/web3-errors";
import { bytesToHex, hexToBytes } from "@theqrl/web3-utils";
import { validator } from "@theqrl/web3-validator";
import { argon2id } from "hash-wasm";
import type { Derivation, Derived } from "../workers/keystoreKdfWorker";
import { KeystoreKdfMemoryError, kdfFailure } from "./kdfFailure";
import { RECOMMENDED_KEYSTORE_KDF_PARAMS as profile } from "./keystoreParams";

// The popup workers already visit accounts sequentially. Also serialize
// overlapping requests in the service worker so only one derivation runs
// at a time in this context. Each uses 256 MiB at the current settings.
let pending = Promise.resolve();

async function deriveOnce(options: Derivation): Promise<Derived> {
  // MV3 service workers cannot create child workers. They run the single
  // derivation for account creation directly, as do non-browser callers.
  // There is no child to terminate here, so a failed allocation is still
  // held when the caller decides what to do next (see deriveKey).
  if (typeof Worker === "undefined") {
    try {
      return { key: await argon2id(options) };
    } catch (error) {
      return { failure: kdfFailure(error) };
    }
  }

  let worker: Worker;
  try {
    worker = new Worker(
      new URL("../workers/keystoreKdfWorker.ts", import.meta.url),
      { type: "module" },
    );
  } catch {
    return { failure: "unavailable" };
  }
  try {
    return await new Promise<Derived>((resolve) => {
      worker.onmessage = ({ data }: MessageEvent<Derived>) => {
        resolve(data);
      };
      const unavailable = (event: Event) => {
        // A child error must not also fail the parent unlock worker.
        event.preventDefault();
        resolve({ failure: "unavailable" });
      };
      worker.onerror = unavailable;
      worker.onmessageerror = unavailable;
      worker.postMessage(options);
    });
  } finally {
    worker.terminate();
  }
}

// Encode exactly what the caller supplies. Internal wallet passwords are
// NFC-normalized upstream. Portable go-qrl keyfiles use the original UTF-8.
//
// Resolves to undefined when WebAssembly cannot run here: the caller then
// uses web3. Rejects with KeystoreKdfMemoryError when the 256 MiB allocation
// failed: web3 would ask for the same amount again, so no second derivation
// starts. Authentication and address failures never trigger a second KDF.
export function deriveKey(password: string, salt: Uint8Array) {
  const result = pending.then(async () => {
    // Match web3's UTF-8 bytes, including any leading or trailing NUL.
    const bytes = new TextEncoder().encode(password);
    try {
      const derived = await deriveOnce({
        password: bytes,
        salt,
        memorySize: profile.m,
        iterations: profile.t,
        parallelism: profile.p,
        hashLength: profile.dklen,
        outputType: "binary",
      });
      if ("key" in derived) return derived.key;
      if (derived.failure === "memory") throw new KeystoreKdfMemoryError();
      return undefined;
    } finally {
      bytes.fill(0);
    }
  });
  pending = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

// The TypeScript type has literal fields, but storage is untrusted.
function isWalletFormat(version: number, cipher: string, kdf: string) {
  return version === 1 && cipher === "aes-256-gcm" && kdf === "argon2id";
}

// Accelerate only the v1 format and cost profile this wallet writes.
// Web3 handles other encodings, older costs and all of their input bounds.
// Stored parameters never control the WebAssembly allocation.
export async function decrypt(keystore: KeyStore | string, password: string) {
  if (typeof keystore === "string" || !password) {
    return decryptWithWeb3(keystore, password);
  }
  validator.validateJSONSchema(keyStoreSchema, keystore);
  const { cipher, cipherparams, ciphertext, kdf, kdfparams } = keystore.crypto;
  const { m, t, p, dklen, salt } = kdfparams;
  if (
    !isWalletFormat(keystore.version, cipher, kdf) ||
    m !== profile.m ||
    t !== profile.t ||
    p !== profile.p ||
    dklen !== profile.dklen ||
    typeof salt !== "string" ||
    !/^[0-9a-f]{64}$/i.test(salt) ||
    !/^[0-9a-f]{24}$/i.test(cipherparams.iv) ||
    // A 51-byte extended seed and the 16-byte GCM tag.
    !/^[0-9a-f]{134}$/i.test(ciphertext)
  ) {
    return decryptWithWeb3(keystore, password);
  }

  const key = await deriveKey(password, hexToBytes(salt));
  if (!key) return decryptWithWeb3(keystore, password);
  let seed: Uint8Array | undefined;
  try {
    try {
      seed = await open(
        hexToBytes(ciphertext),
        key,
        hexToBytes(cipherparams.iv),
      );
    } catch {
      // Same error as web3 for a wrong password or a tampered ciphertext.
      throw new KeyStoreDecryptionError();
    }
    const account = seedToAccount(seed);
    // Same check and error as web3's decrypt.
    if (
      !keystore.address.startsWith("Q") ||
      keystore.address.slice(1).toLowerCase() !==
        account.address.slice(1).toLowerCase()
    ) {
      throw new KeyStoreMismatchError(keystore.address, account.address);
    }
    return account;
  } finally {
    key.fill(0);
    seed?.fill(0);
  }
}

export async function encrypt(
  seed: Bytes,
  password: string,
): Promise<KeyStore> {
  if (!password) {
    throw new Error("Refusing to encrypt an account without a password");
  }
  // parseAndValidateSeed can return its input. Only wipe a private copy.
  const bytes = Uint8Array.from(parseAndValidateSeed(seed));
  let key: Uint8Array | undefined;
  try {
    const { address } = seedToAccount(bytes);
    const salt = crypto.getRandomValues(new Uint8Array(32));
    key = await deriveKey(password, salt);
    if (!key) return await encryptWithWeb3(bytes, password, profile);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ciphertext = await seal(bytes, key, iv);
    return {
      version: 1,
      id: crypto.randomUUID(),
      address: "Q" + address.slice(1).toLowerCase(),
      crypto: {
        cipher: "aes-256-gcm",
        ciphertext: bytesToHex(ciphertext).slice(2),
        cipherparams: { iv: bytesToHex(iv).slice(2) },
        kdf: "argon2id",
        kdfparams: { ...profile, salt: bytesToHex(salt).slice(2) },
      },
    };
  } finally {
    key?.fill(0);
    bytes.fill(0);
  }
}

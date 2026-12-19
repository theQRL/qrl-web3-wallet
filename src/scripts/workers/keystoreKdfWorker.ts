import { argon2id, type IArgon2Options } from "hash-wasm";
import { kdfFailure, type KdfFailure } from "../lockManager/kdfFailure";

export type Derivation = IArgon2Options & {
  password: Uint8Array;
  outputType: "binary";
};

export type Derived = { key: Uint8Array } | { failure: KdfFailure };

// One request per worker. Terminating it releases the WASM heap between
// accounts, even when the browser hasn't collected the previous instance.
self.onmessage = async ({ data }: MessageEvent<Derivation>) => {
  let result: Derived;
  try {
    result = { key: await argon2id(data) };
  } catch (error) {
    // The parent decides between web3 and an environment failure.
    result = { failure: kdfFailure(error) };
  } finally {
    data.password.fill(0);
  }
  self.postMessage(result);
  if ("key" in result) result.key.fill(0);
};

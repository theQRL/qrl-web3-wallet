export type KdfFailure = "memory" | "unavailable";

// A failed memory reservation would fail again in a second derivation of the
// same size, so it must not trigger the JavaScript fallback. Browsers report
// a failed WebAssembly memory allocation or growth as a RangeError. Compile,
// link and CSP failures mean WebAssembly cannot run here at all.
export function kdfFailure(error: unknown): KdfFailure {
  if (error instanceof RangeError) return "memory";
  if (error instanceof Error && /out of memory/i.test(error.message)) {
    return "memory";
  }
  return "unavailable";
}

export class KeystoreKdfMemoryError extends Error {
  constructor() {
    super("Not enough memory to derive the keystore key");
    this.name = "KeystoreKdfMemoryError";
  }
}

/**
 * Serialises read-modify-write updates of one top-level storage record.
 *
 * Most records in `chrome.storage.local` are whole objects (every grant,
 * every history bucket, the chain list, the account list). An update reads
 * the object, changes one member and writes it back, so two overlapping
 * updates lose one of the writes. See CIPH-QRLWEXT-28.
 *
 * Two layers, both keyed by the storage key:
 *
 * 1. A promise queue per key. It orders the updates of ONE context (the
 *    service worker, or one wallet page) and needs no browser support.
 * 2. The Web Locks API (`navigator.locks`), which extension pages and the
 *    service worker share because they have the same origin. It orders
 *    updates ACROSS contexts. Where it does not exist (unit tests, an old
 *    browser) the queue alone is used.
 *
 * The lock is NOT re-entrant: a task must never take the lock of the key it
 * already holds, or it waits for itself. Code inside a locked task has to
 * call the unlocked helpers, never another locked method of the same key.
 */

const LOCK_NAME_PREFIX = "qrl-wallet-storage:";

/** The records whose updates are serialised. The value is the storage key. */
export const STORAGE_LOCK_KEYS = Object.freeze({
  ACCOUNTS: "ACCOUNTS",
  ACCOUNT_LABELS: "ACCOUNT_LABELS",
  BLOCKCHAINS: "BLOCKCHAINS",
  CONTACTS: "CONTACTS",
  DAPPS: "DAPPS",
  LEDGER: "LEDGER",
  NFT_COLLECTIONS: "NFT_COLLECTIONS",
  TOKENS: "TOKENS",
  TX_HISTORY: "TX_HISTORY",
});

type LockManagerLike = {
  request: <T>(
    name: string,
    options: { mode: "exclusive" },
    callback: () => Promise<T>,
  ) => Promise<T>;
};

const isLockManager = (value: unknown): value is LockManagerLike =>
  typeof value === "object" &&
  value !== null &&
  "request" in value &&
  typeof value.request === "function";

const getLockManager = (): LockManagerLike | undefined => {
  try {
    const locks: unknown =
      typeof navigator === "undefined" ? undefined : navigator.locks;
    return isLockManager(locks) ? locks : undefined;
  } catch {
    return undefined;
  }
};

const runAcrossContexts = async <T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> => {
  const lockManager = getLockManager();
  if (!lockManager) return task();
  const state = { hasStarted: false };
  const startTask = () => {
    state.hasStarted = true;
    return task();
  };
  try {
    return await lockManager.request(
      `${LOCK_NAME_PREFIX}${key}`,
      { mode: "exclusive" },
      startTask,
    );
  } catch (error) {
    // The task's own failure belongs to the caller. A failure of the lock
    // request itself (the API refused in this context) must not lose the
    // update: it runs under the same-context queue alone.
    if (state.hasStarted) throw error;
    return task();
  }
};

const queues = new Map<string, Promise<void>>();

/**
 * Runs `task` once every earlier task of the same `key` has settled, in this
 * context and, where Web Locks exist, in every other extension context.
 * Resolves or rejects with the task's own outcome; a failed task does not
 * stop the ones queued behind it.
 */
export const withStorageLock = <T>(
  key: string,
  task: () => Promise<T>,
): Promise<T> => {
  const run = () => runAcrossContexts(key, task);
  const result = (queues.get(key) ?? Promise.resolve()).then(run, run);
  const tail = result.then(
    () => undefined,
    () => undefined,
  );
  queues.set(key, tail);
  void tail.then(() => {
    if (queues.get(key) === tail) queues.delete(key);
  });
  return result;
};

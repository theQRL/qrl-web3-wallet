import { afterEach, describe, expect, it, vi } from "vitest";
import { withStorageLock } from "./storageLock";

const tick = (ms = 1) => new Promise((resolve) => setTimeout(resolve, ms));

/** A stand-in for `navigator.locks`: exclusive, first come first served. */
const installLockManager = () => {
  const held = new Map<string, Promise<unknown>>();
  const requested: string[] = [];
  const request = vi.fn(
    (name: string, _options: unknown, callback: () => Promise<unknown>) => {
      requested.push(name);
      const result = (held.get(name) ?? Promise.resolve()).then(callback);
      held.set(
        name,
        result.catch(() => undefined),
      );
      return result;
    },
  );
  vi.stubGlobal("navigator", { locks: { request } });
  return { request, requested };
};

describe("withStorageLock", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("runs the tasks of one key one after another, in call order", async () => {
    const events: string[] = [];
    const task = (name: string, ms: number) => async () => {
      events.push(`${name} start`);
      await tick(ms);
      events.push(`${name} end`);
      return name;
    };

    const results = await Promise.all([
      withStorageLock("KEY", task("a", 10)),
      withStorageLock("KEY", task("b", 1)),
      withStorageLock("KEY", task("c", 0)),
    ]);

    expect(results).toEqual(["a", "b", "c"]);
    expect(events).toEqual([
      "a start",
      "a end",
      "b start",
      "b end",
      "c start",
      "c end",
    ]);
  });

  it("does not make the tasks of different keys wait for each other", async () => {
    const events: string[] = [];
    let releaseFirst = () => {};
    const first = withStorageLock("ONE", async () => {
      await new Promise<void>((resolve) => {
        releaseFirst = resolve;
      });
      events.push("one");
    });
    await withStorageLock("TWO", async () => {
      events.push("two");
    });
    releaseFirst();
    await first;

    expect(events).toEqual(["two", "one"]);
  });

  it("gives a failure to its own caller and runs the next task", async () => {
    const failed = withStorageLock("KEY", async () => {
      throw new Error("write failed");
    });
    const next = withStorageLock("KEY", async () => "done");

    await expect(failed).rejects.toThrow("write failed");
    await expect(next).resolves.toBe("done");
  });

  it("works where the Web Locks API does not exist", async () => {
    vi.stubGlobal("navigator", {});

    await expect(withStorageLock("KEY", async () => 1)).resolves.toBe(1);
  });

  it("takes an exclusive Web Lock named after the key where the API exists", async () => {
    const { request, requested } = installLockManager();

    await expect(withStorageLock("DAPPS", async () => "ok")).resolves.toBe(
      "ok",
    );
    expect(requested).toEqual(["qrl-wallet-storage:DAPPS"]);
    expect(request).toHaveBeenCalledWith(
      "qrl-wallet-storage:DAPPS",
      { mode: "exclusive" },
      expect.any(Function),
    );
  });

  it("waits for a Web Lock that another context holds", async () => {
    const { request } = installLockManager();
    const events: string[] = [];
    let releaseOther = () => {};
    // Another context: it goes to the lock manager directly, not through
    // this context's queue.
    const other = request("qrl-wallet-storage:KEY", {}, async () => {
      await new Promise<void>((resolve) => {
        releaseOther = resolve;
      });
      events.push("other context");
    });

    const mine = withStorageLock("KEY", async () => {
      events.push("this context");
    });
    await tick(5);
    expect(events).toEqual([]);

    releaseOther();
    await Promise.all([other, mine]);
    expect(events).toEqual(["other context", "this context"]);
  });

  it("runs the task once, under the queue alone, when the lock request is refused", async () => {
    const request = vi.fn().mockRejectedValue(new Error("SecurityError"));
    vi.stubGlobal("navigator", { locks: { request } });
    const task = vi.fn().mockResolvedValue("ok");

    await expect(withStorageLock("KEY", task)).resolves.toBe("ok");
    expect(task).toHaveBeenCalledTimes(1);
  });

  it("does not run a task again when it fails under a Web Lock", async () => {
    installLockManager();
    const task = vi.fn().mockRejectedValue(new Error("write failed"));

    await expect(withStorageLock("KEY", task)).rejects.toThrow("write failed");
    expect(task).toHaveBeenCalledTimes(1);
  });
});

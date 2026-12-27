import { describe, expect, it, vi } from "vitest";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import {
  getReplacementState,
  isReplacementPending,
  reconcileReplacements,
  type ReplacementReceipt,
} from "./reconcileReplacements";

const entry = (
  fields: Partial<TransactionHistoryEntry>,
): TransactionHistoryEntry => ({
  id: "0xoriginal",
  from: "Qfrom",
  to: "Qto",
  amount: 500,
  tokenSymbol: "QRL",
  tokenName: "QRL",
  isQrc20Token: false,
  tokenContractAddress: "",
  tokenDecimals: 18,
  transactionHash: "0xoriginal",
  blockNumber: "",
  gasUsed: "",
  effectiveGasPrice: "",
  status: false,
  timestamp: 1,
  chainId: "0x7e7e",
  pendingStatus: "pending",
  nonce: 4,
  ...fields,
});

const minedReceipt: ReplacementReceipt = {
  status: 1n,
  blockNumber: 77n,
  gasUsed: 21000n,
  effectiveGasPrice: 12n,
};

const run = async (
  transactions: TransactionHistoryEntry[],
  receipts: Record<string, ReplacementReceipt | undefined>,
  options?: { recheckSettled?: boolean },
) => {
  const updates: [string, Partial<TransactionHistoryEntry>][] = [];
  const getTransactionReceipt = vi.fn(async (hash: string) => receipts[hash]);
  const count = await reconcileReplacements(
    "Qfrom",
    transactions,
    {
      getTransactionReceipt,
      updateTransaction: async (_account, hash, update) => {
        updates.push([hash, update]);
      },
    },
    options,
  );
  return { updates, count, getTransactionReceipt };
};

describe("replacement state", () => {
  it("is pending for a pending entry that names its replacement", () => {
    const original = entry({ replacementTransactionHash: "0xreplacement" });
    expect(isReplacementPending(original)).toBe(true);
    expect(getReplacementState(original)).toBe("pending");
  });

  it("is failed when the replacement was not accepted", () => {
    expect(
      getReplacementState(
        entry({
          replacementTransactionHash: "0xreplacement",
          errorMessage: "nonce too low",
        }),
      ),
    ).toBe("failed");
  });

  it("is none for an entry without a replacement or with a final status", () => {
    expect(getReplacementState(entry({}))).toBe("none");
    expect(
      getReplacementState(
        entry({
          pendingStatus: "cancelled",
          replacementTransactionHash: "0xreplacement",
        }),
      ),
    ).toBe("none");
  });
});

describe("reconcileReplacements", () => {
  it("changes nothing while neither transaction has a receipt", async () => {
    const { updates, count } = await run(
      [
        entry({
          replacementTransactionHash: "0xcancel",
          replacedByAction: "cancel",
        }),
      ],
      {},
    );

    expect(updates).toEqual([]);
    expect(count).toBe(0);
  });

  it("marks the original confirmed when it was mined despite the cancel", async () => {
    // The payment was made: it must never read "cancelled".
    const { updates } = await run(
      [
        entry({
          replacementTransactionHash: "0xcancel",
          replacedByAction: "cancel",
          errorMessage: "nonce too low",
        }),
      ],
      { "0xoriginal": minedReceipt },
    );

    expect(updates).toEqual([
      [
        "0xoriginal",
        {
          pendingStatus: "confirmed",
          status: true,
          blockNumber: "77",
          gasUsed: "21000",
          effectiveGasPrice: "12",
          errorMessage: undefined,
        },
      ],
    ]);
  });

  it("marks the original cancelled only once the cancel has a receipt", async () => {
    const { updates } = await run(
      [
        entry({
          replacementTransactionHash: "0xcancel",
          replacedByAction: "cancel",
        }),
      ],
      { "0xcancel": minedReceipt },
    );

    expect(updates).toEqual([
      ["0xoriginal", { pendingStatus: "cancelled", errorMessage: undefined }],
    ]);
  });

  it("marks the original replaced and settles the speed-up from its receipt", async () => {
    const { updates } = await run(
      [
        entry({
          id: "0xspeedup",
          transactionHash: "0xspeedup",
        }),
        entry({
          replacementTransactionHash: "0xspeedup",
          replacedByAction: "speed-up",
        }),
      ],
      { "0xspeedup": { ...minedReceipt, status: 0n } },
    );

    expect(updates).toEqual([
      ["0xoriginal", { pendingStatus: "replaced", errorMessage: undefined }],
      [
        "0xspeedup",
        {
          pendingStatus: "failed",
          status: false,
          blockNumber: "77",
          gasUsed: "21000",
          effectiveGasPrice: "12",
        },
      ],
    ]);
  });

  it("marks the speed-up dropped when the original was mined", async () => {
    const { updates } = await run(
      [
        entry({ id: "0xspeedup", transactionHash: "0xspeedup" }),
        entry({
          replacementTransactionHash: "0xspeedup",
          replacedByAction: "speed-up",
        }),
      ],
      { "0xoriginal": minedReceipt },
    );

    expect(updates.map(([hash, update]) => [hash, update.pendingStatus])).toEqual([
      ["0xoriginal", "confirmed"],
      ["0xspeedup", "dropped"],
    ]);
  });

  it("marks a speed-up dropped whose original is already recorded as mined", async () => {
    const { updates, getTransactionReceipt } = await run(
      [
        entry({ id: "0xspeedup", transactionHash: "0xspeedup" }),
        entry({
          pendingStatus: "confirmed",
          status: true,
          blockNumber: "77",
          replacementTransactionHash: "0xspeedup",
          replacedByAction: "speed-up",
        }),
      ],
      {},
    );

    expect(updates).toEqual([["0xspeedup", { pendingStatus: "dropped" }]]);
    expect(getTransactionReceipt).not.toHaveBeenCalled();
  });

  it("keeps a speed-up pending whose original only failed to broadcast", async () => {
    const { updates } = await run(
      [
        entry({ id: "0xspeedup", transactionHash: "0xspeedup" }),
        entry({
          pendingStatus: "failed",
          blockNumber: "",
          replacementTransactionHash: "0xspeedup",
          replacedByAction: "speed-up",
        }),
      ],
      {},
    );

    expect(updates).toEqual([]);
  });

  it("corrects an entry an earlier version marked cancelled although it was mined", async () => {
    const cancelled = entry({
      pendingStatus: "cancelled",
      replacementTransactionHash: "0xcancel",
      replacedByAction: "cancel",
    });

    const untouched = await run([cancelled], { "0xoriginal": minedReceipt });
    expect(untouched.updates).toEqual([]);
    expect(untouched.getTransactionReceipt).not.toHaveBeenCalled();

    const corrected = await run(
      [cancelled],
      { "0xoriginal": minedReceipt },
      { recheckSettled: true },
    );
    expect(corrected.updates.map(([hash, update]) => [hash, update.pendingStatus])).toEqual([
      ["0xoriginal", "confirmed"],
    ]);
  });

  it("leaves a cancelled entry alone when the original has no receipt", async () => {
    const { updates } = await run(
      [
        entry({
          pendingStatus: "cancelled",
          replacementTransactionHash: "0xcancel",
          replacedByAction: "cancel",
        }),
      ],
      { "0xcancel": minedReceipt },
      { recheckSettled: true },
    );

    expect(updates).toEqual([]);
  });

  it("goes on with the other entries when a receipt request fails", async () => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const updates: string[] = [];
    await reconcileReplacements(
      "Qfrom",
      [
        entry({
          id: "0xfirst",
          transactionHash: "0xfirst",
          replacementTransactionHash: "0xfirstcancel",
          replacedByAction: "cancel",
        }),
        entry({
          replacementTransactionHash: "0xcancel",
          replacedByAction: "cancel",
        }),
      ],
      {
        getTransactionReceipt: async (hash) => {
          if (hash === "0xfirst") throw new Error("RPC request failed");
          return hash === "0xcancel" ? minedReceipt : undefined;
        },
        updateTransaction: async (_account, hash) => {
          updates.push(hash);
        },
      },
    );

    expect(updates).toEqual(["0xoriginal"]);
    errors.mockRestore();
  });
});

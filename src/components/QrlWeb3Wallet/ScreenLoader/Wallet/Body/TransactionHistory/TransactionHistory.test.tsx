import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { observable, runInAction } from "mobx";
import { MemoryRouter } from "react-router-dom";
import TransactionHistory from "./TransactionHistory";

const makeSampleEntry = (
  overrides: Partial<TransactionHistoryEntry> = {},
): TransactionHistoryEntry => ({
  id: "0xtxhash1",
  from: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000",
  to: "Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000",
  amount: 2.5,
  tokenSymbol: "QRL",
  tokenName: "QRL",
  isQrc20Token: false,
  tokenContractAddress: "",
  tokenDecimals: 18,
  transactionHash: "0xtxhash1",
  blockNumber: "100",
  gasUsed: "21000",
  effectiveGasPrice: "1000000000",
  status: true,
  timestamp: 1700000000000,
  chainId: "0x1",
  ...overrides,
});

describe("TransactionHistory", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TransactionHistory />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the heading and filter tabs", () => {
    renderComponent();

    expect(screen.getByText("Transaction History")).toBeInTheDocument();
    expect(screen.getByText("All")).toBeInTheDocument();
    expect(screen.getByText("Native")).toBeInTheDocument();
    expect(screen.getByText("QRC-20")).toBeInTheDocument();
    expect(screen.getByText("NFT")).toBeInTheDocument();
  });

  it("should show empty state when no transactions", () => {
    renderComponent();

    expect(screen.getByText("No transactions yet")).toBeInTheDocument();
  });

  it("should render transaction items grouped by date", () => {
    const entries = [
      makeSampleEntry(),
      makeSampleEntry({
        id: "0xtxhash2",
        transactionHash: "0xtxhash2",
        amount: 5,
        tokenSymbol: "TST",
        isQrc20Token: true,
      }),
    ];

    renderComponent(
      mockedStore({
        transactionHistoryStore: {
          filteredTransactions: entries,
        },
      }),
    );

    expect(screen.getByText("2.5 QRL")).toBeInTheDocument();
    expect(screen.getByText("5 TST")).toBeInTheDocument();
    // Both entries share the same timestamp so they appear under one date header
    const dateHeader = new Date(1700000000000).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    expect(screen.getByText(dateHeader)).toBeInTheDocument();
  });

  it("should render separate date headers for different days", () => {
    const day1 = new Date(2026, 1, 17).getTime(); // Feb 17, 2026
    const day2 = new Date(2026, 1, 16).getTime(); // Feb 16, 2026

    const entries = [
      makeSampleEntry({ timestamp: day1 }),
      makeSampleEntry({
        id: "0xtxhash2",
        transactionHash: "0xtxhash2",
        amount: 3,
        timestamp: day2,
      }),
    ];

    renderComponent(
      mockedStore({
        transactionHistoryStore: {
          filteredTransactions: entries,
        },
      }),
    );

    const dateHeader1 = new Date(day1).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    const dateHeader2 = new Date(day2).toLocaleDateString(undefined, {
      month: "short",
      day: "numeric",
      year: "numeric",
    });
    expect(screen.getByText(dateHeader1)).toBeInTheDocument();
    expect(screen.getByText(dateHeader2)).toBeInTheDocument();
  });

  it("should call setFilter when tab is clicked", async () => {
    const mockSetFilter = vi.fn<any>();
    renderComponent(
      mockedStore({
        transactionHistoryStore: {
          setFilter: mockSetFilter,
        },
      }),
    );

    await userEvent.click(screen.getByText("Native"));
    expect(mockSetFilter).toHaveBeenCalledWith("native");
  });

  it("should have a back button", () => {
    renderComponent();

    expect(screen.getByTestId("backButtonTestId")).toBeInTheDocument();
  });

  describe("replacement outcomes (CIPH-QRLWEXT-7)", () => {
    const replacementPending = makeSampleEntry({
      status: false,
      pendingStatus: "pending",
      blockNumber: "",
      nonce: 3,
      replacementTransactionHash: "0xcancel",
      replacedByAction: "cancel",
    });

    const storeWith = (
      transactions: TransactionHistoryEntry[],
      receipts: Record<string, unknown>,
    ) => {
      const updateTransaction = vi.fn<any>().mockResolvedValue(undefined);
      const getTransactionReceipt = vi.fn(
        async (hash: string) => receipts[hash] ?? null,
      );
      const store = mockedStore({
        qrlStore: { getTransactionReceipt: getTransactionReceipt as any },
        transactionHistoryStore: {
          transactions,
          filteredTransactions: transactions,
          updateTransaction,
        } as any,
      });
      // The store holds the active account's history.
      store.transactionHistoryStore.loadedAccount =
        store.qrlStore.activeAccount.accountAddress;
      return { store, updateTransaction, getTransactionReceipt };
    };

    it("marks the original confirmed when it was mined despite the cancel", async () => {
      const { store, updateTransaction } = storeWith([replacementPending], {
        "0xtxhash1": { status: 1n, blockNumber: 9n, gasUsed: 21000n },
      });

      renderComponent(store);

      await waitFor(() => {
        expect(updateTransaction).toHaveBeenCalledWith(
          expect.any(String),
          "0xtxhash1",
          expect.objectContaining({ pendingStatus: "confirmed", status: true }),
        );
      });
      expect(updateTransaction).not.toHaveBeenCalledWith(
        expect.anything(),
        expect.anything(),
        expect.objectContaining({ pendingStatus: "cancelled" }),
      );
    });

    it("marks the original cancelled once the cancel has a receipt", async () => {
      const { store, updateTransaction } = storeWith([replacementPending], {
        "0xcancel": { status: 1n, blockNumber: 9n },
      });

      renderComponent(store);

      await waitFor(() => {
        expect(updateTransaction).toHaveBeenCalledWith(
          expect.any(String),
          "0xtxhash1",
          { pendingStatus: "cancelled", errorMessage: undefined },
        );
      });
    });

    it("writes no status while neither transaction has a receipt", async () => {
      const { store, updateTransaction, getTransactionReceipt } = storeWith(
        [replacementPending],
        {},
      );

      renderComponent(store);

      await waitFor(() => { expect(getTransactionReceipt).toHaveBeenCalledWith("0xcancel"); },
      );
      expect(updateTransaction).not.toHaveBeenCalled();
      expect(screen.getByText("Replacement pending")).toBeInTheDocument();
    });

    it("asks for no receipts when there is nothing to reconcile", async () => {
      const { store, getTransactionReceipt } = storeWith(
        [makeSampleEntry()],
        {},
      );

      renderComponent(store);
      await screen.findByText("Confirmed");

      expect(getTransactionReceipt).not.toHaveBeenCalled();
    });

    describe("the one-time recheck of settled entries", () => {
      // Marked cancelled by an earlier version; the original was mined.
      const settledEntry = makeSampleEntry({
        pendingStatus: "cancelled",
        replacementTransactionHash: "0xcancel",
        replacedByAction: "cancel",
      });

      // A store whose history arrives after the screen has mounted.
      const storeLoadingLater = (
        initial: { transactions: TransactionHistoryEntry[]; loadedAccount: string },
      ) => {
        const { store, updateTransaction, getTransactionReceipt } = storeWith(
          [],
          { "0xtxhash1": { status: 1n, blockNumber: 9n } },
        );
        const historyStore = observable({
          transactions: initial.transactions,
          filteredTransactions: initial.transactions,
          loadedAccount: initial.loadedAccount,
          isLoading: false,
          filter: "all",
          loadHistory: async () => {},
          updateTransaction,
          setFilter: () => {},
        });
        store.transactionHistoryStore = historyStore as any;
        const completeLoad = async () => {
          await act(async () => {
            runInAction(() => {
              historyStore.transactions = [settledEntry];
              historyStore.filteredTransactions = [settledEntry];
              historyStore.loadedAccount =
                store.qrlStore.activeAccount.accountAddress;
            });
          });
        };
        return { store, updateTransaction, getTransactionReceipt, completeLoad };
      };

      it("waits for the account's history, then rechecks its settled entries", async () => {
        const { store, updateTransaction, getTransactionReceipt, completeLoad } =
          storeLoadingLater({ transactions: [], loadedAccount: "" });

        renderComponent(store);
        await act(async () => {});
        // Nothing is loaded yet: the recheck is not spent on an empty list.
        expect(getTransactionReceipt).not.toHaveBeenCalled();

        await completeLoad();

        await waitFor(() => {
          expect(updateTransaction).toHaveBeenCalledWith(
            expect.any(String),
            "0xtxhash1",
            expect.objectContaining({ pendingStatus: "confirmed" }),
          );
        });
      });

      it("does not run against the previous account's entries", async () => {
        const previousAccountEntry = makeSampleEntry({
          transactionHash: "0xprevious",
          pendingStatus: "cancelled",
          replacementTransactionHash: "0xpreviouscancel",
        });
        const { store, getTransactionReceipt, completeLoad } =
          storeLoadingLater({
            transactions: [previousAccountEntry],
            loadedAccount: `Q${"ab".repeat(64)}`,
          });

        renderComponent(store);
        await act(async () => {});
        expect(getTransactionReceipt).not.toHaveBeenCalled();

        await completeLoad();

        await waitFor(() => {
          expect(getTransactionReceipt).toHaveBeenCalledWith("0xtxhash1");
        });
        expect(getTransactionReceipt).not.toHaveBeenCalledWith("0xprevious");
      });
    });
  });
});

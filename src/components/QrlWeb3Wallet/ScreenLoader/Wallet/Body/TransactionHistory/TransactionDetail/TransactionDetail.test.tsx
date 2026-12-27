import { mockedStoreWithFees as mockedStore } from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/__mocks__/mockedStoreWithFees";
import { QRL_BLOCK_EXPLORER_URL } from "@/configuration/qrlBlockchainConfig";
import { StoreProvider } from "@/stores/store";
import type { TransactionHistoryEntry } from "@/types/transactionHistory";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import TransactionDetail, { getExplorerTxUrl } from "./TransactionDetail";

vi.mock("webextension-polyfill", () => ({
  __esModule: true,
  default: {
    tabs: {
      create: vi.fn(),
    },
  },
}));

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: {
    isLedgerAccount: vi.fn<any>().mockResolvedValue(false),
    getActiveBlockChain: vi.fn<any>().mockResolvedValue({ chainId: "0x1" }),
  },
}));

const sampleTransaction: TransactionHistoryEntry = {
  id: "0xabc123def456",
  from: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000",
  to: "Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000",
  amount: 2.5,
  tokenSymbol: "QRL",
  tokenName: "QRL",
  isQrc20Token: false,
  tokenContractAddress: "",
  tokenDecimals: 18,
  transactionHash: "0xabc123def456",
  blockNumber: "100",
  gasUsed: "21000",
  effectiveGasPrice: "1000000000",
  status: true,
  timestamp: 1700000000000,
  // The chain the mocked store is connected to.
  chainId: "0x7e7e",
};

const pendingTransaction: TransactionHistoryEntry = {
  ...sampleTransaction,
  pendingStatus: "pending",
  nonce: 5,
  maxFeePerGas: "2000000000",
  maxPriorityFeePerGas: "1000000000",
  gasLimit: 21000,
  blockNumber: "",
  gasUsed: "",
  effectiveGasPrice: "",
};

describe("TransactionDetail", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  const renderComponent = (
    transaction?: TransactionHistoryEntry,
    mockedStoreValues = mockedStore(),
    initialAction?: "speed-up" | "cancel",
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter
          initialEntries={[
            {
              pathname: "/transaction-detail",
              state: transaction
                ? { transaction, action: initialAction }
                : undefined,
            },
          ]}
        >
          <TransactionDetail />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the heading", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("Transaction Details")).toBeInTheDocument();
  });

  it("should show transaction not found when no state", () => {
    renderComponent(undefined);

    expect(screen.getByText("Transaction not found")).toBeInTheDocument();
  });

  it("should display amount and token symbol", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("Amount")).toBeInTheDocument();
    const amountElement = screen.getByText("2.5 QRL", {
      selector: ".text-lg",
    });
    expect(amountElement).toBeInTheDocument();
  });

  it("should display Confirmed status for successful transaction", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("Confirmed")).toBeInTheDocument();
  });

  it("should display Failed status for failed transaction", () => {
    renderComponent({ ...sampleTransaction, status: false });

    expect(screen.getByText("Failed")).toBeInTheDocument();
  });

  it("should display from and to addresses", () => {
    renderComponent(sampleTransaction);

    expect(
      screen.getByText("Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000"),
    ).toBeInTheDocument();
  });

  it("should display transaction hash", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("0xabc123def456")).toBeInTheDocument();
  });

  it("should display block number", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("100")).toBeInTheDocument();
  });

  it("should display gas used", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("21,000")).toBeInTheDocument();
  });

  it("should display date and time", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("Date & Time")).toBeInTheDocument();
  });

  it("should have a back button", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByTestId("backButtonTestId")).toBeInTheDocument();
  });

  it("should display copy buttons for from, to, and tx hash", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByLabelText("Copy From")).toBeInTheDocument();
    expect(screen.getByLabelText("Copy To")).toBeInTheDocument();
    expect(
      screen.getByLabelText("Copy Transaction Hash"),
    ).toBeInTheDocument();
  });

  it("should copy value to clipboard on copy button click", async () => {
    const writeText = vi.fn<any>().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });

    renderComponent(sampleTransaction);

    await userEvent.click(screen.getByLabelText("Copy Transaction Hash"));
    expect(writeText).toHaveBeenCalledWith("0xabc123def456");
  });

  it("should show View on Block Explorer button", () => {
    renderComponent(sampleTransaction);

    expect(screen.getByText("View on Block Explorer")).toBeInTheDocument();
  });

  it("should open block explorer on button click", async () => {
    const browser = (await import("webextension-polyfill")).default;

    renderComponent(sampleTransaction);

    await userEvent.click(screen.getByText("View on Block Explorer"));
    expect(browser.tabs.create).toHaveBeenCalled();
  });

  // ── Pending transaction tests ──

  it("should show Pending badge for pending transaction", () => {
    renderComponent(pendingTransaction);

    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("should show 'Waiting for confirmation...' for pending transaction", () => {
    renderComponent(pendingTransaction);

    expect(screen.getByText("Waiting for confirmation...")).toBeInTheDocument();
  });

  it("should not show block number for pending transaction", () => {
    renderComponent(pendingTransaction);

    expect(screen.queryByText("Block Number")).not.toBeInTheDocument();
  });

  it("should not show View on Block Explorer for pending transaction", () => {
    renderComponent(pendingTransaction);

    expect(screen.queryByText("View on Block Explorer")).not.toBeInTheDocument();
  });

  it("should show Speed Up and Cancel buttons for pending tx with nonce", () => {
    renderComponent(pendingTransaction);

    expect(screen.getByText("Speed Up")).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("should not show Speed Up/Cancel buttons for pending tx without nonce", () => {
    renderComponent({
      ...pendingTransaction,
      nonce: undefined,
    });

    expect(screen.queryByRole("button", { name: /speed up/i })).not.toBeInTheDocument();
  });

  it("should display Replaced status badge", () => {
    renderComponent({
      ...sampleTransaction,
      pendingStatus: "replaced",
      replacementTransactionHash: "0xreplacement123",
      replacedByAction: "speed-up",
    });

    expect(screen.getByText("Replaced")).toBeInTheDocument();
  });

  it("should display replacement tx hash for replaced transaction", () => {
    renderComponent({
      ...sampleTransaction,
      pendingStatus: "replaced",
      replacementTransactionHash: "0xreplacement123",
      replacedByAction: "speed-up",
    });

    expect(screen.getByText("Replaced by (Speed Up)")).toBeInTheDocument();
    expect(screen.getByText("0xreplacement123")).toBeInTheDocument();
  });

  it("should display 'Cancelled by' label for cancelled transaction", () => {
    renderComponent({
      ...sampleTransaction,
      pendingStatus: "cancelled",
      replacementTransactionHash: "0xcancel123",
      replacedByAction: "cancel",
    });

    expect(screen.getByText("Cancelled")).toBeInTheDocument();
    expect(screen.getByText("Cancelled by")).toBeInTheDocument();
    expect(screen.getByText("0xcancel123")).toBeInTheDocument();
  });

  it("should open speed-up dialog when Speed Up button clicked", async () => {
    renderComponent(pendingTransaction);

    await userEvent.click(screen.getByText("Speed Up"));

    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });
  });

  it("should open cancel dialog when Cancel button clicked", async () => {
    renderComponent(pendingTransaction);

    await userEvent.click(screen.getByText("Cancel"));

    await waitFor(() => {
      expect(screen.getAllByText("Cancel Transaction").length).toBeGreaterThan(0);
    });
  });

  it("should auto-open speed-up dialog when navigated with speed-up action", async () => {
    renderComponent(pendingTransaction, mockedStore(), "speed-up");

    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });
  });

  it("should auto-open cancel dialog when navigated with cancel action", async () => {
    renderComponent(pendingTransaction, mockedStore(), "cancel");

    await waitFor(() => {
      expect(screen.getAllByText("Cancel Transaction").length).toBeGreaterThan(0);
    });
  });

  it("should not call sendRawTransaction for Ledger account replacement", async () => {
    const StorageUtil = (await import("@/utilities/storageUtil")).default;
    (StorageUtil.isLedgerAccount as Mock<any>).mockResolvedValueOnce(true);

    const mockSendRawTransaction = vi.fn<any>();
    const store = mockedStore({
      qrlStore: {
        sendRawTransaction: mockSendRawTransaction,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });

    const dialogButtons = screen.getAllByText("Speed Up");
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    // Wait for async handleReplacement to complete
    await waitFor(() => {
      expect(StorageUtil.isLedgerAccount).toHaveBeenCalledWith(pendingTransaction.from);
    });

    expect(mockSendRawTransaction).not.toHaveBeenCalled();
  });

  it("should not call signAndSendReplacement when seed is empty", async () => {
    const mockSign = vi.fn<any>().mockResolvedValue({
      transactionHash: undefined,
      rawTransaction: undefined,
      error: "",
    });
    const mockGetAccountSeed = vi.fn<any>().mockResolvedValue("");
    const store = mockedStore({
      lockStore: {
        getAccountSeed: mockGetAccountSeed,
      },
      qrlStore: {
        signAndSendReplacementTransaction: mockSign,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });

    const dialogButtons = screen.getAllByText("Speed Up");
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() => {
      expect(mockGetAccountSeed).toHaveBeenCalled();
    });

    expect(mockSign).not.toHaveBeenCalled();
    expect(
      await screen.findByText(
        "Could not retrieve account keys. Is the wallet unlocked?",
      ),
    ).toBeInTheDocument();
  });

  it("should not call sendRawTransaction when signAndSend returns error", async () => {
    const mockSendRaw = vi.fn<any>();
    const mockSign = vi.fn<any>().mockResolvedValue({
      transactionHash: undefined,
      rawTransaction: undefined,
      error: "Insufficient funds for gas",
    });
    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: mockSign,
        sendRawTransaction: mockSendRaw,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });

    const dialogButtons = screen.getAllByText("Speed Up");
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() => {
      expect(mockSign).toHaveBeenCalled();
    });

    expect(mockSendRaw).not.toHaveBeenCalled();
  });

  const confirmInDialog = async (name: "Speed Up" | "Cancel Transaction") => {
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name });
    await waitFor(() => expect(confirm).toBeEnabled());
    await userEvent.click(confirm);
  };

  const statusUpdates = (updateTransaction: Mock<any>, hash: string) =>
    updateTransaction.mock.calls
      .filter(([, transactionHash]) => transactionHash === hash)
      .map(([, , updates]) => updates as Record<string, unknown>);

  it("should handle successful replacement flow", async () => {
    const mockUpdateTransaction = vi.fn<any>().mockResolvedValue(undefined);
    const mockAddTransaction = vi.fn<any>().mockResolvedValue(undefined);
    let mined: (receipt: unknown) => void = () => {};

    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: async () => ({
          transactionHash: "0xnewtx123",
          rawTransaction: "0xraw123",
          error: "",
        }),
        sendRawTransaction: () =>
          new Promise((resolve) => {
            mined = resolve;
          }) as any,
      },
      transactionHistoryStore: {
        updateTransaction: mockUpdateTransaction,
        addTransaction: mockAddTransaction,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await confirmInDialog("Speed Up");

    // Broadcast, not mined: the original names its replacement and keeps
    // its status. No final status is written yet (CIPH-QRLWEXT-7).
    await waitFor(() => { expect(mockAddTransaction).toHaveBeenCalled(); });
    expect(
      statusUpdates(mockUpdateTransaction, pendingTransaction.transactionHash),
    ).toEqual([
      {
        replacementTransactionHash: "0xnewtx123",
        replacedByAction: "speed-up",
        errorMessage: undefined,
      },
    ]);

    // The replacement's receipt decides.
    mined({
      status: BigInt(1),
      blockNumber: BigInt(200),
      gasUsed: BigInt(21000),
      effectiveGasPrice: BigInt(2000000000),
    });

    await waitFor(() => {
      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        pendingTransaction.from,
        pendingTransaction.transactionHash,
        { pendingStatus: "replaced", errorMessage: undefined },
      );
    });
    await waitFor(() => {
      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        pendingTransaction.from,
        "0xnewtx123",
        expect.objectContaining({ pendingStatus: "confirmed", status: true }),
      );
    });
  });

  it("never marks a transaction cancelled when the cancel is not accepted (CIPH-QRLWEXT-7)", async () => {
    const mockUpdateTransaction = vi.fn<any>().mockResolvedValue(undefined);
    const mockAddTransaction = vi.fn<any>().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: async () => ({
          transactionHash: "0xcanceltx",
          rawTransaction: "0xrawcancel",
          error: "",
        }),
        // The original was mined in the meantime.
        sendRawTransaction: async () => {
          throw new Error("nonce too low");
        },
      },
      transactionHistoryStore: {
        updateTransaction: mockUpdateTransaction,
        addTransaction: mockAddTransaction,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Cancel"));
    await confirmInDialog("Cancel Transaction");

    await waitFor(() => {
      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        pendingTransaction.from,
        pendingTransaction.transactionHash,
        { errorMessage: "nonce too low" },
      );
    });
    const updates = statusUpdates(
      mockUpdateTransaction,
      pendingTransaction.transactionHash,
    );
    expect(updates).toEqual([
      {
        replacementTransactionHash: "0xcanceltx",
        replacedByAction: "cancel",
        errorMessage: undefined,
      },
      { errorMessage: "nonce too low" },
    ]);
    expect(updates.some((update) => "pendingStatus" in update)).toBe(false);
    // The self-send of a cancel is not a history entry.
    expect(mockAddTransaction).not.toHaveBeenCalled();
  });

  it("marks a transaction cancelled only from the cancel's receipt (CIPH-QRLWEXT-7)", async () => {
    const mockUpdateTransaction = vi.fn<any>().mockResolvedValue(undefined);
    let mined: (receipt: unknown) => void = () => {};
    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: async () => ({
          transactionHash: "0xcanceltx",
          rawTransaction: "0xrawcancel",
          error: "",
        }),
        sendRawTransaction: () =>
          new Promise((resolve) => {
            mined = resolve;
          }) as any,
      },
      transactionHistoryStore: { updateTransaction: mockUpdateTransaction },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Cancel"));
    await confirmInDialog("Cancel Transaction");

    await waitFor(() => { expect(mockUpdateTransaction).toHaveBeenCalledTimes(1); });
    expect(mockUpdateTransaction.mock.calls[0][2]).not.toHaveProperty(
      "pendingStatus",
    );

    mined({ status: BigInt(1), blockNumber: BigInt(201) });

    await waitFor(() => {
      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        pendingTransaction.from,
        pendingTransaction.transactionHash,
        { pendingStatus: "cancelled", errorMessage: undefined },
      );
    });
  });

  it("records a speed-up that was not accepted on both entries (CIPH-QRLWEXT-7)", async () => {
    const mockUpdateTransaction = vi.fn<any>().mockResolvedValue(undefined);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: async () => ({
          transactionHash: "0xnewtx123",
          rawTransaction: "0xraw123",
          error: "",
        }),
        sendRawTransaction: async () => {
          throw new Error("replacement transaction underpriced");
        },
      },
      transactionHistoryStore: { updateTransaction: mockUpdateTransaction },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await confirmInDialog("Speed Up");

    await waitFor(() => {
      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        pendingTransaction.from,
        "0xnewtx123",
        {
          pendingStatus: "failed",
          status: false,
          errorMessage: "replacement transaction underpriced",
        },
      );
    });
    expect(
      statusUpdates(
        mockUpdateTransaction,
        pendingTransaction.transactionHash,
      ).some((update) => "pendingStatus" in update),
    ).toBe(false);
  });

  it("shows the fee of the replacement quote and signs exactly that quote (CIPH-QRLWEXT-30)", async () => {
    const quote = {
      gasLimit: 21000,
      maxFeePerGas: 220_000_000_000n,
      maxPriorityFeePerGas: 110_000_000_000n,
    };
    const getReplacementFeeQuote = vi.fn(async () => quote);
    const mockSign = vi.fn<any>().mockResolvedValue({
      transactionHash: "0xnewtx123",
      rawTransaction: "0xraw123",
      error: "",
    });
    const store = mockedStore({
      qrlStore: {
        getReplacementFeeQuote,
        signAndSendReplacementTransaction: mockSign,
        sendRawTransaction: () => new Promise(() => {}) as any,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    // 21000 * 220 shor: the most the signature lets the replacement spend.
    expect(await screen.findByText("0.00462 QRL")).toBeInTheDocument();
    expect(getReplacementFeeQuote).toHaveBeenCalledWith(
      pendingTransaction,
      "speed-up",
      { tier: "aggressive" },
    );
    await confirmInDialog("Speed Up");

    await waitFor(() => { expect(mockSign).toHaveBeenCalled(); });
    expect(mockSign).toHaveBeenCalledWith(
      pendingTransaction,
      "speed-up",
      expect.any(String),
      { tier: "aggressive" },
      { feeQuote: quote, confirmedMaxFee: 21000n * 220_000_000_000n },
    );
  });

  it("signs nothing while the replacement fee could not be estimated (CIPH-QRLWEXT-30)", async () => {
    const mockSign = vi.fn<any>();
    const store = mockedStore({
      qrlStore: {
        getReplacementFeeQuote: async () => {
          throw new Error("RPC request failed");
        },
        signAndSendReplacementTransaction: mockSign,
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    const dialog = await screen.findByRole("alertdialog");
    expect(
      await within(dialog).findByText("The new gas fee could not be estimated."),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("Estimating...")).not.toBeInTheDocument();
    const confirm = within(dialog).getByRole("button", { name: "Speed Up" });
    expect(confirm).toBeDisabled();
    await userEvent.click(confirm);
    expect(mockSign).not.toHaveBeenCalled();
  });

  it("offers to estimate the replacement fee again after it failed, and signs the fee the retry displays", async () => {
    const quote = {
      gasLimit: 21000,
      maxFeePerGas: 220_000_000_000n,
      maxPriorityFeePerGas: 2_000_000_000n,
    };
    const getReplacementFeeQuote = vi
      .fn<any>()
      .mockRejectedValueOnce(new Error("RPC request failed"))
      .mockResolvedValue(quote);
    const mockSign = vi.fn<any>().mockResolvedValue({
      transactionHash: "0xnew",
      error: "",
    });
    const store = mockedStore({
      qrlStore: {
        getReplacementFeeQuote,
        signAndSendReplacementTransaction: mockSign,
      },
      lockStore: { getAccountSeed: async () => "0xseed" },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Speed Up"));
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Speed Up" });
    await within(dialog).findByText("The new gas fee could not be estimated.");
    expect(confirm).toBeDisabled();

    await userEvent.click(
      within(dialog).getByRole("button", { name: "Try again" }),
    );

    await waitFor(() => expect(confirm).toBeEnabled());
    expect(getReplacementFeeQuote).toHaveBeenCalledTimes(2);
    expect(
      within(dialog).queryByText("The new gas fee could not be estimated."),
    ).not.toBeInTheDocument();
    await userEvent.click(confirm);
    await waitFor(() => { expect(mockSign).toHaveBeenCalled(); });
    expect(mockSign.mock.calls[0][4]).toEqual({
      feeQuote: quote,
      confirmedMaxFee: 21000n * 220_000_000_000n,
    });
  });

  it("warns in the dialog when the replacement fee is above the bound (CIPH-QRLWEXT-3)", async () => {
    const store = mockedStore({
      qrlStore: {
        getReplacementFeeQuote: async () => ({
          gasLimit: 21000,
          maxFeePerGas: 6n * 10n ** 16n,
          maxPriorityFeePerGas: 6n * 10n ** 16n,
        }),
      },
    });

    renderComponent(pendingTransaction, store);

    await userEvent.click(screen.getByText("Cancel"));
    expect(await screen.findByText("1260.0 QRL")).toBeInTheDocument();
    expect(
      screen.getByText(
        "This gas fee is unusually high. Confirm only if you intend to pay it.",
      ),
    ).toBeInTheDocument();
  });

  it("shows a replacement that is still undecided as such, without the buttons (CIPH-QRLWEXT-7)", () => {
    renderComponent({
      ...pendingTransaction,
      replacementTransactionHash: "0xcanceltx",
      replacedByAction: "cancel",
    });

    expect(screen.getByText("Replacement pending")).toBeInTheDocument();
    expect(screen.queryByText("Cancelled")).not.toBeInTheDocument();
    expect(
      screen.getByText("Cancellation sent as (awaiting confirmation)"),
    ).toBeInTheDocument();
    expect(screen.getByText("0xcanceltx")).toBeInTheDocument();
    expect(screen.queryByText("Speed Up")).not.toBeInTheDocument();
    expect(screen.queryByText("Cancel")).not.toBeInTheDocument();
  });

  it("shows a cancel that was not accepted, and offers the buttons again (CIPH-QRLWEXT-7)", () => {
    renderComponent({
      ...pendingTransaction,
      replacementTransactionHash: "0xcanceltx",
      replacedByAction: "cancel",
      errorMessage: "nonce too low",
    });

    expect(
      screen.getByText("Pending (replacement not accepted)"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "The cancellation was not accepted by the network. The original transaction is still pending and may still be confirmed.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("nonce too low")).toBeInTheDocument();
    expect(screen.getByText("Speed Up")).toBeInTheDocument();
    expect(screen.getByText("Cancel")).toBeInTheDocument();
  });

  it("offers no replacement for an entry of another chain than the active one (CIPH-QRLWEXT-20)", () => {
    renderComponent({ ...pendingTransaction, chainId: "0x1" });

    expect(screen.getByText("Pending")).toBeInTheDocument();
    expect(screen.queryByText("Speed Up")).not.toBeInTheDocument();
    expect(screen.queryByText("Cancel")).not.toBeInTheDocument();
  });

  describe("block explorer link (CIPH-QRLWEXT-39)", () => {
    const transaction = { transactionHash: "0xabc123", chainId: "0x7e7e" };

    it("uses the built-in explorer for a built-in chain", () => {
      expect(
        getExplorerTxUrl({ chainId: "0x7e7e", isCustomChain: false }, transaction),
      ).toBe("https://explorer.theqrl.org/tx/abc123");
    });

    it("uses the explorer the built-in chain's record names", () => {
      expect(
        getExplorerTxUrl(
          {
            chainId: "0x7e7e",
            isCustomChain: false,
            defaultBlockExplorerUrl: "https://testnet-explorer.example.org/",
          },
          transaction,
        ),
      ).toBe("https://testnet-explorer.example.org/tx/abc123");
    });

    it.each([[""], ["not a url"], ["http://explorer.example.org"]])(
      "falls back to the configured explorer for a built-in chain whose explorer is %j",
      (defaultBlockExplorerUrl) => {
        expect(
          getExplorerTxUrl(
            { chainId: "0x7e7e", isCustomChain: false, defaultBlockExplorerUrl },
            transaction,
          ),
        ).toBe(`${QRL_BLOCK_EXPLORER_URL}/tx/abc123`);
      },
    );

    it("uses the explorer a custom chain names", () => {
      expect(
        getExplorerTxUrl(
          {
            chainId: "0x7e7e",
            isCustomChain: true,
            defaultBlockExplorerUrl: "https://scan.example.org/base/",
          },
          transaction,
        ),
      ).toBe("https://scan.example.org/base/tx/0xabc123");
    });

    it.each([[""], ["not a url"], ["http://scan.example.org"], ["javascript:alert(1)"], ["https://user:pw@scan.example.org"]])(
      "has no link for a custom chain whose explorer is %j",
      (defaultBlockExplorerUrl) => {
        expect(
          getExplorerTxUrl(
            { chainId: "0x7e7e", isCustomChain: true, defaultBlockExplorerUrl },
            transaction,
          ),
        ).toBe("");
      },
    );

    it("has no link for an entry of another chain than the active one", () => {
      expect(
        getExplorerTxUrl({ chainId: "0x1", isCustomChain: false }, transaction),
      ).toBe("");
    });

    it("hides the button for a custom chain without an explorer", () => {
      renderComponent(
        sampleTransaction,
        mockedStore({
          qrlStore: {
            qrlConnection: {
              blockchain: {
                isCustomChain: true,
                defaultBlockExplorerUrl: "",
              },
            },
          },
        }),
      );

      expect(
        screen.queryByText("View on Block Explorer"),
      ).not.toBeInTheDocument();
    });

    it("opens a custom chain's transaction on that chain's explorer", async () => {
      const browser = (await import("webextension-polyfill")).default;
      (browser.tabs.create as Mock<any>).mockClear();
      renderComponent(
        sampleTransaction,
        mockedStore({
          qrlStore: {
            qrlConnection: {
              blockchain: {
                isCustomChain: true,
                defaultBlockExplorerUrl: "https://scan.example.org",
              },
            },
          },
        }),
      );

      await userEvent.click(screen.getByText("View on Block Explorer"));

      expect(browser.tabs.create).toHaveBeenCalledWith({
        url: "https://scan.example.org/tx/0xabc123def456",
      });
    });
  });

  it("should keep the call data, value, gas limit and new fees in the replacement entry", async () => {
    const mockAddTransaction = vi.fn<any>().mockResolvedValue(undefined);
    const tokenTransfer: TransactionHistoryEntry = {
      ...pendingTransaction,
      isQrc20Token: true,
      tokenContractAddress: "Q00000000000000000000000000000000000000c1",
      data: "0xa9059cbb0000",
      value: "0",
      gasLimit: 65000,
    };
    const store = mockedStore({
      qrlStore: {
        signAndSendReplacementTransaction: async () => ({
          transactionHash: "0xnewtx456",
          rawTransaction: "0xraw456",
          maxFeePerGas: "2200000000",
          maxPriorityFeePerGas: "1100000000",
          error: "",
        }),
        sendRawTransaction: () => new Promise(() => {}),
      },
      transactionHistoryStore: {
        updateTransaction: vi.fn<any>().mockResolvedValue(undefined),
        addTransaction: mockAddTransaction,
      },
    });

    renderComponent(tokenTransfer, store);

    await userEvent.click(screen.getByText("Speed Up"));
    await waitFor(() => {
      expect(screen.getByText("Speed Up Transaction")).toBeInTheDocument();
    });
    const dialogButtons = screen.getAllByText("Speed Up");
    await userEvent.click(dialogButtons[dialogButtons.length - 1]);

    await waitFor(() => {
      expect(mockAddTransaction).toHaveBeenCalledWith(
        tokenTransfer.from,
        expect.objectContaining({
          transactionHash: "0xnewtx456",
          nonce: 5,
          data: "0xa9059cbb0000",
          value: "0",
          gasLimit: 65000,
          maxFeePerGas: "2200000000",
          maxPriorityFeePerGas: "1100000000",
        }),
      );
    });
  });

  it("should display Dropped status badge", () => {
    renderComponent({
      ...sampleTransaction,
      pendingStatus: "dropped",
    });

    expect(screen.getByText("Dropped")).toBeInTheDocument();
  });
});

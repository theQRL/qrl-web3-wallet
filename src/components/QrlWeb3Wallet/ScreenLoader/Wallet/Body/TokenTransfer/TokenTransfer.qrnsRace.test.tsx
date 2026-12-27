import { mockedStoreWithFees as mockedStore } from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/__mocks__/mockedStoreWithFees";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import TokenTransfer from "./TokenTransfer";

const lookups = vi.hoisted(() => new Map<string, (address: string) => void>());

vi.mock("@/utilities/qrnsResolver", () => ({
  isQrnsName: (input: string) => /^[a-z0-9.-]+\.qrl$/i.test(input.trim()),
  resolveQrnsName: vi.fn(
    (name: string) =>
      new Promise<string>((resolve) => {
        lookups.set(name, resolve);
      }),
  ),
}));

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: {
    getTransactionValues: async () => ({ receiverAddress: "", amount: 0 }),
    setTransactionValues: async () => undefined,
    clearTransactionValues: async () => undefined,
    getActiveBlockChain: async () => ({ chainId: "0x1" }),
  },
}));

const ALICE = `Q${"aa".repeat(64)}`;
const BOB = `Q${"bb".repeat(64)}`;

describe("TokenTransfer QRNS resolution", () => {
  afterEach(() => {
    cleanup();
    lookups.clear();
  });

  it("ignores a slow lookup for a name that is no longer in the field", async () => {
    const signNativeToken = vi.fn(async () => ({
      transactionHash: "0xtxhash",
      rawTransaction: "0xraw",
      error: "",
      nonce: 0,
      maxFeePerGas: "1000",
      maxPriorityFeePerGas: "100",
      gasLimit: 21000,
    }));
    const store = mockedStore({
      qrlStore: {
        signNativeToken,
        sendRawTransaction: vi.fn(async () => undefined),
      },
      transactionHistoryStore: {
        addTransaction: vi.fn<() => Promise<void>>().mockResolvedValue(),
      },
    });
    render(
      <StoreProvider value={store}>
        <MemoryRouter>
          <TokenTransfer />
        </MemoryRouter>
      </StoreProvider>,
    );
    const user = userEvent.setup();
    const receiver = screen.getByRole("textbox", { name: "receiverAddress" });
    await user.click(receiver);
    await user.paste("alice.qrl");
    await user.type(screen.getByRole("spinbutton", { name: "amount" }), "2.5");
    await waitFor(
      () => {
        expect(lookups.has("alice.qrl")).toBe(true);
      },
      { timeout: 3000 },
    );

    await user.clear(receiver);
    await user.paste("bob.qrl");
    await act(async () => {
      lookups.get("alice.qrl")?.(ALICE);
    });

    expect(screen.queryByText(`→ ${ALICE}`)).not.toBeInTheDocument();
    const send = screen.getByRole("button", { name: "Send QRL" });
    expect(send).toBeDisabled();

    await waitFor(
      () => {
        expect(lookups.has("bob.qrl")).toBe(true);
      },
      { timeout: 3000 },
    );
    await act(async () => {
      lookups.get("bob.qrl")?.(BOB);
    });
    await waitFor(() => expect(send).toBeEnabled());
    await act(async () => {
      await user.click(send);
    });
    await waitFor(() => {
      expect(signNativeToken).toHaveBeenCalledTimes(1);
    });
    const args = signNativeToken.mock.calls[0] as unknown as unknown[];
    expect(args[1]).toBe(BOB);
  }, 20000);

  it("estimates the fee of a QRC-20 transfer to a name for the resolved address", async () => {
    const tokenQuote = {
      gasLimit: 65000,
      maxFeePerGas: 1000n,
      maxPriorityFeePerGas: 100n,
    };
    // As the store does: a name is not an address the transfer can encode.
    const getQrc20TokenFeeQuote = vi.fn(async (_from: string, to: string) => {
      if (!to.startsWith("Q")) throw new Error("Invalid address");
      // No fee text: the mocked balances are not what is tested here.
      return { quote: tokenQuote, fee: "" };
    });
    const signQrc20Token = vi.fn(async () => ({
      transactionHash: "0xtxhash",
      rawTransaction: "0xraw",
      error: "",
      nonce: 0,
      maxFeePerGas: "1000",
      maxPriorityFeePerGas: "100",
      gasLimit: 65000,
    }));
    const store = mockedStore({
      qrlStore: {
        getQrc20TokenFeeQuote,
        signQrc20Token,
        sendRawTransaction: vi.fn(async () => undefined),
      } as never,
      transactionHistoryStore: {
        addTransaction: vi.fn<() => Promise<void>>().mockResolvedValue(),
      },
    });
    const tokenDetails = {
      isQrc20Token: true,
      tokenContractAddress: `Q${"cc".repeat(64)}`,
      tokenDecimals: 18,
      tokenImage: "",
      tokenBalance: "100 TST",
      tokenName: "Test",
      tokenSymbol: "TST",
    };
    render(
      <StoreProvider value={store}>
        <MemoryRouter
          initialEntries={[{ pathname: "/", state: { tokenDetails } }]}
        >
          <TokenTransfer />
        </MemoryRouter>
      </StoreProvider>,
    );
    const user = userEvent.setup();
    const send = await screen.findByRole("button", { name: "Send TST" });
    await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
    await user.paste("alice.qrl");
    await user.type(screen.getByRole("spinbutton", { name: "amount" }), "2.5");
    await waitFor(
      () => {
        expect(lookups.has("alice.qrl")).toBe(true);
      },
      { timeout: 3000 },
    );
    // No estimate for the name itself while it is unresolved.
    expect(getQrc20TokenFeeQuote).not.toHaveBeenCalled();

    await act(async () => {
      lookups.get("alice.qrl")?.(ALICE);
    });
    await waitFor(() => {
      expect(getQrc20TokenFeeQuote).toHaveBeenCalled();
    });
    for (const call of getQrc20TokenFeeQuote.mock.calls) {
      expect(call[1]).toBe(ALICE);
    }

    await waitFor(() => expect(send).toBeEnabled());
    await act(async () => {
      await user.click(send);
    });
    await waitFor(() => {
      expect(signQrc20Token).toHaveBeenCalledTimes(1);
    });
    // Signed for the address the displayed fee was estimated for.
    const args = signQrc20Token.mock.calls[0] as unknown as unknown[];
    expect(args[1]).toBe(ALICE);
    expect(args[7]).toEqual(
      expect.objectContaining({ feeQuote: tokenQuote }),
    );
    expect(
      screen.queryByText(/fee.*not.*displayed/i),
    ).not.toBeInTheDocument();
  }, 20000);
});

import {
  MOCKED_FEE_QUOTE,
  mockedStoreWithFees as mockedStore,
} from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/__mocks__/mockedStoreWithFees";
import { BALANCE_UNAVAILABLE } from "@/stores/qrlStore";
import { StoreProvider } from "@/stores/store";
import { QRL_EXAMPLE_ADDRESS } from "@/constants/address";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import i18n from "@/i18n";
import { observable } from "mobx";
import TokenTransfer from "./TokenTransfer";
import { keccak_512 } from "@noble/hashes/sha3.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";

const {
  mockGetTransactionValues,
  mockSetTransactionValues,
  mockClearTransactionValues,
} = vi.hoisted(() => ({
  mockGetTransactionValues: vi.fn().mockResolvedValue({
    receiverAddress: "",
    amount: 0,
  }),
  mockSetTransactionValues: vi.fn().mockResolvedValue(undefined),
  mockClearTransactionValues: vi.fn().mockResolvedValue(undefined),
}));

vi.mock("@/utilities/storageUtil", async () => {
  return {
    __esModule: true,
    default: {
      getTransactionValues: (...args: any[]) =>
        mockGetTransactionValues(...args),
      setTransactionValues: (...args: any[]) =>
        mockSetTransactionValues(...args),
      clearTransactionValues: (...args: any[]) =>
        mockClearTransactionValues(...args),
      getActiveBlockChain: async () => ({ chainId: "0x1" }),
    },
  };
});

const successSignResult = {
  transactionHash: "0xtxhash",
  rawTransaction: "0xraw",
  error: "",
  nonce: 0,
  maxFeePerGas: "1000",
  maxPriorityFeePerGas: "100",
  gasLimit: 21000,
};

describe("TokenTransfer", () => {
  afterEach(async () => {
    cleanup();
    await i18n.changeLanguage("en");
  });

  beforeEach(() => {
    mockGetTransactionValues.mockResolvedValue({
      receiverAddress: "",
      amount: 0,
    });
    mockSetTransactionValues.mockResolvedValue(undefined);
    mockClearTransactionValues.mockResolvedValue(undefined);
  });

  const renderComponent = (mockedStoreValues = mockedStore()) => {
    return render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TokenTransfer />
        </MemoryRouter>
      </StoreProvider>,
    );
  };

  const renderComponentWithState = (
    state: Record<string, any>,
    mockedStoreValues = mockedStore(),
  ) => {
    return render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter initialEntries={[{ pathname: "/token-transfer", state }]}>
          <TokenTransfer />
        </MemoryRouter>
      </StoreProvider>,
    );
  };

  const fillForm = async (amount: string) => {
    const user = userEvent.setup();
    const receiverAddressField = screen.getByRole("textbox", {
      name: "receiverAddress",
    });
    const amountField = screen.getByRole("spinbutton", { name: "amount" });
    await user.click(receiverAddressField);
    await user.paste(
      "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000",
    );
    await user.type(amountField, amount);
  };

  const fillAndSubmitForm = async (buttonName = "Send QRL", amount = "2.5") => {
    await fillForm(amount);
    const sendButton = screen.getByRole("button", { name: buttonName });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await act(async () => {
      await userEvent.click(sendButton);
    });
  };

  it.each([false, true])(
    "keeps Send disabled when the native balance is unavailable (QRC20: %s)",
    async (isQrc20Token) => {
      const getAccountSeed = vi.fn(async () => "");
      const signNativeToken = vi.fn(async () => successSignResult);
      const signQrc20Token = vi.fn(async () => successSignResult);
      renderComponentWithState(
        {
          tokenDetails: {
            isQrc20Token,
            tokenContractAddress: QRL_EXAMPLE_ADDRESS,
            tokenDecimals: 18,
            tokenImage: "",
            tokenBalance: "100 TST",
            tokenName: "Test Token",
            tokenSymbol: isQrc20Token ? "TST" : "QRL",
          },
        },
        mockedStore({
          lockStore: { getAccountSeed },
          qrlStore: {
            getAccountBalance: () => BALANCE_UNAVAILABLE,
            getNativeTokenGas: async () => "0.001",
            getQrc20TokenGas: async () => "0.001",
            signNativeToken,
            signQrc20Token,
          },
        }),
      );

      expect(await screen.findByText(
        "Balance unavailable. Check the network connection and try again.",
      )).toBeInTheDocument();
      await fillForm("2.5");
      const sendButton = screen.getByRole("button", {
        name: `Send ${isQrc20Token ? "TST" : "QRL"}`,
      });
      expect(sendButton).toBeDisabled();
      await userEvent.click(sendButton);
      expect(screen.queryByText(/Insufficient/)).not.toBeInTheDocument();
      expect(getAccountSeed).not.toHaveBeenCalled();
      expect(signNativeToken).not.toHaveBeenCalled();
      expect(signQrc20Token).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["de", "Guthaben nicht verfügbar. Prüfe die Netzwerkverbindung und versuche es erneut."],
    ["es", "Saldo no disponible. Comprueba la conexión de red e inténtalo de nuevo."],
  ])("translates the unavailable balance error in %s", async (language, message) => {
    await i18n.changeLanguage(language);
    renderComponent(mockedStore({
      qrlStore: { getAccountBalance: () => BALANCE_UNAVAILABLE },
    }));
    expect(await screen.findByText(message)).toBeInTheDocument();
  });

  it("updates the balance error when a failed balance request recovers", async () => {
    const balance = observable.box(BALANCE_UNAVAILABLE);
    const store = mockedStore({
      qrlStore: {
        getAccountBalance: () => balance.get(),
        getNativeTokenGas: async () => "0.001",
      },
    });
    renderComponent(store);
    await fillForm("2.5");
    const sendButton = screen.getByRole("button", { name: "Send QRL" });
    expect(sendButton).toBeDisabled();
    act(() => {
      balance.set("100 QRL");
    });
    await waitFor(() => expect(sendButton).toBeEnabled());
    expect(screen.queryByText(
      "Balance unavailable. Check the network connection and try again.",
    )).not.toBeInTheDocument();
  });

  it("should render the account details component", () => {
    renderComponent();

    expect(screen.getByText("Active account")).toBeInTheDocument();
    expect(screen.getByText("Account address")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 08a8e AfB1C F62bF bEb17 41769 DaE1A 9dd47 99619 20000 00000 00000 00000 00000 00000 000",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Balance")).toBeInTheDocument();
    expect(screen.getByText("0.0 QRL")).toBeInTheDocument();
    expect(screen.getByText("Make a transaction")).toBeInTheDocument();
    expect(screen.getByText("Send to")).toBeInTheDocument();
    const receiverAddressField = screen.getByRole("textbox", {
      name: "receiverAddress",
    });
    expect(receiverAddressField).toBeInTheDocument();
    expect(receiverAddressField).toBeEnabled();
    expect(screen.getByText("Amount")).toBeInTheDocument();
    const amountField = screen.getByRole("spinbutton", { name: "amount" });
    expect(amountField).toBeInTheDocument();
    expect(amountField).toBeEnabled();
    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    expect(cancelButton).toBeInTheDocument();
    expect(cancelButton).toBeEnabled();
    const sendQuantaButton = screen.getByRole("button", {
      name: "Send QRL",
    });
    expect(sendQuantaButton).toBeInTheDocument();
    expect(sendQuantaButton).toBeDisabled();
  });

  it("should enable the send quanta button once receiver address, amount and mnemonic phrases are entered", async () => {
    const user = userEvent.setup();
    renderComponent();

    const receiverAddressField = screen.getByRole("textbox", {
      name: "receiverAddress",
    });
    const amountField = screen.getByRole("spinbutton", { name: "amount" });
    await user.click(receiverAddressField);
    await user.paste(
      "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000",
    );
    await user.type(amountField, "2.5");
    const sendQuantaButton = screen.getByRole("button", {
      name: "Send QRL",
    });
    expect(sendQuantaButton).toBeInTheDocument();
    await waitFor(() => expect(sendQuantaButton).toBeEnabled());
  });

  it("should display the error message if amount is not valid", async () => {
    renderComponent();

    const amountField = screen.getByRole("spinbutton", { name: "amount" });
    await waitFor(async () => {
      await userEvent.type(amountField, "-2.5");
    });
    expect(
      screen.getByText("Amount must be more than 0"),
    ).toBeInTheDocument();
  });

  it("should sign and add pending transaction for Ledger account", async () => {
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    const validRawTxHex = "0x02f8a00180843b9aca00843b9aca0082520894";

    renderComponent(
      mockedStore({
        ledgerStore: {
          isLedgerAccount: () => true,
          signAndSerializeTransaction: async () => validRawTxHex,
        } as any,
        qrlStore: {
          qrlInstance: {
            getTransactionCount: async () => 0,
            getChainId: async () => 1,
          } as any,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await fillAndSubmitForm();
    expect(mockAddTransaction).toHaveBeenCalledWith(
      "Q000000000000000000000000000000000000000000000000000000008a8eafb1cf62bfbeb1741769dae1a9dd4799619200000000000000000000000000000000",
      expect.objectContaining({
        pendingStatus: "pending",
        status: false,
        tokenSymbol: "QRL",
        // go-qrl names a transaction by the Keccak-512 hash of its raw bytes.
        transactionHash: `0x${bytesToHex(keccak_512(hexToBytes(validRawTxHex.slice(2))))}`,
      }),
    );
  });

  describe("a native amount of more digits than a number holds", () => {
    const RECEIVER =
      "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000";
    // 18 significant digits; the form's number keeps about 17 of them.
    const TYPED = "0.123456789012345678";
    const PLANCK = 123456789012345678n;

    // The field is set in one step, as a browser holds the text; typing it
    // key by key goes through the test library's own number handling.
    const fillAndSend = async () => {
      await fillForm("1");
      fireEvent.change(screen.getByRole("spinbutton", { name: "amount" }), {
        target: { value: TYPED },
      });
      const sendButton = screen.getByRole("button", { name: "Send QRL" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await act(async () => {
        await userEvent.click(sendButton);
      });
    };

    it("should hand the amount to the signing as it was typed and keep the signed value for a replacement", async () => {
      const mockSignNativeToken = vi.fn().mockResolvedValue({
        ...successSignResult,
        value: PLANCK.toString(),
      });
      const mockAddTransaction = vi.fn().mockResolvedValue(undefined);

      renderComponent(
        mockedStore({
          qrlStore: {
            signNativeToken: mockSignNativeToken,
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
          transactionHistoryStore: { addTransaction: mockAddTransaction },
        }),
      );

      await fillAndSend();

      expect(mockSignNativeToken).toHaveBeenCalledWith(
        expect.any(String),
        RECEIVER,
        TYPED,
        expect.any(String),
        undefined,
        { feeQuote: MOCKED_FEE_QUOTE, confirmedMaxFee: undefined },
      );
      expect(mockAddTransaction).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ value: PLANCK.toString() }),
      );
    });

    it("should sign exactly that amount with a Ledger account", async () => {
      const mockSignAndSerializeTransaction = vi
        .fn()
        .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
      const mockAddTransaction = vi.fn().mockResolvedValue(undefined);

      renderComponent(
        mockedStore({
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: mockSignAndSerializeTransaction,
          } as any,
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
            } as any,
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
          transactionHistoryStore: { addTransaction: mockAddTransaction },
        }),
      );

      await fillAndSend();

      expect(mockSignAndSerializeTransaction).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          to: RECEIVER,
          value: `0x${PLANCK.toString(16)}`,
        }),
        expect.anything(),
      );
      expect(mockAddTransaction).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ value: PLANCK.toString() }),
      );
    });
  });

  it("should display error when Ledger signing fails", async () => {
    renderComponent(
      mockedStore({
        ledgerStore: {
          isLedgerAccount: () => true,
          signAndSerializeTransaction: async () => {
            throw new Error("User rejected on device");
          },
        } as any,
        qrlStore: {
          qrlInstance: {
            getTransactionCount: async () => 0,
            getChainId: async () => 1,
          } as any,
        },
      }),
    );

    await fillAndSubmitForm();
    expect(screen.getByText(/User rejected on device/)).toBeInTheDocument();
  });

  it("should add pending transaction and navigate home on successful sign", async () => {
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    renderComponent(
      mockedStore({
        qrlStore: {
          signNativeToken: async () => successSignResult,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await fillAndSubmitForm();
    expect(mockAddTransaction).toHaveBeenCalledWith(
      "Q000000000000000000000000000000000000000000000000000000008a8eafb1cf62bfbeb1741769dae1a9dd4799619200000000000000000000000000000000",
      expect.objectContaining({
        transactionHash: "0xtxhash",
        pendingStatus: "pending",
        status: false,
      }),
    );
  });

  it("should call addTransaction with pending entry on successful sign", async () => {
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    renderComponent(
      mockedStore({
        qrlStore: {
          signNativeToken: async () => successSignResult,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await fillAndSubmitForm();
    expect(mockAddTransaction).toHaveBeenCalledWith(
      "Q000000000000000000000000000000000000000000000000000000008a8eafb1cf62bfbeb1741769dae1a9dd4799619200000000000000000000000000000000",
      expect.objectContaining({
        transactionHash: "0xtxhash",
        pendingStatus: "pending",
        tokenSymbol: "QRL",
        blockNumber: "",
        gasUsed: "",
      }),
    );
  });

  it("should sign for and record the receiver address without the spaces around it", async () => {
    const receiver =
      "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000";
    const mockSignNativeToken = vi.fn().mockResolvedValue(successSignResult);
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    renderComponent(
      mockedStore({
        qrlStore: {
          signNativeToken: mockSignNativeToken,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: { addTransaction: mockAddTransaction },
      }),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
    await user.paste(`  ${receiver}  `);
    fireEvent.change(screen.getByRole("spinbutton", { name: "amount" }), {
      target: { value: "2.5" },
    });
    const sendButton = screen.getByRole("button", { name: "Send QRL" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await act(async () => {
      await userEvent.click(sendButton);
    });

    expect(mockSignNativeToken).toHaveBeenCalledWith(
      expect.any(String),
      receiver,
      "2.5",
      expect.any(String),
      undefined,
      { feeQuote: MOCKED_FEE_QUOTE, confirmedMaxFee: undefined },
    );
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ to: receiver }),
    );
  });

  it("should sign the amount submitted even if the field changes while signing", async () => {
    let releaseSeed!: (seed: string) => void;
    const mockSignNativeToken = vi.fn().mockResolvedValue(successSignResult);
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    renderComponent(
      mockedStore({
        lockStore: {
          getAccountSeed: () =>
            new Promise<string>((resolve) => {
              releaseSeed = resolve;
            }),
        },
        qrlStore: {
          signNativeToken: mockSignNativeToken,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: { addTransaction: mockAddTransaction },
      }),
    );

    await fillForm("1");
    fireEvent.change(screen.getByRole("spinbutton", { name: "amount" }), {
      target: { value: "2.5" },
    });
    const sendButton = screen.getByRole("button", { name: "Send QRL" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await act(async () => {
      await userEvent.click(sendButton);
    });
    await waitFor(() => { expect(releaseSeed).toBeDefined(); });

    // The field is reset (as Cancel does) while the seed is being read.
    fireEvent.change(screen.getByRole("spinbutton", { name: "amount" }), {
      target: { value: "0" },
    });
    await act(async () => {
      releaseSeed("seed");
    });

    await waitFor(() => { expect(mockSignNativeToken).toHaveBeenCalled(); });
    expect(mockSignNativeToken).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      "2.5",
      "seed",
      undefined,
      { feeQuote: MOCKED_FEE_QUOTE, confirmedMaxFee: undefined },
    );
    await waitFor(() => { expect(mockAddTransaction).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ amount: 2.5 }),
      ); },
    );
  });

  it("should navigate home when cancel button is clicked", async () => {
    renderComponent();

    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    await act(async () => {
      await userEvent.click(cancelButton);
    });
    expect(mockClearTransactionValues).toHaveBeenCalled();
  });

  it("should display error when signing returns an error", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          signNativeToken: async () => ({
            error: "Insufficient funds",
          }),
        },
      }),
    );

    await fillAndSubmitForm();
    expect(screen.getByText(/Insufficient funds/)).toBeInTheDocument();
  });

  it("should display error when onSubmit throws an exception", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          signNativeToken: async () => {
            throw new Error("Network timeout");
          },
        },
      }),
    );

    await fillAndSubmitForm();
    expect(screen.getByText(/Network timeout/)).toBeInTheDocument();
  });

  it("should sign QRC20 token and add pending transaction when token details are set from state", async () => {
    const mockSignQrc20Token = vi.fn().mockResolvedValue({
      ...successSignResult,
      data: "0xcontractdata",
    });
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);

    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress:
            "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "100.0",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        qrlStore: {
          signQrc20Token: mockSignQrc20Token,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    await fillAndSubmitForm("Send TST");
    expect(mockSignQrc20Token).toHaveBeenCalled();
    expect(mockAddTransaction).toHaveBeenCalledWith(
      "Q000000000000000000000000000000000000000000000000000000008a8eafb1cf62bfbeb1741769dae1a9dd4799619200000000000000000000000000000000",
      expect.objectContaining({
        pendingStatus: "pending",
        tokenSymbol: "TST",
      }),
    );
  });

  it("should sign QRC20 token transfer with Ledger account", async () => {
    const mockSignQrc20Token = vi.fn();
    const mockSignAndSerializeTransaction = vi
      .fn()
      .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
    const mockAddTransaction = vi.fn().mockResolvedValue(undefined);
    const mockTransfer = vi.fn().mockReturnValue({
      encodeABI: () => "0xa9059cbb",
    });
    const MockContract = vi.fn(function () {
      return {
        methods: {
          transfer: mockTransfer,
        },
      };
    });

    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress:
            "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "100.0",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        ledgerStore: {
          isLedgerAccount: () => true,
          signAndSerializeTransaction: mockSignAndSerializeTransaction,
        } as any,
        qrlStore: {
          qrlInstance: {
            Contract: MockContract,
            getTransactionCount: async () => 2,
            getChainId: async () => 1,
          } as any,
          getGasFeeData: async () => ({
            baseFeePerGas: BigInt(0),
            maxFeePerGas: BigInt(2250000007),
            maxPriorityFeePerGas: BigInt(2250000000),
          }),
          signQrc20Token: mockSignQrc20Token,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    await fillAndSubmitForm("Send TST");

    expect(mockSignQrc20Token).not.toHaveBeenCalled();
    expect(mockTransfer).toHaveBeenCalled();
    expect(mockSignAndSerializeTransaction).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        nonce: "0x2",
        to: "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
        value: "0x0",
        data: "0xa9059cbb",
      }),
      expect.anything(),
    );
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        pendingStatus: "pending",
        tokenSymbol: "TST",
        data: "0xa9059cbb",
      }),
    );
  });

  it("should hand a QRC20 amount to the fee estimate and to the signing as it was typed", async () => {
    const contract =
      "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000";
    const mockGetQrc20TokenGas = vi.fn(async () => "0.001");
    const mockSignQrc20Token = vi.fn().mockResolvedValue({
      ...successSignResult,
      data: "0xcontractdata",
    });

    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress: contract,
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "100.0",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        qrlStore: {
          // Enough native balance to pay the estimated fee.
          getAccountBalance: () => "5.0 QRL",
          getQrc20TokenGas: mockGetQrc20TokenGas,
          signQrc20Token: mockSignQrc20Token,
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: vi.fn().mockResolvedValue(undefined),
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    // 19 significant digits: a number keeps about 17 of them. The field is
    // set in one step, as a browser holds the text; typing it key by key
    // goes through the test library's own number handling, which rounds.
    await fillForm("1");
    const amountField = screen.getByRole("spinbutton", { name: "amount" });
    fireEvent.change(amountField, {
      target: { value: "1.123456789012345678" },
    });
    const sendButton = screen.getByRole("button", { name: "Send TST" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await act(async () => {
      await userEvent.click(sendButton);
    });

    expect(mockGetQrc20TokenGas).toHaveBeenLastCalledWith(
      expect.any(String),
      expect.any(String),
      "1.123456789012345678",
      contract,
      18,
      expect.anything(),
    );
    expect(mockSignQrc20Token).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(String),
      "1.123456789012345678",
      expect.any(String),
      contract,
      18,
      undefined,
      {
        feeQuote: { ...MOCKED_FEE_QUOTE, gasLimit: 65000 },
        confirmedMaxFee: undefined,
      },
    );
  });

  it("should sign the typed amount exactly for a Ledger QRC20 transfer", async () => {
    const mockTransfer = vi.fn().mockReturnValue({
      encodeABI: () => "0xa9059cbb",
    });
    const MockContract = vi.fn(function () {
      return {
        methods: {
          transfer: mockTransfer,
        },
      };
    });

    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress:
            "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "100.0",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        ledgerStore: {
          isLedgerAccount: () => true,
          signAndSerializeTransaction: vi
            .fn()
            .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894"),
        } as any,
        qrlStore: {
          qrlInstance: {
            Contract: MockContract,
            getTransactionCount: async () => 2,
            getChainId: async () => 1,
          } as any,
          getGasFeeData: async () => ({
            baseFeePerGas: BigInt(0),
            maxFeePerGas: BigInt(2250000007),
            maxPriorityFeePerGas: BigInt(2250000000),
          }),
          sendRawTransaction: vi.fn().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: vi.fn().mockResolvedValue(undefined),
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    // 1.1 * 10 ** 18 is 1100000000000000128 in floating point.
    await fillAndSubmitForm("Send TST", "1.1");

    expect(mockTransfer).toHaveBeenCalledWith(
      expect.any(String),
      1100000000000000000n,
    );
  });

  it("should load token details from storage when no state is provided", async () => {
    mockGetTransactionValues.mockResolvedValue({
      receiverAddress: "",
      amount: 0,
      tokenDetails: {
        isQrc20Token: true,
        tokenContractAddress:
          "Q00000000000000000000000000000000000000000000000000000000abcdef1234567890abcdef1234567890abcdef1200000000000000000000000000000000",
        tokenDecimals: 8,
        tokenImage: "stored-token.png",
        tokenBalance: "200.0",
        tokenName: "Stored Token",
        tokenSymbol: "STK",
      },
    });

    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("Send STK")).toBeInTheDocument();
    });
  });

  it("should reset form when shouldStartFresh state is true", async () => {
    renderComponentWithState({ shouldStartFresh: true });

    await waitFor(() => {
      expect(mockClearTransactionValues).toHaveBeenCalled();
    });
  });

  it("should display insufficient balance error when native QRL amount exceeds balance", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          getAccountBalance: () => "5.0 QRL",
          getNativeTokenGas: vi.fn(async () => "0.001"),
        },
      }),
    );

    await fillForm("10");

    await waitFor(
      () => {
        expect(
          screen.getByText(
            "Insufficient QRL balance (amount + gas fee exceeds balance)",
          ),
        ).toBeInTheDocument();
      },
      { timeout: 5000 },
    );

    const sendButton = screen.getByRole("button", { name: "Send QRL" });
    expect(sendButton).toBeDisabled();
  });

  it("should not display balance error when amount is within balance", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          getAccountBalance: () => "100.0 QRL",
          getNativeTokenGas: vi.fn(async () => "0.001"),
        },
      }),
    );

    await fillForm("5");

    await waitFor(() => {
      expect(screen.getByText("Gas fee")).toBeInTheDocument();
      expect(screen.getByText("Low")).toBeInTheDocument();
      expect(screen.getByText("Market")).toBeInTheDocument();
      expect(screen.getByText("Aggressive")).toBeInTheDocument();
    });

    expect(screen.queryByText(/Insufficient/)).not.toBeInTheDocument();

    const sendButton = screen.getByRole("button", { name: "Send QRL" });
    expect(sendButton).toBeEnabled();
  });

  it("should display insufficient token balance error for QRC-20 when amount exceeds token balance", async () => {
    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress:
            "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "50.0 TST",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        qrlStore: {
          getAccountBalance: () => "10.0 QRL",
          getQrc20TokenGas: vi.fn(async () => "0.001"),
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    await fillForm("100");

    await waitFor(
      () => {
        expect(
          screen.getByText("Insufficient TST balance"),
        ).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  it("should display insufficient gas error for QRC-20 when native balance cannot cover gas", async () => {
    renderComponentWithState(
      {
        tokenDetails: {
          isQrc20Token: true,
          tokenContractAddress:
            "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000",
          tokenDecimals: 18,
          tokenImage: "token.png",
          tokenBalance: "1,000.0 TST",
          tokenName: "Test Token",
          tokenSymbol: "TST",
        },
      },
      mockedStore({
        qrlStore: {
          getAccountBalance: () => "0.0 QRL",
          getQrc20TokenGas: vi.fn(async () => "0.001"),
        },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Send TST")).toBeInTheDocument();
    });

    await fillForm("10");

    await waitFor(
      () => {
        expect(
          screen.getByText("Insufficient QRL for the gas fee"),
        ).toBeInTheDocument();
      },
      { timeout: 5000 },
    );
  });

  describe("audit regressions", () => {
    const ACCOUNT =
      "Q000000000000000000000000000000000000000000000000000000008a8eafb1cf62bfbeb1741769dae1a9dd4799619200000000000000000000000000000000";
    const ZERO_ADDRESS = `Q${"0".repeat(128)}`;
    const TOKEN_CONTRACT =
      "Q000000000000000000000000000000000000000000000000000000001234567890abcdef1234567890abcdef1234567800000000000000000000000000000000";
    const tokenState = {
      tokenDetails: {
        isQrc20Token: true,
        tokenContractAddress: TOKEN_CONTRACT,
        tokenDecimals: 18,
        tokenImage: "token.png",
        tokenBalance: "100.0",
        tokenName: "Test Token",
        tokenSymbol: "TST",
      },
    };

    const pasteReceiver = async (address: string, amount = "2.5") => {
      const user = userEvent.setup();
      await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
      await user.paste(address);
      await user.type(screen.getByRole("spinbutton", { name: "amount" }), amount);
    };

    it.each([ACCOUNT, `  ${ACCOUNT}  `])("quotes the trimmed QRC-20 recipient for %s", async (input) => {
      const getQrc20TokenGas = vi.fn<(from: string, to: string) => Promise<string>>().mockResolvedValue("0.001");
      renderComponentWithState(tokenState, mockedStore({ qrlStore: { getQrc20TokenGas } }));

      await pasteReceiver(input, "2");
      await waitFor(() => {
        expect(getQrc20TokenGas).toHaveBeenCalled();
      });
      for (const args of getQrc20TokenGas.mock.calls) {
        expect(args[1]).toBe(ACCOUNT);
      }
    });

    it("refuses the zero address as the receiver (CIPH-QRLWEXT-29)", async () => {
      const signNativeToken = vi.fn(async () => successSignResult);
      renderComponent(mockedStore({ qrlStore: { signNativeToken } }));

      await pasteReceiver(ZERO_ADDRESS);

      expect(
        await screen.findByText(
          "The zero address cannot be used: anything sent to it is lost",
        ),
      ).toBeInTheDocument();
      const sendButton = screen.getByRole("button", { name: "Send QRL" });
      expect(sendButton).toBeDisabled();
      await userEvent.click(sendButton);
      expect(signNativeToken).not.toHaveBeenCalled();
    });

    it("warns when the receiver is the token's own contract (CIPH-QRLWEXT-29)", async () => {
      renderComponentWithState(tokenState, mockedStore());
      await waitFor(() => {
        expect(screen.getByText("Send TST")).toBeInTheDocument();
      });

      // The same contract, written in another case.
      await pasteReceiver(`Q${TOKEN_CONTRACT.slice(1).toUpperCase()}`);

      expect(
        await screen.findByText(
          "This is the TST token contract's own address. Tokens sent to it are usually lost.",
        ),
      ).toBeInTheDocument();
    });

    it("does not warn for another receiver of a token", async () => {
      renderComponentWithState(tokenState, mockedStore());
      await waitFor(() => {
        expect(screen.getByText("Send TST")).toBeInTheDocument();
      });

      await fillForm("2.5");

      expect(
        screen.queryByText(/token contract's own address/),
      ).not.toBeInTheDocument();
    });

    it("signs nothing while no fee is displayed (CIPH-QRLWEXT-3)", async () => {
      const signNativeToken = vi.fn(async () => successSignResult);
      renderComponent(
        mockedStore({
          qrlStore: {
            signNativeToken,
            // The fee could not be fetched: nothing is on screen.
            getNativeTokenFeeQuote: async () => {
              throw new Error("RPC request failed");
            },
          },
        }),
      );

      await fillAndSubmitForm();

      expect(
        await screen.findByText(
          "The network fee is not displayed yet. Wait for the gas fee to appear, then send again.",
        ),
      ).toBeInTheDocument();
      expect(signNativeToken).not.toHaveBeenCalled();
    });

    it("asks for a second confirmation of a fee above the bound, and confirms only that figure (CIPH-QRLWEXT-3)", async () => {
      const refusedMaxFee = 1260000210000000000000n;
      const signNativeToken = vi
        .fn()
        .mockResolvedValueOnce({
          error: "Transaction could not be signed.",
          errorCode: "FEE_ABOVE_BOUND",
          refusedMaxFee: refusedMaxFee.toString(),
        })
        .mockResolvedValueOnce(successSignResult);
      const addTransaction = vi.fn().mockResolvedValue(undefined);
      renderComponent(
        mockedStore({
          qrlStore: {
            signNativeToken,
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await fillAndSubmitForm();

      expect(
        await screen.findByText(
          "The maximum network fee for this transaction is 1260.00021 QRL, which is unusually high. Nothing was signed. Press send again to confirm this fee.",
        ),
      ).toBeInTheDocument();
      expect(addTransaction).not.toHaveBeenCalled();
      expect(signNativeToken.mock.calls[0][5]).toEqual({
        feeQuote: MOCKED_FEE_QUOTE,
        confirmedMaxFee: undefined,
      });

      const sendButton = screen.getByRole("button", { name: "Send QRL" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await act(async () => {
        await userEvent.click(sendButton);
      });

      await waitFor(() => { expect(signNativeToken).toHaveBeenCalledTimes(2); });
      expect(signNativeToken.mock.calls[1][5]).toEqual({
        feeQuote: MOCKED_FEE_QUOTE,
        confirmedMaxFee: refusedMaxFee,
      });
      await waitFor(() => { expect(addTransaction).toHaveBeenCalledTimes(1); });
    });

    it("can send again, without changing the form, after the fee rose at signing", async () => {
      const signNativeToken = vi
        .fn()
        .mockResolvedValueOnce({
          error: "Transaction could not be signed.",
          errorCode: "FEE_CHANGED" as const,
          refusedMaxFee: "1",
        })
        .mockResolvedValue({
          transactionHash: "0xtxhash",
          rawTransaction: "0xraw",
          error: "",
        });
      const addTransaction = vi.fn().mockResolvedValue(undefined);
      renderComponent(
        mockedStore({
          qrlStore: { signNativeToken },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await fillForm("2.5");
      const sendButton = screen.getByRole("button", { name: "Send QRL" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await act(async () => {
        await userEvent.click(sendButton);
      });
      expect(
        await screen.findByText(
          "The network fee rose after it was displayed. Nothing was signed. Review the new fee and send again.",
        ),
      ).toBeInTheDocument();

      // The new fee is displayed: the form can be sent as it is.
      await waitFor(() => expect(sendButton).toBeEnabled());
      await act(async () => {
        await userEvent.click(sendButton);
      });
      await waitFor(() => { expect(signNativeToken).toHaveBeenCalledTimes(2); });
      expect(signNativeToken.mock.calls[1][5]).toEqual({
        feeQuote: MOCKED_FEE_QUOTE,
        confirmedMaxFee: undefined,
      });
      await waitFor(() => { expect(addTransaction).toHaveBeenCalledTimes(1); });
    });

    it("shows the new fee and signs nothing when the fee rose after it was displayed (CIPH-QRLWEXT-3)", async () => {
      const getNativeTokenFeeQuote = vi.fn(async () => ({
        quote: MOCKED_FEE_QUOTE,
        fee: "",
      }));
      const addTransaction = vi.fn().mockResolvedValue(undefined);
      renderComponent(
        mockedStore({
          qrlStore: {
            getNativeTokenFeeQuote,
            signNativeToken: async () => ({
              error: "Transaction could not be signed.",
              errorCode: "FEE_CHANGED" as const,
              refusedMaxFee: "1",
            }),
          },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await fillForm("2.5");
      const sendButton = screen.getByRole("button", { name: "Send QRL" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      const quotesBefore = getNativeTokenFeeQuote.mock.calls.length;
      await act(async () => {
        await userEvent.click(sendButton);
      });

      expect(
        await screen.findByText(
          "The network fee rose after it was displayed. Nothing was signed. Review the new fee and send again.",
        ),
      ).toBeInTheDocument();
      expect(addTransaction).not.toHaveBeenCalled();
      // The selector fetched the fees again, to display the new ones.
      await waitFor(() => { expect(getNativeTokenFeeQuote.mock.calls.length).toBeGreaterThan(
          quotesBefore,
        ); },
      );
    });

    it("records the transaction under the chain it was signed for (CIPH-QRLWEXT-20)", async () => {
      const addTransaction = vi.fn().mockResolvedValue(undefined);
      renderComponent(
        mockedStore({
          qrlStore: {
            // Storage (mocked above) says 0x1; the signature is for 0x7e7e.
            signNativeToken: async () => ({
              ...successSignResult,
              chainId: "0x7e7e",
            }),
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await fillAndSubmitForm();

      expect(addTransaction).toHaveBeenCalledWith(
        ACCOUNT,
        expect.objectContaining({ chainId: "0x7e7e" }),
      );
    });

    it("signs a Ledger transfer for the wallet's chain, not the node's answer (CIPH-QRLWEXT-1)", async () => {
      const signAndSerializeTransaction = vi
        .fn()
        .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
      const addTransaction = vi.fn().mockResolvedValue(undefined);
      const getChainId = vi.fn(async () => 1);
      renderComponent(
        mockedStore({
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction,
          } as any,
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 0,
              // The node says mainnet.
              getChainId,
            } as any,
            // The wallet's stored active chain is the testnet.
            getSigningChainId: async () => "0x7e7e",
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await fillAndSubmitForm();

      await waitFor(() => { expect(signAndSerializeTransaction).toHaveBeenCalled(); });
      const common = signAndSerializeTransaction.mock.calls[0][2] as {
        chainId: () => bigint;
      };
      expect(common.chainId()).toBe(0x7e7en);
      expect(getChainId).not.toHaveBeenCalled();
      expect(addTransaction).toHaveBeenCalledWith(
        ACCOUNT,
        expect.objectContaining({ chainId: "0x7e7e" }),
      );
    });

    it("signs nothing with a Ledger when the chain check refuses (CIPH-QRLWEXT-1)", async () => {
      const signAndSerializeTransaction = vi.fn();
      renderComponent(
        mockedStore({
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction,
          } as any,
          qrlStore: {
            qrlInstance: { getTransactionCount: async () => 0 } as any,
            getSigningChainId: async () => {
              throw new Error(
                "The network node reports chain ID 1, but the wallet's active chain is 0x7e7e. Nothing was signed.",
              );
            },
          },
        }),
      );

      await fillAndSubmitForm();

      expect(
        await screen.findByText(/The network node reports chain ID 1/),
      ).toBeInTheDocument();
      expect(signAndSerializeTransaction).not.toHaveBeenCalled();
    });

    it("signs a Ledger transfer with the fee values the store resolved from the displayed ones (CIPH-QRLWEXT-3)", async () => {
      const signAndSerializeTransaction = vi
        .fn()
        .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
      const getSigningFees = vi.fn(async () => ({
        gasLimit: 21000,
        maxFeePerGas: 12_000_000_000n,
        maxPriorityFeePerGas: 2_000_000_000n,
      }));
      renderComponent(
        mockedStore({
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction,
          } as any,
          qrlStore: {
            qrlInstance: { getTransactionCount: async () => 0 } as any,
            getSigningFees,
            sendRawTransaction: vi.fn().mockResolvedValue(undefined),
          },
        }),
      );

      await fillAndSubmitForm();

      await waitFor(() => { expect(signAndSerializeTransaction).toHaveBeenCalled(); });
      expect(getSigningFees).toHaveBeenCalledWith(21000, undefined, {
        feeQuote: MOCKED_FEE_QUOTE,
        confirmedMaxFee: undefined,
      });
      expect(signAndSerializeTransaction.mock.calls[0][1]).toEqual(
        expect.objectContaining({
          gasLimit: "0x5208",
          maxFeePerGas: "0x2cb417800",
          maxPriorityFeePerGas: "0x77359400",
        }),
      );
    });
  });
});

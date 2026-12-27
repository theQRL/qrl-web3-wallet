import {
  MOCKED_FEE_QUOTE,
  mockedStoreWithFees as mockedStore,
} from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/__mocks__/mockedStoreWithFees";
import { StoreProvider } from "@/stores/store";
import { QRL_EXAMPLE_ADDRESS } from "@/constants/address";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import NFTTransfer from "./NFTTransfer";

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: {
    getActiveBlockChain: async () => ({ chainId: "0x1" }),
  },
}));

const defaultState = {
  contractAddress:
    "Q0000000000000000000000000000000000000000000000000000000020b714091cf2a62dadda2847803e3f1b9d2d377900000000000000000000000000000000",
  tokenId: "7",
  collectionName: "TestNFT",
  imageUrl: "https://example.com/nft.png",
  nftName: "Cool Token #7",
};

describe("NFTTransfer", () => {
  afterEach(cleanup);

  const renderComponent = (
    state = defaultState,
    mockedStoreValues = mockedStore(),
  ) => {
    return render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter initialEntries={[{ pathname: "/nft-transfer", state }]}>
          <NFTTransfer />
        </MemoryRouter>
      </StoreProvider>,
    );
  };

  it("signs and records the transfer of a 64-byte account", async () => {
    const signNftTransfer = vi.fn(async () => ({
      transactionHash: "0xtxhash",
      rawTransaction: "0xraw",
      error: "",
    }));
    const addTransaction = vi.fn(async () => {});
    renderComponent(
      defaultState,
      mockedStore({
        qrlStore: { signNftTransfer },
        transactionHistoryStore: { addTransaction },
      }),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
    await user.paste(QRL_EXAMPLE_ADDRESS);
    const sendButton = screen.getByRole("button", { name: "Send NFT" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await user.click(sendButton);
    expect(signNftTransfer).toHaveBeenCalledWith(
      QRL_EXAMPLE_ADDRESS,
      QRL_EXAMPLE_ADDRESS,
      defaultState.tokenId,
      QRL_EXAMPLE_ADDRESS,
      defaultState.contractAddress,
      undefined,
      {
        feeQuote: { ...MOCKED_FEE_QUOTE, gasLimit: 150000 },
        confirmedMaxFee: undefined,
      },
    );
    expect(addTransaction).toHaveBeenCalledWith(
      QRL_EXAMPLE_ADDRESS,
      expect.objectContaining({
        transactionHash: "0xtxhash",
        pendingStatus: "pending",
      }),
    );
  });

  it("sends to the address without the spaces around a pasted one", async () => {
    const signNftTransfer = vi.fn(async () => ({
      transactionHash: "0xtxhash",
      rawTransaction: "0xraw",
      error: "",
    }));
    const addTransaction = vi.fn(async () => {});
    renderComponent(
      defaultState,
      mockedStore({
        qrlStore: { signNftTransfer },
        transactionHistoryStore: { addTransaction },
      }),
    );

    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
    await user.paste(`  ${QRL_EXAMPLE_ADDRESS} `);
    const sendButton = screen.getByRole("button", { name: "Send NFT" });
    await waitFor(() => expect(sendButton).toBeEnabled());
    await user.click(sendButton);
    expect(signNftTransfer).toHaveBeenCalledWith(
      QRL_EXAMPLE_ADDRESS,
      QRL_EXAMPLE_ADDRESS,
      defaultState.tokenId,
      QRL_EXAMPLE_ADDRESS,
      defaultState.contractAddress,
      undefined,
      {
        feeQuote: { ...MOCKED_FEE_QUOTE, gasLimit: 150000 },
        confirmedMaxFee: undefined,
      },
    );
    expect(addTransaction).toHaveBeenCalledWith(
      QRL_EXAMPLE_ADDRESS,
      expect.objectContaining({ to: QRL_EXAMPLE_ADDRESS }),
    );
  });

  it("should render the send NFT heading", () => {
    renderComponent();
    expect(
      screen.getByRole("heading", { name: "Send NFT" }),
    ).toBeInTheDocument();
  });

  it("should display NFT name and token ID", () => {
    renderComponent();
    expect(screen.getByText("Cool Token #7")).toBeInTheDocument();
    expect(screen.getByText("Token #7")).toBeInTheDocument();
  });

  it("should render receiver address input", () => {
    renderComponent();
    const input = screen.getByRole("textbox", { name: "receiverAddress" });
    expect(input).toBeInTheDocument();
  });

  it("should render cancel and send buttons", () => {
    renderComponent();
    expect(screen.getByRole("button", { name: /cancel/i })).toBeInTheDocument();
    expect(screen.getAllByText("Send NFT").length).toBeGreaterThanOrEqual(1);
  });

  it("should render address book button", () => {
    renderComponent();
    expect(
      screen.getByRole("button", { name: /address book/i }),
    ).toBeInTheDocument();
  });

  it("should render NFT image when provided", () => {
    renderComponent();
    const img = screen.getByAltText("Cool Token #7");
    expect(img).toHaveAttribute("src", "https://example.com/nft.png");
  });

  it("should show fallback when no image URL", () => {
    renderComponent({
      ...defaultState,
      imageUrl: "",
      nftName: "",
    });
    expect(screen.getByText("TestNFT #7")).toBeInTheDocument();
  });

  it("should have a back button", () => {
    renderComponent();
    expect(screen.getByTestId("backButtonTestId")).toBeInTheDocument();
  });

  it("should have send button disabled when form is empty", () => {
    renderComponent();
    const sendButtons = screen.getAllByRole("button");
    const sendButton = sendButtons.find(
      (btn) =>
        btn.textContent?.includes("Send NFT") &&
        btn.getAttribute("type") !== "button",
    );
    expect(sendButton).toBeDisabled();
  });

  it("should sign NFT transfer with Ledger account", async () => {
    const mockSignNftTransfer = vi.fn<any>();
    const mockSignAndSerializeTransaction = vi
      .fn<any>()
      .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
    const mockAddTransaction = vi.fn<any>().mockResolvedValue(undefined);
    const mockSafeTransferFrom = vi.fn<any>().mockReturnValue({
      encodeABI: () => "0x42842e0e",
    });
    const MockContract = vi.fn<any>().mockImplementation(() => ({
      methods: {
        safeTransferFrom: mockSafeTransferFrom,
      },
    }));

    renderComponent(
      defaultState,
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
          signNftTransfer: mockSignNftTransfer,
          sendRawTransaction: vi.fn<any>().mockResolvedValue(undefined),
        },
        transactionHistoryStore: {
          addTransaction: mockAddTransaction,
        },
      }),
    );

    await userEvent.type(
      screen.getByRole("textbox", { name: "receiverAddress" }),
      "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000",
    );

    await act(async () => {
      await userEvent.click(screen.getByRole("button", { name: "Send NFT" }));
    });

    await waitFor(() => {
      expect(mockSignAndSerializeTransaction).toHaveBeenCalled();
    });

    expect(mockSignNftTransfer).not.toHaveBeenCalled();
    expect(mockSafeTransferFrom).toHaveBeenCalled();
    expect(mockSignAndSerializeTransaction).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        nonce: "0x2",
        to: defaultState.contractAddress,
        value: "0x0",
        data: "0x42842e0e",
      }),
      expect.anything(),
    );
    expect(mockAddTransaction).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({
        pendingStatus: "pending",
        tokenSymbol: "TestNFT",
        data: "0x42842e0e",
      }),
    );
  });

  it("returns to the home screen when opened without route state", async () => {
    render(
      <StoreProvider value={mockedStore()}>
        <MemoryRouter initialEntries={["/nft-transfer"]}>
          <Routes>
            <Route path="/" element={<div>Home screen</div>} />
            <Route path="/nft-transfer" element={<NFTTransfer />} />
          </Routes>
        </MemoryRouter>
      </StoreProvider>,
    );

    expect(await screen.findByText("Home screen")).toBeInTheDocument();
  });

  describe("audit regressions", () => {
    const pasteReceiver = async (address: string) => {
      const user = userEvent.setup();
      await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
      await user.paste(address);
    };

    const submit = async () => {
      const sendButton = screen.getByRole("button", { name: "Send NFT" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await act(async () => {
        await userEvent.click(sendButton);
      });
    };

    it("refuses the zero address as the receiver (CIPH-QRLWEXT-29)", async () => {
      const signNftTransfer = vi.fn<any>();
      renderComponent(defaultState, mockedStore({ qrlStore: { signNftTransfer } }));

      await pasteReceiver(`Q${"0".repeat(128)}`);

      expect(
        await screen.findByText(
          "The zero address cannot be used: anything sent to it is lost",
        ),
      ).toBeInTheDocument();
      const sendButton = screen.getByRole("button", { name: "Send NFT" });
      expect(sendButton).toBeDisabled();
      await userEvent.click(sendButton);
      expect(signNftTransfer).not.toHaveBeenCalled();
    });

    it("warns when the receiver is the collection's own contract (CIPH-QRLWEXT-29)", async () => {
      renderComponent(defaultState, mockedStore());

      await pasteReceiver(defaultState.contractAddress);

      expect(
        await screen.findByText(
          "This is the NFT collection's own contract address. An NFT sent to it is usually lost.",
        ),
      ).toBeInTheDocument();
    });

    it("displays the fee of the transfer and asks for it with the receiver (CIPH-QRLWEXT-3)", async () => {
      const getNftTransferFeeQuote = vi.fn(async () => ({
        quote: { ...MOCKED_FEE_QUOTE, gasLimit: 120000 },
        fee: "0.00144",
      }));
      renderComponent(
        defaultState,
        mockedStore({ qrlStore: { getNftTransferFeeQuote } }),
      );

      await pasteReceiver(QRL_EXAMPLE_ADDRESS);

      expect(
        await screen.findByText("Estimated gas fee is 0.00144 QRL"),
      ).toBeInTheDocument();
      expect(getNftTransferFeeQuote).toHaveBeenCalledWith(
        QRL_EXAMPLE_ADDRESS,
        QRL_EXAMPLE_ADDRESS,
        defaultState.tokenId,
        defaultState.contractAddress,
      );
    });

    it("signs nothing when the fee cannot be displayed (CIPH-QRLWEXT-3)", async () => {
      const signNftTransfer = vi.fn<any>();
      renderComponent(
        defaultState,
        mockedStore({
          qrlStore: {
            signNftTransfer,
            getNftTransferFeeQuote: async () => {
              throw new Error(
                "The gas estimate for this NFT transfer (36000000) is above the wallet's maximum of 1500000. Nothing was signed.",
              );
            },
          },
        }),
      );

      await pasteReceiver(QRL_EXAMPLE_ADDRESS);
      expect(
        await screen.findByText(/above the wallet's maximum of 1500000/),
      ).toBeInTheDocument();
      await submit();

      expect(
        await screen.findByText(
          "The network fee is not displayed yet. Wait for the gas fee to appear, then send again.",
        ),
      ).toBeInTheDocument();
      expect(signNftTransfer).not.toHaveBeenCalled();
    });

    it("can send again, without changing the receiver, once the fee that was not displayed arrives", async () => {
      const signNftTransfer = vi.fn(async () => ({
        transactionHash: "0xtxhash",
        rawTransaction: "0xraw",
        error: "",
      }));
      const quote = { ...MOCKED_FEE_QUOTE, gasLimit: 150000 };
      // The first quote does not arrive; the refreshed one does.
      const getNftTransferFeeQuote = vi
        .fn<any>()
        .mockImplementationOnce(() => new Promise(() => {}))
        .mockResolvedValue({ quote, fee: "0.001" });
      renderComponent(
        defaultState,
        mockedStore({
          qrlStore: { signNftTransfer, getNftTransferFeeQuote } as any,
          transactionHistoryStore: { addTransaction: vi.fn(async () => {}) },
        }),
      );

      const user = userEvent.setup();
      await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
      await user.paste(QRL_EXAMPLE_ADDRESS);
      const sendButton = screen.getByRole("button", { name: "Send NFT" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await user.click(sendButton);

      expect(
        await screen.findByText(
          "The network fee is not displayed yet. Wait for the gas fee to appear, then send again.",
        ),
      ).toBeInTheDocument();
      expect(signNftTransfer).not.toHaveBeenCalled();

      // The refreshed fee is displayed: sending is possible again.
      await waitFor(() => {
        expect(getNftTransferFeeQuote).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await user.click(sendButton);

      await waitFor(() => {
        expect(signNftTransfer).toHaveBeenCalledTimes(1);
      });
      expect((signNftTransfer.mock.calls[0] as unknown[])[6]).toEqual({
        feeQuote: quote,
        confirmedMaxFee: undefined,
      });
    });

    it("can send again, without changing the receiver, after the fee changed at signing", async () => {
      const signNftTransfer = vi
        .fn<any>()
        .mockResolvedValueOnce({
          error: "The network fee changed",
          errorCode: "FEE_CHANGED",
        })
        .mockResolvedValue({
          transactionHash: "0xtxhash",
          rawTransaction: "0xraw",
          error: "",
        });
      const getNftTransferFeeQuote = vi.fn<any>(async () => ({
        quote: { ...MOCKED_FEE_QUOTE, gasLimit: 150000 },
        fee: "0.001",
      }));
      renderComponent(
        defaultState,
        mockedStore({
          qrlStore: { signNftTransfer, getNftTransferFeeQuote } as any,
          transactionHistoryStore: { addTransaction: vi.fn(async () => {}) },
        }),
      );

      const user = userEvent.setup();
      await user.click(screen.getByRole("textbox", { name: "receiverAddress" }));
      await user.paste(QRL_EXAMPLE_ADDRESS);
      const sendButton = screen.getByRole("button", { name: "Send NFT" });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await user.click(sendButton);

      expect(
        await screen.findByText(
          "The network fee rose after it was displayed. Nothing was signed. Review the new fee and send again.",
        ),
      ).toBeInTheDocument();
      // The fee was fetched again, and the form can be sent as it is.
      await waitFor(() => {
        expect(getNftTransferFeeQuote).toHaveBeenCalledTimes(2);
      });
      await waitFor(() => expect(sendButton).toBeEnabled());
      await user.click(sendButton);

      await waitFor(() => {
        expect(signNftTransfer).toHaveBeenCalledTimes(2);
      });
    });

    it("asks for a second confirmation of a fee above the bound (CIPH-QRLWEXT-3)", async () => {
      const refusedMaxFee = 9n * 10n ** 18n;
      const signNftTransfer = vi
        .fn<any>()
        .mockResolvedValueOnce({
          error: "Transaction could not be signed.",
          errorCode: "FEE_ABOVE_BOUND",
          refusedMaxFee: refusedMaxFee.toString(),
        })
        .mockResolvedValueOnce({
          transactionHash: "0xtxhash",
          rawTransaction: "0xraw",
          error: "",
          chainId: "0x7e7e",
        });
      const addTransaction = vi.fn<any>().mockResolvedValue(undefined);
      renderComponent(
        defaultState,
        mockedStore({
          qrlStore: { signNftTransfer },
          transactionHistoryStore: { addTransaction },
        }),
      );

      await pasteReceiver(QRL_EXAMPLE_ADDRESS);
      await submit();

      expect(
        await screen.findByText(
          "The maximum network fee for this transaction is 9 QRL, which is unusually high. Nothing was signed. Press send again to confirm this fee.",
        ),
      ).toBeInTheDocument();
      expect(addTransaction).not.toHaveBeenCalled();

      await submit();

      await waitFor(() => { expect(signNftTransfer).toHaveBeenCalledTimes(2); });
      expect(signNftTransfer.mock.calls[1][6]).toEqual({
        feeQuote: { ...MOCKED_FEE_QUOTE, gasLimit: 150000 },
        confirmedMaxFee: refusedMaxFee,
      });
      // Recorded under the chain it was signed for (CIPH-QRLWEXT-20).
      await waitFor(() => { expect(addTransaction).toHaveBeenCalledWith(
          QRL_EXAMPLE_ADDRESS,
          expect.objectContaining({ chainId: "0x7e7e" }),
        ); },
      );
    });

    it("signs a Ledger transfer for the wallet's chain with the displayed gas limit (CIPH-QRLWEXT-1, -3)", async () => {
      const signAndSerializeTransaction = vi
        .fn<any>()
        .mockResolvedValue("0x02f8a00180843b9aca00843b9aca0082520894");
      const getChainId = vi.fn(async () => 1);
      renderComponent(
        defaultState,
        mockedStore({
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction,
          } as any,
          qrlStore: {
            qrlInstance: {
              Contract: vi.fn<any>().mockImplementation(() => ({
                methods: {
                  safeTransferFrom: () => ({ encodeABI: () => "0x42842e0e" }),
                },
              })),
              getTransactionCount: async () => 2,
              // The node says mainnet.
              getChainId,
            } as any,
            // The wallet's stored active chain is the testnet.
            getSigningChainId: async () => "0x7e7e",
            getNftTransferFeeQuote: async () => ({
              quote: { ...MOCKED_FEE_QUOTE, gasLimit: 120000 },
              fee: "0.00144",
            }),
            sendRawTransaction: vi.fn<any>().mockResolvedValue(undefined),
          },
        }),
      );

      await pasteReceiver(QRL_EXAMPLE_ADDRESS);
      await screen.findByText("Estimated gas fee is 0.00144 QRL");
      await submit();

      await waitFor(() => { expect(signAndSerializeTransaction).toHaveBeenCalled(); });
      const [, txData, common] = signAndSerializeTransaction.mock
        .calls[0] as [unknown, { gasLimit: string }, { chainId: () => bigint }];
      expect(common.chainId()).toBe(0x7e7en);
      expect(getChainId).not.toHaveBeenCalled();
      expect(txData.gasLimit).toBe("0x1d4c0");
    });
  });
});

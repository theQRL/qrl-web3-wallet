import { NOT_QRC_721_ERROR } from "@/constants/nftToken";
import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/UI/Tooltip";
import QrlSendTransactionForContent, {
  FEE_QUOTE_REFRESH_MS,
} from "./QrlSendTransactionForContent";
import { revalidateAuthorizedDAppRequest } from "@/scripts/utils/restrictedMethodsMiddlewareUtils";
import { SEND_TRANSACTION_TYPES } from "../QrlSendTransaction";
import Web3, { qrl } from "@theqrl/web3";
import { hexToBytes } from "@theqrl/web3-utils";
import { withCallDataAsData } from "@/scripts/utils/dappTransactionCallData";

vi.mock("@/functions/getHexSeedFromMnemonic", () => ({
  getHexSeedFromMnemonic: vi.fn(() => "0xhexseed"),
}));

vi.mock(
  "@/scripts/utils/restrictedMethodsMiddlewareUtils",
  async (importOriginal) => ({
    ...(await importOriginal<
      typeof import("@/scripts/utils/restrictedMethodsMiddlewareUtils")
    >()),
    revalidateAuthorizedDAppRequest: vi.fn(async () => ({
      canProceed: true,
      proceedError: undefined,
    })),
  }),
);

type MockPromiEvent = Promise<Record<string, unknown>> & {
  on: (event: string, cb: (...args: unknown[]) => void) => MockPromiEvent;
  once: (event: string, cb: (...args: unknown[]) => void) => MockPromiEvent;
};

function attachEmitter(
  promise: Promise<Record<string, unknown>>,
  hash?: unknown,
): MockPromiEvent {
  const listeners: Record<string, ((...args: unknown[]) => void)[]> = {};
  const promiEvent = promise as MockPromiEvent;
  promiEvent.on = (event, cb) => {
    (listeners[event] ??= []).push(cb);
    // Emit on registration, not eagerly at construction time: the mock is
    // built once (at `vi.fn().mockReturnValue(...)` setup time), long
    // before the component calls sendSignedTransaction() and registers its
    // listener. Emitting on registration guarantees the listener is always
    // in place before the event fires, exactly like the real PromiEvent
    // (which only emits after its internal async work starts).
    if (event === "transactionHash" && hash !== undefined) {
      queueMicrotask(() => {
        cb(hash);
      });
    }
    return promiEvent;
  };
  promiEvent.once = promiEvent.on;
  return promiEvent;
}

/**
 * qrlInstance.sendSignedTransaction() returns a Web3PromiEvent: both a
 * thenable that resolves with the receipt and an event emitter that fires
 * "transactionHash" once the node has accepted the broadcast, well before
 * the receipt is available. The component now answers the dApp on that
 * event instead of on receipt, so the mocks below need to behave the same
 * way a real PromiEvent does.
 */
function createMockPromiEvent(receipt: Record<string, unknown>) {
  return attachEmitter(Promise.resolve(receipt), receipt.transactionHash);
}

/**
 * A PromiEvent that rejects without ever emitting "transactionHash", the
 * shape sendSignedTransaction() takes both when its own pre-broadcast
 * revert check (checkRevertBeforeSending) rejects a reverting call before
 * it is ever sent, and when the node rejects the raw transaction outright.
 */
function createMockRejectingPromiEvent(error: Error) {
  return attachEmitter(Promise.reject(error));
}

describe("QrlSendTransactionForContent", () => {
  afterEach(cleanup);

  let capturedPermissionCallback: ((hasApproved: boolean) => Promise<void>) | null = null;

  // An approval signs the fee that is on screen, and Confirm is disabled
  // until one is. The first quote is let onto the screen before the answer
  // is given, as a user has to wait for it.
  const answerRequest = async (hasApproved: boolean) => {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    await act(async () => {
      await capturedPermissionCallback!(hasApproved);
    });
  };

  const renderComponent = (
    mockedStoreValues = mockedStore(),
    // The kind of transaction is read from the request itself; the tests
    // still name the kind they are about.
    _expectedKind: { transactionType?: string } = {},
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TooltipProvider>
            <QrlSendTransactionForContent />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

  const zndTransferRequest = {
    from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
    to: "Q0000000000000000000000000000000000000000000000000000000020EE9760786Ad48Ab90e326c5Cd78C6269Ba10Ab00000000000000000000000000000000",
    value: "0x30",
    gas: "0x1cb55",
    type: "0x2",
  };

  const contractDeploymentRequest = {
    data: "0x608060405234",
    from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
    gas: "0x1cbb3",
    type: "0x2",
    value: "0x0",
  };

  const contractInteractionRequest = {
    from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
    to: "Q0000000000000000000000000000000000000000000000000000000020EE9760786Ad48Ab90e326c5Cd78C6269Ba10Ab00000000000000000000000000000000",
    data: "0x608060405234",
    value: "0x0",
    gas: "0x1cbb3",
    type: "0x2",
  };

  const createStoreWithCallback = (overrides: Record<string, any> = {}) => {
    capturedPermissionCallback = null;
    return mockedStore({
      qrlStore: {
        qrlConnection: { isConnected: true },
        qrlInstance: {
          getGasPrice: async () => BigInt(1000),
          getTransactionCount: async () => 0,
          getChainId: async () => 1,
          accounts: {
            signTransaction: async () => ({
              rawTransaction: "0xsignedraw",
            }),
          },
          sendSignedTransaction: vi.fn<any>().mockReturnValue(createMockPromiEvent({
            transactionHash: "0xtxhash",
          })),
        } as any,
        getGasFeeData: async () => ({
          baseFeePerGas: BigInt(100),
          maxFeePerGas: BigInt(200),
          maxPriorityFeePerGas: "100",
        }),
        ...overrides.qrlStore,
      },
      dAppRequestStore: {
        dAppRequestData: {
          params: [overrides.requestParams || zndTransferRequest],
          // The chain the service worker authorized the request for.
          authorizedChainId: overrides.authorizedChainId ?? "0x1",
        },
        setOnPermissionCallBack: (cb: any) => {
          capturedPermissionCallback = cb;
        },
        addToResponseData: overrides.addToResponseData || vi.fn(),
        ...overrides.dAppRequestStore,
      },
      lockStore: {
        getAccountSeed: async () => "0x010000aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        ...overrides.lockStore,
      },
      ledgerStore: {
        isLedgerAccount: () => false,
        signAndSerializeTransaction: async () => "0xledgersigned",
        ...overrides.ledgerStore,
      } as any,
      transactionHistoryStore: {
        ...overrides.transactionHistoryStore,
      } as any,
    });
  };

  it("should render the qrl send transaction component for contract deployment", async () => {
    const requestForContractDeployment = {
      data: "0x6080604052348015600e575f5ffd5b506101298061001c5f395ff3fe6080604052348015600e575f5ffd5b50600436106030575f3560e01c8063271f88b4146034578063d321fe2914604c575b5f5ffd5b604a60048036038101906046919060a9565b6066565b005b6052606f565b604051605d919060dc565b60405180910390f35b805f8190555050565b5f5f54905090565b5f5ffd5b5f819050919050565b608b81607b565b81146094575f5ffd5b50565b5f8135905060a3816084565b92915050565b5f6020828403121560bb5760ba6077565b5b5f60c6848285016097565b91505092915050565b60d681607b565b82525050565b5f60208201905060ed5f83018460cf565b9291505056fea26469706673582212203f5c1f328bda9fceed794ae68885d6664554bf4d7dbb1df839cc372d276837ab64736f6c634300081b0033",
      from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
      gas: "0x1cbb3",
      type: "0x2",
      value: "0x0",
    };
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [requestForContractDeployment],
          },
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
    );

    const detailsTab = screen.getByRole("tab", { name: "Details" });
    const dataTab = screen.getByRole("tab", { name: "Data" });
    expect(detailsTab).toBeInTheDocument();
    expect(dataTab).toBeInTheDocument();
    expect(screen.getByText("From Address")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020d2 0B802 6b8f0 25402 46f58 120dD aAf35 AeCd9 b0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(screen.getByText("Gas Limit")).toBeInTheDocument();
    expect(screen.getByText("117683")).toBeInTheDocument();
    await userEvent.click(dataTab);
    expect(
      screen.getByText(
        "0x6080604052348015600e575f5ffd5b506101298061001c5f395ff3fe6080604052348015600e575f5ffd5b50600436106030575f3560e01c8063271f88b4146034578063d321fe2914604c575b5f5ffd5b604a60048036038101906046919060a9565b6066565b005b6052606f565b604051605d919060dc565b60405180910390f35b805f8190555050565b5f5f54905090565b5f5ffd5b5f819050919050565b608b81607b565b81146094575f5ffd5b50565b5f8135905060a3816084565b92915050565b5f6020828403121560bb5760ba6077565b5b5f60c6848285016097565b91505092915050565b60d681607b565b82525050565b5f60208201905060ed5f83018460cf565b9291505056fea26469706673582212203f5c1f328bda9fceed794ae68885d6664554bf4d7dbb1df839cc372d276837ab64736f6c634300081b0033",
      ),
    ).toBeInTheDocument();
  });

  it("should render the qrl send transaction component for contract interaction", async () => {
    const requestForContractInteraction = {
      from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
      to: "Q0000000000000000000000000000000000000000000000000000000020EE9760786Ad48Ab90e326c5Cd78C6269Ba10Ab00000000000000000000000000000000",
      data: "0x6080604052348015600e575f5ffd5b506101298061001c5f395ff3fe6080604052348015600e575f5ffd5b50600436106030575f3560e01c8063271f88b4146034578063d321fe2914604c575b5f5ffd5b604a60048036038101906046919060a9565b6066565b005b6052606f565b604051605d919060dc565b60405180910390f35b805f8190555050565b5f5f54905090565b5f5ffd5b5f819050919050565b608b81607b565b81146094575f5ffd5b50565b5f8135905060a3816084565b92915050565b5f6020828403121560bb5760ba6077565b5b5f60c6848285016097565b91505092915050565b60d681607b565b82525050565b5f60208201905060ed5f83018460cf565b9291505056fea26469706673582212203f5c1f328bda9fceed794ae68885d6664554bf4d7dbb1df839cc372d276837ab64736f6c634300081b0033",
      value: "0x0",
      gas: "0x1cbb3",
      type: "0x2",
    };
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [requestForContractInteraction],
          },
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
    );

    const detailsTab = screen.getByRole("tab", { name: "Details" });
    const dataTab = screen.getByRole("tab", { name: "Data" });
    expect(detailsTab).toBeInTheDocument();
    expect(dataTab).toBeInTheDocument();
    expect(screen.getByText("From Address")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020d2 0B802 6b8f0 25402 46f58 120dD aAf35 AeCd9 b0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(screen.getByText("Gas Limit")).toBeInTheDocument();
    expect(screen.getByText("117683")).toBeInTheDocument();
    await userEvent.click(dataTab);
    expect(
      screen.getByText(
        "0x6080604052348015600e575f5ffd5b506101298061001c5f395ff3fe6080604052348015600e575f5ffd5b50600436106030575f3560e01c8063271f88b4146034578063d321fe2914604c575b5f5ffd5b604a60048036038101906046919060a9565b6066565b005b6052606f565b604051605d919060dc565b60405180910390f35b805f8190555050565b5f5f54905090565b5f5ffd5b5f819050919050565b608b81607b565b81146094575f5ffd5b50565b5f8135905060a3816084565b92915050565b5f6020828403121560bb5760ba6077565b5b5f60c6848285016097565b91505092915050565b60d681607b565b82525050565b5f60208201905060ed5f83018460cf565b9291505056fea26469706673582212203f5c1f328bda9fceed794ae68885d6664554bf4d7dbb1df839cc372d276837ab64736f6c634300081b0033",
      ),
    ).toBeInTheDocument();
  });

  it("should render the Value row for contract interaction when value is non-zero", async () => {
    const requestForInteractionWithValue = {
      from: `Q${"ab".repeat(64)}`,
      to: `Q${"cd".repeat(64)}`,
      data: "0x608060405234",
      value: "0x30",
      gas: "0x1cbb3",
      type: "0x2",
    };
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [requestForInteractionWithValue],
          },
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
    );

    expect(screen.getByText("Value")).toBeInTheDocument();
    expect(screen.getByText("0.000000000000000048 QRL")).toBeInTheDocument();
  });

  it.each([
    ["contract interaction", contractInteractionRequest],
    ["contract deployment", contractDeploymentRequest],
    ["a request that names no value", { ...contractInteractionRequest, value: undefined }],
  ])(
    "should render the Value row for %s when value is zero (CIPH-QRLWEXT-2)",
    async (_label, request) => {
      renderComponent(
        mockedStore({
          dAppRequestStore: {
            dAppRequestData: {
              params: [request],
            },
          },
        }),
      );

      expect(screen.getByText("Value")).toBeInTheDocument();
      expect(screen.getByText("0 QRL")).toBeInTheDocument();
    },
  );

  it("should render the Value row for contract deployment when value is non-zero (payable constructor)", async () => {
    const requestForDeploymentWithValue = {
      ...contractDeploymentRequest,
      value: "0x30",
    };
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [requestForDeploymentWithValue],
          },
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
    );

    expect(screen.getByText("Value")).toBeInTheDocument();
    expect(screen.getByText("0.000000000000000048 QRL")).toBeInTheDocument();
  });

  it("should sign contract interaction with the value shown in the UI", async () => {
    const mockSignTransaction = vi.fn<any>().mockResolvedValue({
      rawTransaction: "0xsignedinteract",
    });
    const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
      transactionHash: "0xinteracttxhash",
    }));
    const interactionWithValue = {
      ...contractInteractionRequest,
      value: "0x30",
    };

    renderComponent(
      createStoreWithCallback({
        requestParams: interactionWithValue,
        qrlStore: {
          qrlInstance: {
            getGasPrice: async () => BigInt(1000),
            getTransactionCount: async () => 0,
            getChainId: async () => 1,
            accounts: {
              signTransaction: mockSignTransaction,
            },
            sendSignedTransaction: mockSendSignedTransaction,
          } as any,
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
    );

    // UI must show the value that will be signed.
    expect(screen.getByText("Value")).toBeInTheDocument();
    expect(screen.getByText("0.000000000000000048 QRL")).toBeInTheDocument();

    await answerRequest(true);

    // And the signed transaction must carry that same value.
    const signedTx = mockSignTransaction.mock.calls[0][0] as Record<string, unknown>;
    expect(signedTx.value).toBe("0x30");
  });

  it("should render the qrl send transaction component for QRL transfer", async () => {
    const requestForZndTransfer = {
      from: "Q0000000000000000000000000000000000000000000000000000000020d20B8026b8f02540246f58120dDaAf35AeCd9b00000000000000000000000000000000",
      to: "Q0000000000000000000000000000000000000000000000000000000020EE9760786Ad48Ab90e326c5Cd78C6269Ba10Ab00000000000000000000000000000000",
      value: "0x30",
      gas: "0x1cb55",
      type: "0x2",
    };
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [requestForZndTransfer],
          },
        },
      }),
      { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
    );

    const detailsTab = screen.getByRole("tab", { name: "Details" });
    const dataTab = screen.queryByRole("tab", { name: "Data" });
    expect(detailsTab).toBeInTheDocument();
    expect(dataTab).not.toBeInTheDocument();
    expect(screen.getByText("From Address")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020d2 0B802 6b8f0 25402 46f58 120dD aAf35 AeCd9 b0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(screen.getByText("To Address")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020EE 97607 86Ad4 8Ab90 e326c 5Cd78 C6269 Ba10A b0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(screen.getByText("Value")).toBeInTheDocument();
    expect(screen.getByText("0.000000000000000048 QRL")).toBeInTheDocument();
    expect(screen.getByText("Gas Limit")).toBeInTheDocument();
    expect(screen.getByText("117589")).toBeInTheDocument();
  });

  describe("sendZndTransfer", () => {
    it("should send QRL transfer via regular account (mnemonic)", async () => {
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xtxhash",
      }));
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      expect(capturedPermissionCallback).not.toBeNull();
      await answerRequest(true);

      expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xsignedraw");
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xtxhash",
      });
    });

    it("should send QRL transfer via Ledger account", async () => {
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xledgertxhash",
      }));
      const mockAddToResponseData = vi.fn();
      const mockSignAndSerialize = vi.fn<any>().mockResolvedValue("0xledgersigned");

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: mockSignAndSerialize,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);

      expect(mockSignAndSerialize).toHaveBeenCalled();
      expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xledgersigned");
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xledgertxhash",
      });
    });

    it.each([
      ["names no type", { type: undefined }],
      ["names type 0x02", { type: "0x02" }],
      ["carries a gas price", { type: undefined, gasPrice: "0x3b9aca00" }],
    ])(
      "should sign a QRL transfer as type 0x2 when the request %s",
      async (_label, fields) => {
        const mockSignTransaction = vi.fn<any>().mockResolvedValue({
          rawTransaction: "0xsignedtransfer",
        });
        const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
          transactionHash: "0xtxhash",
        }));
        const mockAddToResponseData = vi.fn();

        renderComponent(
          createStoreWithCallback({
            requestParams: { ...zndTransferRequest, ...fields },
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 0,
                accounts: { signTransaction: mockSignTransaction },
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
            },
            addToResponseData: mockAddToResponseData,
          }),
          { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
        );

        await answerRequest(true);

        const signedTx = mockSignTransaction.mock.calls[0][0] as Record<string, unknown>;
        expect(signedTx).toMatchObject({
          type: "0x2",
          maxFeePerGas: "0xc8",
          maxPriorityFeePerGas: "100",
        });
        expect(signedTx).not.toHaveProperty("gasPrice");
        expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xsignedtransfer");
        expect(mockAddToResponseData).toHaveBeenCalledWith({
          transactionHash: "0xtxhash",
        });
      },
    );

    it("should handle error when from is missing", async () => {
      const mockAddToResponseData = vi.fn();
      const missingFromRequest = { ...zndTransferRequest, from: "" };

      renderComponent(
        createStoreWithCallback({
          requestParams: missingFromRequest,
          addToResponseData: mockAddToResponseData,
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);

      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.objectContaining({
          message: expect.stringContaining("from"),
        }),
      });
    });

    it("should handle error when Ledger signing fails", async () => {
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          addToResponseData: mockAddToResponseData,
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: async () => {
              throw new Error("User rejected on device");
            },
          },
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
            } as any,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);

      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.objectContaining({
          message: "User rejected on device",
        }),
      });
    });
  });

  describe("broadcastAndRespond (dApp answered on broadcast, not on mining)", () => {
    it("should answer the dApp with the hash, and record a pending history entry, before the receipt resolves", async () => {
      // A PromiEvent whose receipt never resolves during this test: it
      // emits "transactionHash" but its own promise stays pending, standing
      // in for the real library's wait for the block that mines the
      // transaction.
      const receiptPromise = new Promise<Record<string, unknown>>(() => {
        /* never resolves within this test */
      });
      const mockSendSignedTransaction = vi
        .fn<any>()
        .mockImplementation(() =>
          attachEmitter(receiptPromise, "0xpendingtxhash"),
        );
      const mockAddToResponseData = vi.fn();
      const mockAddTransaction = vi.fn(async () => {});
      const mockUpdateTransaction = vi.fn(async () => {});

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          transactionHistoryStore: {
            recordPendingTransaction: mockAddTransaction,
            updateTransaction: mockUpdateTransaction,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);

      // The dApp already has its answer, and a pending entry is on record,
      // even though the receipt promise above is still unsettled.
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xpendingtxhash",
      });
      expect(mockAddTransaction).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({
          transactionHash: "0xpendingtxhash",
          pendingStatus: "pending",
        }),
      );
      expect(mockUpdateTransaction).not.toHaveBeenCalled();
    });

    it("should never answer the dApp with a hash when the transaction fails before broadcast (reverts) or the node rejects it", async () => {
      // qrlInstance.sendSignedTransaction() runs its own pre-broadcast
      // revert check by default (checkRevertBeforeSending) and rejects
      // without ever emitting "transactionHash" when it reverts; a node
      // rejecting the raw transaction outright behaves the same way from
      // this component's point of view. Either way, no hash exists to give
      // the dApp.
      const mockSendSignedTransaction = vi
        .fn<any>()
        .mockImplementation(() =>
          createMockRejectingPromiEvent(new Error("execution reverted")),
        );
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);

      expect(mockAddToResponseData).not.toHaveBeenCalledWith(
        expect.objectContaining({ transactionHash: expect.anything() }),
      );
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.objectContaining({ message: "execution reverted" }),
      });
    });

    it("should answer the dApp without waiting for the history write, and update the entry only after it", async () => {
      let resolveReceipt!: (receipt: Record<string, unknown>) => void;
      const receiptPromise = new Promise<Record<string, unknown>>(
        (resolve) => {
          resolveReceipt = resolve;
        },
      );
      const mockSendSignedTransaction = vi
        .fn<any>()
        .mockImplementation(() =>
          attachEmitter(receiptPromise, "0xslowhistoryhash"),
        );
      const mockAddToResponseData = vi.fn();
      let finishHistoryWrite!: () => void;
      const mockRecordPending = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finishHistoryWrite = resolve;
          }),
      );
      const mockUpdateTransaction = vi.fn(async () => {});

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          transactionHistoryStore: {
            recordPendingTransaction: mockRecordPending,
            updateTransaction: mockUpdateTransaction,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      // The callback returns, so the dApp is answered, while the history
      // write is still pending.
      await answerRequest(true);
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xslowhistoryhash",
      });
      expect(mockRecordPending).toHaveBeenCalledTimes(1);

      // A receipt that arrives first waits for the pending entry.
      await act(async () => {
        resolveReceipt({
          transactionHash: "0xslowhistoryhash",
          status: BigInt(1),
          blockNumber: BigInt(1),
          gasUsed: BigInt(21000),
          effectiveGasPrice: BigInt(1),
        });
        await receiptPromise;
      });
      expect(mockUpdateTransaction).not.toHaveBeenCalled();

      await act(async () => {
        finishHistoryWrite();
        await Promise.resolve();
      });
      await vi.waitFor(() => {
        expect(mockUpdateTransaction).toHaveBeenCalledWith(
          expect.any(String),
          "0xslowhistoryhash",
          expect.objectContaining({ pendingStatus: "confirmed" }),
        );
      });
    });

    it("should update the pending history entry once the receipt resolves, while still open", async () => {
      let resolveReceipt!: (receipt: Record<string, unknown>) => void;
      const receiptPromise = new Promise<Record<string, unknown>>(
        (resolve) => {
          resolveReceipt = resolve;
        },
      );
      const mockSendSignedTransaction = vi
        .fn<any>()
        .mockImplementation(() =>
          attachEmitter(receiptPromise, "0xminedtxhash"),
        );
      const mockAddTransaction = vi.fn(async () => {});
      const mockUpdateTransaction = vi.fn(async () => {});
      const mockNotify = vi.fn();

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          transactionHistoryStore: {
            recordPendingTransaction: mockAddTransaction,
            updateTransaction: mockUpdateTransaction,
            notifyTransactionOutcome: mockNotify,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);
      expect(mockUpdateTransaction).not.toHaveBeenCalled();
      expect(mockNotify).not.toHaveBeenCalled();

      await act(async () => {
        resolveReceipt({
          transactionHash: "0xminedtxhash",
          status: BigInt(1),
          blockNumber: BigInt(1),
          gasUsed: BigInt(21000),
          effectiveGasPrice: BigInt(1),
        });
        await receiptPromise;
      });

      expect(mockUpdateTransaction).toHaveBeenCalledWith(
        expect.any(String),
        "0xminedtxhash",
        expect.objectContaining({ pendingStatus: "confirmed", status: true }),
      );
      // The completion notification the wallet's own sends get.
      expect(mockNotify).toHaveBeenCalledWith(
        expect.objectContaining({ status: "confirmed", txHash: "0xminedtxhash" }),
      );
    });

    it.each([
      [
        "should mark the entry failed from the receipt a reverted transaction carries",
        {
          transactionHash: "0xrevertedhash",
          status: BigInt(0),
          blockNumber: BigInt(7),
          gasUsed: BigInt(30000),
          effectiveGasPrice: BigInt(1),
        },
      ],
      ["should leave the entry pending when no receipt came back", undefined],
    ])("%s", async (_label, receipt) => {
      let rejectReceipt!: (error: Error) => void;
      const receiptPromise = new Promise<Record<string, unknown>>(
        (_resolve, reject) => {
          rejectReceipt = reject;
        },
      );
      const mockUpdateTransaction = vi.fn(async () => {});
      const mockNotify = vi.fn();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsignedraw",
                }),
              },
              sendSignedTransaction: vi
                .fn<any>()
                .mockImplementation(() =>
                  attachEmitter(receiptPromise, "0xrevertedhash"),
                ),
            } as any,
          },
          transactionHistoryStore: {
            recordPendingTransaction: vi.fn(async () => {}),
            updateTransaction: mockUpdateTransaction,
            notifyTransactionOutcome: mockNotify,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(true);
      await act(async () => {
        rejectReceipt(
          Object.assign(new Error("Transaction has been reverted by the QRVM"), {
            receipt,
          }),
        );
        await receiptPromise.catch(() => {});
      });

      if (receipt) {
        await waitFor(() => { expect(mockUpdateTransaction).toHaveBeenCalledWith(
            expect.any(String),
            "0xrevertedhash",
            expect.objectContaining({
              pendingStatus: "failed",
              status: false,
              blockNumber: "7",
            }),
          ); },
        );
        expect(mockNotify).toHaveBeenCalledWith(
          expect.objectContaining({ status: "failed", txHash: "0xrevertedhash" }),
        );
      } else {
        expect(mockUpdateTransaction).not.toHaveBeenCalled();
        expect(mockNotify).not.toHaveBeenCalled();
      }
      logged.mockRestore();
    });
  });

  describe("deployContractOrInteract", () => {
    it("should deploy contract via regular account (mnemonic)", async () => {
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xdeploytxhash",
      }));
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          requestParams: contractDeploymentRequest,
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: "0xsigneddeploy",
                }),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
      );

      await answerRequest(true);

      expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xsigneddeploy");
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xdeploytxhash",
      });
    });

    it("should deploy contract via Ledger account", async () => {
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xledgerdeployhash",
      }));
      const mockAddToResponseData = vi.fn();
      const mockSignAndSerialize = vi.fn<any>().mockResolvedValue("0xledgerdeploy");

      renderComponent(
        createStoreWithCallback({
          requestParams: contractDeploymentRequest,
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: mockSignAndSerialize,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
      );

      await answerRequest(true);

      expect(mockSignAndSerialize).toHaveBeenCalled();
      expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xledgerdeploy");
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xledgerdeployhash",
      });
    });

    it("should interact with contract via Ledger account (with to address)", async () => {
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xledgerinteracthash",
      }));
      const mockAddToResponseData = vi.fn();
      const mockSignAndSerialize = vi.fn<any>().mockResolvedValue("0xledgerinteract");

      renderComponent(
        createStoreWithCallback({
          requestParams: contractInteractionRequest,
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              getChainId: async () => 1,
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: mockSignAndSerialize,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
      );

      await answerRequest(true);

      // Verify txData includes 'to' for contract interaction
      const txDataArg = mockSignAndSerialize.mock.calls[0][1] as Record<string, any>;
      expect(txDataArg.to).toBe(contractInteractionRequest.to);
      expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xledgerinteract");
    });

    it.each([
      ["names no type", { type: undefined }],
      ["carries a gas price", { type: undefined, gasPrice: "0x3b9aca00" }],
    ])(
      "should give a Ledger account type 0x2 fee fields when a deployment request %s",
      async (_label, fields) => {
        const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
          transactionHash: "0xhash",
        }));
        const mockSignAndSerialize = vi.fn<any>().mockResolvedValue("0xsigned");

        renderComponent(
          createStoreWithCallback({
            requestParams: { ...contractDeploymentRequest, ...fields },
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 0,
                getChainId: async () => 1,
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
            },
            ledgerStore: {
              isLedgerAccount: () => true,
              signAndSerializeTransaction: mockSignAndSerialize,
            },
          }),
          { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
        );

        await answerRequest(true);

        const txDataArg = mockSignAndSerialize.mock.calls[0][1] as Record<string, any>;
        expect(txDataArg).toMatchObject({
          maxFeePerGas: "0xc8",
          maxPriorityFeePerGas: "100",
        });
        expect(txDataArg).not.toHaveProperty("gasPrice");
        expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xsigned");
      },
    );

    it.each([
      ["names no type", { type: undefined }],
      ["names type 0x02", { type: "0x02" }],
      ["carries a gas price", { type: undefined, gasPrice: "0x3b9aca00" }],
    ])(
      "should sign a contract interaction as type 0x2 when the request %s",
      async (_label, fields) => {
        const mockSignTransaction = vi.fn<any>().mockResolvedValue({
          rawTransaction: "0xsignedinteract",
        });
        const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
          transactionHash: "0xinteracttxhash",
        }));

        renderComponent(
          createStoreWithCallback({
            requestParams: { ...contractInteractionRequest, ...fields },
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 0,
                accounts: { signTransaction: mockSignTransaction },
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
            },
          }),
          { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
        );

        await answerRequest(true);

        const signedTx = mockSignTransaction.mock.calls[0][0] as Record<string, unknown>;
        expect(signedTx).toMatchObject({
          type: "0x2",
          maxFeePerGas: "0xc8",
          maxPriorityFeePerGas: "100",
        });
        expect(signedTx).not.toHaveProperty("gasPrice");
        expect(mockSendSignedTransaction).toHaveBeenCalledWith("0xsignedinteract");
      },
    );

    it("should handle error when signing returns no rawTransaction", async () => {
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          requestParams: contractDeploymentRequest,
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              accounts: {
                signTransaction: async () => ({
                  rawTransaction: undefined,
                }),
              },
            } as any,
          },
          addToResponseData: mockAddToResponseData,
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_DEPLOYMENT },
      );

      await answerRequest(true);

      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.objectContaining({
          message: "Transaction could not be signed",
        }),
      });
    });
  });

  describe("a request that names another transaction type", () => {
    it.each([
      ["a QRL transfer", SEND_TRANSACTION_TYPES.QRL_TRANSFER, zndTransferRequest],
      [
        "a contract interaction",
        SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION,
        contractInteractionRequest,
      ],
    ])(
      "should answer %s with an error and sign nothing",
      async (_label, transactionType, request) => {
        const mockSignTransaction = vi.fn<any>();
        const mockSendSignedTransaction = vi.fn<any>();
        const mockAddToResponseData = vi.fn();

        renderComponent(
          createStoreWithCallback({
            requestParams: { ...request, type: "0x0", gasPrice: "0x3b9aca00" },
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 0,
                accounts: { signTransaction: mockSignTransaction },
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
            },
            addToResponseData: mockAddToResponseData,
          }),
          { transactionType },
        );

        await answerRequest(true);

        expect(mockAddToResponseData).toHaveBeenCalledWith({
          error: expect.objectContaining({
            message: 'QRL transactions are of type 0x2. Received type: "0x0"',
          }),
        });
        expect(mockSignTransaction).not.toHaveBeenCalled();
        expect(mockSendSignedTransaction).not.toHaveBeenCalled();
      },
    );
  });

  describe("a stored request that still names its call data as input", () => {
    // The service worker stores a request with its call data as `data`.
    // This is the approval's own check, for a request that came another way.
    it.each([
      [
        "a QRL transfer",
        SEND_TRANSACTION_TYPES.QRL_TRANSFER,
        { ...zndTransferRequest, input: "0xa9059cbb" },
      ],
      [
        "a contract interaction",
        SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION,
        { ...contractInteractionRequest, input: "0xa9059cbb" },
      ],
    ])(
      "should answer %s with an error and sign nothing",
      async (_label, transactionType, request) => {
        const mockSignTransaction = vi.fn<any>();
        const mockSendSignedTransaction = vi.fn<any>();
        const mockAddToResponseData = vi.fn();

        renderComponent(
          createStoreWithCallback({
            requestParams: request,
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 0,
                accounts: { signTransaction: mockSignTransaction },
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
            },
            addToResponseData: mockAddToResponseData,
          }),
          { transactionType },
        );

        await answerRequest(true);

        expect(mockAddToResponseData).toHaveBeenCalledWith({
          error: expect.objectContaining({
            message:
              'The request names call data as "input", which the approval does not read',
          }),
        });
        expect(mockSignTransaction).not.toHaveBeenCalled();
        expect(mockSendSignedTransaction).not.toHaveBeenCalled();
      },
    );
  });

  describe("with the library's own signer", () => {
    const chain = {
      request: async ({ method }: { method: string }) => {
        if (method === "qrl_chainId") return "0x301825";
        if (method === "net_version") return "3151909";
        throw new Error(`unexpected ${method}`);
      },
    };

    // The request the library hands to an injected provider for
    // contract.methods.deposit(...).send(...), caught on its way out.
    const contractCallFromLibrary = async (from: string, contract: string) => {
      const sent: any[] = [];
      const dApp = new Web3({
        request: async ({ method, params }: { method: string; params?: any[] }) => {
          if (method === "qrl_sendTransaction") {
            sent.push(params?.[0]);
            throw new Error("captured");
          }
          if (method === "qrl_chainId") return "0x301825";
          if (method === "net_version") return "3151909";
          if (method === "qrl_getTransactionCount") return "0x1";
          if (method === "qrl_estimateGas") return "0x186a0";
          if (method === "qrl_maxPriorityFeePerGas") return "0x3b9aca00";
          if (method === "qrl_call") return "0x";
          if (method === "qrl_getBlockByNumber")
            return {
              baseFeePerGas: "0x3b9aca00",
              number: "0x10",
              hash: `0x${"11".repeat(64)}`,
              transactions: [],
            };
          throw new Error(`unexpected ${method}`);
        },
      } as any);
      const payable = [
        {
          type: "function",
          name: "deposit",
          stateMutability: "payable",
          inputs: [{ name: "beneficiary", type: "address" }],
          outputs: [],
        },
      ] as const;
      await new dApp.qrl.Contract(payable as any, contract).methods
        .deposit(from)
        .send({ from, value: "1000000000000000000", gas: "100000" })
        .catch(() => undefined);
      // As JSON, the way a request crosses from the page to the worker.
      return JSON.parse(JSON.stringify(sent[0])) as Record<string, string>;
    };

    it("should sign a contract call made with the library with its call data and its value", async () => {
      const web3 = new Web3(chain);
      // A throwaway account, made for this test run.
      const account = web3.qrl.accounts.create();
      const contract = `Q${"ef".repeat(64)}`;
      const fromLibrary = await contractCallFromLibrary(account.address, contract);
      // The library names the call data `input`, sends no `data` and no type.
      expect(fromLibrary.input).toMatch(/^0x3a72a5d1/);
      expect(fromLibrary.data).toBeUndefined();
      expect(fromLibrary.type).toBeUndefined();
      const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
        transactionHash: "0xtxhash",
      }));
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          // What the service worker stores for the approval.
          requestParams: withCallDataAsData(fromLibrary),
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 7n,
              accounts: {
                signTransaction: (transaction: any, seed: string) =>
                  web3.qrl.accounts.signTransaction(transaction, seed),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
            getGasFeeData: async () => ({
              baseFeePerGas: 100n,
              maxFeePerGas: 200n,
              maxPriorityFeePerGas: 100n,
            }),
          },
          lockStore: { getAccountSeed: async () => account.seed },
          addToResponseData: mockAddToResponseData,
          authorizedChainId: "0x301825",
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
      );

      await answerRequest(true);

      expect(mockAddToResponseData).toHaveBeenCalledWith({
        transactionHash: "0xtxhash",
      });
      const rawTransaction = mockSendSignedTransaction.mock.calls[0][0] as string;
      const sent = qrl.accounts.TransactionFactory.fromSerializedData(
        hexToBytes(rawTransaction),
      );
      expect(sent.type).toBe(2);
      expect(sent.toJSON()).toMatchObject({
        data: fromLibrary.input,
        value: "0xde0b6b3a7640000",
      });
      expect(sent.to?.toString().toLowerCase()).toBe(contract.toLowerCase());
      expect(sent.verifySignature()).toBe(true);
    }, 60000);

    it.each([
      ["names type 0x2", { type: "0x2" }],
      ["names type 0x02", { type: "0x02" }],
      ["names no type", {}],
      ["carries a gas price", { gasPrice: "0x3b9aca00" }],
    ])(
      "should broadcast a signed type 2 transaction when the request %s",
      async (_label, fields) => {
        const web3 = new Web3(chain);
        // A throwaway account, made for this test run.
        const account = web3.qrl.accounts.create();
        const to = `Q${"cd".repeat(64)}`;
        const mockSendSignedTransaction = vi.fn<any>().mockReturnValue(createMockPromiEvent({
          transactionHash: "0xtxhash",
        }));
        const mockAddToResponseData = vi.fn();

        renderComponent(
          createStoreWithCallback({
            requestParams: {
              from: account.address,
              to,
              value: "0x30",
              gas: "0x5208",
              ...fields,
            },
            qrlStore: {
              qrlInstance: {
                getTransactionCount: async () => 7n,
                accounts: {
                  signTransaction: (transaction: any, seed: string) =>
                    web3.qrl.accounts.signTransaction(transaction, seed),
                },
                sendSignedTransaction: mockSendSignedTransaction,
              } as any,
              getGasFeeData: async () => ({
                baseFeePerGas: 100n,
                maxFeePerGas: 200n,
                maxPriorityFeePerGas: 100n,
              }),
            },
            lockStore: { getAccountSeed: async () => account.seed },
            addToResponseData: mockAddToResponseData,
            authorizedChainId: "0x301825",
          }),
          { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
        );

        await answerRequest(true);

        expect(mockAddToResponseData).toHaveBeenCalledWith({
          transactionHash: "0xtxhash",
        });
        const rawTransaction = mockSendSignedTransaction.mock.calls[0][0] as string;
        const sent = qrl.accounts.TransactionFactory.fromSerializedData(
          hexToBytes(rawTransaction),
        );
        expect(sent.type).toBe(2);
        expect(sent.toJSON()).toMatchObject({
          nonce: "0x7",
          gasLimit: "0x5208",
          maxFeePerGas: "0xc8",
          maxPriorityFeePerGas: "0x64",
          value: "0x30",
        });
        expect(sent.to?.toString().toLowerCase()).toBe(to.toLowerCase());
        expect(sent.verifySignature()).toBe(true);
      },
      30000,
    );
  });

  describe("the chain the request was authorized for", () => {
    it("should sign for the authorized chain and refuse when the node is on another chain", async () => {
      const web3 = new Web3({
        request: async ({ method }: { method: string }) => {
          if (method === "qrl_chainId") return "0x301825";
          if (method === "net_version") return "3151909";
          throw new Error(`unexpected ${method}`);
        },
      } as any);
      // A throwaway account, made for this test run.
      const account = web3.qrl.accounts.create();
      const mockSendSignedTransaction = vi.fn<any>();
      const mockAddToResponseData = vi.fn();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});

      renderComponent(
        createStoreWithCallback({
          requestParams: {
            from: account.address,
            to: `Q${"cd".repeat(64)}`,
            value: "0x30",
            gas: "0x5208",
          },
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 7n,
              accounts: {
                signTransaction: (transaction: any, seed: string) =>
                  web3.qrl.accounts.signTransaction(transaction, seed),
              },
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
          lockStore: { getAccountSeed: async () => account.seed },
          addToResponseData: mockAddToResponseData,
          // Authorized for chain 1; the node the wallet talks to reports
          // another chain.
          authorizedChainId: "0x1",
        }),
      );

      await answerRequest(true);

      expect(mockSendSignedTransaction).not.toHaveBeenCalled();
      const { error } = mockAddToResponseData.mock.calls[0][0] as {
        error: Error;
      };
      expect(error.message).toMatch(/chain/i);
      logged.mockRestore();
    }, 30000);

    it("should give the signer the authorized chain ID", async () => {
      const mockSignTransaction = vi.fn<any>().mockResolvedValue({
        rawTransaction: "0xsigned",
      });

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 0,
              accounts: { signTransaction: mockSignTransaction },
              sendSignedTransaction: vi.fn<any>().mockReturnValue(
                createMockPromiEvent({ transactionHash: "0xtxhash" }),
              ),
            } as any,
          },
          authorizedChainId: "0x539",
        }),
      );

      await answerRequest(true);

      expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
        chainId: "0x539",
      });
    });

    it("should give the Ledger the authorized chain ID, not one the node reports", async () => {
      const mockSignAndSerialize = vi.fn<any>().mockResolvedValue("0xledgersigned");
      const getChainId = vi.fn(async () => 999);

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 0,
              getChainId,
              sendSignedTransaction: vi.fn<any>().mockReturnValue(
                createMockPromiEvent({ transactionHash: "0xtxhash" }),
              ),
            } as any,
          },
          ledgerStore: {
            isLedgerAccount: () => true,
            signAndSerializeTransaction: mockSignAndSerialize,
          },
          authorizedChainId: "0x539",
        }),
      );

      await answerRequest(true);

      const common = mockSignAndSerialize.mock.calls[0][2] as {
        chainId: () => bigint;
      };
      expect(common.chainId()).toBe(1337n);
      expect(getChainId).not.toHaveBeenCalled();
    });

    it("should record the authorized chain ID in the history entry, not the chain of the open window", async () => {
      const mockRecordPending = vi.fn(async () => {});

      renderComponent(
        createStoreWithCallback({
          transactionHistoryStore: {
            recordPendingTransaction: mockRecordPending,
          },
          authorizedChainId: "0x539",
        }),
      );

      await answerRequest(true);

      await waitFor(() => {
        expect(mockRecordPending).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({ chainId: "0x539" }),
        );
      });
    });

    it("should sign nothing with the software signer when the request has no valid authorized chain ID", async () => {
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const mockSignTransaction = vi.fn<any>().mockResolvedValue({
        rawTransaction: "0xsigned",
      });
      const mockAddToResponseData = vi.fn();

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getTransactionCount: async () => 0,
              accounts: { signTransaction: mockSignTransaction },
              sendSignedTransaction: vi.fn<any>(),
            } as any,
          },
          addToResponseData: mockAddToResponseData,
          authorizedChainId: "not-a-chain",
        }),
      );

      await answerRequest(true);

      expect(mockSignTransaction).not.toHaveBeenCalled();
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.any(Error),
      });
      logged.mockRestore();
    });
  });

  describe("the network fee (CIPH-QRLWEXT-3)", () => {
    const storeWithGas = ({
      gas,
      estimateGas,
      maxFeePerGas = 2_000_000_000n,
      extra = {},
    }: {
      gas?: string;
      estimateGas?: () => Promise<bigint>;
      maxFeePerGas?: bigint;
      extra?: Record<string, any>;
    }) => {
      const mockSignTransaction = vi.fn<any>().mockResolvedValue({
        rawTransaction: "0xsigned",
      });
      const setCanProceed = vi.fn();
      const getGasFeeData = vi.fn(async () => ({
        baseFeePerGas: 1_000_000_000n,
        maxFeePerGas,
        maxPriorityFeePerGas: 1_000_000_000n,
      }));
      const store = createStoreWithCallback({
        requestParams: { ...zndTransferRequest, gas },
        qrlStore: {
          qrlInstance: {
            ...(estimateGas ? { estimateGas } : {}),
            getTransactionCount: async () => 0,
            accounts: { signTransaction: mockSignTransaction },
            sendSignedTransaction: vi.fn<any>().mockReturnValue(
              createMockPromiEvent({ transactionHash: "0xtxhash" }),
            ),
          } as any,
          getGasFeeData,
        },
        dAppRequestStore: {
          dAppRequestData: {
            params: [{ ...zndTransferRequest, gas }],
            authorizedChainId: "0x1",
          },
          setOnPermissionCallBack: (cb: any) => {
            capturedPermissionCallback = cb;
          },
          addToResponseData: vi.fn(),
          setCanProceed,
        },
        ...extra,
      });
      return { store, mockSignTransaction, setCanProceed, getGasFeeData };
    };

    it("should show the maximum fee in QRL and the total, from the node's estimate", async () => {
      const { store } = storeWithGas({
        gas: undefined,
        estimateGas: async () => 21000n,
      });
      renderComponent(store);

      // 21000 gas at 2 gwei.
      expect(await screen.findByText("0.000042 QRL")).toBeInTheDocument();
      expect(screen.getByText("Maximum network fee")).toBeInTheDocument();
      expect(screen.getByText("21000")).toBeInTheDocument();
      expect(screen.getByText("Maximum total (value + fee)")).toBeInTheDocument();
      expect(screen.getByText("0.000042000000000048 QRL")).toBeInTheDocument();
    });

    it("should sign the gas limit and the fee per gas that were shown", async () => {
      const { store, mockSignTransaction, getGasFeeData } = storeWithGas({
        gas: undefined,
        estimateGas: async () => 21000n,
      });
      renderComponent(store);
      await screen.findByText("0.000042 QRL");

      await answerRequest(true);

      expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
        gas: "0x5208",
        maxFeePerGas: "0x77359400",
        maxPriorityFeePerGas: 1_000_000_000n,
      });
      // The fee was read once, for the screen; signing did not read it again.
      expect(getGasFeeData).toHaveBeenCalledTimes(1);
    });

    it("should cap a gas limit far above the estimate and say so", async () => {
      const { store, mockSignTransaction } = storeWithGas({
        gas: "0x1c9c380", // 30,000,000
        estimateGas: async () => 21000n,
      });
      renderComponent(store);

      // Twice the estimate, not the 30 million the site asked for.
      expect(await screen.findByText("42000")).toBeInTheDocument();
      expect(screen.getByText("0.000084 QRL")).toBeInTheDocument();
      expect(
        screen.getByText(
          "The site asked for a gas limit of 30000000. The wallet lowered it.",
        ),
      ).toBeInTheDocument();

      await answerRequest(true);
      expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
        gas: "0xa410",
      });
    });

    it("should keep a gas limit within twice the estimate", async () => {
      const { store, mockSignTransaction } = storeWithGas({
        gas: "0x7530", // 30000
        estimateGas: async () => 21000n,
      });
      renderComponent(store);

      expect(await screen.findByText("0.00006 QRL")).toBeInTheDocument();
      expect(screen.queryByText(/The wallet lowered it/)).not.toBeInTheDocument();

      await answerRequest(true);
      expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
        gas: "0x7530",
      });
    });

    it("should hold a gas limit to the wallet's ceiling when the node gives no estimate", async () => {
      const { store, mockSignTransaction } = storeWithGas({
        gas: "0xffffffffffffffff",
        estimateGas: async () => {
          throw new Error("execution reverted");
        },
      });
      renderComponent(store);

      expect(await screen.findByText("30000000")).toBeInTheDocument();

      await answerRequest(true);
      expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
        gas: "0x1c9c380",
      });
    });

    describe("while the fee is refreshed", () => {
      const feeData = (maxFeePerGas: bigint) => ({
        baseFeePerGas: 1_000_000_000n,
        maxFeePerGas,
        maxPriorityFeePerGas: 1_000_000_000n,
      });
      const advance = (ms: number) =>
        act(async () => {
          await vi.advanceTimersByTimeAsync(ms);
        });

      afterEach(() => {
        vi.useRealTimers();
        vi.mocked(revalidateAuthorizedDAppRequest).mockClear();
      });

      it("should sign the quote that was on screen when the user confirmed, not one that arrives afterwards", async () => {
        vi.useFakeTimers();
        let releaseSecondQuote: (fees: ReturnType<typeof feeData>) => void =
          () => {};
        const { store, mockSignTransaction, getGasFeeData } = storeWithGas({
          gas: undefined,
          estimateGas: async () => 21000n,
        });
        getGasFeeData.mockImplementationOnce(async () => feeData(2_000_000_000n));
        getGasFeeData.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              releaseSecondQuote = resolve;
            }),
        );
        let releaseRevalidation: () => void = () => {};
        vi.mocked(revalidateAuthorizedDAppRequest).mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              releaseRevalidation = () => {
                resolve({
                  canProceed: true,
                  proceedError: undefined,
                  authorizedChainId: "0x1",
                  authorizedAccount: undefined,
                });
              };
            }),
        );
        renderComponent(store);
        await advance(0);
        // 21000 gas at 2 gwei is on screen.
        expect(screen.getByText("0.000042 QRL")).toBeInTheDocument();

        // The refresh is on its way, with nothing new on screen yet.
        await advance(FEE_QUOTE_REFRESH_MS);
        expect(getGasFeeData).toHaveBeenCalledTimes(2);
        expect(screen.getByText("0.000042 QRL")).toBeInTheDocument();

        let approval: Promise<void> = Promise.resolve();
        await act(async () => {
          approval = capturedPermissionCallback!(true);
        });
        // The dearer quote arrives, and is shown, while the approval is
        // still being checked.
        await act(async () => {
          releaseSecondQuote(feeData(9_000_000_000n));
        });
        await advance(0);
        expect(screen.getByText("0.000189 QRL")).toBeInTheDocument();
        await act(async () => {
          releaseRevalidation();
          await approval;
        });

        expect(mockSignTransaction).toHaveBeenCalledTimes(1);
        expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
          gas: "0x5208",
          maxFeePerGas: "0x77359400",
          maxPriorityFeePerGas: 1_000_000_000n,
        });
      });

      it("should sign the newer quote once it is the one on screen", async () => {
        vi.useFakeTimers();
        const { store, mockSignTransaction, getGasFeeData } = storeWithGas({
          gas: undefined,
          estimateGas: async () => 21000n,
        });
        getGasFeeData.mockImplementationOnce(async () => feeData(2_000_000_000n));
        getGasFeeData.mockImplementationOnce(async () => feeData(9_000_000_000n));
        renderComponent(store);
        await advance(0);
        await advance(FEE_QUOTE_REFRESH_MS);
        expect(screen.getByText("0.000189 QRL")).toBeInTheDocument();

        await act(async () => {
          await capturedPermissionCallback!(true);
        });

        expect(mockSignTransaction.mock.calls[0][0]).toMatchObject({
          gas: "0x5208",
          maxFeePerGas: "0x218711a00",
        });
      });

      it("should sign nothing when the refresh failed and no fee is on screen", async () => {
        vi.useFakeTimers();
        const logged = vi.spyOn(console, "error").mockImplementation(() => {});
        const { store, mockSignTransaction, getGasFeeData, setCanProceed } =
          storeWithGas({ gas: undefined, estimateGas: async () => 21000n });
        getGasFeeData.mockImplementationOnce(async () => feeData(2_000_000_000n));
        getGasFeeData.mockImplementationOnce(async () => {
          throw new Error("the node did not answer");
        });
        renderComponent(store);
        await advance(0);
        await advance(FEE_QUOTE_REFRESH_MS);
        expect(screen.getByText("the node did not answer")).toBeInTheDocument();
        expect(setCanProceed).toHaveBeenLastCalledWith(false);

        await act(async () => {
          await capturedPermissionCallback!(true);
        });

        expect(mockSignTransaction).not.toHaveBeenCalled();
        logged.mockRestore();
      });

      it("should show a quote that takes longer than the refresh interval, and ask for one at a time", async () => {
        vi.useFakeTimers();
        let releaseQuote: (fees: ReturnType<typeof feeData>) => void = () => {};
        const { store, getGasFeeData, setCanProceed } = storeWithGas({
          gas: undefined,
          estimateGas: async () => 21000n,
        });
        getGasFeeData.mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              releaseQuote = resolve;
            }),
        );
        renderComponent(store);

        // Longer than the interval: no second request replaces the first.
        await advance(FEE_QUOTE_REFRESH_MS + 5000);
        expect(getGasFeeData).toHaveBeenCalledTimes(1);
        expect(setCanProceed).not.toHaveBeenCalledWith(true);

        await act(async () => {
          releaseQuote(feeData(2_000_000_000n));
        });
        await advance(0);
        expect(screen.getByText("0.000042 QRL")).toBeInTheDocument();
        expect(setCanProceed).toHaveBeenLastCalledWith(true);

        // The next quote is asked for a full interval after this one came.
        await advance(FEE_QUOTE_REFRESH_MS - 1);
        expect(getGasFeeData).toHaveBeenCalledTimes(1);
        await advance(1);
        expect(getGasFeeData).toHaveBeenCalledTimes(2);
      });

      it("should ask for no further quote once the screen is gone", async () => {
        vi.useFakeTimers();
        const { store, getGasFeeData } = storeWithGas({
          gas: undefined,
          estimateGas: async () => 21000n,
        });
        const { unmount } = renderComponent(store);
        await advance(0);

        unmount();
        await advance(3 * FEE_QUOTE_REFRESH_MS);

        expect(getGasFeeData).toHaveBeenCalledTimes(1);
      });
    });

    it("should not let the request be confirmed before its fee is shown", async () => {
      let releaseEstimate: (gas: bigint) => void = () => {};
      const { store, setCanProceed } = storeWithGas({
        gas: undefined,
        estimateGas: () =>
          new Promise<bigint>((resolve) => {
            releaseEstimate = resolve;
          }),
      });
      renderComponent(store);

      await waitFor(() => {
        expect(setCanProceed).toHaveBeenCalledWith(false);
      });
      expect(setCanProceed).not.toHaveBeenCalledWith(true);
      expect(screen.getAllByText("Estimating gas fee").length).toBeGreaterThan(0);

      await act(async () => {
        releaseEstimate(21000n);
      });

      await waitFor(() => {
        expect(setCanProceed).toHaveBeenLastCalledWith(true);
      });
    });

    it("should not let a request be confirmed when there is neither an estimate nor a gas limit", async () => {
      const mockAddToResponseData = vi.fn();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const { store, setCanProceed, mockSignTransaction } = storeWithGas({
        gas: undefined,
        estimateGas: async () => {
          throw new Error("execution reverted");
        },
        extra: { addToResponseData: mockAddToResponseData },
      });
      store.dAppRequestStore.addToResponseData = mockAddToResponseData;
      renderComponent(store);

      expect(
        await screen.findByText(
          "The network fee could not be estimated, and the request names no gas limit.",
        ),
      ).toBeInTheDocument();
      expect(screen.getByText("Unavailable")).toBeInTheDocument();
      expect(setCanProceed).not.toHaveBeenCalledWith(true);

      // Even if the callback ran, nothing would be signed.
      await answerRequest(true);
      expect(mockSignTransaction).not.toHaveBeenCalled();
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.anything(),
      });
      logged.mockRestore();
    });
  });

  describe("what a contract call does (CIPH-QRLWEXT-2)", () => {
    const SPENDER = `Q${"ef".repeat(64)}`;
    const call = (name: string, types: string[], values: unknown[]) =>
      new Web3().qrl.abi.encodeFunctionCall(
        {
          type: "function",
          name,
          inputs: types.map((type, index) => ({
            type,
            name: `arg${String(index)}`,
          })),
        } as any,
        values as any,
      );
    const renderCall = (
      data: string,
      tokenDetails: () => Promise<any> = async () => ({
        token: undefined,
        error: "no token",
      }),
    ) =>
      renderComponent(
        createStoreWithCallback({
          requestParams: { ...contractInteractionRequest, data },
          qrlStore: {
            getQrc20TokenDetails: tokenDetails,
            // The contract's own answer that it is no NFT collection, as a
            // token gives it.
            getNftCollectionDetails: async () => ({
              collection: undefined,
              error: NOT_QRC_721_ERROR,
            }),
          },
        }),
      );
    const notice = () => screen.findByTestId("decoded-call-notice");

    it("should say in words what an approve call allows, with the token's units", async () => {
      renderCall(
        call("approve", ["address", "uint256"], [SPENDER, "1500000000000000000"]),
        async () => ({
          token: { symbol: "TKN", decimals: 18n, name: "Token" },
          error: "",
        }),
      );

      await waitFor(async () => {
        expect(await notice()).toHaveTextContent("to spend up to 1.5 TKN");
      });
      expect(await notice()).toHaveTextContent(new RegExp(SPENDER, "i"));
      expect(
        screen.getByText(
          "Confirm only if you trust this site and the address named here.",
        ),
      ).toBeInTheDocument();
    });

    it("should name both readings of an approve call when the contract's standard is not known", async () => {
      renderCall(call("approve", ["address", "uint256"], [SPENDER, "0"]));

      const box = await notice();
      expect(box).toHaveTextContent("Amount, or NFT ID: 0.");
      expect(box).not.toHaveTextContent("to spend up to");
    });

    const renderNftApprove = (tokenId: string) =>
      renderComponent(
        createStoreWithCallback({
          requestParams: {
            ...contractInteractionRequest,
            data: call("approve", ["address", "uint256"], [SPENDER, tokenId]),
          },
          qrlStore: {
            getQrc20TokenDetails: async () => ({
              token: undefined,
              error: "no token",
            }),
            getNftCollectionDetails: async () => ({
              collection: { name: "Collection", symbol: "NFT", balance: 1 },
              error: "",
            }),
          },
        }),
      );

    it("should say that an approve call on an NFT collection hands over one NFT, not an allowance", async () => {
      renderNftApprove("0");

      await waitFor(async () => {
        expect(await notice()).toHaveTextContent(
          "to move the NFT with ID 0 of this collection out of your account",
        );
      });
      expect(await notice()).toHaveTextContent(new RegExp(SPENDER, "i"));
      expect(await notice()).not.toHaveTextContent("to spend up to");
    });

    it("should say that approving the zero address withdraws an NFT's approval", async () => {
      renderComponent(
        createStoreWithCallback({
          requestParams: {
            ...contractInteractionRequest,
            data: call(
              "approve",
              ["address", "uint256"],
              [`Q${"0".repeat(128)}`, "7"],
            ),
          },
          qrlStore: {
            getQrc20TokenDetails: async () => ({
              token: undefined,
              error: "no token",
            }),
            getNftCollectionDetails: async () => ({
              collection: { name: "Collection", symbol: "NFT", balance: 1 },
              error: "",
            }),
          },
        }),
      );

      await waitFor(async () => {
        expect(await notice()).toHaveTextContent(
          "Withdraws the approval of a single address to move the NFT with ID 7",
        );
      });
      const box = await notice();
      expect(box).not.toHaveTextContent("Allows");
      // It does not claim more than the call does.
      expect(box).toHaveTextContent(
        "An operator you approved for the whole collection can still move it.",
      );
    });

    it.each([
      ["has not answered yet", () => new Promise<never>(() => {})],
      [
        "could not be asked",
        () => Promise.reject(new Error("node unreachable")),
      ],
      [
        "could not be asked, as the store reports it,",
        async () => ({
          collection: undefined,
          error:
            "Could not retrieve the NFT collection with the entered contract address",
        }),
      ],
    ])(
      "should not word an approve as an allowance while the contract %s whether it is an NFT collection",
      async (_name, getNftCollectionDetails) => {
        renderComponent(
          createStoreWithCallback({
            requestParams: {
              ...contractInteractionRequest,
              data: call("approve", ["address", "uint256"], [SPENDER, "0"]),
            },
            qrlStore: {
              // The contract answers as a token would.
              getQrc20TokenDetails: async () => ({
                token: { symbol: "TKN", decimals: 18n, name: "Token" },
                error: "",
              }),
              getNftCollectionDetails,
            },
          }),
        );

        const box = await notice();
        expect(box).toHaveTextContent("Amount, or NFT ID: 0.");
        // Give the token lookup time to answer: the wording must not change.
        await act(async () => {
          await Promise.resolve();
          await Promise.resolve();
        });
        expect(await notice()).not.toHaveTextContent("to spend up to");
      },
    );

    it("should not call a large NFT ID an unlimited allowance", async () => {
      const tokenId = ((1n << 256n) - 1n).toString();
      renderNftApprove(tokenId);

      await waitFor(async () => {
        expect(await notice()).toHaveTextContent(`NFT with ID ${tokenId}`);
      });
      const box = await notice();
      expect(box).not.toHaveTextContent("UNLIMITED");
      expect(box).not.toHaveClass("border-destructive");
    });

    it("should not ask a contract for its standard for a call that is no approve", async () => {
      const getNftCollectionDetails = vi.fn(async () => ({
        collection: undefined,
        error: "",
      }));
      renderComponent(
        createStoreWithCallback({
          requestParams: {
            ...contractInteractionRequest,
            data: call("transfer", ["address", "uint256"], [SPENDER, "250"]),
          },
          qrlStore: { getNftCollectionDetails },
        }),
      );

      await notice();
      expect(getNftCollectionDetails).not.toHaveBeenCalled();
    });

    it("should call out an unlimited approval", async () => {
      renderCall(
        call(
          "approve",
          ["address", "uint256"],
          [SPENDER, ((1n << 256n) - 1n).toString()],
        ),
      );

      const box = await notice();
      expect(box).toHaveTextContent("Careful: full access to your tokens");
      expect(box).toHaveTextContent("UNLIMITED");
      expect(box).toHaveClass("border-destructive");
    });

    it("should show the amount in the smallest unit when the token does not answer", async () => {
      renderCall(call("transfer", ["address", "uint256"], [SPENDER, "250"]));

      expect(await notice()).toHaveTextContent(
        "Sends 250 (in the token's smallest unit) of this token to",
      );
    });

    it("should say what a transferFrom call moves", async () => {
      renderCall(
        call(
          "transferFrom",
          ["address", "address", "uint256"],
          [`Q${"ab".repeat(64)}`, SPENDER, "42"],
        ),
      );

      expect(await notice()).toHaveTextContent("Amount, or NFT ID: 42.");
    });

    it("should call out setApprovalForAll", async () => {
      renderCall(call("setApprovalForAll", ["address", "bool"], [SPENDER, true]));

      const box = await notice();
      expect(box).toHaveTextContent("EVERY token of this collection");
      expect(box).toHaveClass("border-destructive");
    });

    it("should show no statement for a call it does not recognise", async () => {
      renderCall("0xdeadbeef0000");

      await screen.findByText("Maximum network fee");
      expect(screen.queryByTestId("decoded-call-notice")).not.toBeInTheDocument();
    });

    it("should show no statement for a deployment whose code starts like a token call", async () => {
      renderComponent(
        createStoreWithCallback({
          requestParams: {
            ...contractDeploymentRequest,
            data: call("approve", ["address", "uint256"], [SPENDER, "1"]),
          },
        }),
      );

      await screen.findByText("Maximum network fee");
      expect(screen.queryByTestId("decoded-call-notice")).not.toBeInTheDocument();
    });

    it("should show all of the call data in a box that scrolls, with its length", async () => {
      const data = `0xdeadbeef${"ab".repeat(2000)}`;
      renderCall(data);

      await userEvent.click(screen.getByRole("tab", { name: "Data" }));

      const box = screen.getByText(data);
      expect(box).toHaveClass("overflow-y-auto", "break-all");
      expect(box).not.toHaveClass("overflow-hidden");
      expect(screen.getByText("(2004 bytes)")).toBeInTheDocument();
    });
  });

  describe("a stored request that is not valid (CIPH-QRLWEXT-17)", () => {
    it.each([
      ["neither a recipient nor call data", { from: `Q${"ab".repeat(64)}`, value: "0x1" }],
      ["a value that is no quantity", { ...zndTransferRequest, value: "all of it" }],
      ["a recipient that is no address", { ...zndTransferRequest, to: "Qnobody" }],
    ])("should show the problem and sign nothing for %s", async (_label, request) => {
      const mockSignTransaction = vi.fn<any>();
      const mockAddToResponseData = vi.fn();
      const setCanProceed = vi.fn();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const store = createStoreWithCallback({
        requestParams: request,
        qrlStore: {
          qrlInstance: {
            getTransactionCount: async () => 0,
            accounts: { signTransaction: mockSignTransaction },
          } as any,
        },
        addToResponseData: mockAddToResponseData,
      });
      store.dAppRequestStore.setCanProceed = setCanProceed;
      renderComponent(store);

      expect(screen.getByRole("alert")).toHaveTextContent(
        "This transaction request is not valid",
      );
      expect(screen.queryByRole("tab", { name: "Details" })).not.toBeInTheDocument();
      expect(setCanProceed).toHaveBeenLastCalledWith(false);

      await answerRequest(true);
      expect(mockSignTransaction).not.toHaveBeenCalled();
      expect(mockAddToResponseData).toHaveBeenCalledWith({
        error: expect.anything(),
      });
      logged.mockRestore();
    });
  });

  describe("onPermissionCallBack", () => {
    it("should not execute transaction when hasApproved is false", async () => {
      const mockSendSignedTransaction = vi.fn<any>();

      renderComponent(
        createStoreWithCallback({
          qrlStore: {
            qrlInstance: {
              getGasPrice: async () => BigInt(1000),
              getTransactionCount: async () => 0,
              sendSignedTransaction: mockSendSignedTransaction,
            } as any,
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.QRL_TRANSFER },
      );

      await answerRequest(false);

      expect(mockSendSignedTransaction).not.toHaveBeenCalled();
    });
  });

  describe("copyData", () => {
    it("should copy data to clipboard when copy button is clicked", async () => {
      const mockWriteText = vi.fn<any>();
      Object.assign(navigator, {
        clipboard: { writeText: mockWriteText },
      });

      renderComponent(
        mockedStore({
          dAppRequestStore: {
            dAppRequestData: {
              params: [contractInteractionRequest],
            },
          },
        }),
        { transactionType: SEND_TRANSACTION_TYPES.CONTRACT_INTERACTION },
      );

      const dataTab = screen.getByRole("tab", { name: "Data" });
      await userEvent.click(dataTab);

      const copyButton = screen.getByRole("button");
      await userEvent.click(copyButton);

      expect(mockWriteText).toHaveBeenCalledWith(contractInteractionRequest.data);
    });
  });
});

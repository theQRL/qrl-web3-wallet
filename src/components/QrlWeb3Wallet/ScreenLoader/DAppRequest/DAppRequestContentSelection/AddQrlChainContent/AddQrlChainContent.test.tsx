import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import StorageUtil from "@/utilities/storageUtil";
import AddQrlChainContent from "./AddQrlChainContent";

// The confirm button is disabled for a moment after the request appears.
// These tests skip that wait, except the ones about the wait itself.
const arming = vi.hoisted(() => ({ useRealHook: false }));
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/useApprovalArming",
  async (importOriginal) => {
    const original =
      await importOriginal<
        typeof import("@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/useApprovalArming")
      >();
    return {
      ...original,
      useApprovalArming: (requestId?: string) =>
        arming.useRealHook
          ? original.useApprovalArming(requestId)
          : { isArmed: true, isArmedNow: () => true },
    };
  },
);

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: {
    setAllBlockChains: vi.fn(async () => {}),
  },
}));

vi.mock("@/scripts/utils/restrictedMethodsMiddlewareUtils", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@/scripts/utils/restrictedMethodsMiddlewareUtils")
  >()),
  includeChainForUrlOrigin: vi.fn(async () => {}),
}));

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/AddQrlChainContent/AddQrlChainInfo/AddQrlChainInfo",
  () => ({ default: () => <div>Mocked Add Qrl Chain Info</div> }),
);

describe("AddQrlChainContent", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <AddQrlChainContent />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the add qrl chain content component", () => {
    renderComponent();

    expect(screen.getByText("Add new chain")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Here is a request to add the following blockchain to the wallet.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Mocked Add Qrl Chain Info")).toBeInTheDocument();
    expect(
      screen.getByText("Do you want to add this chain?"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Adding the chain does not switch the wallet to it."),
    ).toBeInTheDocument();
    const noButton = screen.getByRole("button", { name: "No" });
    expect(noButton).toBeInTheDocument();
    expect(noButton).toBeEnabled();
    const yesButton = screen.getByRole("button", { name: "Yes" });
    expect(yesButton).toBeInTheDocument();
    expect(yesButton).toBeEnabled();
  });

  it("should call onPermission with false if request is rejected", async () => {
    const mockedOnPermission = vi.fn(async () => {});
    renderComponent(
      mockedStore({ dAppRequestStore: { onPermission: mockedOnPermission } }),
    );

    const noButton = screen.getByRole("button", { name: "No" });
    expect(noButton).toBeInTheDocument();
    expect(noButton).toBeEnabled();
    await userEvent.click(noButton);
    expect(mockedOnPermission).toHaveBeenCalledTimes(1);
    expect(mockedOnPermission).toHaveBeenCalledWith(false);
  });

  it("should call onPermission with true if request is approved", async () => {
    const mockedOnPermission = vi.fn(async () => {});
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          onPermission: mockedOnPermission,
          canProceed: true,
        },
      }),
    );

    const yesButton = screen.getByRole("button", { name: "Yes" });
    expect(yesButton).toBeInTheDocument();
    expect(yesButton).toBeEnabled();
    await userEvent.click(yesButton);
    expect(mockedOnPermission).toHaveBeenCalledTimes(1);
    expect(mockedOnPermission).toHaveBeenCalledWith(true);
  });

  describe("default RPC URL", () => {
    // Runs the approval the way the store does: the callback the component
    // registers is called with the user's answer.
    const approveWithRpcUrls = async (rpcUrls: string[]) => {
      let onPermissionCallBack: ((hasApproved: boolean) => Promise<void>) | undefined;
      const addChain = vi.fn(async () => ({
        chainFound: false,
        updatedChainList: [],
      }));
      const selectBlockchain = vi.fn(async () => {});
      renderComponent(
        mockedStore({
          dAppRequestStore: {
            dAppRequestData: {
              method: "wallet_addQRLChain",
              params: [
                {
                  chainName: "Example",
                  chainId: "0x1234",
                  nativeCurrency: { name: "Quanta", symbol: "QRL", decimals: 18 },
                  rpcUrls,
                },
              ],
              requestData: {
                senderData: { url: "https://dapp.example/" },
              },
            },
            setOnPermissionCallBack: (callBack: typeof onPermissionCallBack) => {
              onPermissionCallBack = callBack;
            },
            onPermission: async (hasApproved: boolean) => {
              await onPermissionCallBack?.(hasApproved);
            },
          },
          qrlStore: { addChain, selectBlockchain },
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      return Object.assign(addChain, { selectBlockchain });
    };

    it.each(["http://rpc.example/rpc", "ftp://localhost/rpc"])(
      "skips a disallowed RPC endpoint before choosing the default: %s",
      async (url) => {
        const addChain = await approveWithRpcUrls([url, "https://rpc.example/rpc"]);

        expect(addChain).toHaveBeenCalledTimes(1);
        expect(addChain).toHaveBeenCalledWith(
          expect.objectContaining({ defaultRpcUrl: "https://rpc.example/rpc" }),
        );
      },
    );

    it("stores the URL without the whitespace the HTTP provider refuses", async () => {
      const addChain = await approveWithRpcUrls([
        " https://rpc.example/rpc ",
        "https://other.example/rpc",
      ]);

      expect(addChain).toHaveBeenCalledWith(
        expect.objectContaining({ defaultRpcUrl: "https://rpc.example/rpc" }),
      );
    });

    it("skips a URL with credentials in it", async () => {
      const addChain = await approveWithRpcUrls([
        "https://user:secret@rpc.example/rpc",
        "https://rpc.example/rpc",
      ]);

      expect(addChain).toHaveBeenCalledWith(
        expect.objectContaining({ defaultRpcUrl: "https://rpc.example/rpc" }),
      );
    });

    it("stores only the RPC URLs that pass the URL policy, normalised (CIPH-QRLWEXT-19)", async () => {
      const addChain = await approveWithRpcUrls([
        "http://rpc.example/rpc",
        " https://rpc.example/rpc ",
        "https://user:secret@rpc.example/rpc",
        "wss://rpc.example/ws",
        "https://rpc.example/rpc",
        "http://127.0.0.1:8545",
      ]);

      expect(addChain).toHaveBeenCalledWith(
        expect.objectContaining({
          rpcUrls: ["https://rpc.example/rpc", "http://127.0.0.1:8545/"],
          defaultRpcUrl: "https://rpc.example/rpc",
        }),
      );
    });

    it("adds the chain without switching the wallet to it (CIPH-QRLWEXT-1)", async () => {
      const addChain = await approveWithRpcUrls(["https://rpc.example/rpc"]);

      expect(addChain).toHaveBeenCalledTimes(1);
      expect(StorageUtil.setAllBlockChains).toHaveBeenCalledTimes(1);
      expect(addChain.selectBlockchain).not.toHaveBeenCalled();
    });

    it("keeps the first URL when it is acceptable", async () => {
      const addChain = await approveWithRpcUrls([
        "https://rpc.example/rpc",
        "http://127.0.0.1:8545/",
      ]);

      expect(addChain).toHaveBeenCalledWith(
        expect.objectContaining({ defaultRpcUrl: "https://rpc.example/rpc" }),
      );
    });
  });

  it("should keep the Yes button disabled for a moment after the request appears (CIPH-QRLWEXT-16)", async () => {
    arming.useRealHook = true;
    try {
      const mockedOnPermission = vi.fn(async () => {});
      renderComponent(
        mockedStore({
          dAppRequestStore: {
            onPermission: mockedOnPermission,
            canProceed: true,
          },
        }),
      );

      const yesButton = screen.getByRole("button", { name: "Yes" });
      expect(yesButton).toBeDisabled();
      await userEvent.click(yesButton);
      expect(mockedOnPermission).not.toHaveBeenCalled();
      // Rejecting needs no wait.
      expect(screen.getByRole("button", { name: "No" })).toBeEnabled();

      await waitFor(() => expect(yesButton).toBeEnabled(), { timeout: 3000 });
      await userEvent.click(yesButton);
      expect(mockedOnPermission).toHaveBeenCalledWith(true);
    } finally {
      arming.useRealHook = false;
    }
  });
});

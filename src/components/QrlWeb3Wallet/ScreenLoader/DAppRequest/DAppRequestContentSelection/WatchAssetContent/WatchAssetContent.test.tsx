import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import StorageUtil from "@/utilities/storageUtil";
import WatchAssetContent from "./WatchAssetContent";

vi.mock("@/utilities/storageUtil", () => ({
  __esModule: true,
  default: { setTokenContractsList: vi.fn(async () => {}) },
}));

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

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Header/ChainBadge/ChainBadge",
  () => ({ default: () => <div>Mocked Chain Badge</div> }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/WatchAssetContent/WatchAssetInfo/WatchAssetInfo",
  () => ({ default: () => <div>Mocked Watch Asset Info</div> }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/WatchAssetContent/WatchAssetVerification/WatchAssetVerification",
  () => ({ default: () => <div>Mocked Watch Asset Verification</div> }),
);

describe("WatchAssetContent", () => {
  afterEach(cleanup);

  const renderComponent = (
    mockedStoreValues = mockedStore({
      dAppRequestStore: { dAppRequestData: { params: [{ options: {} }] } },
      qrlStore: {
        activeAccount: {
          accountAddress: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000",
        },
      },
    }),
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <WatchAssetContent />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the watch asset content", () => {
    renderComponent();

    expect(screen.getByText("Mocked Chain Badge")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Here is a request to add a QRC-20 token to the wallet.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Mocked Watch Asset Info")).toBeInTheDocument();
    expect(
      screen.getByText("Mocked Watch Asset Verification"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Do you want to add this token?"),
    ).toBeInTheDocument();
    const noButton = screen.getByRole("button", { name: "No" });
    expect(noButton).toBeInTheDocument();
    expect(noButton).toBeEnabled();
    const yesButton = screen.getByRole("button", { name: "Yes" });
    expect(yesButton).toBeInTheDocument();
    expect(yesButton).toBeEnabled();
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

  describe("adding the token", () => {
    const ACCOUNT = `Q${"ab".repeat(64)}`;
    const TOKEN = `Q${"cd".repeat(64)}`;
    const approve = async (options: Record<string, unknown>) => {
      let callBack: ((hasApproved: boolean) => Promise<void>) | undefined;
      const addToResponseData = vi.fn();
      renderComponent(
        mockedStore({
          dAppRequestStore: {
            dAppRequestData: {
              requestId: "request-1",
              params: [{ type: "QRC20", options: options as never }],
            },
            setOnPermissionCallBack: (handler: typeof callBack) => {
              callBack = handler;
            },
            onPermission: async (hasApproved: boolean) => {
              await callBack?.(hasApproved);
            },
            addToResponseData,
          },
          qrlStore: { activeAccount: { accountAddress: ACCOUNT } },
        }),
      );
      await userEvent.click(screen.getByRole("button", { name: "Yes" }));
      return addToResponseData;
    };

    it("stores a token with 0 decimals as 0 decimals (CIPH-QRLWEXT-39)", async () => {
      const addToResponseData = await approve({
        address: TOKEN,
        symbol: "NFTLIKE",
        decimals: 0,
        image: "",
      });

      expect(StorageUtil.setTokenContractsList).toHaveBeenCalledWith(ACCOUNT, {
        address: TOKEN,
        symbol: "NFTLIKE",
        decimals: 0,
        image: "",
      });
      expect(addToResponseData).toHaveBeenCalledWith({ result: true });
    });

    it.each([
      ["decimals that are an object", { address: TOKEN, symbol: "T", decimals: {} }],
      ["decimals out of range", { address: TOKEN, symbol: "T", decimals: 99 }],
      ["an address that is no string", { address: [TOKEN], symbol: "T", decimals: 18 }],
      ["a symbol that is no string", { address: TOKEN, symbol: 5, decimals: 18 }],
    ])("stores nothing for a stored request with %s (CIPH-QRLWEXT-15)", async (_label, options) => {
      const addToResponseData = await approve(options);

      expect(StorageUtil.setTokenContractsList).not.toHaveBeenCalled();
      expect(addToResponseData).not.toHaveBeenCalled();
    });
  });
});

import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import PermissionRequiredContent from "./PermissionRequiredContent";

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
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/PermissionRequiredContent/DAppRequestWebsite/DAppRequestWebsite",
  () => ({ default: () => <div>Mocked DApp Request Website</div> }),
);

describe("PermissionRequiredContent", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <PermissionRequiredContent />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the permission required content component", () => {
    renderComponent();

    expect(screen.getByText("Mocked Chain Badge")).toBeInTheDocument();
    expect(screen.getByText("Your permission is required")).toBeInTheDocument();
    expect(
      screen.getByText(
        "A site has sent a request. Review the details and decide whether to allow it.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByText("Mocked DApp Request Website")).toBeInTheDocument();
    expect(
      screen.getByText("Do you trust this request and want to allow it?"),
    ).toBeInTheDocument();
    expect(screen.queryByText("Transaction in progress")).not.toBeInTheDocument();
    const noButton = screen.getByRole("button", { name: "No" });
    expect(noButton).toBeInTheDocument();
    expect(noButton).toBeEnabled();
    const yesButton = screen.getByRole("button", { name: "Yes" });
    expect(yesButton).toBeInTheDocument();
    expect(yesButton).toBeDisabled();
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

  it("should display the transaction running component while processing the request", async () => {
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          approvalProcessingStatus: { isProcessing: true },
        },
      }),
    );

    expect(screen.getByText("Transaction in progress")).toBeInTheDocument();
    expect(
      screen.getByText("Please wait. This may take a while."),
    ).toBeInTheDocument();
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

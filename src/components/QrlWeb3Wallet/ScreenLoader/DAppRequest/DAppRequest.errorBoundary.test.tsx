import { mockedStore } from "@/__mocks__/mockedStore";
import { TooltipProvider } from "@/components/UI/Tooltip";
import { StoreProvider } from "@/stores/store";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import DAppRequest from "./DAppRequest";

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Header/ChainBadge/ChainBadge",
  () => ({ default: () => <div>Mocked ChainBadge</div> }),
);
// An approval screen that cannot draw its request, as one did for a
// wallet_watchAsset request whose decimals were an object.
vi.mock("./DAppRequestContentSelection/DAppRequestContentSelection", () => ({
  default: () => {
    throw new TypeError("Cannot convert [object Object] to a BigInt");
  },
}));

describe("DAppRequest with a request that cannot be drawn (CIPH-QRLWEXT-15)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the origin and a reject button instead of a blank screen", async () => {
    const onPermission = vi.fn(async () => {});
    render(
      <StoreProvider
        value={mockedStore({
          dAppRequestStore: {
            onPermission,
            dAppRequestData: {
              method: "wallet_watchAsset",
              requestId: "request-1",
              requestData: {
                senderData: { url: "https://dapp.example/page" } as never,
              },
            },
          },
        })}
      >
        <MemoryRouter>
          <TooltipProvider>
            <DAppRequest />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

    expect(
      screen.getByText("This request cannot be displayed"),
    ).toBeInTheDocument();
    expect(screen.getByText("https://dapp.example")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Yes" })).not.toBeInTheDocument();

    await userEvent.click(
      screen.getByRole("button", { name: "Reject request" }),
    );

    expect(onPermission).toHaveBeenCalledTimes(1);
    expect(onPermission).toHaveBeenCalledWith(false);
  });
});

import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import browser from "webextension-polyfill";
import { MemoryRouter } from "react-router-dom";
import { TooltipProvider } from "@/components/UI/Tooltip";
import DAppRequest from "./DAppRequest";

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Header/ChainBadge/ChainBadge",
  () => ({ default: () => <div>Mocked ChainBadge</div> }),
);

describe("DAppRequest", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TooltipProvider>
            <DAppRequest />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the dapp request content component", async () => {
    renderComponent();

    expect(screen.getByText("Mocked ChainBadge")).toBeInTheDocument();
    expect(screen.getByText("Your permission is required")).toBeInTheDocument();
    expect(
      screen.getByText(
        "A site has sent a request. Review the details and decide whether to allow it.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Do you trust this request and want to allow it?"),
    ).toBeInTheDocument();
    const noButton = screen.getByRole("button", { name: "No" });
    const yesButton = screen.getByRole("button", { name: "Yes" });
    expect(noButton).toBeInTheDocument();
    expect(yesButton).toBeInTheDocument();
    expect(noButton).toBeEnabled();
    expect(yesButton).toBeDisabled();
  });

  it.each([
    ["wallet_addQRLChain", [{ chainId: "0x5", chainName: "Chain", rpcUrls: [] }]],
    ["wallet_switchQRLChain", [{ chainId: "0x5" }]],
    ["wallet_watchAsset", [{ type: "QRC20", options: {} }]],
    ["qrl_requestAccounts", []],
  ])(
    "should show who is asking above a %s request, with the iframe banner",
    (method, params) => {
      renderComponent(
        mockedStore({
          dAppRequestStore: {
            dAppRequestData: {
              method,
              params,
              requestId: "request-1",
              requestData: {
                senderData: {
                  url: "https://frame.example/widget",
                  mainFrameOrigin: "https://host.example",
                } as never,
              },
            },
          },
        }),
      );

      expect(screen.getByTestId("dapp-request-origin")).toBeInTheDocument();
      expect(screen.getByText("https://frame.example")).toBeInTheDocument();
      expect(screen.getByText("Embedded request:")).toBeInTheDocument();
      expect(screen.getByText("https://host.example")).toBeInTheDocument();
    },
  );

  it("should connect a port for the request on screen and name the request on it", () => {
    const { rerender } = renderComponent(
      mockedStore({
        dAppRequestStore: { dAppRequestData: { requestId: "request-1" } },
      }),
    );

    expect(browser.runtime.connect).toHaveBeenCalledTimes(1);
    const firstPort = vi.mocked(browser.runtime.connect).mock.results[0].value;
    expect(firstPort.postMessage).toHaveBeenCalledWith({
      requestId: "request-1",
    });

    // A new request gets a port of its own; the old one is closed.
    rerender(
      <StoreProvider
        value={mockedStore({
          dAppRequestStore: { dAppRequestData: { requestId: "request-2" } },
        })}
      >
        <MemoryRouter>
          <TooltipProvider>
            <DAppRequest />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

    expect(firstPort.disconnect).toHaveBeenCalledTimes(1);
    expect(browser.runtime.connect).toHaveBeenCalledTimes(2);
    const secondPort = vi.mocked(browser.runtime.connect).mock.results[1].value;
    expect(secondPort.postMessage).toHaveBeenCalledWith({
      requestId: "request-2",
    });
  });

  it("should connect no port when there is no request", () => {
    renderComponent(
      mockedStore({
        dAppRequestStore: { dAppRequestData: { requestId: undefined } },
      }),
    );

    expect(browser.runtime.connect).not.toHaveBeenCalled();
  });
});

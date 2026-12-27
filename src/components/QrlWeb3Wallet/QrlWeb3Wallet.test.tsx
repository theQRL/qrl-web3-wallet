import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import QrlWeb3Wallet from "./QrlWeb3Wallet";

vi.mock("@/utilities/storageUtil", async () => {
  const originalModule = await vi.importActual<
    typeof import("@/utilities/storageUtil")
  >("@/utilities/storageUtil");
  return {
    ...originalModule,
    getDAppRequestData: vi.fn(async () => ({
      method: "qrl_requestAccounts",
      requestData: {
        senderData: {
          tabId: 1,
          title: "Mocked Page Title",
          url: "http://localhost/",
          favIconUrl: "https://dapp.example/mocked-fav-icon.svg",
        },
      },
    })),
  };
});
// The update notice asks the releases API: no test reaches the network.
vi.mock("@/utilities/versionCheck", () => ({
  RELEASES_PAGE_URL: "https://releases.example/",
  checkForUpdate: vi.fn(async () => ({
    currentVersion: "1.0.0",
    latestVersion: "1.0.1",
    updateAvailable: true,
  })),
}));
vi.mock("@/components/QrlWeb3Wallet/RouteMonitor/RouteMonitor", () => ({
  default: () => <div>Mocked Route Monitor</div>,
}));
vi.mock("@/components/QrlWeb3Wallet/ScreenLoader/ScreenLoader", () => ({
  default: () => <div>Mocked Screen Loader</div>,
}));

describe("QrlWeb3Wallet", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <QrlWeb3Wallet />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the route monitor, the header component and the body component", async () => {
    renderComponent();

    await act(async () => {
      expect(screen.getByText("Mocked Route Monitor")).toBeInTheDocument();
      expect(screen.getByText("Mocked Screen Loader")).toBeInTheDocument();
    });
  });

  it("should show the update notice above the screen loader", async () => {
    renderComponent();

    const notice = await screen.findByTestId("update-notice");
    const screenLoader = screen.getByText("Mocked Screen Loader");
    expect(
      notice.compareDocumentPosition(screenLoader) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });
});

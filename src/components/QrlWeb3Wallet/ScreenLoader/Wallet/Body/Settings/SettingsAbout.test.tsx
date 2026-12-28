import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import SettingsAbout from "./SettingsAbout";

const installedVersion = vi.hoisted(() => vi.fn(() => "1.2.3"));
vi.mock("@/utilities/versionCheck", () => ({
  getInstalledVersion: installedVersion,
}));

describe("SettingsAbout", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <SettingsAbout />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the About heading", () => {
    renderComponent();

    expect(screen.getByText("About")).toBeInTheDocument();
  });

  it("should display wallet info", () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          qrlConnection: {
            isConnected: true,
            isLoading: false,
            blockchain: {
              chainId: "0x1",
              chainName: "QRL Testnet",
            },
          },
          qrlAccounts: {
            isLoading: false,
            accounts: [
              { accountAddress: "Q0000000000000000000000000000000000000000000000000000000020B714091cF2a62DADda2847803e3f1B9D2D377900000000000000000000000000000000", accountBalance: "0" },
              { accountAddress: "Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000", accountBalance: "0" },
            ],
          },
        },
      }),
    );

    expect(screen.getByText("Version")).toBeInTheDocument();
    expect(screen.getByText("QRL Testnet")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
    expect(screen.getByText("2")).toBeInTheDocument();
  });

  it("should show the version of the running build, from its manifest", () => {
    installedVersion.mockReturnValueOnce("1.2.3");
    renderComponent();

    expect(screen.getByText("1.2.3")).toBeInTheDocument();
    expect(screen.queryByText("0.1.1")).not.toBeInTheDocument();
  });

  it("should say the version is unavailable when the manifest cannot be read", () => {
    installedVersion.mockReturnValueOnce("");
    renderComponent();

    expect(screen.getByText("Unavailable")).toBeInTheDocument();
  });

  it("should display the GitHub Repository link", () => {
    renderComponent();

    expect(screen.getByText("GitHub Repository")).toBeInTheDocument();
  });
});

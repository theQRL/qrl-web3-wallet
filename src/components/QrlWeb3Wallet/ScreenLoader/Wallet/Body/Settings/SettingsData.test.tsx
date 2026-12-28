import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import SettingsData from "./SettingsData";

vi.mock("webextension-polyfill", () => ({
  __esModule: true,
  default: {
    storage: {
      local: {
        get: vi.fn(() => Promise.resolve({})),
        set: vi.fn(() => Promise.resolve()),
      },
      session: {
        get: vi.fn(() => Promise.resolve({})),
        set: vi.fn(() => Promise.resolve()),
      },
    },
  },
}));

describe("SettingsData", () => {
  afterEach(cleanup);

  const renderComponent = (store = mockedStore()) =>
    render(
      <StoreProvider value={store}>
        <MemoryRouter>
          <SettingsData />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the Data heading", () => {
    renderComponent();

    expect(screen.getByText("Data")).toBeInTheDocument();
  });

  it("should render the Export Backup button", () => {
    renderComponent();

    expect(
      screen.getByRole("button", { name: /Export Backup/i }),
    ).toBeInTheDocument();
  });

  it("only offers file export for software accounts", () => {
    renderComponent(
      mockedStore({ ledgerStore: { isLedgerAccount: () => true } }),
    );
    expect(
      screen.queryByText("Download encrypted wallet"),
    ).not.toBeInTheDocument();
    cleanup();
    renderComponent();
    expect(screen.getByText("Download encrypted wallet")).toBeInTheDocument();
  });

  it("should render the description text", () => {
    renderComponent();

    expect(screen.getByText(/Export encrypted keystores/)).toBeInTheDocument();
  });

  // CIPH-QRLWEXT-24: the export prompt's password is checked in the service
  // worker; this window neither holds the wallet password nor compares it.
  describe("the export prompt", () => {
    const ADDRESS =
      "Q0000000000000000000000000000000000000000000000000000000020b714091cf2a62dadda2847803e3f1b9d2d377900000000000000000000000000000000";
    const PASSPHRASE = "a file passphrase of 16+";

    const openAndSubmit = async (lockStore: Record<string, unknown>) => {
      renderComponent(
        mockedStore({
          qrlStore: { activeAccount: { accountAddress: ADDRESS } },
          lockStore: lockStore as any,
        }),
      );
      await userEvent.click(
        screen.getByRole("button", { name: "Download encrypted wallet" }),
      );
      const dialog = await screen.findByRole("dialog");
      const [walletPassword, passphrase, confirmation] = Array.from(
        dialog.querySelectorAll<HTMLInputElement>('input[type="password"]'),
      );
      await userEvent.type(walletPassword, "typed wallet password");
      await userEvent.type(passphrase, PASSPHRASE);
      await userEvent.type(confirmation, PASSPHRASE);
      await userEvent.click(screen.getByRole("button", { name: "Download" }));
    };

    it("has the service worker check the typed password, for the active account", async () => {
      const getAccountSeedWithPassword = vi.fn(async () => "");
      const getAccountSeed = vi.fn(async () => "0xseed");

      await openAndSubmit({ getAccountSeedWithPassword, getAccountSeed });

      expect(getAccountSeedWithPassword).toHaveBeenCalledWith(
        ADDRESS,
        "typed wallet password",
      );
      // No seed is fetched on the side, whatever the check answers.
      expect(getAccountSeed).not.toHaveBeenCalled();
    });

    it("reports a wrong password and downloads nothing", async () => {
      await openAndSubmit({ getAccountSeedWithPassword: async () => "" });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The current password is incorrect",
      );
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("reports a check that could not be made as an expired session", async () => {
      await openAndSubmit({
        getAccountSeedWithPassword: async () => {
          throw new Error("QRL Web3 Wallet is locked");
        },
      });

      expect(await screen.findByRole("alert")).toHaveTextContent(
        /Your unlocked session expired/,
      );
    });
  });
});

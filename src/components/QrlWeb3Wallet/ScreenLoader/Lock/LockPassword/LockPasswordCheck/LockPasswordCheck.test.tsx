import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import LockPasswordCheck from "./LockPasswordCheck";

describe("LockPasswordCheck", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <LockPasswordCheck />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the lock password check component", () => {
    renderComponent();

    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Unlock Wallet",
    );
    expect(
      screen.getByText("Unlock the wallet with your password"),
    ).toBeInTheDocument();
    expect(screen.getByLabelText("password")).toBeInTheDocument();
    expect(screen.getByText("Enter the wallet password")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Unlock" })).toBeInTheDocument();
  });

  it("should display the field error if password validation fails", async () => {
    renderComponent(
      mockedStore({
        lockStore: {
          unlock: async (_password: string) => {
            return false;
          },
        },
      }),
    );

    const passwordField = screen.getByLabelText("password");
    await userEvent.type(passwordField, "pass");
    expect(passwordField).toHaveValue("pass");
    const unlockButton = screen.getByRole("button", { name: "Unlock" });
    await userEvent.click(unlockButton);
    await waitFor(() => {
      expect(
        screen.getByText("The password you entered is incorrect"),
      ).toBeInTheDocument();
    });
    await userEvent.type(passwordField, "{backspace}".repeat("pass".length));
    expect(passwordField).toHaveValue("");
    await waitFor(() => {
      expect(screen.getByText("Enter your password")).toBeInTheDocument();
    });
  });

  it("should not display the field error if password validation succeeds", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          activeAccount: {
            accountAddress: "Q000000000000000000000000000000000000000000000000000000002090E9F38771876FB6Fc51a6b464121d3cC093A100000000000000000000000000000000",
          },
        },
      }),
    );

    const passwordField = screen.getByLabelText("password");
    await userEvent.type(passwordField, "test123456");
    await waitFor(() => {
      expect(
        screen.queryByText("Password must be at least 12 characters"),
      ).not.toBeInTheDocument();
    });
  });

  it("should render the unlock button disabled if the password field is empty", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          activeAccount: {
            accountAddress: "Q000000000000000000000000000000000000000000000000000000002090E9F38771876FB6Fc51a6b464121d3cC093A100000000000000000000000000000000",
          },
        },
      }),
    );

    const unlockButton = screen.getByRole("button", { name: "Unlock" });
    expect(unlockButton).toBeDisabled();
  });

  it("should render the unlock button enabled if the password field is filled", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          activeAccount: {
            accountAddress: "Q000000000000000000000000000000000000000000000000000000002090E9F38771876FB6Fc51a6b464121d3cC093A100000000000000000000000000000000",
          },
        },
      }),
    );

    const unlockButton = screen.getByRole("button", { name: "Unlock" });
    const passwordField = screen.getByLabelText("password");
    await userEvent.type(passwordField, "test123456");
    await waitFor(() => {
      expect(unlockButton).toBeEnabled();
    });
  });
  describe("the account list after unlocking (CIPH-QRLWEXT-32)", () => {
    const unlockWith = async (
      qrlStore: Record<string, unknown>,
      unlocked = true,
    ) => {
      const fetchAccounts = vi.fn(async () => {});
      const validateActiveAccount = vi.fn(async () => {});
      renderComponent(
        mockedStore({
          lockStore: { unlock: async () => unlocked },
          qrlStore: {
            fetchAccounts,
            validateActiveAccount,
            ...qrlStore,
          } as never,
        }),
      );
      await userEvent.type(screen.getByLabelText("password"), "test123456");
      await userEvent.click(screen.getByRole("button", { name: "Unlock" }));
      return { fetchAccounts, validateActiveAccount };
    };

    it("reads the account list again when this window holds none", async () => {
      const { fetchAccounts, validateActiveAccount } = await unlockWith({
        qrlAccounts: { isLoading: false, accounts: [] },
      });

      await waitFor(() => {
        expect(validateActiveAccount).toHaveBeenCalledTimes(1);
      });
      expect(fetchAccounts).toHaveBeenCalledTimes(1);
    });

    it("leaves a list this window already holds alone", async () => {
      const { fetchAccounts } = await unlockWith({
        qrlAccounts: {
          isLoading: false,
          accounts: [
            { accountAddress: `Q${"ab".repeat(64)}`, accountBalance: "1 QRL" },
          ],
        },
      });

      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Unlock" })).toBeEnabled();
      });
      expect(fetchAccounts).not.toHaveBeenCalled();
    });

    it("does not read the list after a wrong password", async () => {
      const { fetchAccounts } = await unlockWith(
        { qrlAccounts: { isLoading: false, accounts: [] } },
        false,
      );

      await waitFor(() => {
        expect(screen.getByText("The password you entered is incorrect")).toBeInTheDocument();
      });
      expect(fetchAccounts).not.toHaveBeenCalled();
    });
  });
});

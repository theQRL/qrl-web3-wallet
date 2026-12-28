import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { Web3BaseWalletAccount } from "@theqrl/web3";
import userEvent from "@testing-library/user-event";
import AddOrImportAccount from "./AddOrImportAccount";
import { ONBOARDING_STEPS } from "../Onboarding";

vi.mock("@theqrl/web3", () => ({
  default: vi.fn(function () {
    return {
      qrl: {
        accounts: {
          create: vi.fn().mockReturnValue({
            address: "MockedNewAddress",
            seed: "MockedNewSeed",
          }),
          seedToAccount: vi.fn().mockReturnValue({
            address: "MockedAddress",
            seed: "MockedSeed",
          }),
        },
      },
    };
  }),
  Web3BaseWalletAccount: class {},
}));
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Lock/LockPassword/Onboarding/AddOrImportAccount/AccountAddressDisplay/AccountAddressDisplay",
  () => ({ default: () => <div>Mocked Account Address Display</div> }),
);

describe("AddOrImportAccount", () => {
  afterEach(cleanup);

  const renderComponent = (
    mockedStoreValues = mockedStore(),
    mockedProps: ComponentProps<typeof AddOrImportAccount> = {
      selectStep: () => {},
      addAnAccountToWallet: async (_account: Web3BaseWalletAccount) => {},
    },
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <AddOrImportAccount {...mockedProps} />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the add or import account component", () => {
    renderComponent(
      mockedStore({ qrlStore: { activeAccount: { accountAddress: "" } } }),
    );

    expect(
      screen.getByRole("heading", { level: 3, name: "Add or import an account" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "Create an account or import one with recovery words or a wallet file.",
      ),
    ).toBeInTheDocument();
    const addAccountButton = screen.getByRole("button", {
      name: "Create a new account",
    });
    expect(addAccountButton).toBeInTheDocument();
    expect(addAccountButton).toBeEnabled();
    const importAccountButton = screen.getByRole("button", {
      name: "Import an existing account",
    });
    expect(importAccountButton).toBeInTheDocument();
    expect(importAccountButton).toBeEnabled();
    expect(
      screen.queryByRole("button", { name: "Continue" }),
    ).not.toBeInTheDocument();
  });

  it("should add a new account on clicking the create a new account button", async () => {
    const mockedSelectStep = vi.fn();
    const mockedAddAnAccountToWallet = vi.fn(async () => {});
    renderComponent(
      mockedStore({
        qrlStore: {
          activeAccount: {
            accountAddress: "",
          },
        },
      }),
      {
        selectStep: mockedSelectStep,
        addAnAccountToWallet: mockedAddAnAccountToWallet,
      },
    );

    const addAccountButton = screen.getByRole("button", {
      name: "Create a new account",
    });
    expect(addAccountButton).toBeInTheDocument();
    expect(addAccountButton).toBeEnabled();
    const continueButton = screen.queryByRole("button", { name: "Continue" });
    expect(continueButton).not.toBeInTheDocument();
    await userEvent.click(addAccountButton);
    expect(mockedAddAnAccountToWallet).toHaveBeenCalledTimes(1);
    expect(mockedAddAnAccountToWallet).toHaveBeenCalledWith({
      address: "MockedNewAddress",
      seed: "MockedNewSeed",
    });
  });

  it("should import the account on clicking the import account button", async () => {
    const user = userEvent.setup();
    const mockedSelectStep = vi.fn();
    const mockedAddAnAccountToWallet = vi.fn(async () => {});
    renderComponent(
      mockedStore({ qrlStore: { activeAccount: { accountAddress: "" } } }),
      {
        selectStep: mockedSelectStep,
        addAnAccountToWallet: mockedAddAnAccountToWallet,
      },
    );

    const importAccountButton = screen.getByRole("button", {
      name: "Import an existing account",
    });
    expect(importAccountButton).toBeInTheDocument();
    expect(importAccountButton).toBeEnabled();
    const continueButton = screen.queryByRole("button", { name: "Continue" });
    expect(continueButton).not.toBeInTheDocument();
    await userEvent.click(importAccountButton);
    expect(
      screen.getByRole("heading", { level: 2, name: "Import account" }),
    ).toBeInTheDocument();
    const mnemonicPhrasesField = screen.getByRole("textbox", {
      name: "mnemonicPhrases",
    });
    expect(mnemonicPhrasesField).toBeInTheDocument();
    expect(mnemonicPhrasesField).toBeEnabled();
    const cancelButton = screen.getByRole("button", { name: "Cancel" });
    expect(cancelButton).toBeInTheDocument();
    expect(cancelButton).toBeEnabled();
    const importButton = screen.getByRole("button", { name: "Import" });
    expect(importButton).toBeInTheDocument();
    expect(importButton).toBeDisabled();
    await user.click(mnemonicPhrasesField);
    await user.paste(
      "harsh altar congo heater chilly spade buy pore money swiss trendy stable decade bosom ironic maxim slab grill chosen text pouch recent eric text injury cheese trek tsar fish rogue tempo differ",
    );
    // CIPH-QRLWEXT-33: the field is kept away from spell checking,
    // autocorrection and autofill.
    expect(mnemonicPhrasesField).toHaveAttribute("spellcheck", "false");
    expect(mnemonicPhrasesField).toHaveAttribute("autocorrect", "off");
    expect(mnemonicPhrasesField).toHaveAttribute("autocapitalize", "off");
    expect(mnemonicPhrasesField).toHaveAttribute("autocomplete", "off");
    await waitFor(() => expect(importButton).toBeEnabled());
    await user.click(importButton);
    // The address the phrases give is shown first, and nothing is stored.
    const confirmButton = await screen.findByRole("button", {
      name: "Import this account",
    });
    expect(screen.getByRole("dialog")).toHaveTextContent("MockedAddress");
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "These recovery words give the account below.",
    );
    expect(mockedAddAnAccountToWallet).not.toHaveBeenCalled();
    await user.click(confirmButton);
    expect(mockedAddAnAccountToWallet).toHaveBeenCalledTimes(1);
    expect(mockedAddAnAccountToWallet).toHaveBeenCalledWith({
      address: "MockedAddress",
      seed: "MockedSeed",
    });
  });

  it("should name the hex seed, not recovery words, when a hex seed was pasted", async () => {
    const user = userEvent.setup();
    renderComponent(
      mockedStore({ qrlStore: { activeAccount: { accountAddress: "" } } }),
      { selectStep: vi.fn(), addAnAccountToWallet: vi.fn(async () => {}) },
    );
    await user.click(
      screen.getByRole("button", { name: "Import an existing account" }),
    );
    await user.click(screen.getByRole("textbox", { name: "mnemonicPhrases" }));
    await user.paste("0x010000" + "cc".repeat(48));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import" })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    await screen.findByRole("button", { name: "Import this account" });
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveTextContent("This hex seed gives the account below.");
    expect(dialog).not.toHaveTextContent("recovery words");
  });

  it("should go back to the mnemonic phrases without importing when the address is not the expected one", async () => {
    const user = userEvent.setup();
    const mockedAddAnAccountToWallet = vi.fn(async () => {});
    renderComponent(
      mockedStore({ qrlStore: { activeAccount: { accountAddress: "" } } }),
      {
        selectStep: vi.fn(),
        addAnAccountToWallet: mockedAddAnAccountToWallet,
      },
    );
    await user.click(
      screen.getByRole("button", { name: "Import an existing account" }),
    );
    await user.click(screen.getByRole("textbox", { name: "mnemonicPhrases" }));
    await user.paste(
      "harsh altar congo heater chilly spade buy pore money swiss trendy stable decade bosom ironic maxim slab grill chosen text pouch recent eric text injury cheese trek tsar fish rogue tempo differ",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import" })).toBeEnabled(),
    );
    await user.click(screen.getByRole("button", { name: "Import" }));

    await user.click(await screen.findByRole("button", { name: "Go back" }));

    expect(
      screen.getByRole<HTMLInputElement>("textbox", { name: "mnemonicPhrases" })
        .value,
    ).toContain("harsh altar congo");
    expect(
      screen.queryByRole("button", { name: "Import this account" }),
    ).not.toBeInTheDocument();
    expect(mockedAddAnAccountToWallet).not.toHaveBeenCalled();
  });

  it("should display the account address if account is available", async () => {
    const mockedSelectStep = vi.fn();
    const mockedAddAnAccountToWallet = vi.fn(async () => {});
    renderComponent(
      mockedStore({
        qrlStore: {
          activeAccount: {
            accountAddress: "Q00000000000000000000000000000000000000000000000000000000208318ecd68f26726CE7C54b29CaBA94584969B600000000000000000000000000000000",
          },
        },
      }),
      {
        selectStep: mockedSelectStep,
        addAnAccountToWallet: mockedAddAnAccountToWallet,
      },
    );

    expect(
      screen.getByText("Mocked Account Address Display"),
    ).toBeInTheDocument();
    const continueButton = screen.getByRole("button", { name: "Continue" });
    expect(continueButton).toBeInTheDocument();
    expect(continueButton).toBeEnabled();
    await userEvent.click(continueButton);
    expect(mockedSelectStep).toHaveBeenCalledTimes(1);
    expect(mockedSelectStep).toHaveBeenCalledWith(ONBOARDING_STEPS.COMPLETED);
  });
});

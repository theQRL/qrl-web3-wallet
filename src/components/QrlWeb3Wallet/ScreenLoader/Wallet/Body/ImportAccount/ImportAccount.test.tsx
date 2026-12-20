import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Transaction } from "@theqrl/web3";
import { MemoryRouter } from "react-router-dom";
import ImportAccount from "./ImportAccount";
import { getMnemonicFromHexSeed } from "@/functions/getMnemonicFromHexSeed";
import { seedToAccount } from "@theqrl/web3-qrl-accounts";

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/ImportAccount/AccountImportSuccess/AccountImportSuccess",
  () => ({ default: ({ account }: { account: { address: string } }) => (
    <div data-address={account.address}>Mocked Account Import Success</div>
  ) }),
);

describe("ImportAccount", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <ImportAccount />
        </MemoryRouter>
      </StoreProvider>,
    );

  const pasteMnemonic = async () => {
    const user = userEvent.setup();
    await user.click(screen.getByRole("textbox", { name: "mnemonicPhrases" }));
    await user.paste(
      "knight paddy india glow play chew lame mature sock ill deadly olive blink marble breach hey mile mature tacit mean polo crawl khaya stud number speed viking windy jump subtle mildew sewage",
    );
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Import account" })).toBeEnabled(),
    );
  };

  it("should render the import account component with field and button", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
        "Import an existing account",
      );
      expect(
        screen.getByRole("textbox", { name: "mnemonicPhrases" }),
      ).toBeInTheDocument();
      expect(screen.getByRole("paragraph")).toHaveTextContent(
        "Paste the mnemonic phrases",
      );
      expect(
        screen.getByPlaceholderText("Mnemonic Phrases"),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: "Import account" }),
      ).toBeInTheDocument();
    });
  });

  it("should render the import account button disabled initially and should be enabled when the input is entered", async () => {
    renderComponent();

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Import account" }),
      ).toBeDisabled();
    });
    await pasteMnemonic();
    expect(
      screen.getByRole("button", { name: "Import account" }),
    ).toBeEnabled();
  });

  it("should call the submit callback on clicking the import account button", async () => {
    renderComponent();

    const handleOnSubmitMock = vi.fn();
    await pasteMnemonic();
    screen.getByRole("form", { name: "importAccount" }).onsubmit =
      handleOnSubmitMock;
    const button = screen.getByRole("button", { name: "Import account" });
    await userEvent.click(button);
    await waitFor(async () => {
      expect(handleOnSubmitMock).toHaveBeenCalledTimes(1);
    });
  });

  it("should show an error and not add the account when the password is unavailable", async () => {
    renderComponent(
      mockedStore({
        lockStore: {
          getWalletPassword: async () => {
            throw new Error("QRL Web3 Wallet password is unavailable");
          },
        },
        qrlStore: {
          setActiveAccount: async () => {
            throw new Error("setActiveAccount must not run before the password check");
          },
          qrlInstance: {
            accounts: {
              seedToAccount: (_seed: string | Uint8Array) => {
                return {
                  address: "Q2090E9F38771876FB6Fc51a6b464121d3cC093A1",
                  seed: "",
                  sign: (_data: string | Record<string, unknown>) => {
                    return { messageHash: "", signature: "" };
                  },
                  signTransaction: async (_tx: Transaction) => {
                    return {
                      messageHash: "",
                      rawTransaction: "",
                      signature: "",
                      transactionHash: "",
                    };
                  },
                  encrypt: async () => {
                    throw new Error("Not implemented");
                  },
                };
              },
            },
          },
        },
      }),
    );

    await userEvent.type(
      screen.getByRole("textbox", { name: "mnemonicPhrases" }),
      "knight paddy india glow play chew lame mature sock ill deadly olive blink marble breach hey mile mature tacit mean polo crawl khaya stud number speed viking windy jump subtle mildew sewage",
    );
    const button = screen.getByRole("button", { name: "Import account" });
    await userEvent.click(button);

    expect(
      await screen.findByText(
        "Your unlocked session expired. Nothing was saved. Unlock the wallet again and retry.",
      ),
    ).toBeInTheDocument();
    expect(
      screen.queryByText("Mocked Account Import Success"),
    ).not.toBeInTheDocument();
  });

  it("should say the account could not be saved, not that the session expired, when storing it fails", async () => {
    const setActiveAccount = vi.fn(async () => {});
    renderComponent(
      mockedStore({
        lockStore: {
          getWalletPassword: async () => "password",
          encryptAccount: async () => {
            throw new Error("storage write failed");
          },
        },
        qrlStore: {
          setActiveAccount,
          qrlInstance: {
            accounts: {
              seedToAccount: () => ({
                address: "Q2090E9F38771876FB6Fc51a6b464121d3cC093A1",
                seed: "",
                sign: () => ({ messageHash: "", signature: "" }),
                signTransaction: async () => ({
                  messageHash: "",
                  rawTransaction: "",
                  signature: "",
                  transactionHash: "",
                }),
                encrypt: async () => {
                  throw new Error("Not implemented");
                },
              }),
            },
          },
        },
      }),
    );

    await userEvent.type(
      screen.getByRole("textbox", { name: "mnemonicPhrases" }),
      "knight paddy india glow play chew lame mature sock ill deadly olive blink marble breach hey mile mature tacit mean polo crawl khaya stud number speed viking windy jump subtle mildew sewage",
    );
    await userEvent.click(screen.getByRole("button", { name: "Import account" }));

    expect(
      await screen.findByText("The account could not be saved. Please try again."),
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/Your unlocked session expired/),
    ).not.toBeInTheDocument();
    expect(setActiveAccount).not.toHaveBeenCalled();
  });

  it("should display the account import success component on successful submit", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          qrlInstance: {
            accounts: {
              seedToAccount: (_seed: string | Uint8Array) => {
                return {
                  address: "Q000000000000000000000000000000000000000000000000000000002090E9F38771876FB6Fc51a6b464121d3cC093A100000000000000000000000000000000",
                  seed: "",
                  sign: (_data: string | Record<string, unknown>) => {
                    return { messageHash: "", signature: "" };
                  },
                  signTransaction: async (_tx: Transaction) => {
                    return {
                      messageHash: "",
                      rawTransaction: "",
                      signature: "",
                      transactionHash: "",
                    };
                  },
                  encrypt: async () => {
                    throw new Error("Not implemented");
                  },
                };
              },
            },
          },
        },
      }),
    );

    const handleOnSubmitMock = vi.fn();
    await pasteMnemonic();
    screen.getByRole("form", { name: "importAccount" }).onsubmit =
      handleOnSubmitMock;
    const button = screen.getByRole("button", { name: "Import account" });
    await userEvent.click(button);
    await waitFor(() => {
      expect(handleOnSubmitMock).toHaveBeenCalledTimes(1);
      expect(
        screen.getByText("Mocked Account Import Success"),
      ).toBeInTheDocument();
    });
  });

  const seed = "0x010000" + "bb".repeat(48);
  const address = seedToAccount(seed).address;
  async function importFile() {
    const text = JSON.stringify({
      "Public Information": { Address: address },
      "Private Information": {
        "Hex Seed": seed,
        "Mnemonic Phrases": getMnemonicFromHexSeed(seed),
      },
    });
    const file = new File([text], "wallet.json");
    Object.defineProperty(file, "text", { value: async () => text });
    await userEvent.click(
      screen.getByRole("button", { name: "Import wallet file" }),
    );
    await userEvent.upload(
      screen.getByLabelText("Import wallet file", { selector: "input" }),
      file,
    );
    await userEvent.click(screen.getByRole("button", { name: "Import" }));
  }

  it.each([
    ["password", /session expired/i],
    ["encryption", /could not be saved/i],
    ["activation", /could not be made the active account/i],
  ] as const)(
    "keeps the file dialog open after %s failure and allows retry",
    async (stage, message) => {
      const fail = vi
        .fn()
        .mockRejectedValueOnce(Error("private storage details"));
      renderComponent(
        mockedStore({
          lockStore: {
            getWalletPassword: async () => {
              if (stage === "password") await fail();
              return "password";
            },
            encryptAccount: async () => {
              if (stage === "encryption") await fail();
            },
          },
          qrlStore: {
            setActiveAccount: async () => {
              if (stage === "activation") await fail();
            },
          },
        }),
      );
      await importFile();
      expect(await screen.findByRole("dialog")).toHaveTextContent(message);
      await userEvent.click(screen.getByRole("button", { name: "Import" }));
      expect(
        await screen.findByText("Mocked Account Import Success"),
      ).toHaveAttribute("data-address", address);
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    },
  );

  it("shows the completed mnemonic account even if a later file import fails", async () => {
    const first = seedToAccount("0x010000" + "aa".repeat(48));
    let finish!: () => void;
    const activation = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const activate = vi.fn(async (value?: string) => {
      if (value === first.address) return activation;
      throw Error("activation failed");
    });
    renderComponent(
      mockedStore({
        qrlStore: {
          qrlInstance: { accounts: { seedToAccount: () => first } },
          setActiveAccount: activate,
        },
      }),
    );
    await pasteMnemonic();
    await userEvent.click(
      screen.getByRole("button", { name: "Import account" }),
    );
    await waitFor(() => {
      expect(activate).toHaveBeenCalledWith(first.address);
    });
    await importFile();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /account was saved/i,
    );
    finish();
    expect(
      await screen.findByText("Mocked Account Import Success"),
    ).toHaveAttribute("data-address", first.address);
  });
});

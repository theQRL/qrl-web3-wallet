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
import { WalletSessionExpiredError } from "@/stores/lockStore";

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

  // The address the mnemonic phrases give is shown first; the account is
  // stored on this second click (CIPH-QRLWEXT-33).
  const confirmDerivedAccount = async () => {
    await userEvent.click(
      await screen.findByRole("button", { name: "Import this account" }),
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
        "Paste the recovery words or hex seed",
      );
      expect(
        screen.getByPlaceholderText("Recovery words or hex seed"),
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
          // The service worker holds no wallet password any more (it
          // restarted), or the wallet was locked: nothing can be stored.
          encryptAccount: async () => {
            throw new WalletSessionExpiredError();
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
    await confirmDerivedAccount();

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
    await confirmDerivedAccount();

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
    });
    await confirmDerivedAccount();
    expect(
      await screen.findByText("Mocked Account Import Success"),
    ).toBeInTheDocument();
  });

  // CIPH-QRLWEXT-33
  describe("the mnemonic field and the confirmation of the derived address", () => {
    const derived = seedToAccount("0x010000" + "cc".repeat(48));
    const renderWithStores = (
      encryptAccount = vi.fn(async () => {}),
      setActiveAccount = vi.fn(async () => {}),
    ) => {
      renderComponent(
        mockedStore({
          lockStore: { encryptAccount },
          qrlStore: {
            qrlInstance: { accounts: { seedToAccount: () => derived } },
            setActiveAccount,
          },
        }),
      );
      return { encryptAccount, setActiveAccount };
    };
    // The element that shows the derived address. The address is rendered
    // in groups, so it is matched by its text with the spacing removed.
    const ungrouped = (text: string | null) =>
      (text ?? "").replace(/\s+/g, "").toLowerCase();
    const shownAddress = () =>
      screen.getByText(
        (_content, element) =>
          element !== null &&
          ungrouped(element.textContent) === derived.address.toLowerCase() &&
          Array.from(element.children).every(
            (child) =>
              ungrouped(child.textContent) !== derived.address.toLowerCase(),
          ),
      );

    it.each(["0x", ""])("converts a pasted %s hex seed and confirms the same account", async (prefix) => {
      const encryptAccount = vi.fn();
      renderComponent(mockedStore({
        lockStore: { encryptAccount },
        qrlStore: { qrlInstance: { accounts: { seedToAccount } } },
      }));
      const user = userEvent.setup();
      const field = screen.getByRole("textbox", { name: "mnemonicPhrases" });
      await user.click(field);
      await user.paste(`  ${prefix}${derived.seed.slice(2)}  `);
      expect(field).toHaveValue(getMnemonicFromHexSeed(derived.seed));
      await user.click(screen.getByRole("button", { name: "Import account" }));
      expect(shownAddress()).toBeVisible();
      expect(encryptAccount).not.toHaveBeenCalled();
    });

    it("keeps the mnemonic phrases away from spell checking, autocorrection and autofill", () => {
      renderComponent();

      const field = screen.getByRole("textbox", { name: "mnemonicPhrases" });
      expect(field).toHaveAttribute("spellcheck", "false");
      expect(field).toHaveAttribute("autocorrect", "off");
      expect(field).toHaveAttribute("autocapitalize", "off");
      expect(field).toHaveAttribute("autocomplete", "off");
    });

    it("shows the address the phrases give, and stores nothing, until it is confirmed", async () => {
      const { encryptAccount, setActiveAccount } = renderWithStores();
      await pasteMnemonic();

      await userEvent.click(
        screen.getByRole("button", { name: "Import account" }),
      );

      expect(
        await screen.findByText("Check the account address"),
      ).toBeInTheDocument();
      expect(shownAddress()).toBeVisible();
      expect(encryptAccount).not.toHaveBeenCalled();
      expect(setActiveAccount).not.toHaveBeenCalled();
      expect(
        screen.queryByText("Mocked Account Import Success"),
      ).not.toBeInTheDocument();

      await confirmDerivedAccount();

      expect(
        await screen.findByText("Mocked Account Import Success"),
      ).toHaveAttribute("data-address", derived.address);
      expect(encryptAccount).toHaveBeenCalledTimes(1);
      expect(encryptAccount).toHaveBeenCalledWith(derived);
      expect(setActiveAccount).toHaveBeenCalledWith(derived.address);
    });

    it("names recovery words in the confirmation when words were pasted", async () => {
      renderWithStores();
      await pasteMnemonic();
      await userEvent.click(
        screen.getByRole("button", { name: "Import account" }),
      );

      expect(
        await screen.findByText(/^These recovery words give the account below/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/hex seed/)).not.toBeInTheDocument();
    });

    it("names the hex seed in the confirmation when a hex seed was pasted", async () => {
      renderWithStores();
      const user = userEvent.setup();
      await user.click(screen.getByRole("textbox", { name: "mnemonicPhrases" }));
      await user.paste("0x010000" + "cc".repeat(48));
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Import account" }),
        ).toBeEnabled(),
      );
      await user.click(screen.getByRole("button", { name: "Import account" }));

      expect(
        await screen.findByText(/^This hex seed gives the account below/),
      ).toBeInTheDocument();
      expect(screen.queryByText(/recovery words/)).not.toBeInTheDocument();
      expect(shownAddress()).toBeVisible();
    });

    it("goes back to the phrases without storing anything", async () => {
      const { encryptAccount, setActiveAccount } = renderWithStores();
      await pasteMnemonic();
      await userEvent.click(
        screen.getByRole("button", { name: "Import account" }),
      );

      await userEvent.click(
        await screen.findByRole("button", { name: "Go back" }),
      );

      // The phrases are still there to be corrected.
      expect(
        screen.getByRole<HTMLInputElement>("textbox", { name: "mnemonicPhrases" })
          .value,
      ).toContain("knight paddy india");
      expect(screen.queryByText("Check the account address")).not.toBeInTheDocument();
      expect(encryptAccount).not.toHaveBeenCalled();
      expect(setActiveAccount).not.toHaveBeenCalled();
    });

    it("stores the account once when the confirmation is clicked twice", async () => {
      let finish: () => void = () => undefined;
      const encryptAccount = vi.fn(
        () =>
          new Promise<void>((resolve) => {
            finish = resolve;
          }),
      );
      renderWithStores(encryptAccount);
      await pasteMnemonic();
      await userEvent.click(
        screen.getByRole("button", { name: "Import account" }),
      );
      const confirm = await screen.findByRole("button", {
        name: "Import this account",
      });

      await userEvent.click(confirm);
      // While it is stored, neither button can be used.
      await waitFor(() => {
        expect(screen.getByRole("button", { name: "Go back" })).toBeDisabled();
      });
      for (const button of screen.getAllByRole("button")) {
        expect(button).toBeDisabled();
        await userEvent.click(button);
      }
      expect(encryptAccount).toHaveBeenCalledTimes(1);

      finish();
      expect(
        await screen.findByText("Mocked Account Import Success"),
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
            encryptAccount: async () => {
              if (stage === "password") {
                // What the service worker's refusal arrives as.
                await Promise.resolve(fail()).catch(() => {
                  throw new WalletSessionExpiredError();
                });
              }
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

  it("offers no wallet-file import while a mnemonic account is being stored", async () => {
    const first = seedToAccount("0x010000" + "aa".repeat(48));
    let finish!: () => void;
    const activation = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const activate = vi.fn(async () => activation);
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
    await confirmDerivedAccount();
    await waitFor(() => {
      expect(activate).toHaveBeenCalledWith(first.address);
    });
    // One import at a time: a second one cannot overtake the first.
    expect(
      screen.queryByRole("button", { name: "Import wallet file" }),
    ).not.toBeInTheDocument();
    finish();
    expect(
      await screen.findByText("Mocked Account Import Success"),
    ).toHaveAttribute("data-address", first.address);
  });
});

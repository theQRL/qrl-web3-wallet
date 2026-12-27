import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import CreateAccount from "./CreateAccount";
import { WalletSessionExpiredError } from "@/stores/lockStore";

const { mockedUseState } = vi.hoisted(() => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { useState } = require("react") as typeof import("react");
  return { mockedUseState: useState };
});
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/CreateAccount/MnemonicDisplay/MnemonicDisplay",
  () => {
    return {
      default: ({ onMnemonicNoted }: { onMnemonicNoted: () => void }) => {
        const [showConfirm, setShowConfirm] = mockedUseState(false);
        if (showConfirm) {
          return (
            <div>
              <h2>Important!</h2>
              <p>
                It is highly recommended that you continue after downloading the
                recovery mnemonic phrases. If you already have, please continue.
              </p>
              <button onClick={onMnemonicNoted}>Continue</button>
            </div>
          );
        }
        return (
          <div>
            <h3>Keep this safe</h3>
            <p>
              {"Don't"} lose these mnemonic phrases. Download them right now. You
              may need them someday to import or recover your new account Q20504
              ... C80A1
            </p>
            <button onClick={() => {}}>Download</button>
            <button onClick={() => setShowConfirm(true)}>Continue</button>
          </div>
        );
      },
    };
  },
);

describe("CreateAccount", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <CreateAccount />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the account creation form for creating account if the account is not yet created", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
        "Create a new account",
      );
      expect(screen.getByRole("paragraph")).toHaveTextContent(
        "You can add a new account to this wallet. After creating the account, ensure you keep the account recovery phrases safe.",
      );
      expect(
        screen.getByRole("button", { name: "Create account" }),
      ).toBeInTheDocument();
    });
  });

  it("should show an error and not reveal the mnemonic when the password is unavailable", async () => {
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
              create: () => ({
                address: "Q205046e6A6E159eD6ACedE46A36CAD6D449C80A1",
                seed: "",
                sign: () => ({ messageHash: "", signature: "", message: "" }),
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

    await act(async () => {
      await userEvent.click(
        screen.getByRole("button", { name: "Create account" }),
      );
    });

    expect(
      await screen.findByText(
        "Your unlocked session expired. Nothing was saved. Unlock the wallet again and retry.",
      ),
    ).toBeInTheDocument();
    // The seed must not be persisted or revealed on the failure path.
    expect(screen.queryByText("Keep this safe")).not.toBeInTheDocument();
  });

  it("should store one account at a time, and allow a retry after a failure", async () => {
    const created: string[] = [];
    const encrypted: string[] = [];
    let finishEncrypt!: () => void;
    let failEncrypt!: () => void;
    const account = (address: string) => ({
      address,
      seed: "",
      sign: () => ({ messageHash: "", signature: "", message: "" }),
      signTransaction: async () => ({
        messageHash: "",
        rawTransaction: "",
        signature: "",
        transactionHash: "",
      }),
      encrypt: async () => {
        throw new Error("Not implemented");
      },
    });
    renderComponent(
      mockedStore({
        lockStore: {
          encryptAccount: (acc: { address: string }) => {
            encrypted.push(acc.address);
            return new Promise<void>((resolve, reject) => {
              finishEncrypt = resolve;
              failEncrypt = () => reject(new Error("write failed"));
            });
          },
        },
        qrlStore: {
          qrlInstance: {
            accounts: {
              create: () => {
                const address = `Q${String(created.length)}`;
                created.push(address);
                return account(address);
              },
            },
          },
        },
      }),
    );
    const createButton = screen.getByRole("button", { name: "Create account" });

    await userEvent.click(createButton);
    await waitFor(() => expect(encrypted).toEqual(["Q0"]));
    // While the first account is stored, no second one can start.
    expect(createButton).toBeDisabled();
    await userEvent.click(createButton);
    expect(encrypted).toEqual(["Q0"]);

    // A failed write releases the guard, so the user can try again.
    await act(async () => {
      failEncrypt();
    });
    await waitFor(() => expect(createButton).toBeEnabled());
    await userEvent.click(createButton);
    await waitFor(() => expect(encrypted).toHaveLength(2));
    await act(async () => {
      finishEncrypt();
    });
  });

  it("should retry activating the stored account, not create another, after activation fails", async () => {
    const activated: string[] = [];
    const encrypted: string[] = [];
    let created = 0;
    let failActivation = true;
    renderComponent(
      mockedStore({
        lockStore: {
          encryptAccount: async (acc: { address: string }) => {
            encrypted.push(acc.address);
          },
        },
        qrlStore: {
          setActiveAccount: async (address?: string) => {
            activated.push(String(address));
            if (failActivation) throw new Error("storage write failed");
          },
          qrlInstance: {
            accounts: {
              create: () => {
                created += 1;
                return {
                  address: `QACCOUNT${String(created)}`,
                  seed: "",
                  sign: () => ({ messageHash: "", signature: "", message: "" }),
                  signTransaction: async () => ({
                    messageHash: "",
                    rawTransaction: "",
                    signature: "",
                    transactionHash: "",
                  }),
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
    const createButton = screen.getByRole("button", { name: "Create account" });

    await userEvent.click(createButton);

    expect(
      await screen.findByText(
        "The account was saved, but it could not be made the active account. Please try again.",
      ),
    ).toBeInTheDocument();
    expect(screen.queryByText("Keep this safe")).not.toBeInTheDocument();
    await waitFor(() => expect(createButton).toBeEnabled());

    // Trying again finishes the stored account: no new account is created
    // or stored, and the same address is activated.
    failActivation = false;
    await userEvent.click(createButton);

    expect(await screen.findByText("Keep this safe")).toBeInTheDocument();
    expect(created).toBe(1);
    expect(encrypted).toEqual(["QACCOUNT1"]);
    expect(activated).toEqual(["QACCOUNT1", "QACCOUNT1"]);
  });

  it("should render the mnemonic display component once the account is created", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          qrlInstance: {
            accounts: {
              create: () => ({
                address: "Q00000000000000000000000000000000000000000000000000000000205046E6A6E159Ed6aCEdE46A36CaD6D449C80A100000000000000000000000000000000",
                seed: "",
                sign: (_data: Record<string, unknown> | string) => {
                  return { messageHash: "", signature: "", message: "" };
                },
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

    const createAccountButton = screen.getByRole("button", {
      name: "Create account",
    });
    await act(async () => {
      await userEvent.click(createAccountButton);
    });
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Keep this safe",
    );
    expect(screen.getByRole("paragraph")).toHaveTextContent(
      "Don't lose these mnemonic phrases. Download them right now. You may need them someday to import or recover your new account Q20504 ... C80A1",
    );
    const downloadButton = screen.getByRole("button", { name: "Download" });
    const continueButton = screen.getByRole("button", { name: "Continue" });
    expect(downloadButton).toBeInTheDocument();
    expect(downloadButton).toBeEnabled();
    expect(continueButton).toBeInTheDocument();
    expect(continueButton).toBeEnabled();
  });

  it("should render the account creation success component once the mnemonic phrases are downloaded and confirmed", async () => {
    renderComponent(
      mockedStore({
        qrlStore: {
          qrlInstance: {
            accounts: {
              create: () => ({
                address: "Q00000000000000000000000000000000000000000000000000000000205046E6A6E159Ed6aCEdE46A36CaD6D449C80A100000000000000000000000000000000",
                seed: "",
                sign: (_data: Record<string, unknown> | string) => {
                  return { messageHash: "", signature: "", message: "" };
                },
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

    const createAccountButton = screen.getByRole("button", {
      name: "Create account",
    });
    await act(async () => {
      await userEvent.click(createAccountButton);
    });
    const continueButton = screen.getByRole("button", { name: "Continue" });
    await act(async () => {
      await userEvent.click(continueButton);
    });
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "Important!",
    );
    expect(screen.getByRole("paragraph")).toHaveTextContent(
      "It is highly recommended that you continue after downloading the recovery mnemonic phrases. If you already have, please continue.",
    );
    const continueConfirmButton = screen.getByRole("button", {
      name: "Continue",
    });
    await act(async () => {
      await userEvent.click(continueConfirmButton);
    });
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Account created",
    );
    expect(screen.getByText("Account public address:")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 02050 46E6A 6E159 Ed6aC EdE46 A36Ca D6D44 9C80A 10000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        "You can share this account public address with anyone. Others need it to interact with you.",
      ),
    ).toBeInTheDocument();
    const accountCopyButton = screen.getByRole("button", { name: "Copy" });
    const accountCreationDoneButton = screen.getByRole("button", {
      name: "Done",
    });
    expect(accountCopyButton).toBeInTheDocument();
    expect(accountCopyButton).toBeEnabled();
    expect(accountCreationDoneButton).toBeInTheDocument();
    expect(accountCreationDoneButton).toBeEnabled();
  });
});

import StringUtil from "@/utilities/stringUtil";
import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Transaction } from "@theqrl/web3";
import { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import MnemonicDisplay from "./MnemonicDisplay";

describe("MnemonicDisplay", () => {
  afterEach(cleanup);

  const fixtureAddress = StringUtil.getDisplayAddress(
    "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000",
  );
  const mockedOnMnemonicNoted = vi.fn();
  const renderComponent = (
    mockedStoreValues = mockedStore(),
    mockedProps: ComponentProps<typeof MnemonicDisplay> = {
      onMnemonicNoted: mockedOnMnemonicNoted,
      account: {
        address: fixtureAddress,
        seed: "0x7819dc0205e6a5c286796886ce16e637b99e1838701cc6988c5886ddc890a7f328771d9197fd17f36faa759d9b8c4c42",
        sign: (data: string | Record<string, unknown>) => ({
          messageHash: data.toString(),
          signature: data.toString(),
        }),
        signTransaction: async (tx: Transaction) => ({
          messageHash: "",
          signature: "",
          rawTransaction: tx.value?.toString() ?? "",
          transactionHash: "",
        }),
        encrypt: async () => {
          throw new Error("Not implemented");
        },
      },
    },
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <MnemonicDisplay {...mockedProps} />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the mnemonic display component", () => {
    renderComponent();

    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Keep this safe",
    );
    // The address is no longer interpolated into this sentence as `head-6 ...
    // tail-5`. Truncation in prose reads as a definitive identifier while
    // conveying almost none of one, so the address is rendered in full below.
    expect(screen.getByRole("paragraph")).toHaveTextContent(
      "Keep your recovery words private. Write them down offline or download an encrypted wallet file.",
    );
    expect(screen.getByRole("paragraph")).not.toHaveTextContent("...");
    expect(fixtureAddress).toHaveLength(129);
    expect(screen.getByText((_, node) =>
      node?.tagName === "SPAN" && node.textContent === fixtureAddress,
    )).toBeInTheDocument();
    const downloadButton = screen.getByRole("button", { name: "Download encrypted wallet" });
    expect(downloadButton).toBeInTheDocument();
    expect(downloadButton).toBeEnabled();
    const continueButton = screen.getByRole("button", { name: "Continue" });
    expect(continueButton).toBeInTheDocument();
    expect(continueButton).toBeEnabled();
  });

  it("should display the warning dialog asking to download the mnemonic phrases", async () => {
    renderComponent();

    const continueButton = screen.getByRole("button", { name: "Continue" });
    await act(async () => {
      await userEvent.click(continueButton);
    });
    expect(
      screen.getByText(
        "Before continuing, make sure you have a recovery copy and its passphrase.",
      ),
    ).toBeInTheDocument();
    const confirmContinueButton = screen.getByRole("button", {
      name: "Continue",
    });
    const mockedMnemonicNotedFunction = vi.fn();
    confirmContinueButton.onclick = mockedMnemonicNotedFunction;
    await act(async () => {
      await userEvent.click(confirmContinueButton);
    });
    expect(mockedMnemonicNotedFunction).toHaveBeenCalledTimes(1);
  });

  it("requires a matching file passphrase before downloading", async () => {
    renderComponent();
    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Download encrypted wallet" }));
    const button = screen.getByRole("button", { name: "Download" });
    expect(button).toBeDisabled();
    const password = screen.getByLabelText("File passphrase");
    const confirmation = screen.getByLabelText("Confirm file passphrase");
    await user.type(password, "short");
    await user.type(confirmation, "short");
    expect(button).toBeDisabled();
    await user.type(password, " but getting longer");
    expect(button).toBeDisabled();
    await user.type(confirmation, " but getting longer");
    expect(button).toBeEnabled();
  });
});

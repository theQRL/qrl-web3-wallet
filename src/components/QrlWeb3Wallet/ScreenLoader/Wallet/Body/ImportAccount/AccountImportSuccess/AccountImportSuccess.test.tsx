import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { Transaction } from "@theqrl/web3";
import { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import AccountImportSuccess from "./AccountImportSuccess";

describe("AccountImportSuccess", () => {
  beforeAll(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(cleanup);

  const renderComponent = (
    mockedStoreValues = mockedStore(),
    mockedProps: ComponentProps<typeof AccountImportSuccess> = {
      account: {
        address: "Q0000000000000000000000000000000000000000000000000000000020fb08Ff1f1376a14C055E9F56dF80563E16722b00000000000000000000000000000000",
        seed: "",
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
          <AccountImportSuccess {...mockedProps} />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the required details about account import", () => {
    renderComponent();

    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "Account imported",
    );
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020fb 08Ff1 f1376 a14C0 55E9F 56dF8 0563E 16722 b0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Your account was imported successfully."),
    ).toBeInTheDocument();
  });

  it("should render the copy button and the done button", () => {
    renderComponent();

    const copyButton = screen.getByRole("button", { name: "Copy" });
    expect(copyButton).toBeInTheDocument();
    expect(copyButton).toBeEnabled();

    const doneButton = screen.getByRole("button", { name: "Done" });
    expect(doneButton).toBeInTheDocument();
    expect(doneButton).toBeEnabled();
  });

  it("should copy the account address on clicking the copy button", async () => {
    renderComponent();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const clipboardMock = vi.fn().mockResolvedValue(void 0 as never);
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: clipboardMock,
      },
      writable: true,
    });
    const copyButton = screen.getByRole("button", { name: "Copy" });
    expect(screen.getByText("Copy")).toBeInTheDocument();
    await user.click(copyButton);
    expect(screen.getByText("Copied")).toBeInTheDocument();
    vi.advanceTimersByTime(1000);
    expect(clipboardMock).toHaveBeenCalledTimes(1);
    expect(clipboardMock).toHaveBeenCalledWith(
      "Q0000000000000000000000000000000000000000000000000000000020fb08Ff1f1376a14C055E9F56dF80563E16722b00000000000000000000000000000000",
    );
  });
});

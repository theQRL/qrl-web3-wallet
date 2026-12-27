import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import { TooltipProvider } from "@/components/UI/Tooltip";
import PersonalSign from "./PersonalSign";

describe("PersonalSign", () => {
  afterEach(cleanup);

  const message =
    "0x506c65617365207369676e2074686973206d65737361676520746f20636f6e6669726d20796f7572206964656e746974792e";
  const fromAddress = "Q0000000000000000000000000000000000000000000000000000000020D20b8026B8F02540246f58120ddAAf35AECD9B00000000000000000000000000000000";

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TooltipProvider>
            <PersonalSign />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the personal sign component", () => {
    const expectedMessage =
      "Please sign this message to confirm your identity.";
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [message, fromAddress],
          },
        },
      }),
    );

    expect(screen.getByText("From Address")).toBeInTheDocument();
    expect(
      screen.getByText("Q 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 00000 020D2 0b802 6B8F0 25402 46f58 120dd AAf35 AECD9 B0000 00000 00000 00000 00000 00000 000"),
    ).toBeInTheDocument();
    expect(screen.getByText("Message")).toBeInTheDocument();
    expect(screen.getByText(expectedMessage)).toBeInTheDocument();
    const copyButton = screen.getByRole("button", { name: "Copy message" });
    expect(copyButton).toBeInTheDocument();
    expect(copyButton).toBeEnabled();
  });

  it("should copy the message to clipboard", async () => {
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [message, fromAddress],
          },
        },
      }),
    );
    const clipboardMock = vi.fn().mockResolvedValue(void 0 as never);
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: clipboardMock,
      },
      writable: true,
    });
    const copyButton = screen.getByRole("button", { name: "Copy message" });
    await userEvent.click(copyButton);
    expect(clipboardMock).toHaveBeenCalledTimes(1);
    expect(clipboardMock).toHaveBeenCalledWith(
      "Please sign this message to confirm your identity.",
    );
  });

  const renderWithMessage = (rawMessage: unknown) =>
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: { params: [rawMessage as never, fromAddress] },
        },
      }),
    );

  it("should show the whole message in a box that scrolls and keeps line breaks", () => {
    const longMessage = Array.from(
      { length: 40 },
      (_, line) => `Line ${String(line)}: I authorise everything`,
    ).join("\n");
    renderWithMessage(longMessage);

    const box = screen.getByTestId("personal-sign-message");
    expect(box).toHaveTextContent(longMessage, { normalizeWhitespace: false });
    expect(box).toHaveClass("overflow-y-auto", "whitespace-pre-wrap");
    expect(box).not.toHaveClass("overflow-hidden");
    expect(
      screen.getByText(`${String(longMessage.length)} bytes will be signed`),
    ).toBeInTheDocument();
  });

  it("should switch between the text and the hex of a readable message", async () => {
    renderWithMessage(message);
    const box = screen.getByTestId("personal-sign-message");
    expect(box).toHaveTextContent(
      "Please sign this message to confirm your identity.",
    );

    await userEvent.click(screen.getByRole("button", { name: "Show as hex" }));
    expect(box).toHaveTextContent(message);

    await userEvent.click(screen.getByRole("button", { name: "Show as text" }));
    expect(box).toHaveTextContent(
      "Please sign this message to confirm your identity.",
    );
  });

  it("should show binary data as hex, with no text view", () => {
    renderWithMessage("0xfffe0001");

    expect(screen.getByTestId("personal-sign-message")).toHaveTextContent(
      "0xfffe0001",
    );
    expect(
      screen.getByText("This message is not readable text. It is shown as hex."),
    ).toBeInTheDocument();
    expect(screen.getByText("4 bytes will be signed")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Show as text" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Show as hex" }),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["hex of odd length", "0xabc"],
    ["a message that is no string", { text: "x" }],
  ])("should not let %s be confirmed", (_label, rawMessage) => {
    const setCanProceed = vi.fn();
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: { params: [rawMessage as never, fromAddress] },
          setCanProceed,
        },
      }),
    );

    expect(screen.getByRole("alert")).toHaveTextContent(
      "This message cannot be signed.",
    );
    expect(setCanProceed).toHaveBeenLastCalledWith(false);
  });

  it("should let a readable message be confirmed", () => {
    const setCanProceed = vi.fn();
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: { params: [message, fromAddress] },
          setCanProceed,
        },
      }),
    );

    expect(setCanProceed).toHaveBeenLastCalledWith(true);
  });
});

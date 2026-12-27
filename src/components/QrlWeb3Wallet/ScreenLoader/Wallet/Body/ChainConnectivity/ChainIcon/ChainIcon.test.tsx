import { mockedStore } from "@/__mocks__/mockedStore";
import { TooltipProvider } from "@/components/UI/Tooltip";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import ChainIcon from "./ChainIcon";

describe("ChainIcon", () => {
  afterEach(cleanup);

  const renderComponent = (
    mockedStoreValues = mockedStore(),
    mockedProps: ComponentProps<typeof ChainIcon> = {
      src: "https://example.com/icon.png",
      alt: "Test Icon",
    },
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <TooltipProvider>
            <ChainIcon {...mockedProps} />
          </TooltipProvider>
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the chain icon component", () => {
    renderComponent();

    const img = screen.getByRole("img");
    expect(img).toHaveAttribute("src", "https://example.com/icon.png");
    expect(img).toHaveAttribute("alt", "Test Icon");
  });

  it("should render fallback icon if image load fails", () => {
    renderComponent();

    const img = screen.getByRole("img");
    fireEvent.error(img);
    expect(img).toHaveClass("hidden");
    expect(screen.getByTestId("link-icon")).toBeInTheDocument();
  });

  it("should request a packaged icon path", () => {
    renderComponent(mockedStore(), {
      src: "icons/chains/zond_testnet.svg",
      alt: "Testnet",
    });

    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "icons/chains/zond_testnet.svg",
    );
  });

  it.each([
    "http://192.168.1.1/icon.png",
    "http://example.com/icon.png",
    "https://localhost/icon.png",
    "javascript:alert(1)",
    "chrome-extension://abc/icon.png",
    "data:text/html,<b>x</b>",
  ])("should not request %s and should show the fallback", (src) => {
    renderComponent(mockedStore(), { src, alt: "Untrusted" });

    const img = screen.getByRole("img");
    expect(img).not.toHaveAttribute("src");
    expect(img).toHaveClass("hidden");
    expect(screen.getByTestId("link-icon")).toBeInTheDocument();
  });
});

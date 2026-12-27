import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import i18n from "@/__mocks__/i18nTestSetup";
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import DAppRequestOrigin from "./DAppRequestOrigin";

const renderWith = (senderData: Record<string, unknown> | undefined) =>
  render(
    <StoreProvider
      value={mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            method: "wallet_addQRLChain",
            requestData: { senderData: senderData as never },
          },
        },
      })}
    >
      <DAppRequestOrigin />
    </StoreProvider>,
  );

describe("DAppRequestOrigin (CIPH-QRLWEXT-9)", () => {
  afterEach(cleanup);

  it("shows the origin of the frame that made the request, not its full URL", () => {
    renderWith({
      url: "https://dapp.example/path?query=1#fragment",
      title: "A page title",
      favIconUrl: "https://dapp.example/icon.png",
    });

    expect(screen.getByText("Request from")).toBeInTheDocument();
    expect(screen.getByText("https://dapp.example")).toBeInTheDocument();
    expect(screen.getByText(/A page title/)).toBeInTheDocument();
    expect(screen.getByText("(page-supplied)")).toBeInTheDocument();
  });

  it("lets a long origin wrap instead of cutting it off", () => {
    const longOrigin = `https://${"a".repeat(60)}.${"b".repeat(60)}.example`;
    renderWith({ url: `${longOrigin}/` });

    expect(screen.getByText(longOrigin)).toHaveClass("break-all");
  });

  it("warns when the request comes from a frame embedded in another origin", () => {
    renderWith({
      url: "https://frame.example/widget",
      mainFrameOrigin: "https://host.example",
    });

    expect(screen.getByText("https://frame.example")).toBeInTheDocument();
    expect(screen.getByText("Embedded request:")).toBeInTheDocument();
    expect(screen.getByText("https://host.example")).toBeInTheDocument();
  });

  it("shows no embedded-request banner for a top-level page", () => {
    renderWith({
      url: "https://dapp.example/",
      mainFrameOrigin: "https://dapp.example",
    });

    expect(screen.queryByText("Embedded request:")).not.toBeInTheDocument();
  });

  it("says what the page supplied in the titles of the icon and the page title", () => {
    const { container } = renderWith({
      url: "https://dapp.example/",
      title: "A page title",
      favIconUrl: "https://dapp.example/icon.png",
    });

    expect(container.querySelector("img")).toHaveAttribute(
      "title",
      "page-supplied icon",
    );
    expect(screen.getByText(/A page title/)).toHaveAttribute(
      "title",
      "page-supplied title — do not trust as origin",
    );
  });

  it.each([
    [
      "de",
      "Eingebettete Anfrage:",
      "(von der Seite geliefert)",
      "Eingebettete Anfrage: Diese dApp wird in einem iframe auf https://host.example geladen.",
    ],
    [
      "es",
      "Solicitud incrustada:",
      "(proporcionado por la página)",
      "Solicitud incrustada: esta dApp se carga dentro de un iframe en https://host.example.",
    ],
  ])(
    "shows the warnings in the selected language (%s)",
    async (language, label, pageSupplied, sentence) => {
      await act(() => i18n.changeLanguage(language));
      try {
        renderWith({
          url: "https://frame.example/widget",
          title: "A page title",
          mainFrameOrigin: "https://host.example",
        });

        expect(screen.getByText(label)).toBeInTheDocument();
        expect(screen.getByText(pageSupplied)).toBeInTheDocument();
        expect(screen.getByText("https://host.example")).toHaveClass("font-mono");
        expect(screen.getByTestId("dapp-request-origin")).toHaveTextContent(
          sentence,
        );
        expect(screen.queryByText("Embedded request:")).not.toBeInTheDocument();
      } finally {
        await act(() => i18n.changeLanguage("en"));
      }
    },
  );

  it("names the origin of the embedding page inside the sentence", () => {
    renderWith({
      url: "https://frame.example/widget",
      mainFrameOrigin: "https://host.example",
    });

    expect(screen.getByTestId("dapp-request-origin")).toHaveTextContent(
      "Embedded request: this dApp is loaded inside an iframe on https://host.example. Verify you trust the page hosting the iframe before approving.",
    );
  });

  it.each([
    ["no sender data", undefined],
    ["a URL that cannot be parsed", { url: "not a url" }],
    ["a URL that is no string", { url: { href: "https://dapp.example" } }],
  ])("says the origin is unknown for %s", (_label, senderData) => {
    renderWith(senderData);

    expect(screen.getByText("Unknown origin")).toBeInTheDocument();
  });

  it("does not render a title or an icon that are not strings", () => {
    const { container } = renderWith({
      url: "https://dapp.example/",
      title: { toString: () => "object title" },
      favIconUrl: ["https://dapp.example/icon.png"],
    });

    expect(container.querySelector("img")).toBeNull();
    expect(screen.queryByText("(page-supplied)")).not.toBeInTheDocument();
  });
});

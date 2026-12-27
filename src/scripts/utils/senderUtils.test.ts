import { describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import { isExtensionPageSender } from "./senderUtils";

vi.mock("webextension-polyfill", async (importOriginal) => {
  const original = await importOriginal<{ default: typeof browser }>();
  return {
    default: {
      ...original.default,
      runtime: { ...original.default.runtime, id: "mock-id" },
    },
  };
});

const PAGE = "chrome-extension://mock-id/index.html";

describe("isExtensionPageSender", () => {
  it.each([
    ["the popup", { id: "mock-id", url: PAGE }],
    ["the side panel", { id: "mock-id", url: `${PAGE}?sidepanel=1` }],
  ])("accepts %s", (_label, sender) => {
    expect(isExtensionPageSender(sender)).toBe(true);
  });

  it.each([
    ["no sender", undefined],
    ["an empty sender", {}],
    ["a sender without an id", { url: PAGE }],
    ["a sender without a url", { id: "mock-id" }],
    ["a sender with an empty url", { id: "mock-id", url: "" }],
    ["another extension", { id: "other-id", url: PAGE }],
    [
      "a content script, which carries the id and the URL of its web page",
      { id: "mock-id", url: "https://dapp.example/" },
    ],
    [
      "a web page whose URL contains the extension URL",
      {
        id: "mock-id",
        url: "https://dapp.example/?chrome-extension://mock-id/index.html",
      },
    ],
    [
      "a page of another extension",
      { id: "mock-id", url: "chrome-extension://mock-id-other/index.html" },
    ],
  ])("refuses %s", (_label, sender) => {
    expect(isExtensionPageSender(sender as never)).toBe(false);
  });

  it("refuses every sender when the extension's own id is not known", () => {
    const runtime = browser.runtime as { id?: string };
    const id = runtime.id;
    runtime.id = undefined;
    try {
      expect(isExtensionPageSender({ id: undefined, url: PAGE })).toBe(false);
      expect(isExtensionPageSender({ id: "mock-id", url: PAGE })).toBe(false);
    } finally {
      runtime.id = id;
    }
  });
});

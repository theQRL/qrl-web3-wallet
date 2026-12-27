import browser from "webextension-polyfill";

/**
 * True when a message or a port comes from one of this extension's own pages
 * (popup, side panel, tab). A sender without an id or without a URL is
 * refused: a content script carries the extension's id too, and only its URL,
 * the page it runs in, tells it apart. See CIPH-QRLWEXT-34.
 */
export const isExtensionPageSender = (
  sender: browser.Runtime.MessageSender | undefined,
): boolean => {
  const extensionId: unknown = browser.runtime.id;
  if (typeof extensionId !== "string" || extensionId === "") return false;
  if (!sender || sender.id !== extensionId) return false;
  if (typeof sender.url !== "string" || sender.url === "") return false;
  const extensionUrlPrefix = browser.runtime.getURL("");
  return (
    typeof extensionUrlPrefix === "string" &&
    extensionUrlPrefix !== "" &&
    sender.url.startsWith(extensionUrlPrefix)
  );
};

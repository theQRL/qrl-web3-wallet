import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import PendingTransactionPoller from "./PendingTransactionPoller";

describe("PendingTransactionPoller (CIPH-QRLWEXT-7)", () => {
  afterEach(cleanup);

  const ACCOUNT = `Q${"ab".repeat(64)}`;

  const renderWith = (qrlStore: Record<string, unknown>) => {
    const loadHistory = vi.fn(async () => {});
    const stopPolling = vi.fn();
    const view = render(
      <StoreProvider
        value={mockedStore({
          qrlStore: qrlStore as never,
          transactionHistoryStore: { loadHistory, stopPolling } as never,
        })}
      >
        <PendingTransactionPoller />
      </StoreProvider>,
    );
    return { loadHistory, stopPolling, ...view };
  };

  it("loads the active account's history with the connection, which starts the poller", () => {
    const qrlInstance = { getTransactionReceipt: vi.fn() };
    const { loadHistory, container } = renderWith({
      activeAccount: { accountAddress: ACCOUNT },
      qrlInstance,
    });

    expect(loadHistory).toHaveBeenCalledTimes(1);
    expect(loadHistory.mock.calls[0]).toEqual([ACCOUNT, qrlInstance]);
    expect(container).toBeEmptyDOMElement();
  });

  it("stops the poller when the wallet screen goes away", () => {
    const { stopPolling, unmount } = renderWith({
      activeAccount: { accountAddress: ACCOUNT },
      qrlInstance: { getTransactionReceipt: vi.fn() },
    });

    expect(stopPolling).not.toHaveBeenCalled();
    unmount();
    expect(stopPolling).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no account is active", { activeAccount: { accountAddress: "" }, qrlInstance: {} }],
    ["there is no connection", { activeAccount: { accountAddress: ACCOUNT } }],
    [
      "the chain is not connected",
      {
        activeAccount: { accountAddress: ACCOUNT },
        qrlInstance: {},
        qrlConnection: { isConnected: false },
      },
    ],
  ])("does nothing while %s", (_label, qrlStore) => {
    const { loadHistory } = renderWith(qrlStore);

    expect(loadHistory).not.toHaveBeenCalled();
  });
});

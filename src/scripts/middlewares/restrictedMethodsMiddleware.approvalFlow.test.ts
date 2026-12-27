import { DEFAULT_BLOCKCHAIN } from "@/configuration/qrlBlockchainConfig";
import StorageUtil from "@/utilities/storageUtil";
import { JsonRpcEngine } from "@theqrl/qrl-wallet-provider/json-rpc-engine";
import type { JsonRpcRequest } from "@theqrl/qrl-wallet-provider/utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";
import { RESTRICTED_METHODS } from "../constants/requestConstants";
import {
  DAPP_REQUEST_PORT_NAME,
  EXTENSION_MESSAGES,
} from "../constants/streamConstants";
import LockManager from "../lockManager/lockManager";
import { DAPP_APPROVAL_STARTED_MESSAGE } from "./middlewareTypes";
import {
  clearStalePendingRequest,
  MAX_WAITING_REQUESTS,
  QUEUED_REQUEST_TIMEOUT_MS,
  resetApprovalStateForTests,
  restrictedMethodsMiddleware,
} from "./restrictedMethodsMiddleware";

vi.mock("webextension-polyfill", async (importOriginal) => {
  const original = await importOriginal<{ default: typeof browser }>();
  return {
    default: {
      ...original.default,
      runtime: { ...original.default.runtime, id: "mock-id" },
      action: { ...original.default.action, openPopup: vi.fn(async () => {}) },
    },
  };
});

const ACCOUNT = `Q${"ab".repeat(64)}`;
const ORIGIN = "https://dapp.example";
const WALLET_PAGE = {
  id: "mock-id",
  url: "chrome-extension://mock-id/index.html",
};
const REJECTED = { error: { code: 4001 } };

const handle = (origin = ORIGIN, method: string = RESTRICTED_METHODS.PERSONAL_SIGN) => {
  const engine = new JsonRpcEngine();
  engine.push(restrictedMethodsMiddleware);
  const request: JsonRpcRequest = {
    id: 1,
    jsonrpc: "2.0",
    method,
    params:
      method === RESTRICTED_METHODS.PERSONAL_SIGN ? ["0x1234", ACCOUNT] : [],
    senderData: { url: origin },
  };
  return engine.handle(request);
};

const storedRequests = () =>
  vi.mocked(StorageUtil.setDAppsRequestData).mock.calls.map((call) => call[0]);

/** Runs timers and promises until `count` requests have been stored. */
const untilStored = async (count: number) => {
  for (let i = 0; i < 50 && storedRequests().length < count; i += 1) {
    await vi.advanceTimersByTimeAsync(0);
  }
  expect(storedRequests()).toHaveLength(count);
  return storedRequests()[count - 1];
};

const messageListener = (index: number) =>
  vi.mocked(browser.runtime.onMessage.addListener).mock.calls[index][0];
const connectListener = (index: number) =>
  vi.mocked(browser.runtime.onConnect.addListener).mock.calls[index][0];

const send = (
  index: number,
  message: Record<string, unknown>,
  sender: object = WALLET_PAGE,
) => {
  void messageListener(index)(message, sender, () => {});
};

const answer = (
  index: number,
  {
    hasApproved = true,
    sender = WALLET_PAGE as object,
    response = { signature: "0xsignature" } as Record<string, unknown>,
  } = {},
) => {
  const stored = storedRequests()[index];
  send(
    index,
    {
      action: EXTENSION_MESSAGES.DAPP_RESPONSE,
      method: stored.method,
      requestId: stored.requestId,
      hasApproved,
      response,
    },
    sender,
  );
};

const fakePort = (sender: object = WALLET_PAGE, name = DAPP_REQUEST_PORT_NAME) => {
  const messageListeners: Array<(message: unknown) => void> = [];
  const disconnectListeners: Array<(port: unknown) => void> = [];
  const port = {
    name,
    sender,
    onMessage: {
      addListener: (listener: (message: unknown) => void) => {
        messageListeners.push(listener);
      },
      removeListener: vi.fn(),
    },
    onDisconnect: {
      addListener: (listener: (port: unknown) => void) => {
        disconnectListeners.push(listener);
      },
      removeListener: vi.fn(),
    },
  };
  return {
    port: port as never,
    say: (message: unknown) => {
      messageListeners.forEach((listener) => {
        listener(message);
      });
    },
    disconnect: () => {
      disconnectListeners.forEach((listener) => {
        listener(port);
      });
    },
  };
};

describe("restrictedMethodsMiddleware approval flow", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(LockManager, "isLocked").mockResolvedValue({
      isLocked: false,
      hasPasswordSet: true,
    });
    vi.spyOn(LockManager, "getDecryptedKeys").mockReturnValue([
      { address: ACCOUNT, seed: "", mnemonicPhrases: "" },
    ]);
    vi.spyOn(StorageUtil, "getDAppsConnectedAccountsData").mockResolvedValue({
      urlOrigin: ORIGIN,
      accounts: [ACCOUNT],
      blockchains: [DEFAULT_BLOCKCHAIN],
      permissions: [],
    });
    vi.spyOn(StorageUtil, "getActiveBlockChain").mockResolvedValue(
      DEFAULT_BLOCKCHAIN,
    );
    vi.spyOn(StorageUtil, "getSettings").mockResolvedValue({
      phishingDetectionEnabled: false,
      sidePanelPreferred: false,
    });
    vi.spyOn(StorageUtil, "setDAppsRequestData").mockResolvedValue(undefined);
    vi.spyOn(StorageUtil, "clearDAppsRequestData").mockResolvedValue(undefined);
    resetApprovalStateForTests();
  });

  afterEach(() => {
    resetApprovalStateForTests();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  describe("who may answer a request (CIPH-QRLWEXT-34)", () => {
    it.each([
      ["a sender without an id", { url: WALLET_PAGE.url }],
      ["a sender without a url", { id: "mock-id" }],
      ["another extension", { id: "other-id", url: WALLET_PAGE.url }],
      [
        "a content script in a web page",
        { id: "mock-id", url: "https://dapp.example/" },
      ],
      [
        "a page of another extension",
        { id: "mock-id", url: "chrome-extension://other-id/index.html" },
      ],
    ])("ignores an approval from %s", async (_label, sender) => {
      const pending = handle();
      let settled = false;
      void pending.then(() => {
        settled = true;
      });
      await untilStored(1);

      answer(0, { sender });
      await vi.advanceTimersByTimeAsync(0);
      expect(settled).toBe(false);

      answer(0);
      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("ignores a lifecycle port that does not come from a wallet page", async () => {
      const pending = handle();
      const stored = await untilStored(1);

      const foreign = fakePort({ id: "mock-id", url: "https://dapp.example/" });
      connectListener(0)(foreign.port);
      foreign.say({ requestId: stored.requestId });
      foreign.disconnect();
      await vi.advanceTimersByTimeAsync(0);

      // Still pending: the foreign port could neither hold nor end it.
      answer(0);
      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });
  });

  describe("the response timer (CIPH-QRLWEXT-14)", () => {
    it("rejects a request no approval screen picked up within 90 seconds", async () => {
      const pending = handle();
      await untilStored(1);

      await vi.advanceTimersByTimeAsync(90 * 1000);

      expect(await pending).toMatchObject(REJECTED);
    });

    it("stops once the approval screen connects its port for this request", async () => {
      const pending = handle();
      const stored = await untilStored(1);
      const screen = fakePort();
      connectListener(0)(screen.port);
      screen.say({ requestId: stored.requestId });

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      answer(0);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("rejects as soon as the approval screen closes", async () => {
      const pending = handle();
      const stored = await untilStored(1);
      const screen = fakePort();
      connectListener(0)(screen.port);
      screen.say({ requestId: stored.requestId });

      screen.disconnect();

      expect(await pending).toMatchObject(REJECTED);
    });

    it("keeps the request while a second approval surface is still open", async () => {
      const pending = handle();
      const stored = await untilStored(1);
      const popup = fakePort();
      const sidePanel = fakePort();
      connectListener(0)(popup.port);
      popup.say({ requestId: stored.requestId });
      connectListener(0)(sidePanel.port);
      sidePanel.say({ requestId: stored.requestId });

      popup.disconnect();
      await vi.advanceTimersByTimeAsync(0);
      answer(0);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("is not stopped or ended by a port that names another request", async () => {
      const pending = handle();
      await untilStored(1);
      const stale = fakePort();
      connectListener(0)(stale.port);
      stale.say({ requestId: "some-earlier-request" });
      stale.disconnect();

      await vi.advanceTimersByTimeAsync(89 * 1000);
      answer(0);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("stops when the approval screen reports that the approval has started", async () => {
      const pending = handle();
      const stored = await untilStored(1);

      send(0, {
        action: DAPP_APPROVAL_STARTED_MESSAGE,
        requestId: stored.requestId,
      });
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000);
      answer(0);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("does not stop for an approval-started message from a web page", async () => {
      const pending = handle();
      const stored = await untilStored(1);

      send(
        0,
        { action: DAPP_APPROVAL_STARTED_MESSAGE, requestId: stored.requestId },
        { id: "mock-id", url: "https://dapp.example/" },
      );
      await vi.advanceTimersByTimeAsync(90 * 1000);

      expect(await pending).toMatchObject(REJECTED);
    });
  });

  describe("back-off after a rejection (CIPH-QRLWEXT-15)", () => {
    const reject = async (storedIndex: number) => {
      const pending = handle();
      await untilStored(storedIndex + 1);
      answer(storedIndex, { hasApproved: false });
      expect(await pending).toMatchObject(REJECTED);
    };

    it("refuses the origin's next request for a while, without a prompt", async () => {
      await reject(0);

      expect(await handle()).toMatchObject({
        error: {
          code: -32005,
          message:
            "The last request from this site was not approved. Try again in 1 second(s).",
        },
      });
      expect(storedRequests()).toHaveLength(1);
      expect(browser.action.openPopup).toHaveBeenCalledTimes(1);
    });

    it("lets the origin ask again once the wait is over", async () => {
      await reject(0);
      await vi.advanceTimersByTimeAsync(1000);

      const pending = handle();
      await untilStored(2);
      answer(1);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("doubles the wait with each rejection in a row", async () => {
      await reject(0);
      await vi.advanceTimersByTimeAsync(1000);
      await reject(1);

      await vi.advanceTimersByTimeAsync(1000);
      expect(await handle()).toMatchObject({ error: { code: -32005 } });
      await vi.advanceTimersByTimeAsync(1000);
      const pending = handle();
      await untilStored(3);
      answer(2);
      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("does not hold back another origin", async () => {
      await reject(0);

      const pending = handle("https://other.example");
      await untilStored(2);
      answer(1);

      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });

    it("forgets the rejections once the origin's request is approved", async () => {
      await reject(0);
      await vi.advanceTimersByTimeAsync(1000);
      const approved = handle();
      await untilStored(2);
      answer(1);
      await approved;

      const pending = handle();
      await untilStored(3);
      answer(2);
      expect(await pending).toMatchObject({
        result: { signature: "0xsignature" },
      });
    });
  });

  describe("one request per origin and a short queue (CIPH-QRLWEXT-15)", () => {
    it("refuses a second request from the origin whose request is on screen", async () => {
      const first = handle();
      await untilStored(1);

      expect(await handle()).toMatchObject({
        error: { message: "A request is already pending" },
      });

      answer(0);
      await first;
    });

    it("shows a request from another origin after the one on screen is answered", async () => {
      const first = handle("https://first.example");
      await untilStored(1);
      const second = handle("https://second.example");
      await vi.advanceTimersByTimeAsync(1000);
      // Waiting: nothing stored and no second popup while the first is open.
      expect(storedRequests()).toHaveLength(1);
      expect(browser.action.openPopup).toHaveBeenCalledTimes(1);

      answer(0);
      expect(await first).toMatchObject({
        result: { signature: "0xsignature" },
      });
      await vi.advanceTimersByTimeAsync(400);
      const stored = await untilStored(2);
      expect(stored.requestData?.senderData?.url).toBe("https://second.example");
      expect(browser.action.openPopup).toHaveBeenCalledTimes(2);
      answer(1, { response: { signature: "0xsecond" } });

      expect(await second).toMatchObject({ result: { signature: "0xsecond" } });
    });

    it("checks a waiting request again when its turn comes", async () => {
      const first = handle("https://first.example");
      await untilStored(1);
      const second = handle("https://second.example");
      await vi.advanceTimersByTimeAsync(0);
      // The grant is withdrawn while the second request waits.
      vi.mocked(StorageUtil.getDAppsConnectedAccountsData).mockResolvedValue(
        undefined,
      );

      answer(0);
      await first;
      await vi.advanceTimersByTimeAsync(400);

      expect(await second).toMatchObject({ error: { code: 4100 } });
      expect(storedRequests()).toHaveLength(1);
    });

    it("refuses a request when the queue is full", async () => {
      const shown = handle("https://shown.example");
      await untilStored(1);
      const waiting = Array.from({ length: MAX_WAITING_REQUESTS }, (_, i) =>
        handle(`https://waiting-${String(i)}.example`),
      );
      await vi.advanceTimersByTimeAsync(0);

      expect(await handle("https://one-too-many.example")).toMatchObject({
        error: { message: "A request is already pending" },
      });

      // The waiting requests are shown one after another, in arrival order.
      const inOrder = [shown, ...waiting];
      for (let i = 0; i < inOrder.length; i += 1) {
        const stored = await untilStored(i + 1);
        expect(stored.requestData?.senderData?.url).toBe(
          i === 0
            ? "https://shown.example"
            : `https://waiting-${String(i - 1)}.example`,
        );
        answer(i);
        expect(await inOrder[i]).toMatchObject({
          result: { signature: "0xsignature" },
        });
        await vi.advanceTimersByTimeAsync(400);
      }
    });

    it("gives up a request that waited too long for its turn", async () => {
      const shown = handle("https://shown.example");
      const stored = await untilStored(1);
      // The approval screen is open, so the request on screen stays.
      const screen = fakePort();
      connectListener(0)(screen.port);
      screen.say({ requestId: stored.requestId });
      const waiting = handle("https://waiting.example");

      await vi.advanceTimersByTimeAsync(QUEUED_REQUEST_TIMEOUT_MS);

      expect(await waiting).toMatchObject({
        error: { message: "A request is already pending" },
      });
      expect(storedRequests()).toHaveLength(1);
      answer(0);
      await shown;
    });
  });

  describe("a connection without accounts (CIPH-QRLWEXT-13)", () => {
    it("is answered as rejected and stores no grant", async () => {
      vi.mocked(StorageUtil.getDAppsConnectedAccountsData).mockResolvedValue(
        undefined,
      );
      const setGrant = vi
        .spyOn(StorageUtil, "setDAppsConnectedAccountsData")
        .mockResolvedValue(undefined);
      vi.spyOn(StorageUtil, "clearDAppsConnectedAccountsData").mockResolvedValue(
        undefined,
      );

      const pending = handle(ORIGIN, RESTRICTED_METHODS.QRL_REQUEST_ACCOUNTS);
      await untilStored(1);
      answer(0, {
        response: { accounts: [], blockchains: [DEFAULT_BLOCKCHAIN] },
      });

      expect(await pending).toMatchObject(REJECTED);
      expect(setGrant).not.toHaveBeenCalled();
    });
  });

  describe("a request left in storage by an earlier service worker (CIPH-QRLWEXT-34)", () => {
    it("is cleared at start", async () => {
      vi.spyOn(StorageUtil, "getDAppsRequestData").mockResolvedValue({
        method: RESTRICTED_METHODS.PERSONAL_SIGN,
        requestId: "left-behind",
      });

      await clearStalePendingRequest();

      expect(StorageUtil.clearDAppsRequestData).toHaveBeenCalledWith(
        "left-behind",
      );
    });

    it("leaves the request that is on screen", async () => {
      const pending = handle();
      const stored = await untilStored(1);
      vi.spyOn(StorageUtil, "getDAppsRequestData").mockResolvedValue(stored);

      await clearStalePendingRequest();

      expect(StorageUtil.clearDAppsRequestData).not.toHaveBeenCalled();
      answer(0);
      await pending;
    });

    it("does nothing when no request is stored", async () => {
      vi.spyOn(StorageUtil, "getDAppsRequestData").mockResolvedValue(undefined);

      await clearStalePendingRequest();

      expect(StorageUtil.clearDAppsRequestData).not.toHaveBeenCalled();
    });
  });
});

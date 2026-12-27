import { JsonRpcEngine } from "@theqrl/qrl-wallet-provider/json-rpc-engine";
import { beforeEach, describe, expect, it, vi } from "vitest";
import browser from "webextension-polyfill";

const { getUnrestrictedMethodResult, getDAppsConnectedAccountsData } =
  vi.hoisted(() => ({
    getUnrestrictedMethodResult: vi.fn(),
    getDAppsConnectedAccountsData: vi.fn(),
  }));

vi.mock("../utils/unrestrictedMethodHandler", () => ({
  getUnrestrictedMethodResult,
}));
vi.mock("@/utilities/storageUtil", () => ({
  default: { getDAppsConnectedAccountsData },
}));

import { appendSenderDataMiddleware } from "./appendSenderDataMiddleware";
import { unrestrictedMethodsMiddleware } from "./unrestrictedMethodsMiddleware";

const buildEngine = () => {
  const engine = new JsonRpcEngine();
  engine.push(
    appendSenderDataMiddleware({
      sender: {
        origin: "https://dapp.example",
        url: "https://dapp.example/app",
        frameId: 7,
        tab: { id: 42 } as browser.Tabs.Tab,
      },
    }),
  );
  engine.push(unrestrictedMethodsMiddleware);
  return engine;
};

const handle = (engine: JsonRpcEngine, method: string) =>
  engine.handle({ id: 1, jsonrpc: "2.0", method, params: [] });

describe("unrestrictedMethodsMiddleware", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("answers in the service worker and sends nothing to the tab", async () => {
    getUnrestrictedMethodResult.mockResolvedValue("0x1");

    expect(await handle(buildEngine(), "qrl_chainId")).toMatchObject({
      result: "0x1",
    });
    expect(getUnrestrictedMethodResult).toHaveBeenCalledWith(
      expect.objectContaining({
        method: "qrl_chainId",
        senderData: expect.objectContaining({
          url: "https://dapp.example/app",
        }),
      }),
    );
    expect(browser.tabs.sendMessage).not.toHaveBeenCalled();
  });

  it("answers a failed request with code 4200 and the failure's message", async () => {
    getUnrestrictedMethodResult.mockRejectedValue(new Error("node is down"));

    expect(await handle(buildEngine(), "qrl_blockNumber")).toMatchObject(
      { error: { code: 4200, message: "node is down" } },
    );
  });

  it("refuses qrl_accounts with code 4100 for an origin without a grant", async () => {
    getDAppsConnectedAccountsData.mockResolvedValue(undefined);

    expect(await handle(buildEngine(), "qrl_accounts")).toMatchObject({
      error: { code: 4100 },
    });
    expect(getDAppsConnectedAccountsData).toHaveBeenCalledWith(
      "https://dapp.example",
    );
    expect(getUnrestrictedMethodResult).not.toHaveBeenCalled();
  });

  it("answers qrl_accounts for an origin with a grant", async () => {
    getDAppsConnectedAccountsData.mockResolvedValue({ accounts: ["Qalice"] });
    getUnrestrictedMethodResult.mockResolvedValue(["Qalice"]);

    expect(await handle(buildEngine(), "qrl_accounts")).toMatchObject({
      result: ["Qalice"],
    });
  });

  it("passes a method that needs approval on", async () => {
    const engine = buildEngine();
    engine.push((_req, res, _next, end) => {
      res.result = "from the next middleware";
      end();
    });

    expect(await handle(engine, "qrl_requestAccounts")).toMatchObject({
      result: "from the next middleware",
    });
    expect(getUnrestrictedMethodResult).not.toHaveBeenCalled();
  });
});

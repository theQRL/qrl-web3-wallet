import { getRequestOrigin } from "@/utilities/originUtil";
import StorageUtil from "@/utilities/storageUtil";
import { JsonRpcMiddleware } from "@theqrl/qrl-wallet-provider/json-rpc-engine";
import { v4 as uuid } from "uuid";
import {
  providerErrors,
  rpcErrors,
} from "@theqrl/qrl-wallet-provider/rpc-errors";
import { Json, JsonRpcRequest } from "@theqrl/qrl-wallet-provider/utils";
import browser from "webextension-polyfill";
import { RESTRICTED_METHODS } from "../constants/requestConstants";
import {
  DAPP_REQUEST_PORT_NAME,
  EXTENSION_MESSAGES,
} from "../constants/streamConstants";
import { checkDomain } from "../phishing/phishingDetector";
import {
  checkAccountHasBeenAuthorized,
  checkAccountAndChainHaveBeenAuthorized,
  checkPersonalSignMessage,
  checkTransactionCallData,
  checkTransactionFields,
  checkTransactionTypeIsSupported,
  checkUrlOriginHasBeenConnected,
  checkWalletAddQrlChainParams,
  checkWalletRequestPermissionParams,
  checkWalletSwitchQrlChainParams,
  checkWalletWatchAssetParams,
  TYPED_DATA_V4_UNSUPPORTED_MESSAGE,
  updateAccountsAndBlockchainsForUrlOrigin,
} from "../utils/restrictedMethodsMiddlewareUtils";
import { isExtensionPageSender } from "../utils/senderUtils";
import {
  DAPP_APPROVAL_STARTED_MESSAGE,
  DAppRequestType,
  DAppResponseType,
} from "./middlewareTypes";

const QRL_WALLET_DAPP_CONNECTION_REQUIRED_METHODS: string[] = [
  RESTRICTED_METHODS.WALLET_ADD_QRL_CHAIN,
  RESTRICTED_METHODS.WALLET_GET_CAPABILITIES,
  RESTRICTED_METHODS.WALLET_SWITCH_QRL_CHAIN,
];

const checkRequestCanCompleteSilently = async (
  req: JsonRpcRequest<JsonRpcRequest>,
) => {
  if (req.method === RESTRICTED_METHODS.WALLET_ADD_QRL_CHAIN) {
    const [chainData] = (req.params as unknown) as { chainId: string }[];
    const chainId = chainData?.chainId;
    const blockchains = await StorageUtil.getAllBlockChains();
    const chainFound = !!blockchains.find(
      (chain) => chain.chainId.toLowerCase() === chainId.toLowerCase(),
    );
    if (chainFound) {
      // Chain is already known to the wallet — acknowledge per EIP-3085 but do
      // NOT silently flip the globally-active chain. The dApp must call
      // wallet_switchQRLChain explicitly (which surfaces to the user). F-2.
      return {
        hasCompleted: true,
        completionResult: null,
      };
    }
    return {
      hasCompleted: false,
    };
  } else if (req.method === RESTRICTED_METHODS.WALLET_SWITCH_QRL_CHAIN) {
    const [chainData] = (req.params as unknown) as { chainId: string }[];
    const chainId = chainData?.chainId;

    const currentChainId = (await StorageUtil.getActiveBlockChain())?.chainId;
    const isAlreadyCurrentChain =
      chainId?.toLowerCase() === currentChainId?.toLowerCase();
    if (isAlreadyCurrentChain) {
      // No-op switch — permitted per EIP-3326 / MetaMask. Any other target
      // (including a chain already in this dApp's permission list) must open
      // the popup so the user authorises the global active-chain change. F-1.
      return {
        hasCompleted: true,
        completionResult: null,
      };
    }

    return {
      hasCompleted: false,
    };
  } else if (req.method === RESTRICTED_METHODS.WALLET_GET_CAPABILITIES) {
    try {
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      const chains: string[] = req?.params?.[1] ?? [];
      const capabilities: { [k: string]: { atomic: { status: "ready" | "supported" } } } = {};
      // EIP-5792 wallet_sendCalls is not implemented in this wallet; advertise
      // atomic as "supported" (the weaker tier) rather than "ready" so dApps
      // do not dispatch wallet_sendCalls expecting it to succeed. Promote to
      // "ready" once the delegation system lands.
      chains.forEach((chain) => {
        capabilities[chain] = { atomic: { status: "supported" } };
      });

      return {
        hasCompleted: true,
        completionResult: capabilities,
      };
    } catch {
      return {
        hasCompleted: false,
        completionResult: null,
        completionError: rpcErrors.invalidParams({
          message: "The wallet cannot parse the request.",
        }),
      };
    }
  } else {
    return {
      hasCompleted: false,
    };
  }
};

type PrecheckResult = {
  canProceed: boolean;
  proceedError?:
    | ReturnType<typeof rpcErrors.invalidParams>
    | ReturnType<typeof providerErrors.unauthorized>;
  authorizedChainId?: string;
  authorizedAccount?: string;
  // The request parameters in the form the approval shows and acts on, for
  // the methods whose parameters are checked against a schema.
  approvalParams?: unknown[];
};

const paramsAsList = (req: JsonRpcRequest<JsonRpcRequest>): unknown[] =>
  Array.isArray(req.params) ? req.params : [];

// a precheck to determine if the request can proceed
const checkRequestCanProceed = async (
  req: JsonRpcRequest<JsonRpcRequest>,
): Promise<PrecheckResult> => {
  if (QRL_WALLET_DAPP_CONNECTION_REQUIRED_METHODS.includes(req.method)) {
    const originConnectResult = await checkUrlOriginHasBeenConnected(
      req?.senderData?.url ?? "",
    );
    if (!originConnectResult.canProceed) {
      return originConnectResult;
    }
  }
  switch (req.method) {
    case RESTRICTED_METHODS.WALLET_ADD_QRL_CHAIN:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return await checkWalletAddQrlChainParams(req?.params?.[0]);
    case RESTRICTED_METHODS.WALLET_SWITCH_QRL_CHAIN:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return await checkWalletSwitchQrlChainParams(req?.params?.[0]);
    case RESTRICTED_METHODS.WALLET_WATCH_ASSET: {
      const watchAsset = await checkWalletWatchAssetParams(
        paramsAsList(req)[0],
      );
      if (!watchAsset.canProceed) return watchAsset;
      return {
        canProceed: true,
        approvalParams: [watchAsset.watchAssetParams],
      };
    }
    case RESTRICTED_METHODS.WALLET_REQUEST_PERMISSIONS:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return await checkWalletRequestPermissionParams(req?.params?.[0]);
    case RESTRICTED_METHODS.WALLET_GET_CAPABILITIES:
      return await checkAccountHasBeenAuthorized(req);
    case RESTRICTED_METHODS.QRL_SEND_TRANSACTION: {
      const authorization: PrecheckResult =
        await checkAccountAndChainHaveBeenAuthorized(req);
      if (!authorization.canProceed) return authorization;
      const transactionType = checkTransactionTypeIsSupported(req);
      if (!transactionType.canProceed) return transactionType;
      const callData = checkTransactionCallData(req);
      if (!callData.canProceed) return callData;
      // The approval shows and signs the checked, canonical fields, never
      // the request as the site sent it. CIPH-QRLWEXT-17.
      const fields = checkTransactionFields(req, {
        authorizedAccount: authorization.authorizedAccount,
        authorizedChainId: authorization.authorizedChainId,
      });
      if (!fields.canProceed) return fields;
      return { ...authorization, approvalParams: [fields.transaction] };
    }
    case RESTRICTED_METHODS.PERSONAL_SIGN: {
      const authorization: PrecheckResult =
        await checkAccountAndChainHaveBeenAuthorized(req);
      if (!authorization.canProceed) return authorization;
      const message = checkPersonalSignMessage(req);
      if (!message.canProceed) return message;
      const [messageToSign, , ...rest] = paramsAsList(req);
      return {
        ...authorization,
        approvalParams: [
          messageToSign,
          authorization.authorizedAccount,
          ...rest,
        ],
      };
    }
    case RESTRICTED_METHODS.QRL_SIGN_TYPED_DATA_V4:
      return await checkAccountAndChainHaveBeenAuthorized(req);
    default:
      return {
        canProceed: true,
        proceedError: undefined,
      };
  }
};

// The request whose approval is on screen. A request found in session
// storage under another id was left there by an earlier service worker.
let activeRequestId: string | undefined;

/**
 * Removes a request an earlier service worker left in session storage. The
 * site that made it is no longer waiting for an answer, so it must not be
 * shown, approved and signed. Called when the service worker starts.
 * CIPH-QRLWEXT-34.
 */
export const clearStalePendingRequest = async () => {
  try {
    const storedRequest = await StorageUtil.getDAppsRequestData();
    if (storedRequest && storedRequest.requestId !== activeRequestId) {
      await StorageUtil.clearDAppsRequestData(storedRequest.requestId ?? "");
    }
  } catch {
    // Session storage is unavailable: there is nothing to clear.
  }
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

// Safety timeout: if the approval screen never connects its lifecycle port
// (e.g. openPopup() failed, or the wallet stays locked) and never posts a
// DAPP_RESPONSE, fall through so the approval slot is released. It stops as
// soon as the screen connects the port or reports that the approval has
// started: an approval that is being read, signed on a Ledger device or
// broadcast must not be answered as rejected by a timer. CIPH-QRLWEXT-14.
const POPUP_RESPONSE_TIMEOUT_MS = 90 * 1000;

// get the result of the user approval/rejection of the request
const getRestrictedMethodResult = async (
  req: JsonRpcRequest<JsonRpcRequest>,
  authorizedChainId?: string,
  approvalParams?: unknown[],
): Promise<DAppResponseType> => {
  const settings = await StorageUtil.getSettings();
  const phishingEnabled = settings.phishingDetectionEnabled !== false;
  // Phishing is checked against both the requesting frame origin AND the
  // parent tab origin. A phishing top-level page hosting a connected dApp's
  // iframe is a real attack vector that frame-origin-only checking misses.
  // typescript-eslint misreads this cast as a no-op; it adds mainFrameOrigin,
  // which the upstream senderData type lacks.
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
  const senderData = req.senderData as
    | {
        url?: string;
        mainFrameOrigin?: string;
      }
    | undefined;
  const frameResult = phishingEnabled
    ? checkDomain(senderData?.url ?? "")
    : { isDomainPhishing: false };
  const parentResult =
    phishingEnabled && senderData?.mainFrameOrigin
      ? checkDomain(senderData.mainFrameOrigin)
      : { isDomainPhishing: false };
  const phishingResult = {
    isDomainPhishing:
      frameResult.isDomainPhishing || parentResult.isDomainPhishing,
    matchType: frameResult.isDomainPhishing
      ? frameResult.matchType
      : parentResult.matchType,
    matchedDomain: frameResult.isDomainPhishing
      ? frameResult.matchedDomain
      : parentResult.matchedDomain,
    detectorStatus: frameResult.detectorStatus ?? parentResult.detectorStatus,
  };
  const requestId = uuid();
  const request: DAppRequestType = {
    method: req.method,
    params: approvalParams ?? req.params,
    requestData: { senderData: req.senderData },
    phishingResult,
    requestId,
    authorizedChainId,
  };
  activeRequestId = requestId;

  return new Promise<DAppResponseType>((resolve, reject) => {
    // The approval screens that said they show this request. Each holds its
    // port open while it is mounted.
    const boundPorts = new Set<browser.Runtime.Port>();
    const candidatePorts = new Map<
      browser.Runtime.Port,
      (message: unknown) => void
    >();
    let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
    let hasSettled = false;

    const suspendTimeout = () => {
      if (timeoutHandle !== undefined) {
        clearTimeout(timeoutHandle);
        timeoutHandle = undefined;
      }
    };
    const cleanup = () => {
      suspendTimeout();
      browser.runtime.onMessage.removeListener(handleMessage);
      browser.runtime.onConnect.removeListener(handlePortConnect);
      candidatePorts.forEach((listener, port) => {
        port.onMessage.removeListener(listener);
        port.onDisconnect.removeListener(handlePortDisconnect);
      });
    };
    const settle = (response: DAppResponseType) => {
      if (hasSettled) return;
      hasSettled = true;
      cleanup();
      resolve(response);
    };
    const settleAsRejected = () => {
      settle({
        method: req.method,
        action: EXTENSION_MESSAGES.DAPP_RESPONSE,
        hasApproved: false,
      });
    };

    // Only the wallet's own pages may answer or hold a request: the sender
    // has to carry the extension's id and an extension page URL. The
    // requestId alone is not relied on. Must NOT return a Promise: that
    // would claim the message channel of the other listeners.
    // CIPH-QRLWEXT-34.
    function handleMessage(
      message: unknown,
      sender: browser.Runtime.MessageSender,
    ): undefined {
      if (!isRecord(message) || message.requestId !== requestId) return;
      if (!isExtensionPageSender(sender)) return;
      if (message.action === EXTENSION_MESSAGES.DAPP_RESPONSE) {
        settle(message as DAppResponseType);
      } else if (message.action === DAPP_APPROVAL_STARTED_MESSAGE) {
        suspendTimeout();
      }
    }
    function handlePortConnect(port: browser.Runtime.Port) {
      if (
        port.name !== DAPP_REQUEST_PORT_NAME ||
        !isExtensionPageSender(port.sender)
      ) {
        return;
      }
      // The screen names the request it shows. A port for another request
      // (an approval screen that has not caught up yet) is not bound: its
      // closing must not answer this one.
      const handlePortMessage = (message: unknown) => {
        if (
          !isRecord(message) ||
          message.requestId !== requestId ||
          boundPorts.has(port)
        ) {
          return;
        }
        boundPorts.add(port);
        // The screen is open: from here on its closing ends the request.
        suspendTimeout();
        port.onDisconnect.addListener(handlePortDisconnect);
      };
      candidatePorts.set(port, handlePortMessage);
      port.onMessage.addListener(handlePortMessage);
    }
    function handlePortDisconnect(port: browser.Runtime.Port) {
      boundPorts.delete(port);
      // With two surfaces open (popup and side panel) the request stays
      // until the last of them is gone.
      if (boundPorts.size === 0) settleAsRejected();
    }
    timeoutHandle = setTimeout(() => {
      console.warn(
        "QrlWeb3Wallet: dApp request timed out without user response",
      );
      settleAsRejected();
    }, POPUP_RESPONSE_TIMEOUT_MS);
    // Listen for the approval/rejection from the UI, plus the popup's
    // lifecycle port so we can resolve immediately when it disconnects. The
    // listeners are in place before the request is stored: an approval
    // surface that is already open connects as soon as it sees the request.
    browser.runtime.onMessage.addListener(handleMessage);
    browser.runtime.onConnect.addListener(handlePortConnect);

    void (async () => {
      try {
        await StorageUtil.setDAppsRequestData(request);
      } catch (error) {
        if (hasSettled) return;
        hasSettled = true;
        cleanup();
        reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      // In side-panel mode the user opens the side panel by clicking the
      // extension action icon (configured via setPanelBehavior). Calling
      // openPopup() in that mode spawns a competing approval surface, so
      // we skip it and rely on the badge + side-panel storage subscription
      // to surface the request.
      if (!settings.sidePanelPreferred) {
        try {
          await browser.action.openPopup();
        } catch {
          console.warn("QrlWeb3Wallet: Could not open the wallet");
        }
      }
    })();
  }).finally(async () => {
    if (activeRequestId === requestId) activeRequestId = undefined;
    // The service worker owns this slot until cleanup finishes.
    try {
      await StorageUtil.clearDAppsRequestData(requestId);
    } catch {
      // The response can still settle if session storage is unavailable.
    }
  });
};

// ---------------------------------------------------------------------------
// Approval slot, queue and back-off. CIPH-QRLWEXT-15.
//
// One approval is shown at a time. Each origin may have one request in the
// wallet (shown or waiting), and a small number of requests from other
// origins wait their turn in arrival order, so a page that keeps asking can
// no longer stop the user from answering another site.
// ---------------------------------------------------------------------------

/** Requests that may wait behind the one on screen. */
export const MAX_WAITING_REQUESTS = 4;
/** How long a request waits for its turn before it is given up. */
export const QUEUED_REQUEST_TIMEOUT_MS = 90 * 1000;
// Lets the approval surface of the previous request close before the next
// request is stored and the popup is opened again.
const NEXT_REQUEST_DELAY_MS = 400;

type WaitingRequest = {
  timer: ReturnType<typeof setTimeout>;
  resolve: (hasTurn: boolean) => void;
};

let isApprovalSlotTaken = false;
const waitingRequests: WaitingRequest[] = [];
const originsWithRequest = new Set<string>();

/** Resolves true when it is the caller's turn, false when it waited too long. */
const waitForApprovalSlot = (): Promise<boolean> => {
  if (!isApprovalSlotTaken) {
    isApprovalSlotTaken = true;
    return Promise.resolve(true);
  }
  return new Promise<boolean>((resolve) => {
    const entry: WaitingRequest = {
      resolve,
      timer: setTimeout(() => {
        const index = waitingRequests.indexOf(entry);
        if (index >= 0) waitingRequests.splice(index, 1);
        resolve(false);
      }, QUEUED_REQUEST_TIMEOUT_MS),
    };
    waitingRequests.push(entry);
  });
};

const releaseApprovalSlot = () => {
  const next = waitingRequests.shift();
  if (!next) {
    isApprovalSlotTaken = false;
    return;
  }
  // The slot passes straight to the next request and stays taken meanwhile.
  clearTimeout(next.timer);
  setTimeout(() => {
    next.resolve(true);
  }, NEXT_REQUEST_DELAY_MS);
};

// After a request is not approved (rejected, closed or timed out), further
// requests from the same origin that need a prompt are refused for a while.
// The wait doubles with each consecutive rejection.
const BACK_OFF_BASE_MS = 1000;
const BACK_OFF_MAX_MS = 60 * 1000;
const BACK_OFF_FORGET_MS = 5 * 60 * 1000;

type BackOff = { rejections: number; until: number; lastRejection: number };
const backOffByOrigin = new Map<string, BackOff>();

const remainingBackOffMs = (origin: string, now = Date.now()) => {
  const backOff = backOffByOrigin.get(origin);
  return backOff ? Math.max(0, backOff.until - now) : 0;
};

const recordApprovalOutcome = (
  origin: string,
  hasApproved: boolean,
  now = Date.now(),
) => {
  backOffByOrigin.forEach((backOff, key) => {
    if (now - backOff.lastRejection > BACK_OFF_FORGET_MS) {
      backOffByOrigin.delete(key);
    }
  });
  if (hasApproved) {
    backOffByOrigin.delete(origin);
    return;
  }
  const rejections = (backOffByOrigin.get(origin)?.rejections ?? 0) + 1;
  const wait = Math.min(
    BACK_OFF_MAX_MS,
    BACK_OFF_BASE_MS * 2 ** Math.min(rejections - 1, 16),
  );
  backOffByOrigin.set(origin, {
    rejections,
    until: now + wait,
    lastRejection: now,
  });
};

/** Clears the slot, the queue and the back-off. For tests. */
export const resetApprovalStateForTests = () => {
  isApprovalSlotTaken = false;
  waitingRequests.splice(0).forEach((entry) => {
    clearTimeout(entry.timer);
  });
  originsWithRequest.clear();
  backOffByOrigin.clear();
  activeRequestId = undefined;
};

type RestrictedMethodValue =
  (typeof RESTRICTED_METHODS)[keyof typeof RESTRICTED_METHODS];

export const restrictedMethodsMiddleware: JsonRpcMiddleware<
  JsonRpcRequest,
  Json
> = async (req, res, next, end) => {
  const requestedMethod = req.method;
  if (
    Object.values(RESTRICTED_METHODS).includes(
      requestedMethod as RestrictedMethodValue,
    )
  ) {
    const origin = getRequestOrigin(req.senderData?.url);
    if (!origin) {
      res.error = providerErrors.unauthorized({
        message: "The wallet could not identify the requesting origin.",
      });
      return end();
    }
    let precheckResult = await checkRequestCanProceed(req);
    if (!precheckResult.canProceed) {
      res.error = precheckResult.proceedError?.serialize();
      return end();
    }

    // A connected origin gets the same answer whatever the wallet state, so
    // the refusal comes before any lock, signer or pending-request check.
    if (requestedMethod === RESTRICTED_METHODS.QRL_SIGN_TYPED_DATA_V4) {
      res.error = providerErrors.unsupportedMethod({
        message: TYPED_DATA_V4_UNSUPPORTED_MESSAGE,
      });
      return end();
    }
    // check if the request can complete silently without user interaction
    const { hasCompleted, completionResult, completionError } =
      await checkRequestCanCompleteSilently(req);
    if (hasCompleted) {
      res.result = completionResult;
      return end();
    } else if (completionError) {
      // @ts-expect-error - completionError type from rpcErrors is not assignable to res.error's narrow type
      res.error = completionError;
      return end();
    }

    // An origin whose last request was not approved waits before it can
    // raise the wallet again.
    const backOffMs = remainingBackOffMs(origin);
    if (backOffMs > 0) {
      res.error = rpcErrors.limitExceeded({
        message: `The last request from this site was not approved. Try again in ${String(Math.ceil(backOffMs / 1000))} second(s).`,
      }).serialize();
      return end();
    }
    // One request per origin, shown or waiting, and a bounded queue.
    if (
      originsWithRequest.has(origin) ||
      (isApprovalSlotTaken && waitingRequests.length >= MAX_WAITING_REQUESTS)
    ) {
      res.error = providerErrors.unsupportedMethod({
        message: "A request is already pending",
      });
      return end();
    }
    originsWithRequest.add(origin);
    try {
      const hadToWait = isApprovalSlotTaken;
      const hasTurn = await waitForApprovalSlot();
      if (!hasTurn) {
        res.error = providerErrors.unsupportedMethod({
          message: "A request is already pending",
        });
        return end();
      }
      try {
        if (hadToWait) {
          // The wallet may have changed while this request waited: an
          // account or chain grant revoked, the active chain switched, a
          // chain added. Check it again as if it had just arrived.
          precheckResult = await checkRequestCanProceed(req);
          if (!precheckResult.canProceed) {
            res.error = precheckResult.proceedError?.serialize();
            return end();
          }
          const silent = await checkRequestCanCompleteSilently(req);
          if (silent.hasCompleted) {
            res.result = silent.completionResult;
            return end();
          } else if (silent.completionError) {
            // @ts-expect-error - completionError type from rpcErrors is not assignable to res.error's narrow type
            res.error = silent.completionError;
            return end();
          }
        }
        const restrictedMethodResult = await getRestrictedMethodResult(
          req,
          precheckResult.authorizedChainId,
          precheckResult.approvalParams,
        );
        recordApprovalOutcome(origin, restrictedMethodResult.hasApproved);
        if (
          restrictedMethodResult.hasApproved &&
          restrictedMethodResult.method !== requestedMethod
        ) {
          res.error = providerErrors.unauthorized({
            message: "The approval response did not match the request.",
          });
        } else if (restrictedMethodResult.hasApproved) {
          switch (requestedMethod) {
            case RESTRICTED_METHODS.WALLET_ADD_QRL_CHAIN:
            case RESTRICTED_METHODS.WALLET_SWITCH_QRL_CHAIN: {
              const switchApproved =
                !!restrictedMethodResult?.response?.result;
              res.result = switchApproved ? null : false;
              break;
            }
            case RESTRICTED_METHODS.WALLET_WATCH_ASSET: {
              const hasAddedAsset = !!restrictedMethodResult?.response?.result;
              res.result = hasAddedAsset;
              break;
            }
            case RESTRICTED_METHODS.QRL_REQUEST_ACCOUNTS: {
              const accounts = await updateAccountsAndBlockchainsForUrlOrigin({
                urlOrigin: origin,
                accounts: restrictedMethodResult?.response?.accounts ?? [],
                blockchains:
                  restrictedMethodResult?.response?.blockchains ?? [],
              });
              // A connection without accounts is no connection.
              if (accounts.length) {
                res.result = accounts;
              } else {
                res.error = providerErrors.userRejectedRequest();
              }
              break;
            }
            case RESTRICTED_METHODS.WALLET_REQUEST_PERMISSIONS: {
              await updateAccountsAndBlockchainsForUrlOrigin({
                urlOrigin: origin,
                accounts: restrictedMethodResult?.response?.accounts ?? [],
                blockchains:
                  restrictedMethodResult?.response?.blockchains ?? [],
              });
              const dAppConnectedAccountsData =
                await StorageUtil.getDAppsConnectedAccountsData(origin);
              res.result = dAppConnectedAccountsData?.permissions ?? [];
              break;
            }
            case RESTRICTED_METHODS.QRL_SEND_TRANSACTION: {
              const transactionHash =
                restrictedMethodResult?.response?.transactionHash;
              if (transactionHash) {
                res.result = transactionHash;
              } else {
                res.error = providerErrors.unsupportedMethod({
                  message: restrictedMethodResult?.response?.error?.message,
                  data: restrictedMethodResult?.response?.error,
                });
              }
              break;
            }
            case RESTRICTED_METHODS.PERSONAL_SIGN: {
              const signedData = restrictedMethodResult?.response;
              if (signedData && !signedData.error) {
                res.result = signedData;
              } else {
                res.error = providerErrors.unsupportedMethod({
                  message: restrictedMethodResult?.response?.error?.message,
                  data: restrictedMethodResult?.response?.error,
                });
              }
              break;
            }
            default:
              res.error = providerErrors.unsupportedMethod();
              break;
          }
        } else {
          res.error = providerErrors.userRejectedRequest();
        }
      } finally {
        releaseApprovalSlot();
      }
    } finally {
      originsWithRequest.delete(origin);
    }
    return end();
  } else {
    next();
  }
};

/**
 * The content script is a message relay between the page and the service
 * worker. It reads no storage, calls no node and holds no wallet logic:
 * the service worker closes local extension storage to content scripts, and
 * what this file imports is what every frame of every page loads. Keep it
 * that way (contentScript.test.ts checks it). See CIPH-QRLWEXT-11 and
 * CIPH-QRLWEXT-37.
 */
import {
  ObjectMultiplex,
  Substream,
} from "@theqrl/qrl-wallet-provider/object-multiplex";
import { WindowPostMessageStream } from "@theqrl/qrl-wallet-provider/post-message-stream";
import { JsonRpcRequest } from "@theqrl/qrl-wallet-provider/utils";
import { ExtensionPortStream } from "extension-port-stream";
import { pipeline } from "readable-stream";
import browser from "webextension-polyfill";
import {
  EXTENSION_MESSAGES,
  QRL_POST_MESSAGE_STREAM,
  QRL_WALLET_PROVIDER_NAME,
} from "./constants/streamConstants";
import { checkForLastError } from "./utils/scriptUtils";
import { asDuplexStream, asStreamLifecycle } from "./utils/streamTypeUtils";

type MessageType = {
  name: string;
  data: JsonRpcRequest<JsonRpcRequest>;
};

let pageMux: ObjectMultiplex;
let pageChannel: Substream;

let extensionPort: browser.Runtime.Port;
let extensionStream: ExtensionPortStream | null;
let extensionMux: ObjectMultiplex;
let extensionChannel: Substream;

// The field below is used to ensure that replay is done only once for each restart.
let hasExtensionConnectSent = false;

const setupPageStreams = () => {
  // the transport-specific streams for communication between inpage and background
  const pageStream = new WindowPostMessageStream({
    name: QRL_POST_MESSAGE_STREAM.CONTENT_SCRIPT,
    target: QRL_POST_MESSAGE_STREAM.INPAGE,
  });

  // create and connect channel muxers
  // so we can handle the channels individually
  pageMux = new ObjectMultiplex();
  asStreamLifecycle(pageMux).setMaxListeners(25);

  pipeline(
    asDuplexStream(pageMux),
    asDuplexStream(pageStream),
    asDuplexStream(pageMux),
    (err: Error | null) => {
      console.warn("QrlWeb3Wallet: Inpage Multiplex", err);
    },
  );

  pageChannel = pageMux.createStream(QRL_WALLET_PROVIDER_NAME);
};

/**
 * The function notifies inpage when the extension stream connection is ready. When the
 * 'qrlWeb3Wallet_chainChanged' method is received from the extension, it implies that the
 * background state is completely initialized and it is ready to process method calls.
 * This is used as a notification to replay any pending messages in MV3.
 */
async function onDataExtensionStream(message: MessageType) {
  if (
    hasExtensionConnectSent &&
    message.data.method === "qrlWeb3Wallet_chainChanged"
  ) {
    hasExtensionConnectSent = false;
    window.postMessage(
      {
        target: QRL_POST_MESSAGE_STREAM.INPAGE, // the post-message-stream "target"
        data: {
          // this object gets passed to `object-multiplex`
          name: QRL_WALLET_PROVIDER_NAME, // the `object-multiplex` channel name
          data: {
            jsonrpc: "2.0",
            method: "QRL_WALLET_EXTENSION_CONNECT_CAN_RETRY",
          },
        },
      },
      window.location.origin,
    );
  }
}

/** Destroys all of the extension streams */
const destroyExtensionStreams = () => {
  asStreamLifecycle(pageChannel).removeAllListeners();

  asStreamLifecycle(extensionMux).removeAllListeners();
  asStreamLifecycle(extensionMux).destroy();

  asStreamLifecycle(extensionChannel).removeAllListeners();
  asStreamLifecycle(extensionChannel).destroy();

  extensionStream = null;
};

/**
 * This listener destroys the extension streams when the extension port is disconnected,
 * so that streams may be re-established later when the extension port is reconnected.
 */
export const onDisconnectExtensionStream = (err: unknown) => {
  const runtimeLastError = checkForLastError();
  const lastErr = err || runtimeLastError;

  extensionPort.onDisconnect.removeListener(onDisconnectExtensionStream);

  destroyExtensionStreams();

  /**
   * If an error is found, reset the streams. When running two or more dapps, resetting the service
   * worker may cause the error, "Error: Could not establish connection. Receiving end does not
   * exist.", due to a race-condition. The disconnect event may be called by runtime.connect which
   * may cause issues. We suspect that this is a chromium bug as this event should only be called
   * once the port and connections are ready. Delay time is arbitrary.
   */
  if (lastErr) {
    console.warn(`${JSON.stringify(lastErr)}\nResetting the streams.`);
    setTimeout(setupExtensionStreams, 1000);
  }
};

/**
 * This function must ONLY be called in pipeline destruction/close callbacks.
 * Notifies the inpage context that streams have failed, via window.postMessage.
 * Relies on 'object-multiplex' and 'post-message-stream' implementation details.
 */
function notifyInpageOfStreamFailure() {
  window.postMessage(
    {
      target: QRL_POST_MESSAGE_STREAM.INPAGE, // the post-message-stream "target"
      data: {
        // this object gets passed to `object-multiplex`
        name: QRL_WALLET_PROVIDER_NAME, // the `object-multiplex` channel name
        data: {
          jsonrpc: "2.0",
          method: "QRL_WALLET_STREAM_FAILURE",
        },
      },
    },
    window.location.origin,
  );
}

const setupExtensionStreams = () => {
  hasExtensionConnectSent = true;
  extensionPort = browser.runtime.connect({
    name: QRL_POST_MESSAGE_STREAM.CONTENT_SCRIPT,
  });
  extensionStream = new ExtensionPortStream(extensionPort);
  extensionStream.on("data", onDataExtensionStream);

  // create and connect channel muxers
  // so we can handle the channels individually
  extensionMux = new ObjectMultiplex();
  asStreamLifecycle(extensionMux).setMaxListeners(25);

  pipeline(
    asDuplexStream(extensionMux),
    asDuplexStream(extensionStream),
    asDuplexStream(extensionMux),
    (err: Error | null) => {
      console.warn("QrlWeb3Wallet: Background Multiplex", err);
      notifyInpageOfStreamFailure();
    },
  );

  // forward communication across inpage-background for these channels only
  extensionChannel = extensionMux.createStream(QRL_WALLET_PROVIDER_NAME);
  pipeline(
    asDuplexStream(pageChannel),
    asDuplexStream(extensionChannel),
    asDuplexStream(pageChannel),
    (error: Error | null) =>
      console.warn(
        `QrlWeb3Wallet: Muxed traffic for channel "${QRL_WALLET_PROVIDER_NAME}" failed.`,
        error,
      ),
  );

  extensionPort.onDisconnect.addListener(onDisconnectExtensionStream);
};

const prepareListeners = () => {
  // Listens to the service worker's ready message (browser.tabs.sendMessage).
  // It is the only message this script answers: request methods are answered
  // in the service worker and return over the port. CIPH-QRLWEXT-11.
  browser.runtime.onMessage.addListener((message: unknown) => {
    if ((message as MessageType | undefined)?.name !== EXTENSION_MESSAGES.READY) {
      return undefined;
    }
    if (!extensionStream) {
      setupExtensionStreams();
    }
    return Promise.resolve("QrlWeb3Wallet: handled service worker ready message");
  });
};

const keepServiceWorkerActive = () => {
  setInterval(() => {
    browser.runtime
      .connect({
        name: QRL_POST_MESSAGE_STREAM.CONTENT_SCRIPT_KEEP_ALIVE,
      })
      .postMessage(QRL_POST_MESSAGE_STREAM.CONTENT_SCRIPT_KEEP_ALIVE);
  }, 3000);
};

const initializeContentScript = () => {
  try {
    setupPageStreams();
    setupExtensionStreams();
    prepareListeners();
    keepServiceWorkerActive();
  } catch (error) {
    console.warn(
      "QrlWeb3Wallet: Failed to initialize the content script\n",
      error,
    );
  }
};

initializeContentScript();

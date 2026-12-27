import { getSubscriptionRpcUrl } from "@/configuration/qrlBlockchainConfig";
import { getRequestOrigin } from "@/utilities/originUtil";
import StorageUtil from "@/utilities/storageUtil";
import type { BaseProvider } from "@theqrl/qrl-wallet-provider/providers";
import type { JsonRpcRequest } from "@theqrl/qrl-wallet-provider/utils";
import Web3, { FMT_BYTES, FMT_NUMBER } from "@theqrl/web3";
import { Web3RequestManager } from "@theqrl/web3-core";
import { qrlRpcMethods } from "@theqrl/web3-rpc-methods";
import axios from "axios";
import { UNRESTRICTED_METHODS } from "../constants/requestConstants";
import { chainIdToHex } from "./chainIdUtils";
import { getSerializableObject } from "./scriptUtils";
import {
  callForDapp,
  estimateGasForDapp,
  getSyncingResult,
  getTransactionFromBlockForDapp,
} from "./unrestrictedMethodUtils";

/**
 * Answers the request methods that need no approval. This runs in the
 * service worker.
 *
 * It used to run in the content script of the requesting tab, which is why
 * every content script could read and write all of `chrome.storage.local`
 * and carried the web3 stack. The node is now called from here, the grant
 * store is read and written from here, and the answer goes back to the page
 * over the port the request came in on. See CIPH-QRLWEXT-11.
 */

type QrlProperties = {
  provider: Web3["provider"];
  qrl: Web3["qrl"];
  defaultWsRpcUrl?: string;
};

// One client per RPC URL: a page polls these methods, and the active chain
// seldom changes.
let cachedClient: { rpcUrl: string; web3: Web3 } | undefined;

const getQrlProperties = async (): Promise<QrlProperties> => {
  const { defaultRpcUrl, defaultWsRpcUrl } =
    await StorageUtil.getActiveBlockChain();
  if (cachedClient?.rpcUrl !== defaultRpcUrl) {
    cachedClient = {
      rpcUrl: defaultRpcUrl,
      web3: new Web3({
        provider: new Web3.providers.HttpProvider(defaultRpcUrl),
      }),
    };
  }
  const { provider, qrl } = cachedClient.web3;
  return { provider, qrl, defaultWsRpcUrl };
};

/**
 * The origin a grant is looked up under. It comes from `senderData`, which
 * `appendSenderDataMiddleware` fills from the port's sender as the browser
 * reports it, never from anything the page sent.
 */
const getSenderOrigin = (req: JsonRpcRequest<JsonRpcRequest>) =>
  getRequestOrigin(req.senderData?.url);

const toHexQuantity = (value: bigint | number) =>
  "0x".concat(value.toString(16));

/** The methods answered from the grant store alone, without a node. */
const getGrantMethodResult = async (
  req: JsonRpcRequest<JsonRpcRequest>,
): Promise<{ isHandled: boolean; result?: unknown }> => {
  switch (req.method) {
    case UNRESTRICTED_METHODS.QRL_ACCOUNTS: {
      const connectedAccountsData =
        await StorageUtil.getDAppsConnectedAccountsData(getSenderOrigin(req));
      return { isHandled: true, result: connectedAccountsData?.accounts ?? [] };
    }
    case UNRESTRICTED_METHODS.WALLET_GET_PERMISSIONS: {
      const connectedAccountsData =
        await StorageUtil.getDAppsConnectedAccountsData(getSenderOrigin(req));
      return {
        isHandled: true,
        result: getSerializableObject(connectedAccountsData?.permissions ?? []),
      };
    }
    case UNRESTRICTED_METHODS.WALLET_REVOKE_PERMISSIONS: {
      const origin = getSenderOrigin(req);
      // Without an origin there is no grant to remove.
      if (origin) await StorageUtil.clearDAppsConnectedAccountsData(origin);
      return { isHandled: true, result: null };
    }
    default:
      return { isHandled: false };
  }
};

const postToSubscriptionEndpoint = async (
  defaultWsRpcUrl: string | undefined,
  path: "qrl_subscribe" | "qrl_unsubscribe",
  params: unknown,
) => {
  const subscriptionRpcUrl = getSubscriptionRpcUrl(defaultWsRpcUrl);
  if (!subscriptionRpcUrl) {
    throw new Error("Subscriptions are not configured for the active chain");
  }
  const response = await axios.post<
    { subscriptionId?: string; unsubscribed?: boolean } | undefined
  >(`${subscriptionRpcUrl}/${path}`, { params });
  return response.data;
};

export const getUnrestrictedMethodResult = async (
  req: JsonRpcRequest<JsonRpcRequest>,
): Promise<unknown> => {
  const grantMethodResult = await getGrantMethodResult(req);
  if (grantMethodResult.isHandled) return grantMethodResult.result;

  const { provider, qrl, defaultWsRpcUrl } = await getQrlProperties();
  const method = req.method;
  // The parameters are whatever the page sent. web3 validates them and its
  // error goes back to the page.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const params: any[] = Array.isArray(req.params) ? req.params : [];
  // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment
  const [first, second, third] = params;

  /* eslint-disable @typescript-eslint/no-unsafe-argument */
  switch (method) {
    case UNRESTRICTED_METHODS.QRL_WEB3_WALLET_GET_PROVIDER_STATE: {
      const providerState: Parameters<BaseProvider["_initializeState"]>[0] = {
        chainId: chainIdToHex(await qrl.getChainId()),
        networkVersion: (await qrl.net.getId()).toString(),
        accounts: [],
      };
      return providerState;
    }
    case UNRESTRICTED_METHODS.NET_VERSION:
      // The network ID is a decimal string by convention (EIP-695), unlike
      // the hexadecimal chain ID. CIPH-QRLWEXT-39.
      return (await qrl.net.getId()).toString();
    case UNRESTRICTED_METHODS.QRL_CHAIN_ID:
      return await qrl.getChainId({
        number: FMT_NUMBER.HEX,
        bytes: FMT_BYTES.HEX,
      });
    case UNRESTRICTED_METHODS.WEB_3_CLIENT_VERSION:
      return await qrl.getNodeInfo();
    case UNRESTRICTED_METHODS.QRL_SYNCING:
      return await getSyncingResult(qrl);
    case UNRESTRICTED_METHODS.QRL_BLOCK_NUMBER:
      return toHexQuantity(await qrl.getBlockNumber());
    case UNRESTRICTED_METHODS.QRL_GAS_PRICE:
      return toHexQuantity(await qrl.getGasPrice());
    case UNRESTRICTED_METHODS.QRL_GET_BALANCE:
      return toHexQuantity(await qrl.getBalance(first, second));
    case UNRESTRICTED_METHODS.QRL_GET_TRANSACTION_COUNT:
      return toHexQuantity(await qrl.getTransactionCount(first, second));
    case UNRESTRICTED_METHODS.QRL_GET_BLOCK_BY_NUMBER:
    case UNRESTRICTED_METHODS.QRL_GET_BLOCK_BY_HASH:
      return getSerializableObject(await qrl.getBlock(first, second));
    case UNRESTRICTED_METHODS.QRL_GET_BLOCK_TRANSACTION_COUNT_BY_HASH:
    case UNRESTRICTED_METHODS.QRL_GET_BLOCK_TRANSACTION_COUNT_BY_NUMBER:
      return toHexQuantity(await qrl.getBlockTransactionCount(first));
    case UNRESTRICTED_METHODS.QRL_GET_TRANSACTION_BY_BLOCK_HASH_AND_INDEX:
    case UNRESTRICTED_METHODS.QRL_GET_TRANSACTION_BY_BLOCK_NUMBER_AND_INDEX:
      return await getTransactionFromBlockForDapp(qrl, first, second);
    case UNRESTRICTED_METHODS.QRL_GET_TRANSACTION_BY_HASH:
      return getSerializableObject(await qrl.getTransaction(first));
    case UNRESTRICTED_METHODS.QRL_GET_TRANSACTION_RECEIPT:
      return getSerializableObject(await qrl.getTransactionReceipt(first));
    case UNRESTRICTED_METHODS.QRL_ESTIMATE_GAS:
      return await estimateGasForDapp(qrl, first);
    case UNRESTRICTED_METHODS.QRL_CALL:
      return await callForDapp(qrl, first, second);
    case UNRESTRICTED_METHODS.QRL_FEE_HISTORY:
      return getSerializableObject(
        await qrl.getFeeHistory(first, second, third),
      );
    case UNRESTRICTED_METHODS.QRL_GET_CODE:
      return await qrl.getCode(first, second);
    case UNRESTRICTED_METHODS.QRL_GET_STORAGE_AT:
      return await qrl.getStorageAt(first, second, third);
    case UNRESTRICTED_METHODS.QRL_GET_PROOF:
      return getSerializableObject(await qrl.getProof(first, second, third));
    case UNRESTRICTED_METHODS.QRL_GET_LOGS:
      return getSerializableObject(await qrl.getPastLogs(first));
    case UNRESTRICTED_METHODS.QRL_NEW_BLOCK_FILTER:
      return await qrlRpcMethods.newBlockFilter(
        new Web3RequestManager(provider),
      );
    case UNRESTRICTED_METHODS.QRL_NEW_FILTER:
      return await qrlRpcMethods.newFilter(
        new Web3RequestManager(provider),
        first,
      );
    case UNRESTRICTED_METHODS.QRL_NEW_PENDING_TRANSACTION_FILTER:
      return await qrlRpcMethods.newPendingTransactionFilter(
        new Web3RequestManager(provider),
      );
    case UNRESTRICTED_METHODS.QRL_UNINSTALL_FILTER:
      return await qrlRpcMethods.uninstallFilter(
        new Web3RequestManager(provider),
        first,
      );
    case UNRESTRICTED_METHODS.QRL_GET_FILTER_CHANGES:
      return getSerializableObject(
        await qrlRpcMethods.getFilterChanges(
          new Web3RequestManager(provider),
          first,
        ),
      );
    case UNRESTRICTED_METHODS.QRL_GET_FILTER_LOGS:
      return getSerializableObject(
        await qrlRpcMethods.getFilterLogs(
          new Web3RequestManager(provider),
          first,
        ),
      );
    case UNRESTRICTED_METHODS.QRL_SEND_RAW_TRANSACTION:
      return (await qrl.sendSignedTransaction(first)).transactionHash;
    case UNRESTRICTED_METHODS.QRL_SUBSCRIBE:
      return (
        await postToSubscriptionEndpoint(
          defaultWsRpcUrl,
          "qrl_subscribe",
          req.params,
        )
      )?.subscriptionId;
    case UNRESTRICTED_METHODS.QRL_UNSUBSCRIBE:
      return (
        await postToSubscriptionEndpoint(
          defaultWsRpcUrl,
          "qrl_unsubscribe",
          req.params,
        )
      )?.unsubscribed;
    default:
      return "";
  }
  /* eslint-enable @typescript-eslint/no-unsafe-argument */
};

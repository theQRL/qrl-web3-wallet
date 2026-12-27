import { BlockchainDataType } from "@/configuration/qrlBlockchainConfig";
import { AdditionalJsonRpcRequestKeys } from "@theqrl/qrl-wallet-provider/utils";

import type { PhishingCheckResult } from "../phishing/phishingDetector";

export type DAppRequestType = {
  method: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  params?: any;
  requestData?: AdditionalJsonRpcRequestKeys;
  phishingResult?: PhishingCheckResult;
  // UUID minted by the middleware when the request enters the approval flow;
  // the popup must echo it on the DAPP_RESPONSE so a stale response cannot
  // satisfy a different pending request.
  requestId?: string;
  // Chain authorized by the service worker when the request entered the
  // approval flow. Approval components revalidate this immediately before a
  // signing or broadcast operation so a later global chain change cannot
  // redirect the request.
  authorizedChainId?: string;
};

export type DAppResponseType = {
  method: string;
  action: string;
  hasApproved: boolean;
  // Echo of DAppRequestType.requestId. Required for the middleware to accept
  // the response.
  requestId?: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  response?: any;
};

/**
 * Sent by the approval screen, with the `requestId`, when the user has
 * confirmed a request and the wallet starts acting on it (signing, waiting
 * for a Ledger device, broadcasting). The service worker stops the response
 * timer of that request: from here on the answer is the screen's
 * `DAPP_RESPONSE` or the closing of its lifecycle port. CIPH-QRLWEXT-14.
 */
export const DAPP_APPROVAL_STARTED_MESSAGE = "QRL_WALLET_DAPP_APPROVAL_STARTED";

export const CAVEAT_TYPES = Object.freeze({
  RESTRICT_RETURNED_ACCOUNTS: "restrictReturnedAccounts",
  RESTRICT_NETWORK_SWITCHING: "restrictNetworkSwitching",
});

type CaveatsTypeType = (typeof CAVEAT_TYPES)[keyof typeof CAVEAT_TYPES];

type Caveat = {
  type: CaveatsTypeType;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  value: any;
};

export const PARENT_CAPABILITIES = Object.freeze({
  QRL_ACCOUNTS: "qrl_accounts",
  QRL_CHAINS: "qrl_chains",
});

type ParentCapabilityType =
  (typeof PARENT_CAPABILITIES)[keyof typeof PARENT_CAPABILITIES];

export type Permission = {
  invoker: string;
  parentCapability: ParentCapabilityType;
  caveats: Caveat[];
};

export type ConnectedAccountsDataType = {
  urlOrigin: string;
  accounts: string[];
  blockchains: BlockchainDataType[];
  permissions: Permission[];
};

export type TokenContractType = {
  address: string;
  symbol: string;
  decimals: number;
  image: string;
};

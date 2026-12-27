import {
  JsonRpcRequest,
  providerErrors,
  rpcErrors,
} from "@theqrl/qrl-wallet-provider";
import { RESTRICTED_METHODS } from "../constants/requestConstants";
import StorageUtil from "@/utilities/storageUtil";
import { MAX_SAFE_CHAIN_ID } from "@/constants/blockchain";
import { BlockchainDataType } from "@/configuration/qrlBlockchainConfig";
import AddressUtil from "@/utilities/addressUtil";
import { isSafeImageUrl } from "@/utilities/remoteUrlUtil";
import { buildGrantPermissions } from "@/utilities/grantUtil";
import { z } from "zod";
import {
  DAppRequestType,
  PARENT_CAPABILITIES,
} from "../middlewares/middlewareTypes";
import {
  callDataProblem,
  withCallDataAsData,
} from "./dappTransactionCallData";
import { parseDAppTransaction } from "./dappTransactionRequest";
import { readPersonalSignMessage } from "./personalSignMessage";
import {
  isSupportedTransactionType,
  unsupportedTransactionTypeMessage,
} from "./dappTransactionType";

export const TYPED_DATA_V4_UNSUPPORTED_MESSAGE =
  "qrl_signTypedData_v4 is not supported by this wallet version.";

const getFromAddress = (req: JsonRpcRequest<JsonRpcRequest>) => {
  switch (req.method) {
    case RESTRICTED_METHODS.QRL_SEND_TRANSACTION:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return req.params?.[0]?.from ?? "";
    case RESTRICTED_METHODS.WALLET_GET_CAPABILITIES:
    case RESTRICTED_METHODS.QRL_SIGN_TYPED_DATA_V4:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return req.params?.[0];
    case RESTRICTED_METHODS.PERSONAL_SIGN:
      // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
      return req.params?.[1];
  }
};

export const checkAccountHasBeenAuthorized = async (
  req: JsonRpcRequest<JsonRpcRequest>,
) => {
  const fromAddress: unknown = getFromAddress(req);
  const urlOrigin = new URL(req?.senderData?.url ?? "").origin;
  const connectedAccounts =
    await StorageUtil.getDAppsConnectedAccountsData(urlOrigin);
  // Addresses are compared without regard to case: a site may name a granted
  // account in lower case. The account is returned as the grant holds it, and
  // that form is what the approval shows and signs with. CIPH-QRLWEXT-39.
  const authorizedAccount =
    typeof fromAddress === "string" && fromAddress !== ""
      ? connectedAccounts?.accounts.find(
          (account) =>
            typeof account === "string" &&
            account.toLowerCase() === fromAddress.toLowerCase(),
        )
      : undefined;
  return {
    canProceed: authorizedAccount !== undefined,
    proceedError: providerErrors.unauthorized({
      message: `The requested account ${String(fromAddress)} has not been authorized by the user.`,
    }),
    authorizedAccount,
  };
};

/**
 * A send request is checked field by field and brought to one canonical
 * form before the user is asked. `to`, `value`, `gas` and `data` that do not
 * have the expected type are refused, as is a request that is neither a
 * transfer, a contract call nor a deployment with code, and one that names a
 * chain other than the one it is authorized for. CIPH-QRLWEXT-17.
 */
export const checkTransactionFields = (
  req: JsonRpcRequest<JsonRpcRequest>,
  options: { authorizedAccount?: string; authorizedChainId?: string } = {},
) => {
  // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
  const request: unknown = req.params?.[0];
  const withData: unknown = withCallDataAsData(request);
  // The sender is the account the grant holds, in the form it is stored:
  // the site's spelling of it was matched without regard to case.
  const parsed = parseDAppTransaction(
    options.authorizedAccount !== undefined &&
      typeof withData === "object" &&
      withData !== null &&
      !Array.isArray(withData)
      ? { ...withData, from: options.authorizedAccount }
      : withData,
  );
  if (!parsed.ok) {
    return {
      canProceed: false as const,
      proceedError: rpcErrors.invalidParams({ message: parsed.problem }),
    };
  }
  const requestedChainId: unknown =
    typeof request === "object" && request !== null
      ? Reflect.get(request, "chainId")
      : undefined;
  if (requestedChainId !== undefined && requestedChainId !== null) {
    const normalized = normalizeChainId(requestedChainId);
    if (
      !normalized ||
      (options.authorizedChainId !== undefined &&
        normalized !== normalizeChainId(options.authorizedChainId))
    ) {
      return {
        canProceed: false as const,
        proceedError: rpcErrors.invalidParams({
          message: `The transaction names chain ${JSON.stringify(requestedChainId)}, which is not the active wallet chain.`,
        }),
      };
    }
  }
  return {
    canProceed: true as const,
    proceedError: undefined,
    transaction: {
      ...parsed.transaction,
      // Exactly as the grant holds it: the wallet looks its key up by it.
      from: options.authorizedAccount ?? parsed.transaction.from,
    },
    kind: parsed.kind,
  };
};

/**
 * `personal_sign` signs a string. Anything else, and a `0x` hex string of odd
 * length, which encodes no bytes, is refused before the user is asked.
 */
export const checkPersonalSignMessage = (
  req: JsonRpcRequest<JsonRpcRequest>,
) => {
  // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
  const message: unknown = req.params?.[0];
  if (readPersonalSignMessage(message) !== undefined) {
    return { canProceed: true, proceedError: undefined };
  }
  return {
    canProceed: false,
    proceedError: rpcErrors.invalidParams({
      message:
        typeof message === "string"
          ? "The message is a hex string of odd length."
          : "Expected the message to sign as a string.",
    }),
  };
};

/**
 * A send request names the chain's one transaction type or none. Another
 * type is refused here, before the user is asked to approve a transaction
 * that cannot be signed.
 */
export const checkTransactionTypeIsSupported = (
  req: JsonRpcRequest<JsonRpcRequest>,
) => {
  // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
  const type: unknown = req.params?.[0]?.type;
  if (isSupportedTransactionType(type)) {
    return { canProceed: true, proceedError: undefined };
  }
  return {
    canProceed: false,
    proceedError: rpcErrors.invalidParams({
      message: unsupportedTransactionTypeMessage(type),
    }),
  };
};

/**
 * A send request names its call data once: as `data`, as `input`, or as
 * both with the same bytes. Two that differ are refused here, before the
 * user is asked: the wallet could only guess which one to show and sign.
 */
export const checkTransactionCallData = (
  req: JsonRpcRequest<JsonRpcRequest>,
) => {
  // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime for this RPC method
  const problem = callDataProblem(req.params?.[0]);
  if (problem === undefined) {
    return { canProceed: true, proceedError: undefined };
  }
  return {
    canProceed: false,
    proceedError: rpcErrors.invalidParams({ message: problem }),
  };
};

export const normalizeChainId = (chainId: unknown): string | undefined => {
  if (
    (typeof chainId !== "string" && typeof chainId !== "number" &&
      typeof chainId !== "bigint") ||
    (typeof chainId === "number" && !Number.isSafeInteger(chainId))
  ) {
    return undefined;
  }

  try {
    const value = BigInt(chainId);
    if (value <= 0n || value > BigInt(MAX_SAFE_CHAIN_ID)) return undefined;
    return `0x${value.toString(16)}`;
  } catch {
    return undefined;
  }
};

const getTypedDataChainId = (req: JsonRpcRequest<JsonRpcRequest>) => {
  // @ts-expect-error - params is typed as JsonRpcParams but is an array at runtime
  const rawTypedData = req.params?.[1];
  if (typeof rawTypedData === "string") {
    try {
      return { isValid: true, chainId: JSON.parse(rawTypedData)?.domain?.chainId };
    } catch {
      return { isValid: false, chainId: undefined };
    }
  }
  return { isValid: true, chainId: rawTypedData?.domain?.chainId };
};

/**
 * Enforce the account and chain capability granted to a dApp origin.
 * Typed-data requests are bound to domain.chainId when present; all other
 * sensitive requests are bound to the active chain.
 */
export const checkAccountAndChainHaveBeenAuthorized = async (
  req: JsonRpcRequest<JsonRpcRequest>,
  expectedChainId?: string,
) => {
  const accountResult = await checkAccountHasBeenAuthorized(req);
  if (!accountResult.canProceed) return accountResult;

  const origin = new URL(req?.senderData?.url ?? "").origin;
  const connectedData = await StorageUtil.getDAppsConnectedAccountsData(origin);
  const activeChainId = normalizeChainId(
    (await StorageUtil.getActiveBlockChain())?.chainId,
  );
  const typedDataChain =
    req.method === RESTRICTED_METHODS.QRL_SIGN_TYPED_DATA_V4
      ? getTypedDataChainId(req)
      : { isValid: true, chainId: undefined };
  if (!typedDataChain.isValid) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: "The wallet cannot parse the typed-data request.",
      }),
    };
  }
  const declaredTypedDataChainId = typedDataChain.chainId;
  const hasDeclaredTypedDataChain =
    declaredTypedDataChainId !== undefined && declaredTypedDataChainId !== null;
  const effectiveChainId = normalizeChainId(
    expectedChainId ??
      (hasDeclaredTypedDataChain ? declaredTypedDataChainId : activeChainId),
  );

  if (!effectiveChainId) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: "The request contains an invalid chain ID.",
      }),
    };
  }

  // A typed signature for another chain is too easy to misread in an approval
  // tied to the active wallet network. Require an explicit switch first.
  if (
    (hasDeclaredTypedDataChain || expectedChainId !== undefined) &&
    effectiveChainId !== activeChainId
  ) {
    return {
      canProceed: false,
      proceedError: providerErrors.unauthorized({
        message: `The authorized request chain ${effectiveChainId} is not the active wallet chain.`,
      }),
    };
  }

  const isAuthorized = (connectedData?.blockchains ?? []).some(
    (chain) => normalizeChainId(chain.chainId) === effectiveChainId,
  );
  if (!isAuthorized) {
    return {
      canProceed: false,
      proceedError: providerErrors.unauthorized({
        message: `The requesting site is not authorized to use chain ${effectiveChainId}.`,
      }),
    };
  }

  return {
    canProceed: true,
    proceedError: undefined,
    authorizedChainId: effectiveChainId,
    authorizedAccount: accountResult.authorizedAccount,
  };
};

export const revalidateAuthorizedDAppRequest = async (
  request: DAppRequestType | undefined,
) => {
  if (!request?.authorizedChainId || !request.requestData?.senderData) {
    return {
      canProceed: false,
      proceedError: providerErrors.unauthorized({
        message: "The approval request is missing its authorized chain context.",
      }),
    };
  }

  return checkAccountAndChainHaveBeenAuthorized(
    {
      id: request.requestId,
      jsonrpc: "2.0",
      method: request.method,
      params: request.params,
      senderData: request.requestData.senderData,
    } as JsonRpcRequest<JsonRpcRequest>,
    request.authorizedChainId,
  );
};

/**
 * Parses a URL a dApp offers for a chain and returns it in the normalised
 * form `new URL` gives, or undefined when the wallet would not use it: HTTPS,
 * or HTTP to localhost / 127.0.0.1, without credentials. Callers take the
 * returned string, not the input: `new URL` trims surrounding whitespace that
 * the HTTP provider refuses, so the input itself can pass this check and
 * still not open.
 */
export const parseAcceptableUrl = (urlString: string): string | undefined => {
  try {
    const url = new URL(urlString);

    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      url.hostname.length === 0 ||
      url.pathname.length === 0 ||
      url.hostname !== decodeURIComponent(url.hostname) ||
      url.username !== "" ||
      url.password !== ""
    ) {
      return undefined;
    }

    const isAllowed =
      url.hostname === "localhost" ||
      url.hostname === "127.0.0.1" ||
      url.protocol === "https:";
    return isAllowed ? url.href : undefined;
  } catch {
    return undefined;
  }
};

export const isAcceptableUrl = (urlString: string) =>
  parseAcceptableUrl(urlString) !== undefined;

/** The first of a chain's RPC URLs the wallet would use, normalised. */
export const firstAcceptableUrl = (urls: readonly string[] = []) => {
  for (const url of urls) {
    const parsed = parseAcceptableUrl(url);
    if (parsed !== undefined) return parsed;
  }
  return undefined;
};

const isStringList = (value: unknown): boolean =>
  Array.isArray(value) &&
  value.every((item: unknown) => typeof item === "string");

export const checkWalletAddQrlChainParams = async (
  chainData: BlockchainDataType,
  hasInternalKeys: boolean = false,
) => {
  if (!chainData || typeof chainData !== "object") {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected an object parameter. Received: ${JSON.stringify(
          chainData,
        )}`,
      }),
    };
  }

  const internalKeys = [
    "defaultRpcUrl",
    "defaultBlockExplorerUrl",
    "defaultIconUrl",
    "isTestnet",
    "defaultWsRpcUrl",
    "isCustomChain",
    "qrnsRegistryAddress",
  ];
  const allowedKeys = [
    "chainName",
    "chainId",
    "nativeCurrency",
    "rpcUrls",
    "blockExplorerUrls",
    "iconUrls",
    ...(hasInternalKeys ? internalKeys : []),
  ];
  const extraKeys = Object.keys(chainData).filter((key) => {
    return !allowedKeys.includes(key);
  });
  if (extraKeys.length) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Received unexpected keys on object parameter. Unsupported keys: ${extraKeys}`,
      }),
    };
  }

  const qrnsRegistryAddress = chainData?.qrnsRegistryAddress;
  if (
    qrnsRegistryAddress !== undefined &&
    (typeof qrnsRegistryAddress !== "string" ||
      !AddressUtil.isQrlAddress(qrnsRegistryAddress))
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected 64-byte Q-prefixed 'qrnsRegistryAddress'. Received: ${qrnsRegistryAddress}`,
      }),
    };
  }

  const chainId = chainData?.chainId;
  if (
    typeof chainId !== "string" ||
    !/^0x[1-9a-f]+[0-9a-f]*$/iu.test(chainId.toLowerCase())
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected 0x-prefixed, unpadded, non-zero hexadecimal string 'chainId'. Received: ${chainId}`,
      }),
    };
  }
  const chainIdNumber = parseInt(chainId, 16);
  if (
    !Number.isSafeInteger(chainIdNumber) ||
    chainIdNumber < 0 ||
    chainIdNumber > MAX_SAFE_CHAIN_ID
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Invalid chain ID "${chainId}": numerical value should be in the inclusive range of 0 and ${MAX_SAFE_CHAIN_ID}. Received: ${chainId}`,
      }),
    };
  }

  const chainName = chainData?.chainName;
  if (typeof chainName !== "string" || !chainName) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected non-empty string 'chainName'. Received: ${chainName}`,
      }),
    };
  }

  // Every RPC URL has to pass the URL policy, not only one of them: any of
  // them can become the endpoint in use. CIPH-QRLWEXT-19.
  const rpcUrls = chainData?.rpcUrls;
  if (
    !rpcUrls ||
    !isStringList(rpcUrls) ||
    rpcUrls.length === 0 ||
    // The wallet's own chain form stores the list as it is, so every URL in
    // it has to pass. A site's request needs one URL that passes: the
    // approval stores only the URLs that do, and shows the one in use.
    (hasInternalKeys
      ? !rpcUrls.every((rpcUrl) => isAcceptableUrl(rpcUrl))
      : !rpcUrls.some((rpcUrl) => isAcceptableUrl(rpcUrl)))
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected an array of valid string HTTPS urls 'rpcUrls' (HTTP only for localhost). Received: ${rpcUrls}`,
      }),
    };
  }
  // The wallet's own chain form names the endpoint in use. It has to pass the
  // same policy and be one of the listed URLs.
  if (hasInternalKeys) {
    const defaultRpcUrl: unknown = chainData?.defaultRpcUrl;
    const parsedDefault =
      typeof defaultRpcUrl === "string"
        ? parseAcceptableUrl(defaultRpcUrl)
        : undefined;
    if (
      parsedDefault === undefined ||
      !rpcUrls.some((rpcUrl) => parseAcceptableUrl(rpcUrl) === parsedDefault)
    ) {
      return {
        canProceed: false,
        proceedError: rpcErrors.invalidParams({
          message: `Expected the default RPC url to be one of the valid HTTPS urls 'rpcUrls' (HTTP only for localhost). Received: ${String(defaultRpcUrl)}`,
        }),
      };
    }
  }

  const nativeCurrency = chainData?.nativeCurrency;
  if (nativeCurrency !== null) {
    if (typeof nativeCurrency !== "object" || Array.isArray(nativeCurrency)) {
      return {
        canProceed: false,
        proceedError: rpcErrors.invalidParams({
          message: `Expected null or object 'nativeCurrency'. Received: ${nativeCurrency}`,
        }),
      };
    }
    if (nativeCurrency.decimals !== 18) {
      return {
        canProceed: false,
        proceedError: rpcErrors.invalidParams({
          message: `Expected the number 18 for 'nativeCurrency.decimals' when 'nativeCurrency' is provided. Received: ${nativeCurrency.decimals}`,
        }),
      };
    }
    if (!nativeCurrency.symbol || typeof nativeCurrency.symbol !== "string") {
      return {
        canProceed: false,
        proceedError: rpcErrors.invalidParams({
          message: `Expected a string 'nativeCurrency.symbol'. Received: ${nativeCurrency.symbol}`,
        }),
      };
    }
  }
  if (
    nativeCurrency?.name !== undefined &&
    typeof nativeCurrency.name !== "string"
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected a string 'nativeCurrency.name'. Received: ${String(nativeCurrency.name)}`,
      }),
    };
  }
  // The approval screen lists these as text. A value that is not an array of
  // strings cannot be shown and cannot be stored as a list.
  for (const key of ["blockExplorerUrls", "iconUrls"] as const) {
    const urls: unknown = chainData[key];
    if (urls !== undefined && !isStringList(urls)) {
      return {
        canProceed: false,
        proceedError: rpcErrors.invalidParams({
          message: `Expected an array of strings for '${key}'.`,
        }),
      };
    }
  }

  // An icon URL is requested from the extension origin every time the chain
  // is shown. One the wallet would not request (http:, a private or loopback
  // host, another scheme) is dropped here, so it is neither shown in the
  // approval nor stored. The wallet's own form may also name a packaged
  // icon. CIPH-QRLWEXT-18.
  if (Array.isArray(chainData.iconUrls)) {
    chainData.iconUrls = chainData.iconUrls.filter((iconUrl) =>
      isSafeImageUrl(iconUrl, { allowBundledAsset: hasInternalKeys }),
    );
  }

  const ticker = nativeCurrency?.symbol;
  if (
    ticker &&
    (typeof ticker !== "string" || ticker.length < 1 || ticker.length > 6)
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected 1-6 character string 'nativeCurrency.symbol'. Received: ${ticker}`,
      }),
    };
  }

  const blockchains = await StorageUtil.getAllBlockChains();
  const existingChain = blockchains.find((chain) => chain.chainId === chainId);
  if (existingChain && existingChain?.nativeCurrency?.symbol !== ticker) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `nativeCurrency.symbol does not match currency symbol for a network the user already has added with the same chainId. Received: ${ticker}`,
      }),
    };
  }

  return {
    canProceed: true,
    proceedError: undefined,
  };
};

export const checkUrlOriginHasBeenConnected = async (url: string) => {
  const urlOrigin = new URL(url).origin;
  const connectedAccounts =
    (await StorageUtil.getDAppsConnectedAccountsData(urlOrigin))?.accounts ??
    [];
  const hasConnectedAccounts = connectedAccounts.length > 0;
  return {
    canProceed: hasConnectedAccounts,
    proceedError: providerErrors.unauthorized({
      message: "The dApp is not connected to the QRL Web3 Wallet.",
    }),
  };
};

export const checkWalletSwitchQrlChainParams = async (paramObject: {
  chainId: string;
}) => {
  if (!paramObject || typeof paramObject !== "object") {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected single, object parameter. Received: ${JSON.stringify(
          paramObject,
        )}`,
      }),
    };
  }

  const allowedKeys = ["chainId"];
  const extraKeys = Object.keys(paramObject).filter((key) => {
    return !allowedKeys.includes(key);
  });
  if (extraKeys.length) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Received unexpected keys on object parameter. Unsupported keys: ${extraKeys}`,
      }),
    };
  }

  const chainId = paramObject?.chainId;
  if (
    typeof chainId !== "string" ||
    !/^0x[1-9a-f]+[0-9a-f]*$/iu.test(chainId.toLowerCase())
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Expected 0x-prefixed, unpadded, non-zero hexadecimal string 'chainId'. Received: ${chainId}`,
      }),
    };
  }
  const chainIdNumber = parseInt(chainId, 16);
  if (
    !Number.isSafeInteger(chainIdNumber) ||
    chainIdNumber < 0 ||
    chainIdNumber > MAX_SAFE_CHAIN_ID
  ) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams({
        message: `Invalid chain ID "${chainId}": numerical value should be in the inclusive range of 0 and ${MAX_SAFE_CHAIN_ID}. Received: ${chainId}`,
      }),
    };
  }

  const blockchains = await StorageUtil.getAllBlockChains();
  const existingChain = blockchains.find(
    (chain) => chain.chainId.toLowerCase() === chainId.toLowerCase(),
  );
  if (!existingChain) {
    return {
      canProceed: false,
      proceedError: providerErrors.custom({
        code: 4902,
        message: `Unrecognized chain ID "${chainId}". Try adding the chain using ${RESTRICTED_METHODS.WALLET_ADD_QRL_CHAIN} first.`,
      }),
    };
  }

  return {
    canProceed: true,
    proceedError: undefined,
  };
};

const WatchAssetParamsSchema = z.object({
  type: z
    .string({ message: "Asset type should be QRC20." })
    .refine((type) => type.toLowerCase() === "qrc20", {
      message: "Asset type should be QRC20.",
    }),
  options: z.object(
    {
      address: z
        .string({ message: "Invalid address: not a string." })
        .refine((address) => AddressUtil.isQrlAddress(address), {
          message: "Invalid address: not a QRL address.",
        })
        .transform((address) => AddressUtil.toChecksumQrlAddress(address)),
      symbol: z
        .string({ message: "Invalid symbol: not a string." })
        .min(1, { message: "Must specify address, symbol, and decimals." })
        .superRefine((symbol, context) => {
          if (symbol.length > 11) {
            context.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid symbol '${symbol}': longer than 11 characters.`,
            });
          }
        }),
      // 0 is a valid number of decimals. A decimal string is accepted for
      // the sites that send one, and stored as the number it stands for.
      decimals: z
        .union([z.number(), z.string().regex(/^\d{1,3}$/)], {
          message: "Invalid decimals: not a whole number.",
        })
        .transform((decimals) => Number(decimals))
        .superRefine((decimals, context) => {
          if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36) {
            context.addIssue({
              code: z.ZodIssueCode.custom,
              message: `Invalid decimals '${decimals}': must be a whole number, 0 <= decimals <= 36.`,
            });
          }
        }),
      image: z
        .string({ message: "Invalid image: not a string." })
        .nullish()
        // The image is requested from the extension origin every time the
        // token is listed: only a public https: URL, an ipfs: reference or
        // a data:image URL is accepted. CIPH-QRLWEXT-18.
        .refine((image) => !image || isSafeImageUrl(image), {
          message:
            "Invalid image: expected an https: URL to a public host, an ipfs: URL or a data:image URL.",
        })
        .transform((image) => image ?? ""),
    },
    { message: "Must specify address, symbol, and decimals." },
  ),
});

export type WatchAssetParams = z.infer<typeof WatchAssetParamsSchema>;

/**
 * Checks `wallet_watchAsset` parameters against a schema and returns them in
 * the form the approval shows and stores: the address in checksum form and
 * the decimals as an integer from 0 to 36. CIPH-QRLWEXT-15, CIPH-QRLWEXT-39.
 */
export const checkWalletWatchAssetParams = async (paramObject: unknown) => {
  if (
    !paramObject ||
    typeof paramObject !== "object" ||
    Array.isArray(paramObject)
  ) {
    return {
      canProceed: false as const,
      proceedError: rpcErrors.invalidParams({
        message: `Expected single, object parameter. Received: ${JSON.stringify(
          paramObject,
        )}`,
      }),
    };
  }

  const assetType: unknown = Reflect.get(paramObject, "type");
  if (typeof assetType !== "string" || assetType.toLowerCase() !== "qrc20") {
    return {
      canProceed: false as const,
      proceedError: rpcErrors.invalidParams({
        message: "Asset type should be QRC20.",
      }),
    };
  }

  const options: unknown = Reflect.get(paramObject, "options");
  const isMissing = (value: unknown) =>
    value === undefined || value === null || value === "";
  if (
    typeof options === "object" &&
    options !== null &&
    (isMissing(Reflect.get(options, "address")) ||
      isMissing(Reflect.get(options, "decimals")) ||
      isMissing(Reflect.get(options, "symbol")))
  ) {
    return {
      canProceed: false as const,
      proceedError: rpcErrors.invalidParams({
        message: "Must specify address, symbol, and decimals.",
      }),
    };
  }

  const parsed = WatchAssetParamsSchema.safeParse(paramObject);
  if (!parsed.success) {
    return {
      canProceed: false as const,
      proceedError: rpcErrors.invalidParams({
        message:
          parsed.error.issues[0]?.message ??
          "The asset parameters are not valid.",
      }),
    };
  }

  return {
    canProceed: true as const,
    proceedError: undefined,
    watchAssetParams: parsed.data,
  };
};

export const checkWalletRequestPermissionParams = async (paramObject: {
  [k: string]: unknown;
}) => {
  const isAnObject =
    Boolean(paramObject) &&
    typeof paramObject === "object" &&
    !Array.isArray(paramObject);
  if (!isAnObject) {
    return {
      canProceed: false,
      proceedError: rpcErrors.invalidParams(),
    };
  }
  const allowedCapabilities: string[] = Object.values(PARENT_CAPABILITIES);
  const requestedCapability = Object.keys(paramObject)?.[0] ?? "";
  if (!allowedCapabilities.includes(requestedCapability)) {
    return {
      canProceed: false,
      proceedError: rpcErrors.methodNotFound({
        message: `The method "${requestedCapability}" does not exist / is not available.`,
      }),
    };
  }

  return {
    canProceed: true,
    proceedError: undefined,
  };
};

export const updateAccountsAndBlockchainsForUrlOrigin = async ({
  urlOrigin,
  accounts,
  blockchains,
}: {
  urlOrigin: string;
  accounts: string[];
  blockchains: BlockchainDataType[];
}) => {
  const origin = new URL(urlOrigin ?? "").origin;
  // A grant always names at least one account. A record with chains and no
  // accounts would pre-authorize those chains for a later connection, and
  // would make a site that was never connected look connected to
  // wallet_getPermissions. Without accounts the grant is removed instead.
  // CIPH-QRLWEXT-13.
  if (!Array.isArray(accounts) || accounts.length === 0) {
    await StorageUtil.clearDAppsConnectedAccountsData(origin);
    return [];
  }
  // Do not silently force-switch the globally-active chain when granting
  // permissions. The user approved the connect, not a chain change. If the
  // dApp needs a different chain, it can call wallet_switchQRLChain — which
  // will surface to the user via the popup (F-3).
  const permissions = buildGrantPermissions(origin, accounts, blockchains);
  await StorageUtil.setDAppsConnectedAccountsData({
    urlOrigin: origin,
    accounts: [...accounts],
    blockchains: [...blockchains],
    permissions,
  });
  return accounts;
};

export const includeChainForUrlOrigin = async ({
  urlOrigin,
  chainId,
}: {
  urlOrigin: string;
  chainId: string;
}) => {
  const origin = new URL(urlOrigin ?? "").origin;
  const dAppConnectedData =
    await StorageUtil.getDAppsConnectedAccountsData(origin);
  // Only an origin that holds a grant, with accounts, can be given a chain.
  if (!dAppConnectedData?.accounts?.length) return;
  const allBlockchains = await StorageUtil.getAllBlockChains();
  const blockchain = allBlockchains.find(
    (chain) => chain?.chainId?.toLowerCase() === chainId?.toLowerCase(),
  );
  const isAdditionRequired = !(dAppConnectedData?.blockchains ?? []).find(
    (chain) =>
      chain.chainId?.toLowerCase() === blockchain?.chainId?.toLowerCase(),
  );
  const updatedBlockchains = [
    ...(dAppConnectedData?.blockchains ?? []),
    ...(isAdditionRequired && blockchain ? [blockchain] : []),
  ];

  await updateAccountsAndBlockchainsForUrlOrigin({
    urlOrigin: origin,
    accounts: dAppConnectedData?.accounts ?? [],
    blockchains: updatedBlockchains,
  });
};

export const excludeChainForUrlOrigin = async ({
  urlOrigin,
  chainId,
}: {
  urlOrigin: string;
  chainId: string;
}) => {
  const origin = new URL(urlOrigin ?? "").origin;
  const dAppConnectedData =
    await StorageUtil.getDAppsConnectedAccountsData(origin);
  if (!dAppConnectedData?.accounts?.length) return;
  const updatedBlockchains =
    dAppConnectedData?.blockchains?.filter(
      (chain) => chain?.chainId?.toLowerCase() !== chainId.toLowerCase(),
    ) ?? [];

  await updateAccountsAndBlockchainsForUrlOrigin({
    urlOrigin: origin,
    accounts: dAppConnectedData?.accounts ?? [],
    blockchains: updatedBlockchains,
  });
};

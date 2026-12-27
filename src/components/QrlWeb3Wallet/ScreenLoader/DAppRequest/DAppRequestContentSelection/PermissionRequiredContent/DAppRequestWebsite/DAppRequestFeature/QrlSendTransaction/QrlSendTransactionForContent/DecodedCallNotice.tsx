import { QRL_ZERO_ADDRESS } from "@/constants/address";
import { NOT_QRC_721_ERROR } from "@/constants/nftToken";
import {
  DECODED_CALL_KINDS,
  formatTokenAmount,
  type DecodedCall,
} from "@/scripts/utils/dappCallDataDecoder";
import { useStore } from "@/stores/store";
import { TriangleAlert } from "lucide-react";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

type DecodedCallNoticeProps = {
  decodedCall: DecodedCall;
  /** The contract the call goes to: the token the statement is about. */
  contractAddress: string;
};

type TokenUnits = { symbol: string; decimals: number };

// What the contract answered when asked whether it is an NFT collection.
// "pending" until it answers, "unknown" when the question could not be
// asked or its answer could not be read.
type NftLookup = "pending" | "nft" | "notNft" | "unknown";

const isApprove = (decodedCall: DecodedCall) =>
  decodedCall.kind === DECODED_CALL_KINDS.APPROVE;

/**
 * Says in words what a recognised token call does, with a warning: an
 * approval hands another address the right to move the user's tokens, and
 * the call data alone does not say so to someone who cannot read it.
 * CIPH-QRLWEXT-2.
 */
const DecodedCallNotice = observer(
  ({ decodedCall, contractAddress }: DecodedCallNoticeProps) => {
    const { t } = useTranslation();
    const { qrlStore } = useStore();
    const [tokenUnits, setTokenUnits] = useState<TokenUnits>();
    const [nftLookup, setNftLookup] = useState<NftLookup>("pending");
    const needsStandard = isApprove(decodedCall);

    // The token's symbol and decimals come from the contract, when it
    // answers. Without them the amount is shown in the token's smallest
    // unit, exactly as the call carries it.
    useEffect(() => {
      const lookup = { isCurrent: true };
      setTokenUnits(undefined);
      if (!contractAddress) return;
      void (async () => {
        try {
          const { token } = await qrlStore.getQrc20TokenDetails(contractAddress);
          if (!lookup.isCurrent || !token) return;
          const decimals = Number(token.decimals);
          if (Number.isInteger(decimals) && decimals >= 0 && decimals <= 36) {
            setTokenUnits({ symbol: token.symbol, decimals });
          }
        } catch {
          // The amount stays in the smallest unit.
        }
      })();
      return () => {
        lookup.isCurrent = false;
      };
    }, [contractAddress, qrlStore]);

    // approve(address,uint256) is the call of a QRC-20 token and of an NFT
    // collection alike: the second argument is an amount for the one and a
    // token ID for the other. The contract is asked which it is, and until
    // it answers, or when it could not be asked, the statement names both
    // readings: the allowance wording needs the answer "not an NFT
    // collection", and the token's units alone do not stand in for it.
    useEffect(() => {
      const lookup = { isCurrent: true };
      setNftLookup("pending");
      if (!contractAddress || !needsStandard) return;
      void (async () => {
        try {
          const { collection, error } =
            await qrlStore.getNftCollectionDetails(contractAddress);
          if (!lookup.isCurrent) return;
          if (collection !== undefined) {
            setNftLookup("nft");
          } else {
            // Only the contract's own "no" counts as one. A lookup that
            // failed for any other reason leaves the standard unknown.
            setNftLookup(error === NOT_QRC_721_ERROR ? "notNft" : "unknown");
          }
        } catch {
          if (lookup.isCurrent) setNftLookup("unknown");
        }
      })();
      return () => {
        lookup.isCurrent = false;
      };
    }, [contractAddress, needsStandard, qrlStore]);

    const amountText = (amount: bigint) =>
      tokenUnits
        ? `${formatTokenAmount(amount, tokenUnits.decimals)} ${tokenUnits.symbol}`
        : t("dapp.decodedCall.smallestUnits", { amount: amount.toString() });

    let statement: string;
    let isHighRisk = false;
    switch (decodedCall.kind) {
      case DECODED_CALL_KINDS.APPROVE:
        if (nftLookup === "nft" && !tokenUnits) {
          // A token ID, however large, is one NFT and no allowance. Approving
          // the zero address is how an NFT's approval is withdrawn.
          statement =
            decodedCall.spender.toLowerCase() === QRL_ZERO_ADDRESS.toLowerCase()
              ? t("dapp.decodedCall.revokeNft", {
                  tokenId: decodedCall.amount.toString(),
                })
              : t("dapp.decodedCall.approveNft", {
                  spender: decodedCall.spender,
                  tokenId: decodedCall.amount.toString(),
                });
        } else if (decodedCall.isUnlimited) {
          // Without a known standard a value this large is read as the
          // worse of the two: an unlimited allowance.
          isHighRisk = true;
          statement = t("dapp.decodedCall.approveUnlimited", {
            spender: decodedCall.spender,
          });
        } else if (tokenUnits && nftLookup === "notNft") {
          statement = t("dapp.decodedCall.approve", {
            spender: decodedCall.spender,
            amount: amountText(decodedCall.amount),
          });
        } else {
          statement = t("dapp.decodedCall.approveUnknown", {
            spender: decodedCall.spender,
            amount: decodedCall.amount.toString(),
          });
        }
        break;
      case DECODED_CALL_KINDS.INCREASE_ALLOWANCE:
        isHighRisk = decodedCall.isUnlimited;
        statement = decodedCall.isUnlimited
          ? t("dapp.decodedCall.approveUnlimited", {
              spender: decodedCall.spender,
            })
          : t("dapp.decodedCall.increaseAllowance", {
              spender: decodedCall.spender,
              amount: amountText(decodedCall.amount),
            });
        break;
      case DECODED_CALL_KINDS.TRANSFER:
        statement = t("dapp.decodedCall.transfer", {
          recipient: decodedCall.recipient,
          amount: amountText(decodedCall.amount),
        });
        break;
      case DECODED_CALL_KINDS.TRANSFER_FROM:
        statement = t("dapp.decodedCall.transferFrom", {
          sender: decodedCall.sender,
          recipient: decodedCall.recipient,
          amount: decodedCall.amountOrTokenId.toString(),
        });
        break;
      case DECODED_CALL_KINDS.SET_APPROVAL_FOR_ALL:
        isHighRisk = decodedCall.approved;
        statement = decodedCall.approved
          ? t("dapp.decodedCall.setApprovalForAll", {
              operator: decodedCall.operator,
            })
          : t("dapp.decodedCall.revokeApprovalForAll", {
              operator: decodedCall.operator,
            });
        break;
    }

    return (
      <div
        className={
          isHighRisk
            ? "flex flex-col gap-1 rounded-md border border-destructive p-2 text-destructive"
            : "flex flex-col gap-1 rounded-md border border-yellow-500 p-2"
        }
        role="alert"
        data-testid="decoded-call-notice"
      >
        <div className="flex items-center gap-2 font-bold">
          <TriangleAlert className="h-4 w-4 shrink-0" />
          {isHighRisk
            ? t("dapp.decodedCall.titleUnlimited")
            : t("dapp.decodedCall.title")}
        </div>
        <div className="break-all">{statement}</div>
        <div className="text-xs">{t("dapp.decodedCall.warning")}</div>
      </div>
    );
  },
);

export default DecodedCallNotice;

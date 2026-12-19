import { keccak512 } from "@theqrl/web3-utils";
import { describe, expect, it } from "vitest";
import {
  ERC_721_ENUMERABLE_INTERFACE_ID,
  ERC_721_INTERFACE_ID,
} from "./nftToken";

function interfaceId(signatures: string[]) {
  const id = signatures
    .map((signature) => BigInt(keccak512(signature).slice(0, 10)))
    .reduce((a, b) => a ^ b, 0n);
  return `0x${id.toString(16).padStart(8, "0")}`;
}

describe("NFT interface IDs", () => {
  it("matches the Keccak-512 selectors of the core interface", () => {
    expect(
      interfaceId([
        "balanceOf(address)",
        "ownerOf(uint256)",
        "safeTransferFrom(address,address,uint256,bytes)",
        "safeTransferFrom(address,address,uint256)",
        "transferFrom(address,address,uint256)",
        "approve(address,uint256)",
        "setApprovalForAll(address,bool)",
        "getApproved(uint256)",
        "isApprovedForAll(address,address)",
      ]),
    ).toBe(ERC_721_INTERFACE_ID);
  });

  it("matches the Keccak-512 selectors of the enumerable extension", () => {
    expect(
      interfaceId([
        "totalSupply()",
        "tokenOfOwnerByIndex(address,uint256)",
        "tokenByIndex(uint256)",
      ]),
    ).toBe(ERC_721_ENUMERABLE_INTERFACE_ID);
  });
});

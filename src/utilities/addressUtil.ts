import { QRL_ADDRESS_LENGTH } from "@/constants/address";
import {
  isAddressString,
  toChecksumAddress,
} from "@theqrl/web3-validator";

class AddressUtil {
  static isQrlAddress(address: string): boolean {
    return isAddressString(address);
  }

  /**
   * True for the all-zero address. Nobody holds its key: what is sent to
   * it is lost.
   */
  static isZeroAddress(address: string): boolean {
    const trimmed = address.trim();
    return AddressUtil.isQrlAddress(trimmed) && /^Q0+$/i.test(trimmed);
  }

  /** True when both are valid QRL addresses and name the same account. */
  static isSameQrlAddress(first: string, second: string): boolean {
    const firstTrimmed = first.trim();
    const secondTrimmed = second.trim();
    return (
      AddressUtil.isQrlAddress(firstTrimmed) &&
      AddressUtil.isQrlAddress(secondTrimmed) &&
      firstTrimmed.toLowerCase() === secondTrimmed.toLowerCase()
    );
  }

  static isLegacyQrlAddress(address: string): boolean {
    return /^Q[0-9a-fA-F]{40}$/.test(address);
  }

  static normalizeQrlAddress(address: string): string {
    const trimmed = address.trim();
    if (!AddressUtil.isQrlAddress(trimmed)) {
      throw new Error(`Expected ${QRL_ADDRESS_LENGTH}-character QRL address`);
    }
    return AddressUtil.toChecksumQrlAddress(trimmed);
  }

  static toChecksumQrlAddress(address: string): string {
    const trimmed = address.trim();
    if (!AddressUtil.isQrlAddress(trimmed)) {
      throw new Error(`Expected ${QRL_ADDRESS_LENGTH}-character QRL address`);
    }
    return toChecksumAddress(trimmed);
  }

  static shortenQrlAddress(address: string, headLength = 10, tailLength = 8): string {
    if (address.length <= headLength + tailLength) {
      return address;
    }
    return `${address.slice(0, headLength)}...${address.slice(-tailLength)}`;
  }
}

export default AddressUtil;

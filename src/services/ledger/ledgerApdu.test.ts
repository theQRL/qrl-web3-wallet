import { describe, expect, it } from "vitest";
import { QRL_ADDRESS_BYTES, QRL_ADDRESS_LENGTH } from "@/constants/address";
import { LEDGER_CONFIG } from "@/constants/ledger";
import {
  packDerivationPath,
  getDerivationPath,
  splitIntoChunks,
  combineSignatureChunks,
  checkStatusWord,
  extractResponseData,
  createLedgerError,
  isRetryableError,
  isUserRejection,
  isWrongApp,
  parseQrlAddress,
  parsePublicKeyResponse,
  parseAppVersion,
  parseAppName,
  hexToBuffer,
  bufferToHex,
  ML_DSA_87_PUBLIC_KEY_SIZE,
  getDerivationPathIndex,
  isCanonicalDerivationPath,
  MAX_DERIVATION_INDEX,
} from "./ledgerApdu";

describe("ledgerApdu", () => {
  describe("packDerivationPath", () => {
    it("should pack standard BIP-44 path correctly", () => {
      const path = "m/44'/238'/0'/0/0";
      const result = packDerivationPath(path);

      expect(result.length).toBe(21);
      // First byte: number of components (5)
      expect(result[0]).toBe(5);

      // 44' (hardened) = 44 + 0x80000000 = 0x8000002C
      expect(result.readUInt32BE(1)).toBe(0x8000002c);

      // 238' (hardened) = 238 + 0x80000000 = 0x800000EE
      expect(result.readUInt32BE(5)).toBe(0x800000ee);

      // 0' (hardened) = 0 + 0x80000000 = 0x80000000
      expect(result.readUInt32BE(9)).toBe(0x80000000);

      // 0 (not hardened)
      expect(result.readUInt32BE(13)).toBe(0);

      // 0 (not hardened)
      expect(result.readUInt32BE(17)).toBe(0);
    });

    it("should pack path with different index correctly", () => {
      const path = "m/44'/238'/0'/0/5";
      const result = packDerivationPath(path);

      expect(result.length).toBe(21);
      expect(result.readUInt32BE(17)).toBe(5);
    });

    it("should pack the highest unhardened index", () => {
      const result = packDerivationPath("m/44'/238'/0'/0/2147483647");

      expect(result.readUInt32BE(17)).toBe(0x7fffffff);
    });

    // CIPH-QRLWEXT-35: only the canonical path the wallet generates is
    // accepted. Each of these used to be packed, some as another path than
    // the text suggests.
    it.each([
      ["another account", "m/44'/238'/2'/0/0"],
      ["another coin type", "m/44'/60'/0'/0/0"],
      ["another purpose", "m/45'/238'/0'/0/0"],
      ["the change chain", "m/44'/238'/0'/1/0"],
      ["an unhardened path", "m/44/238/0/0/0"],
      ["no m/ prefix", "44'/238'/0'/0/0"],
      ["a prefix before m/", "x/m/44'/238'/0'/0/5"],
      ["too few components", "m/44'/238'/0'/0"],
      ["too many components", "m/44'/238'/0'/0/0/1"],
      ["a hardened index", "m/44'/238'/0'/0/0'"],
      ["trailing text", "m/44'/238'/0'/0/1junk"],
      ["exponent notation", "m/44'/238'/0'/0/1e9"],
      ["hex notation", "m/44'/238'/0'/0/0x10"],
      ["a fraction", "m/44'/238'/0'/0/1.9"],
      ["a negative index", "m/44'/238'/0'/0/-1"],
      ["a leading zero", "m/44'/238'/0'/0/01"],
      ["an index in the hardened range", "m/44'/238'/0'/0/2147483648"],
      ["an index beyond 32 bits", "m/44'/238'/0'/0/4294967296"],
      ["a non-numeric index", "m/44'/238'/0'/0/abc"],
      ["an empty index", "m/44'/238'/0'/0/"],
      ["surrounding space", " m/44'/238'/0'/0/0 "],
      ["a trailing newline", "m/44'/238'/0'/0/0\n"],
      ["an empty string", ""],
    ])("should refuse %s", (_what, path) => {
      expect(() => packDerivationPath(path)).toThrow("Invalid derivation path");
      expect(isCanonicalDerivationPath(path)).toBe(false);
    });

    it("should refuse a path that is not a string", () => {
      for (const path of [undefined, null, 0, {}, ["m/44'/238'/0'/0/0"]]) {
        expect(() => packDerivationPath(path as unknown as string)).toThrow(
          "Invalid derivation path"
        );
        expect(isCanonicalDerivationPath(path)).toBe(false);
      }
    });
  });

  describe("getDerivationPathIndex", () => {
    it("should return the index of a canonical path", () => {
      expect(getDerivationPathIndex("m/44'/238'/0'/0/0")).toBe(0);
      expect(getDerivationPathIndex("m/44'/238'/0'/0/7")).toBe(7);
      expect(getDerivationPathIndex("m/44'/238'/0'/0/2147483647")).toBe(
        MAX_DERIVATION_INDEX
      );
    });

    it("should accept every path getDerivationPath generates", () => {
      for (const index of [0, 1, 9, 10, 99, 1000, MAX_DERIVATION_INDEX]) {
        const path = getDerivationPath(index);
        expect(isCanonicalDerivationPath(path)).toBe(true);
        expect(getDerivationPathIndex(path)).toBe(index);
      }
    });
  });

  describe("getDerivationPath", () => {
    it("should refuse an index that gives no canonical path", () => {
      for (const index of [-1, 1.5, NaN, Infinity, MAX_DERIVATION_INDEX + 1]) {
        expect(() => getDerivationPath(index)).toThrow(
          "Invalid derivation index"
        );
      }
    });

    it("should generate path for index 0", () => {
      const result = getDerivationPath(0);
      expect(result).toBe(`m/44'/${LEDGER_CONFIG.COIN_TYPE}'/0'/0/0`);
    });

    it("should generate path for index 5", () => {
      const result = getDerivationPath(5);
      expect(result).toBe(`m/44'/${LEDGER_CONFIG.COIN_TYPE}'/0'/0/5`);
    });

    it("should generate path for large index", () => {
      const result = getDerivationPath(999);
      expect(result).toBe(`m/44'/${LEDGER_CONFIG.COIN_TYPE}'/0'/0/999`);
    });
  });

  describe("splitIntoChunks", () => {
    it("should return single chunk for small data", () => {
      const data = Buffer.from("hello");
      const chunks = splitIntoChunks(data);

      expect(chunks.length).toBe(1);
      expect(chunks[0]).toEqual(data);
    });

    it("should split data into multiple chunks", () => {
      const data = Buffer.alloc(300, 0xaa);
      const chunks = splitIntoChunks(data, 100);

      expect(chunks.length).toBe(3);
      expect(chunks[0].length).toBe(100);
      expect(chunks[1].length).toBe(100);
      expect(chunks[2].length).toBe(100);
    });

    it("should handle data not evenly divisible by chunk size", () => {
      const data = Buffer.alloc(250, 0xbb);
      const chunks = splitIntoChunks(data, 100);

      expect(chunks.length).toBe(3);
      expect(chunks[0].length).toBe(100);
      expect(chunks[1].length).toBe(100);
      expect(chunks[2].length).toBe(50);
    });

    it("should return empty chunk for empty buffer", () => {
      const data = Buffer.alloc(0);
      const chunks = splitIntoChunks(data);

      expect(chunks.length).toBe(1);
      expect(chunks[0].length).toBe(0);
    });

    it("should use default max size of 255", () => {
      const data = Buffer.alloc(300, 0xcc);
      const chunks = splitIntoChunks(data);

      expect(chunks.length).toBe(2);
      expect(chunks[0].length).toBe(255);
      expect(chunks[1].length).toBe(45);
    });
  });

  describe("combineSignatureChunks", () => {
    it("should combine multiple chunks into single buffer", () => {
      const chunk1 = Buffer.from([0x01, 0x02, 0x03]);
      const chunk2 = Buffer.from([0x04, 0x05, 0x06]);
      const chunk3 = Buffer.from([0x07, 0x08]);

      const result = combineSignatureChunks([chunk1, chunk2, chunk3]);

      expect(result).toEqual(
        Buffer.from([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08])
      );
    });

    it("should return empty buffer for empty array", () => {
      const result = combineSignatureChunks([]);
      expect(result.length).toBe(0);
    });

    it("should return same buffer for single chunk", () => {
      const chunk = Buffer.from([0xaa, 0xbb, 0xcc]);
      const result = combineSignatureChunks([chunk]);

      expect(result).toEqual(chunk);
    });
  });

  describe("checkStatusWord", () => {
    it("should not throw for success status (0x9000)", () => {
      const response = Buffer.from([0x01, 0x02, 0x90, 0x00]);

      expect(() => checkStatusWord(response)).not.toThrow();
    });

    it("should throw for user rejection (0x6985)", () => {
      const response = Buffer.from([0x69, 0x85]);

      expect(() => checkStatusWord(response)).toThrow();
    });

    it("should throw for wrong app (0x6E00)", () => {
      const response = Buffer.from([0x6e, 0x00]);

      expect(() => checkStatusWord(response)).toThrow();
    });

    it("should throw for response too short", () => {
      const response = Buffer.from([0x90]);

      expect(() => checkStatusWord(response)).toThrow(
        "Invalid APDU response - too short"
      );
    });

    it("should throw with correct error message for known status codes", () => {
      const response = Buffer.from([0xb0, 0x05]); // TX_PARSING_FAIL

      try {
        checkStatusWord(response);
        expect(true).toBe(false); // Should not reach here
      } catch (error) {
        expect((error as { statusCode: number }).statusCode).toBe(0xb005);
      }
    });
  });

  describe("extractResponseData", () => {
    it("should extract data without status word", () => {
      const response = Buffer.from([0x01, 0x02, 0x03, 0x90, 0x00]);
      const data = extractResponseData(response);

      expect(data).toEqual(Buffer.from([0x01, 0x02, 0x03]));
    });

    it("should return empty buffer for minimal response", () => {
      const response = Buffer.from([0x90, 0x00]);
      const data = extractResponseData(response);

      expect(data.length).toBe(0);
    });

    it("should return empty buffer for response shorter than 2 bytes", () => {
      const response = Buffer.from([0x90]);
      const data = extractResponseData(response);

      expect(data.length).toBe(0);
    });
  });

  describe("createLedgerError", () => {
    it("should create error with all properties", () => {
      const error = createLedgerError(0x6985, "User rejected");

      expect(error.statusCode).toBe(0x6985);
      expect(error.message).toBe("User rejected");
      expect(error.retryable).toBe(false); // User rejection is not retryable
    });

    it("should mark retryable errors correctly", () => {
      const error = createLedgerError(0xb000, "Response length error");

      expect(error.retryable).toBe(true);
    });

    it("should handle zero status code", () => {
      const error = createLedgerError(0, "Generic error");

      expect(error.statusCode).toBe(0);
      expect(error.retryable).toBe(true);
    });
  });

  describe("isRetryableError", () => {
    it("should return false for user rejection", () => {
      expect(isRetryableError(LEDGER_CONFIG.STATUS.DENY)).toBe(false);
    });

    it("should return false for wrong app", () => {
      expect(isRetryableError(LEDGER_CONFIG.STATUS.CLA_NOT_SUPPORTED)).toBe(
        false
      );
    });

    it("should return false for unsupported instruction", () => {
      expect(isRetryableError(LEDGER_CONFIG.STATUS.INS_NOT_SUPPORTED)).toBe(
        false
      );
    });

    it("should return false for TX parsing failure", () => {
      expect(isRetryableError(LEDGER_CONFIG.STATUS.TX_PARSING_FAIL)).toBe(false);
    });

    it("should return true for other errors", () => {
      expect(isRetryableError(LEDGER_CONFIG.STATUS.WRONG_RESPONSE_LENGTH)).toBe(
        true
      );
      expect(isRetryableError(LEDGER_CONFIG.STATUS.SIGNATURE_FAIL)).toBe(true);
      expect(isRetryableError(0)).toBe(true);
    });
  });

  describe("isUserRejection", () => {
    it("should return true for DENY status", () => {
      expect(isUserRejection(LEDGER_CONFIG.STATUS.DENY)).toBe(true);
    });

    it("should return false for other statuses", () => {
      expect(isUserRejection(LEDGER_CONFIG.STATUS.OK)).toBe(false);
      expect(isUserRejection(LEDGER_CONFIG.STATUS.CLA_NOT_SUPPORTED)).toBe(
        false
      );
      expect(isUserRejection(0)).toBe(false);
    });
  });

  describe("isWrongApp", () => {
    it("should return true for CLA_NOT_SUPPORTED status", () => {
      expect(isWrongApp(LEDGER_CONFIG.STATUS.CLA_NOT_SUPPORTED)).toBe(true);
    });

    it("should return false for other statuses", () => {
      expect(isWrongApp(LEDGER_CONFIG.STATUS.OK)).toBe(false);
      expect(isWrongApp(LEDGER_CONFIG.STATUS.DENY)).toBe(false);
      expect(isWrongApp(0)).toBe(false);
    });
  });

  describe("parseQrlAddress", () => {
    it("should parse valid QRL address from response", () => {
      // 'Q' prefix (0x51) + 64 bytes address + success status
      const addressBytes = Buffer.alloc(QRL_ADDRESS_BYTES, 0xab);
      const response = Buffer.concat([
        Buffer.from([0x51]), // 'Q'
        addressBytes,
        Buffer.from([0x90, 0x00]), // Success
      ]);

      const address = parseQrlAddress(response);

      expect(address.startsWith("Q")).toBe(true);
      expect(address.length).toBe(QRL_ADDRESS_LENGTH);
    });

    it("should throw for invalid prefix", () => {
      const response = Buffer.concat([
        Buffer.from([0x58]), // 'X' instead of 'Q'
        Buffer.alloc(QRL_ADDRESS_BYTES, 0xab),
        Buffer.from([0x90, 0x00]),
      ]);

      expect(() => parseQrlAddress(response)).toThrow(
        "Invalid address prefix"
      );
    });

    it("should throw for response too short", () => {
      const response = Buffer.from([0x51, 0x01, 0x02, 0x90, 0x00]);

      expect(() => parseQrlAddress(response)).toThrow(
        "Invalid response length"
      );
    });

    it("should throw for error status", () => {
      const response = Buffer.concat([
        Buffer.from([0x51]),
        Buffer.alloc(QRL_ADDRESS_BYTES, 0xab),
        Buffer.from([0x69, 0x85]), // User rejection
      ]);

      expect(() => parseQrlAddress(response)).toThrow();
    });
  });

  describe("parsePublicKeyResponse", () => {
    it("should parse address without public key", () => {
      // 'Q' prefix + 64 bytes address + success status (no public key)
      const addressBytes = Buffer.alloc(QRL_ADDRESS_BYTES, 0xab);
      const response = Buffer.concat([
        Buffer.from([0x51]), // 'Q'
        addressBytes,
        Buffer.from([0x90, 0x00]), // Success
      ]);

      const result = parsePublicKeyResponse(response);

      expect(result.address.startsWith("Q")).toBe(true);
      expect(result.address.length).toBe(QRL_ADDRESS_LENGTH);
      expect(result.publicKey).toBe(""); // No public key in response
    });

    it("should parse address with public key", () => {
      // 'Q' prefix + 64 bytes address + full ML-DSA-87 public key + success.
      // The key must be exactly ML_DSA_87_PUBLIC_KEY_SIZE: the parser used to
      // accept whatever trailed the address as "the public key", so a truncated
      // frame yielded a silently wrong key. See CIPH-QRLW326-37.
      const addressBytes = Buffer.alloc(QRL_ADDRESS_BYTES, 0xab);
      const publicKeyBytes = Buffer.alloc(ML_DSA_87_PUBLIC_KEY_SIZE, 0xcc);
      const response = Buffer.concat([
        Buffer.from([0x51]), // 'Q'
        addressBytes,
        publicKeyBytes,
        Buffer.from([0x90, 0x00]), // Success
      ]);

      const result = parsePublicKeyResponse(response);

      expect(result.address.startsWith("Q")).toBe(true);
      expect(result.address.length).toBe(QRL_ADDRESS_LENGTH);
      expect(result.publicKey).toMatch(/^0x/);
      expect(result.publicKey.length).toBe(2 + ML_DSA_87_PUBLIC_KEY_SIZE * 2);
    });

    it("rejects a public key that is not exactly the ML-DSA-87 size", () => {
      const response = Buffer.concat([
        Buffer.from([0x51]),
        Buffer.alloc(QRL_ADDRESS_BYTES, 0xab),
        Buffer.alloc(100, 0xcc), // truncated key
        Buffer.from([0x90, 0x00]),
      ]);

      expect(() => parsePublicKeyResponse(response)).toThrow(
        /Invalid public key length/,
      );
    });

    it("rejects an address-only response that is not exactly 65 data bytes", () => {
      const tooLong = Buffer.concat([
        Buffer.from([0x51]),
        Buffer.alloc(QRL_ADDRESS_BYTES + 10, 0xab),
        Buffer.from([0x90, 0x00]),
      ]);

      expect(() => parseQrlAddress(tooLong)).toThrow(/expected exactly/);
    });

    it("should parse a full ML-DSA-87 public key", () => {
      // 'Q' prefix + 64 bytes address + 2592 bytes ML-DSA-87 key + success status
      const addressBytes = Buffer.alloc(QRL_ADDRESS_BYTES, 0xab);
      const publicKeyBytes = Buffer.alloc(ML_DSA_87_PUBLIC_KEY_SIZE, 0xdd);
      const response = Buffer.concat([
        Buffer.from([0x51]), // 'Q'
        addressBytes,
        publicKeyBytes,
        Buffer.from([0x90, 0x00]), // Success
      ]);

      const result = parsePublicKeyResponse(response);

      expect(result.address.startsWith("Q")).toBe(true);
      expect(result.publicKey).toMatch(/^0x/);
      // 0x prefix + 2592 bytes as hex (2 chars per byte)
      expect(result.publicKey.length).toBe(2 + ML_DSA_87_PUBLIC_KEY_SIZE * 2);
    });

    it("should throw for invalid prefix", () => {
      const response = Buffer.concat([
        Buffer.from([0x58]), // 'X' instead of 'Q'
        Buffer.alloc(QRL_ADDRESS_BYTES, 0xab),
        Buffer.from([0x90, 0x00]),
      ]);

      expect(() => parsePublicKeyResponse(response)).toThrow(
        "Invalid address prefix"
      );
    });

    it("should throw for response too short", () => {
      const response = Buffer.from([0x51, 0x01, 0x02, 0x90, 0x00]);

      expect(() => parsePublicKeyResponse(response)).toThrow(
        "Invalid response length"
      );
    });

    it("should throw for error status", () => {
      const response = Buffer.concat([
        Buffer.from([0x51]),
        Buffer.alloc(QRL_ADDRESS_BYTES, 0xab),
        Buffer.from([0x69, 0x85]), // User rejection
      ]);

      expect(() => parsePublicKeyResponse(response)).toThrow();
    });
  });

  describe("parseAppVersion", () => {
    it("should parse version correctly", () => {
      const response = Buffer.from([0x01, 0x02, 0x03, 0x90, 0x00]);
      const version = parseAppVersion(response);

      expect(version).toBe("1.2.3");
    });

    it("should handle version 0.0.0", () => {
      const response = Buffer.from([0x00, 0x00, 0x00, 0x90, 0x00]);
      const version = parseAppVersion(response);

      expect(version).toBe("0.0.0");
    });

    it("should handle large version numbers", () => {
      const response = Buffer.from([0x0a, 0x14, 0x1e, 0x90, 0x00]);
      const version = parseAppVersion(response);

      expect(version).toBe("10.20.30");
    });

    it("should throw for response too short", () => {
      const response = Buffer.from([0x01, 0x02, 0x90, 0x00]);

      expect(() => parseAppVersion(response)).toThrow(
        "Invalid version response length"
      );
    });

    it("should throw for error status", () => {
      const response = Buffer.from([0x01, 0x02, 0x03, 0x6e, 0x00]);

      expect(() => parseAppVersion(response)).toThrow();
    });
  });

  describe("parseAppName", () => {
    it("should parse app name correctly", () => {
      const nameBytes = Buffer.from("QRL v2.0", "ascii");
      const response = Buffer.concat([nameBytes, Buffer.from([0x90, 0x00])]);

      const name = parseAppName(response);

      expect(name).toBe("QRL v2.0");
    });

    it("should handle empty app name", () => {
      const response = Buffer.from([0x90, 0x00]);
      const name = parseAppName(response);

      expect(name).toBe("");
    });

    it("should throw for error status", () => {
      const response = Buffer.from([0x51, 0x52, 0x4c, 0x6e, 0x00]);

      expect(() => parseAppName(response)).toThrow();
    });
  });

  describe("hexToBuffer", () => {
    it("should convert hex string to buffer", () => {
      const result = hexToBuffer("aabbcc");

      expect(result).toEqual(Buffer.from([0xaa, 0xbb, 0xcc]));
    });

    it("should handle 0x prefix", () => {
      const result = hexToBuffer("0xaabbcc");

      expect(result).toEqual(Buffer.from([0xaa, 0xbb, 0xcc]));
    });

    it("should handle empty string", () => {
      const result = hexToBuffer("");

      expect(result.length).toBe(0);
    });

    it("should handle 0x only", () => {
      const result = hexToBuffer("0x");

      expect(result.length).toBe(0);
    });
  });

  describe("bufferToHex", () => {
    it("should convert buffer to hex string with 0x prefix", () => {
      const buffer = Buffer.from([0xaa, 0xbb, 0xcc]);
      const result = bufferToHex(buffer);

      expect(result).toBe("0xaabbcc");
    });

    it("should handle empty buffer", () => {
      const buffer = Buffer.alloc(0);
      const result = bufferToHex(buffer);

      expect(result).toBe("0x");
    });

    it("should handle single byte", () => {
      const buffer = Buffer.from([0x0f]);
      const result = bufferToHex(buffer);

      expect(result).toBe("0x0f");
    });
  });

  describe("hexToBuffer and bufferToHex roundtrip", () => {
    it("should roundtrip correctly", () => {
      const original = "0xdeadbeef";
      const buffer = hexToBuffer(original);
      const result = bufferToHex(buffer);

      expect(result).toBe(original);
    });

    it("should normalize hex without prefix", () => {
      const original = "deadbeef";
      const buffer = hexToBuffer(original);
      const result = bufferToHex(buffer);

      expect(result).toBe("0x" + original);
    });
  });
});

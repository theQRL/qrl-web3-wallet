// @vitest-environment node
import { describe, expect, it } from "vitest";
import Web3 from "@theqrl/web3";
import { ExtendedSeed, Seed, newMLDSA87Descriptor } from "@theqrl/wallet.js";
import {
  FeeMarketEIP1559Transaction,
  recoverTransaction,
} from "@theqrl/web3-qrl-accounts";
import { keccak_256, keccak_512 } from "@noble/hashes/sha3.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import signedWithV1 from "./fixtures/signedTransactionWeb3v1.json";

// The 1.0.3 constants below were produced by the @theqrl/web3 1.0.3 stack for
// exactly this seed and transaction. ML-DSA signatures are randomised, so the
// full raw transaction differs per call; every deterministic part is pinned
// here and the 1.0.3 signed transaction itself is kept as a fixture.
//
// Since 6.0.0 the library follows go-qrl in signing and hashing with
// Keccak-512: the signing preimage and the raw layout are unchanged, but the
// signing digest and the transaction hash are the 64-byte Keccak-512 hash of
// the same bytes. A signature made over the 1.0.3 (Keccak-256) digest no
// longer verifies.
const web3 = new Web3();
const seed = ExtendedSeed.newExtendedSeed(
  newMLDSA87Descriptor(),
  new Seed(Uint8Array.from({ length: 48 }, (_, index) => index + 1)),
).toBytes();
const account = web3.qrl.accounts.seedToAccount(seed);
const recipient = web3.utils.toChecksumAddress(`Q${"ab".repeat(64)}`);
const transaction = {
  from: account.address,
  to: recipient,
  value: 1000,
  nonce: 7,
  chainId: 1,
  networkId: 1,
  type: 2,
  gasLimit: 100000,
  maxFeePerGas: 2000000000,
  maxPriorityFeePerGas: 1000000000,
  data: "0x1234",
};

const EXPECTED_ADDRESS =
  "Q82F78B319474280F1a3C9937C6160d0842588f4707A32594cA396EF7000b5f24864a7D72e74054643F1447F6165e4d49C6a54b6BD7FDf3E907F4182E3b4447C3";
// Keccak-256 of the signing preimage: the digest 1.0.3 signed.
const V1_SIGNING_HASH =
  "0x429bee9876f99a06b2f0a27a1db3423b39ae858a8b2cbb5a905ed7eeb20da0af";
// Keccak-512 of the same preimage: the digest signed since 6.0.0.
const EXPECTED_SIGNING_HASH =
  "0x3db1dd2e9ddb6a1cee85ce01ff59bf48902697b8c2ff90baa007cb9793f09672e8ec4ed66ad6c54077648328b2661fcb2379f8df32046a325878bdba966da39c";
const EXPECTED_RAW_LENGTH = 14648;
// Everything in the raw transaction before the signature field.
const EXPECTED_RAW_HEAD =
  "0x02f91c970107843b9aca008477359400830186a0b840abababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababababab8203e8821234c08301000080";
const EXPECTED_PUBLIC_KEY_KECCAK =
  "0x85ce675ff6ffa2086266a4aa6ebf764ed7d00758577b1bbf3cf81238112104ab";

const hex = (bytes: Uint8Array) => `0x${bytesToHex(bytes)}`;

const parse = (raw: string) =>
  FeeMarketEIP1559Transaction.fromSerializedTx(web3.utils.hexToBytes(raw));

const signingPreimage = (parsed: FeeMarketEIP1559Transaction) => {
  if (!parsed.descriptor) {
    throw new Error("signed transaction lacks a descriptor");
  }
  return parsed.getMessageToSign(
    parsed.descriptor,
    parsed.extraParams ?? new Uint8Array(),
    false,
  ) as Uint8Array;
};

const signingHash = (parsed: FeeMarketEIP1559Transaction) => {
  if (!parsed.descriptor) {
    throw new Error("signed transaction lacks a descriptor");
  }
  return web3.utils.bytesToHex(
    parsed.getMessageToSign(
      parsed.descriptor,
      parsed.extraParams ?? new Uint8Array(),
    ),
  );
};

describe("transaction signing against the 1.0.3 stack", () => {
  it("derives the same address from the fixed seed", () => {
    expect(account.address).toBe(EXPECTED_ADDRESS);
  });

  it("signs the 1.0.3 preimage and layout with a Keccak-512 digest", async () => {
    const signed = await web3.qrl.accounts.signTransaction(
      transaction,
      account.seed,
    );
    const parsed = parse(signed.rawTransaction);
    const preimage = signingPreimage(parsed);
    // Same bytes as 1.0.3 signed, now hashed with Keccak-512.
    expect(hex(keccak_256(preimage))).toBe(V1_SIGNING_HASH);
    expect(hex(keccak_512(preimage))).toBe(EXPECTED_SIGNING_HASH);
    expect(signingHash(parsed)).toBe(EXPECTED_SIGNING_HASH);
    expect(signed.rawTransaction).toHaveLength(EXPECTED_RAW_LENGTH);
    expect(signed.rawTransaction.startsWith(EXPECTED_RAW_HEAD)).toBe(true);
    expect(hex(keccak_512(web3.utils.hexToBytes(signed.rawTransaction)))).toBe(
      signed.transactionHash,
    );
    expect(parsed.publicKey).toBeDefined();
    expect(
      web3.utils.sha3Raw(
        web3.utils.bytesToHex(parsed.publicKey ?? new Uint8Array()),
      ),
    ).toBe(EXPECTED_PUBLIC_KEY_KECCAK);
    expect(parsed.verifySignature()).toBe(true);
    expect(recoverTransaction(signed.rawTransaction).toLowerCase()).toBe(
      account.address.toLowerCase(),
    );
  });

  it("refuses a transaction signed by 1.0.3 over the Keccak-256 digest", () => {
    const { rawTransaction, transactionHash } = signedWithV1;
    expect(rawTransaction).toHaveLength(EXPECTED_RAW_LENGTH);
    expect(web3.utils.sha3Raw(rawTransaction)).toBe(transactionHash);
    const parsed = parse(rawTransaction);
    expect(hex(keccak_256(signingPreimage(parsed)))).toBe(V1_SIGNING_HASH);
    expect(signingHash(parsed)).toBe(EXPECTED_SIGNING_HASH);
    expect(parsed.verifySignature()).toBe(false);
    expect(() => recoverTransaction(rawTransaction)).toThrow();
  });
});

// hashMessage values recorded on @theqrl/web3 1.0.3 (Keccak-256).
const V1_HELLO_HASH =
  "0x6e447913dabc7532313e90889756c93e9e13c9ef22855267945c87189e820d31";
const V1_HEX_1234_HASH =
  "0x2a0eeed79c5f517afc69e4c075f26b37b8a470e4bba020b76ecfd3fd1fea7364";
const V1_ABC_HASH =
  "0x01193153c23e49664699e8206e0dc62bb265e1ea2235e7947b1c333b99bc6a75";

// Keccak-512 of the same envelopes, as hashed since 6.0.0.
const HELLO_HASH =
  "0x0c04af91f731927058dbd3b473b0e198e874d283f84c7a69b40580bfaf5d921a2fc93e0be149577133d230359be49809a970d85df1e4adad9aabe86786ae504f";
const HEX_1234_HASH =
  "0x3efaafc4f682ee2f42957e1e6e4b426a4b64c037635f8898abed57ea321f403b70f2ce54bbf28ddccc95b210d608d14034da2ce6746bcdafee71a25178f7f6a4";
const ABC_HASH =
  "0x89a2077bdb67152a20add344f8b4bfaa474a97332a60f9760d365f43d6aba17038a8c831636f94eba2cde58ed56daef8aa2aede9f369e127f84d5d1ae5dceb33";
const NUL_LEADING_ABC_HASH =
  "0xe829820f36c89ace3a2289820379cba689c98b938d1020d4bcd358f6227378dbde8e035bc705d2faaa8975aa20f6800f56a2d48f6f7cf0777fe24b178d97b605";
const NUL_TRAILING_ABC_HASH =
  "0xa0930b2f57ac2e6a6f0da29f345a11b089c99cde4c3ea217eee417b7e299b3de25d761cf6caf8bc92cc47a42f23a5035e6eb4ad5f53fb6a10ad66d6934bcab99";
const READABLE_HEX = `0x${Buffer.from("Sign in to evil.example as owner").toString("hex")}`;
const NUL_LEADING_HEX_HASH =
  "0x27b73a6bed4ec8671c7e1a006a832c466cc30acd3a60da5bfd3bed11a231b529eddf3c12d3b780e27587c73055fd88d575beeff43d8f7c42b599319f126401f5";

// The personal_sign envelope, as 1.0.3 built it.
const envelope = (message: Uint8Array) => {
  const prefix = new TextEncoder().encode(
    `\x19QRL Signed Message:\n${String(message.length)}`,
  );
  const out = new Uint8Array(prefix.length + message.length);
  out.set(prefix);
  out.set(message, prefix.length);
  return out;
};
const text = (message: string) => new TextEncoder().encode(message);

describe("personal_sign message hashing against the 1.0.3 stack", () => {
  it("hashes the 1.0.3 envelope of text and hex messages with Keccak-512", () => {
    const { hashMessage } = web3.qrl.accounts;
    // The envelope is the one 1.0.3 hashed with Keccak-256.
    expect(hex(keccak_256(envelope(text("hello"))))).toBe(V1_HELLO_HASH);
    expect(hex(keccak_256(envelope(Uint8Array.of(0x12, 0x34))))).toBe(
      V1_HEX_1234_HASH,
    );
    expect(hex(keccak_256(envelope(text("abc"))))).toBe(V1_ABC_HASH);

    expect(hashMessage("hello")).toBe(HELLO_HASH);
    expect(hashMessage("hello")).toBe(hex(keccak_512(envelope(text("hello")))));
    expect(hashMessage("0x1234")).toBe(HEX_1234_HASH);
    expect(hashMessage("0X1234")).toBe(HEX_1234_HASH);
    expect(hashMessage("abc")).toBe(ABC_HASH);
  });

  // Documented difference: 1.0.3 dropped NUL edge characters before hashing,
  // since 2.0.0 every byte is hashed. The wallet signs exactly what the library hashes.
  it("hashes the NUL edge characters of a message, which 1.0.3 dropped", () => {
    const { hashMessage } = web3.qrl.accounts;
    expect(hashMessage("\u0000abc")).toBe(NUL_LEADING_ABC_HASH);
    expect(hashMessage("abc\u0000")).toBe(NUL_TRAILING_ABC_HASH);
    expect(hashMessage("\u0000abc")).not.toBe(ABC_HASH);
    expect(hashMessage(`\u0000${READABLE_HEX}`)).toBe(NUL_LEADING_HEX_HASH);
    // A NUL in front keeps hex-looking text a text message.
    expect(hashMessage(`\u0000${READABLE_HEX}`)).not.toBe(
      hashMessage(READABLE_HEX),
    );
  });

  it("rejects an odd-length hex message, as 1.0.3 did", () => {
    expect(() => web3.qrl.accounts.sign("0x123", account.seed)).toThrow();
  });
});

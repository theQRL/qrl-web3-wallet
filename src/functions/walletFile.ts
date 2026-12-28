import { scryptAsync } from "@noble/hashes/scrypt.js";
import { bytesToHex, hexToBytes } from "@noble/hashes/utils.js";
import { z } from "zod";
import { isValidChecksumAddress } from "@theqrl/wallet.js";
import { seedToAccount } from "@theqrl/web3-qrl-accounts";
import { decrypt, encrypt } from "@/scripts/lockManager/keystore";
import { RECOMMENDED_KEYSTORE_KDF_PARAMS as standard } from "@/scripts/lockManager/keystoreParams";
import { getHexSeedFromMnemonic } from "./getHexSeedFromMnemonic";

const hex = (size: number) =>
  z
    .string()
    .length(size * 2)
    .regex(/^[a-f0-9]+$/i);
// Only ML-DSA-87 with zero reserved descriptor bytes is valid on QRL v2.
const seed = hex(51).refine((value) => value.startsWith("010000"));
const extendedSeed = z
  .string()
  .transform((value) => value.replace(/^0x/i, ""))
  .pipe(seed);
const address = z
  .string()
  .regex(/^Q[0-9a-fA-F]{128}$/)
  .refine(
    (value) =>
      !/[a-f]/.test(value) ||
      !/[A-F]/.test(value) ||
      isValidChecksumAddress(value),
  );

// Validate every field before the KDF. The native CLI can also create
// light keystores. Accept those only on import, never for new files.
const nativeFile = z
  .object({
    address,
    id: z.uuid(),
    version: z.literal(1),
    crypto: z
      .object({
        cipher: z.literal("aes-256-gcm"),
        ciphertext: hex(51 + 16),
        cipherparams: z.object({ iv: hex(12) }).strict(),
        kdf: z.literal("argon2id"),
        kdfparams: z
          .object({
            m: z.union([z.literal(standard.m), z.literal(4096)]),
            t: z.literal(standard.t),
            p: z.literal(standard.p),
            dklen: z.literal(standard.dklen),
            salt: hex(32),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

// Older Gateway files use the Latch v1 wallet profile. The order of
// these header fields is part of the authenticated JSON encoding.
const latchFile = z
  .object({
    format: z.literal("qrl-latch-encrypted"),
    version: z.literal(1),
    purpose: z.literal("wallet"),
    cipher: z.literal("AES-256-GCM"),
    kdf: z
      .object({
        name: z.literal("scrypt"),
        n: z
          .number()
          .int()
          .min(16384)
          .max(262144)
          .refine((n) => (n & (n - 1)) === 0),
        r: z.literal(8),
        p: z.literal(1),
        salt: hex(32),
      })
      .strict(),
    iv: hex(12),
    ciphertext: z
      .string()
      .min(32)
      .max(4096)
      .regex(/^([a-f0-9]{2})+$/i),
  })
  .strict();

const encryptedFile = z.union([
  nativeFile,
  latchFile,
  z
    .object({
      type: z.literal("qrl-encrypted-wallet"),
      version: z.literal(1),
      wallet: latchFile,
      // Public transport metadata is untrusted and deliberately discarded.
      metadata: z.record(z.string(), z.unknown()).optional(),
    })
    .strict()
    .transform(({ wallet }) => wallet),
]);

type Header = Omit<z.infer<typeof latchFile>, "ciphertext">;
const encoder = new TextEncoder();
async function deriveKey(
  password: string,
  kdf: Pick<Header["kdf"], "n" | "r" | "p" | "salt">,
) {
  const secret = encoder.encode(password);
  try {
    const key = await scryptAsync(secret, hexToBytes(kdf.salt), {
      N: kdf.n,
      r: kdf.r,
      p: kdf.p,
      dkLen: 32,
      maxmem: 300 * 1024 * 1024,
      asyncTick: 10,
    });
    try {
      return await crypto.subtle.importKey("raw", key, "AES-GCM", false, [
        "decrypt",
      ]);
    } finally {
      key.fill(0);
    }
  } finally {
    secret.fill(0);
  }
}

function parameters(header: Header) {
  return {
    name: "AES-GCM",
    iv: hexToBytes(header.iv),
    additionalData: encoder.encode(JSON.stringify(header)),
    tagLength: 128,
  };
}

export async function encryptWalletFile(value: string, password: string) {
  const hexSeed = extendedSeed.parse(value);
  if (password.length < 16 || password.length > 1024)
    throw Error("Invalid file password");
  // Portable passphrases are exact UTF-8, as in go-qrl. NFC normalization
  // belongs to the extension's internal unlock password only.
  return nativeFile.parse(await encrypt("0x" + hexSeed, password));
}

export async function decryptWalletFile(value: unknown, password: string) {
  if (!password || password.length > 1024) throw Error("Invalid file password");
  const file = encryptedFile.parse(value);
  if ("crypto" in file) {
    // The shared keystore reader verifies that the decrypted account
    // matches the unauthenticated address label before returning.
    const account = await decrypt(file, password);
    return "0x" + seed.parse(account.seed.slice(2));
  }
  const { ciphertext, ...header } = file;
  const key = await deriveKey(password, header.kdf);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      parameters(header),
      key,
      hexToBytes(ciphertext),
    ),
  );
  try {
    const payload: unknown = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(plain),
    );
    const wallet = z
      .object({ hexSeed: extendedSeed, address: address.optional() })
      .strict()
      .parse(payload);
    const hexSeed = "0x" + wallet.hexSeed;
    if (
      wallet.address &&
      wallet.address.toLowerCase() !==
        seedToAccount(hexSeed).address.toLowerCase()
    ) {
      throw Error("Inconsistent Latch wallet address");
    }
    return hexSeed;
  } finally {
    plain.fill(0);
  }
}

// Backup-only compatibility for the scrypt profile in keystoreParams.test.
// Keep the v1 seed, address, cipher and tag checks. Never emit this profile.
const scryptBackupKey = nativeFile.extend({
  crypto: nativeFile.shape.crypto.extend({
    kdf: z.literal("scrypt"),
    kdfparams: z
      .object({
        n: z.literal(8192),
        r: z.literal(8),
        p: z.literal(1),
        dklen: z.literal(32),
        salt: hex(32),
      })
      .strict(),
  }),
});
const backupKey = z.union([nativeFile, scryptBackupKey]);

export async function decryptBackupAccount(value: unknown, password: string) {
  const entry = backupKey.parse(value);
  const normalized = password.normalize("NFC");
  const c = entry.crypto;
  if (c.kdf === "argon2id") return decryptWalletFile(entry, normalized);
  if (!normalized || normalized.length > 1024)
    throw Error("Invalid file password");

  const key = await deriveKey(normalized, c.kdfparams);
  const plain = new Uint8Array(
    await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: hexToBytes(c.cipherparams.iv), tagLength: 128 },
      key,
      hexToBytes(c.ciphertext),
    ),
  );
  try {
    const hexSeed = "0x" + seed.parse(bytesToHex(plain));
    if (
      seedToAccount(hexSeed).address.toLowerCase() !==
      entry.address.toLowerCase()
    )
      throw Error("Inconsistent backup address");
    return hexSeed;
  } finally {
    plain.fill(0);
  }
}

// Settings > Export Backup stores encrypted software keys alongside public
// metadata. Only keystores are authoritative for account recovery.
const extensionBackup = z
  .object({
    version: z.literal("0.1.1"),
    exportedAt: z.string(),
    keystores: z.array(backupKey).nonempty(),
    accounts: z.array(z.string()),
    activeChain: z.object({ chainId: z.string(), chainName: z.string() }),
  })
  .strict()
  .transform(({ keystores }) => ({ keystores }));

// Only recognize this extension's old plaintext download. Never fall back
// to unencrypted fields when an encrypted envelope fails authentication.
const recoveryFile = z
  .object({
    "Public Information": z.object({ Address: address }),
    "Private Information": z.object({
      "Hex Seed": z.string(),
      "Mnemonic Phrases": z.string(),
    }),
  })
  .strict();

export async function readWalletFile(file: File) {
  // Multi-account backups can exceed the single-account limit.
  if (file.size > 1024 * 1024) throw Error("Wallet backup too large");
  const value: unknown = JSON.parse(await file.text());
  if (value && typeof value === "object" && "keystores" in value) {
    return { encrypted: true as const, file: extensionBackup.parse(value) };
  }
  if (file.size > 16384) throw Error("Wallet file too large");
  const legacy = recoveryFile.safeParse(value);
  if (!legacy.success)
    return { encrypted: true as const, file: encryptedFile.parse(value) };
  const info = legacy.data["Private Information"];
  const hexSeed = "0x" + extendedSeed.parse(info["Hex Seed"]);
  if (
    getHexSeedFromMnemonic(info["Mnemonic Phrases"]) !== hexSeed.toLowerCase()
  ) {
    throw Error("Inconsistent recovery file");
  }
  return {
    encrypted: false as const,
    hexSeed,
    address: legacy.data["Public Information"].Address,
  };
}

export function downloadWalletFile(file: z.infer<typeof nativeFile>) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(file, null, 2)], { type: "application/json" }),
  );
  try {
    const link = document.createElement("a");
    link.href = url;
    link.download = "qrl-wallet-encrypted.json";
    link.click();
  } finally {
    setTimeout(URL.revokeObjectURL.bind(URL), 1000, url);
  }
}

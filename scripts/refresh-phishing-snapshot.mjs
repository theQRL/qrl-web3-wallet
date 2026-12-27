#!/usr/bin/env node
// Refreshes the phishing-list snapshot bundled into the extension
// (src/scripts/phishing/defaultPhishingConfig.json) from the upstream list.
//
//   node scripts/refresh-phishing-snapshot.mjs          (or: npm run phishing:refresh)
//
// Run it before a release and commit the result. The snapshot is the baseline
// the wallet always enforces and the only source of its allowlist, so a stale
// snapshot means stale allowlist entries. CIPH-QRLWEXT-4, CIPH-QRLWEXT-25.
//
// The URL must stay the same as PHISHING_CONFIG_URL in
// src/scripts/phishing/phishingDetector.ts.

import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const SOURCE_URL =
  "https://raw.githubusercontent.com/MetaMask/eth-phishing-detect/main/src/config.json";
const TARGET = fileURLToPath(
  new URL(
    "../src/scripts/phishing/defaultPhishingConfig.json",
    import.meta.url,
  ),
);
const MAX_BYTES = 16 * 1024 * 1024;

const isHostList = (value) =>
  Array.isArray(value) && value.every((entry) => typeof entry === "string");

const response = await fetch(SOURCE_URL, { redirect: "error" });
if (!response.ok) {
  throw new Error(`GET ${SOURCE_URL} answered ${response.status}`);
}
const text = await response.text();
if (Buffer.byteLength(text) > MAX_BYTES) {
  throw new Error("The upstream list is larger than the wallet accepts");
}

const next = JSON.parse(text);
for (const key of ["blacklist", "whitelist", "fuzzylist"]) {
  if (!isHostList(next[key])) {
    throw new Error(`Upstream "${key}" is not a list of strings`);
  }
}
if (typeof next.tolerance !== "number") {
  throw new Error('Upstream "tolerance" is not a number');
}

const previous = JSON.parse(await readFile(TARGET, "utf8"));
const count = (config, key) => (config[key] ?? []).length;
for (const key of ["blacklist", "whitelist", "fuzzylist"]) {
  console.log(`${key}: ${count(previous, key)} -> ${count(next, key)}`);
}
// The wallet refuses a remote list with fewer than half the bundled entries.
// Apply the same rule here so a truncated download is not committed.
if (count(next, "blacklist") < count(previous, "blacklist") * 0.5) {
  throw new Error(
    "Upstream blocklist has shrunk by more than half; not written. Check the source before overriding.",
  );
}

// Written byte for byte as served, so the file can be compared with upstream.
await writeFile(TARGET, text);
console.log(`Wrote ${TARGET} (${Buffer.byteLength(text)} bytes)`);

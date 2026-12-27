import Web3 from "@theqrl/web3";
import { describe, expect, it } from "vitest";
import {
  PERSONAL_SIGN_ENCODINGS,
  readPersonalSignMessage,
} from "./personalSignMessage";

const web3 = new Web3();
const hashMessage = (message: string) => web3.qrl.accounts.hashMessage(message);
const TEXT = "Sign in to example.com";
const TEXT_HEX = `0x${Buffer.from(TEXT).toString("hex")}`;

describe("readPersonalSignMessage", () => {
  it("reads 0x hex as the bytes it encodes", () => {
    const message = readPersonalSignMessage(TEXT_HEX);
    expect(message).toMatchObject({
      encoding: PERSONAL_SIGN_ENCODINGS.HEX,
      hex: TEXT_HEX,
      text: TEXT,
      isBinary: false,
    });
    expect(message?.bytes).toHaveLength(TEXT.length);
  });

  it("reads other text as its UTF-8 bytes", () => {
    expect(readPersonalSignMessage(TEXT)).toMatchObject({
      encoding: PERSONAL_SIGN_ENCODINGS.TEXT,
      hex: TEXT_HEX,
      text: TEXT,
      isBinary: false,
    });
  });

  it("reads hex digits without 0x as text, as the signer does", () => {
    const message = readPersonalSignMessage("deadbeef");
    expect(message).toMatchObject({
      encoding: PERSONAL_SIGN_ENCODINGS.TEXT,
      text: "deadbeef",
      hex: `0x${Buffer.from("deadbeef").toString("hex")}`,
    });
  });

  it.each([
    ["bytes that are not UTF-8", "0xfffe00"],
    ["a 32-byte hash", `0x${"9f".repeat(32)}`],
    ["text with a NUL in it", `\u0000${TEXT_HEX}`],
    ["text with an escape character", "pay\u001b[2K nothing"],
  ])("marks %s as binary", (_label, raw) => {
    expect(readPersonalSignMessage(raw)?.isBinary).toBe(true);
  });

  it("keeps line breaks and tabs as text", () => {
    expect(readPersonalSignMessage("line one\nline two\ttabbed\r\n")).toMatchObject(
      { isBinary: false },
    );
  });

  it.each([
    ["0x hex of odd length", "0xabc"],
    ["a number", 5],
    ["an object", { message: "x" }],
    ["nothing", undefined],
    ["null", null],
  ])("gives nothing for %s", (_label, raw) => {
    expect(readPersonalSignMessage(raw)).toBeUndefined();
  });

  // The point of the helper: signing `.hex` is signing the message itself.
  it.each([
    TEXT,
    TEXT_HEX,
    TEXT_HEX.toUpperCase().replace("0X", "0x"),
    `0X${TEXT_HEX.slice(2)}`,
    "deadbeef",
    "0x",
    "",
    "0xzz",
    "0x 1234",
    `\u0000${TEXT_HEX}`,
    `${TEXT_HEX}\u0000`,
    "ünïcödé ✓",
    `0x${"9f".repeat(32)}`,
  ])("the signer hashes the hex of %j as it hashes the message", (raw) => {
    const message = readPersonalSignMessage(raw);
    expect(message).toBeDefined();
    expect(hashMessage(message?.hex ?? "")).toBe(hashMessage(raw));
  });

  it("gives nothing exactly where the signer refuses the message", () => {
    expect(() => hashMessage("0xabc")).toThrow();
    expect(readPersonalSignMessage("0xabc")).toBeUndefined();
  });
});

import AddressUtil from "@/utilities/addressUtil";
import { describe, expect, it } from "vitest";
import { checkWalletWatchAssetParams } from "./restrictedMethodsMiddlewareUtils";

// No options, so a request that passes the type check stops at the next
// check, whose message differs from the type error.
const check = (type: string) =>
  checkWalletWatchAssetParams({ type, options: {} } as never);

describe("wallet_watchAsset asset type", () => {
  it.each(["QRC20", "qrc20", "Qrc20"])("accepts %s", async (type) => {
    const result = await check(type);
    expect(result.proceedError?.message).toBe(
      "Must specify address, symbol, and decimals.",
    );
  });

  it.each(["ZRC20", "ERC20", "QRC721", "", "QRC-20"])(
    "rejects %j",
    async (type) => {
      const result = await check(type);
      expect(result.canProceed).toBe(false);
      expect(result.proceedError?.message).toBe("Asset type should be QRC20.");
    },
  );
});

const ADDRESS = `Q${"ab".repeat(64)}`;
const asset = (options: Record<string, unknown>, type: unknown = "QRC20") =>
  checkWalletWatchAssetParams({
    type,
    options: { address: ADDRESS, symbol: "TKN", decimals: 18, ...options },
  });

describe("wallet_watchAsset parameters (CIPH-QRLWEXT-15, CIPH-QRLWEXT-39)", () => {
  it("returns the checked parameters in the form that is shown and stored", async () => {
    const result = await asset({ image: "https://icons.example/tkn.png" });
    expect(result).toMatchObject({
      canProceed: true,
      watchAssetParams: {
        type: "QRC20",
        options: {
          address: AddressUtil.toChecksumQrlAddress(ADDRESS),
          symbol: "TKN",
          decimals: 18,
          image: "https://icons.example/tkn.png",
        },
      },
    });
  });

  it.each([0, 1, 36])("accepts %i decimals", async (decimals) => {
    const result = await asset({ decimals });
    expect(result.canProceed).toBe(true);
    expect(
      result.canProceed && result.watchAssetParams.options.decimals,
    ).toBe(decimals);
  });

  it.each([
    ["0", 0],
    ["18", 18],
  ])("stores the decimal string %j as the number it stands for", async (decimals, expected) => {
    const result = await asset({ decimals });
    expect(
      result.canProceed && result.watchAssetParams.options.decimals,
    ).toBe(expected);
  });

  it.each([
    "ipfs://QmYwAPJzv5CZsnA625s3Xf2nemtYgPpHdWEz79ojWnPbdG/tkn.png",
    "data:image/png;base64,AAAA",
  ])("accepts the image %s (CIPH-QRLWEXT-18)", async (image) => {
    const result = await asset({ image });
    expect(result.canProceed && result.watchAssetParams.options.image).toBe(
      image,
    );
  });

  it("stores an asset without an image with an empty image", async () => {
    for (const image of [undefined, null]) {
      const result = await asset({ image });
      expect(result.canProceed && result.watchAssetParams.options.image).toBe(
        "",
      );
    }
  });

  it.each([
    ["37 decimals", { decimals: 37 }],
    ["negative decimals", { decimals: -1 }],
    ["fractional decimals", { decimals: 1.5 }],
    ["decimals that are not a number", { decimals: "many" }],
    ["decimals as a hex string", { decimals: "0x12" }],
    ["decimals as an object", { decimals: { valueOf: () => 18 } }],
    ["decimals as a list", { decimals: [18] }],
    ["decimals as a boolean", { decimals: true }],
    ["NaN decimals", { decimals: Number.NaN }],
    ["an address that is an object", { address: { toString: () => ADDRESS } }],
    ["an address that is a list", { address: [ADDRESS] }],
    ["an address that is no QRL address", { address: "0x1234" }],
    ["a symbol that is an object", { symbol: { toString: () => "TKN" } }],
    ["a symbol that is a number", { symbol: 5 }],
    ["a symbol of 12 characters", { symbol: "ABCDEFGHIJKL" }],
    ["an image that is an object", { image: { src: "x" } }],
    ["an http: image", { image: "http://icons.example/tkn.png" }],
    ["an image on a loopback host", { image: "https://127.0.0.1/tkn.png" }],
    ["an image on a private host", { image: "https://192.168.1.1/tkn.png" }],
    ["a javascript: image", { image: "javascript:alert(1)" }],
    ["a data: image that is no image", { image: "data:text/html,<p>x</p>" }],
  ])("refuses %s", async (_label, options) => {
    const result = await asset(options);
    expect(result.canProceed).toBe(false);
    expect(result.proceedError?.code).toBe(-32602);
  });

  it.each([
    ["no address", { address: undefined }],
    ["no symbol", { symbol: "" }],
    ["no decimals", { decimals: null }],
  ])("asks for all three fields when there is %s", async (_label, options) => {
    const result = await asset(options);
    expect(result.proceedError?.message).toBe(
      "Must specify address, symbol, and decimals.",
    );
  });

  it("names the symbol and the decimals in its error messages", async () => {
    expect((await asset({ symbol: "ABCDEFGHIJKL" })).proceedError?.message).toBe(
      "Invalid symbol 'ABCDEFGHIJKL': longer than 11 characters.",
    );
    expect((await asset({ decimals: 37 })).proceedError?.message).toBe(
      "Invalid decimals '37': must be a whole number, 0 <= decimals <= 36.",
    );
  });

  it.each([
    ["a string", "QRC20"],
    ["a list", [{ type: "QRC20" }]],
    ["nothing", undefined],
    ["null", null],
  ])("refuses parameters that are %s", async (_label, params) => {
    const result = await checkWalletWatchAssetParams(params);
    expect(result.canProceed).toBe(false);
  });

  it.each([
    ["a missing options object", { type: "QRC20" }],
    ["options that are a string", { type: "QRC20", options: "x" }],
    ["a type that is no string", { type: 20, options: {} }],
  ])("refuses %s", async (_label, params) => {
    expect((await checkWalletWatchAssetParams(params)).canProceed).toBe(false);
  });
});

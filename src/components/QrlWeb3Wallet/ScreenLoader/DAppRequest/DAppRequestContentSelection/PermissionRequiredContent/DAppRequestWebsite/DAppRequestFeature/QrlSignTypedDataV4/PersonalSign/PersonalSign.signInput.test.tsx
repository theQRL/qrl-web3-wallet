import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import Web3 from "@theqrl/web3";
import { ExtendedSeed, Seed, newMLDSA87Descriptor } from "@theqrl/wallet.js";
import { TooltipProvider } from "@/components/UI/Tooltip";
import PersonalSign from "./PersonalSign";

vi.mock("@/scripts/utils/restrictedMethodsMiddlewareUtils", () => ({
  revalidateAuthorizedDAppRequest: vi.fn(async () => ({ canProceed: true })),
}));

// Throwaway seed, never used outside tests.
const web3 = new Web3();
const account = web3.qrl.accounts.seedToAccount(
  ExtendedSeed.newExtendedSeed(
    newMLDSA87Descriptor(),
    new Seed(Uint8Array.from({ length: 48 }, (_, i) => i + 1)),
  ).toBytes(),
);
const READABLE = "Sign in to evil.example as owner";
const READABLE_HEX = `0x${Buffer.from(READABLE).toString("hex")}`;

const approve = async (message: string) => {
  const signedHashes: string[] = [];
  const setOnPermissionCallBack = vi.fn();
  const addToResponseData = vi.fn();
  const store = mockedStore({
    lockStore: { getAccountSeed: vi.fn(async () => account.seed) },
    qrlStore: {
      qrlConnection: { isConnected: true },
      qrlInstance: {
        accounts: {
          seedToAccount: web3.qrl.accounts.seedToAccount.bind(
            web3.qrl.accounts,
          ),
          sign: (data: string, seed: string) => {
            const signed = web3.qrl.accounts.sign(data, seed);
            signedHashes.push(signed.messageHash);
            return signed;
          },
        } as never,
      },
    },
    dAppRequestStore: {
      dAppRequestData: { params: [message, account.address] },
      setOnPermissionCallBack,
      addToResponseData,
    },
  });
  const view = render(
    <StoreProvider value={store}>
      <MemoryRouter>
        <TooltipProvider>
          <PersonalSign />
        </TooltipProvider>
      </MemoryRouter>
    </StoreProvider>,
  );
  await waitFor(() => {
    expect(setOnPermissionCallBack).toHaveBeenCalled();
  });
  const shown = view.container.textContent;
  await setOnPermissionCallBack.mock.calls.at(-1)?.[0](true);
  return { shown, signedHash: signedHashes[0] };
};

describe("PersonalSign shows what it signs", () => {
  afterEach(cleanup);

  it("shows the decoded text of a hex message and signs that text", async () => {
    const { shown, signedHash } = await approve(READABLE_HEX);
    expect(shown).toContain(READABLE);
    expect(signedHash).toBe(web3.qrl.accounts.hashMessage(READABLE_HEX));
  });

  it.each([
    ["a leading", `\u0000${READABLE_HEX}`],
    ["a trailing", `${READABLE_HEX}\u0000`],
  ])(
    "shows a hex message with %s NUL as the bytes of its raw text and signs those bytes",
    async (_label, message) => {
      const { shown, signedHash } = await approve(message);
      // Signed as text, NUL included: the screen shows those bytes as hex,
      // never the text the hex digits would decode to.
      expect(shown).toContain(`0x${Buffer.from(message).toString("hex")}`);
      expect(shown).not.toContain(READABLE);
      expect(shown).toMatch(/not readable text/);
      expect(signedHash).toBe(web3.qrl.accounts.hashMessage(message));
      expect(signedHash).not.toBe(web3.qrl.accounts.hashMessage(READABLE_HEX));
    },
  );

  // The display and the signer once read these differently: the screen
  // decoded hex digits without 0x, the signer signed them as text.
  it.each([
    ["hex digits without 0x", Buffer.from(READABLE).toString("hex")],
    ["hex digits with an upper-case 0X", `0X${READABLE_HEX.slice(2)}`],
    ["plain text", READABLE],
    ["text with line breaks", "Line one\nLine two"],
    ["a 32-byte hash", `0x${"9f".repeat(32)}`],
  ])("signs %s exactly as the signer reads it", async (_label, message) => {
    const { signedHash } = await approve(message);
    expect(signedHash).toBe(web3.qrl.accounts.hashMessage(message));
  });

  it("shows hex digits without 0x as the text that is signed, not decoded", async () => {
    const digits = Buffer.from(READABLE).toString("hex");
    const { shown } = await approve(digits);
    expect(shown).toContain(digits);
    expect(shown).not.toContain(READABLE);
  });

  it("shows a hash as hex with its length", async () => {
    const hash = `0x${"9f".repeat(32)}`;
    const { shown } = await approve(hash);
    expect(shown).toContain(hash);
    expect(shown).toContain("32 bytes will be signed");
    expect(shown).toMatch(/not readable text/);
  });
});

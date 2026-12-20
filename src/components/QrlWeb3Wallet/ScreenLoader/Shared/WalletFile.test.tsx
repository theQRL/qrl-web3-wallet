import { webcrypto } from "node:crypto";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { seedToAccount } from "@theqrl/web3-qrl-accounts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decryptWalletFile } from "@/functions/walletFile";
import light from "@/functions/fixtures/go-qrl-light-v1.json";
import { getMnemonicFromHexSeed } from "@/functions/getMnemonicFromHexSeed";
import { WalletFileDialog } from "./WalletFile";

const seed = "0x010000" + "bb".repeat(48);
const password = "separate file passphrase";

function walletFile(value: unknown) {
  const text = JSON.stringify(value);
  const file = new File([text], "UTC--extensionless-keyfile");
  Object.defineProperty(file, "text", { value: async () => text });
  return file;
}

describe("WalletFileDialog", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    cleanup();
  });

  it("downloads only encrypted JSON after confirming the file passphrase", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const user = userEvent.setup();
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    const createObjectURL = vi.fn((_blob: Blob) => "blob:test");
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL = createObjectURL;
        static revokeObjectURL = vi.fn();
      },
    );
    render(
      <WalletFileDialog address={seedToAccount(seed).address} seed={seed} />,
    );
    await user.click(
      screen.getByRole("button", { name: "Download encrypted wallet" }),
    );
    await user.type(screen.getByLabelText("File passphrase"), password);
    await user.type(screen.getByLabelText("Confirm file passphrase"), password);
    await user.click(screen.getByRole("button", { name: "Download" }));
    await waitFor(
      () => {
        expect(click).toHaveBeenCalledTimes(1);
      },
      { timeout: 60000 },
    );
    const blob = createObjectURL.mock.calls[0][0];
    const content = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === "string") resolve(reader.result);
        else reject(new Error("Expected a text file"));
      };
      reader.onerror = () => {
        reject(new Error("Unreadable file"));
      };
      reader.readAsText(blob);
    });
    expect(content).not.toContain(seed.slice(2));
    expect(JSON.parse(content)).toMatchObject({
      version: 1,
      crypto: { kdf: "argon2id", cipher: "aes-256-gcm" },
    });
    expect(await decryptWalletFile(JSON.parse(content), password)).toBe(seed);
  }, 120000);

  it("imports an authenticated account only after the right passphrase", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const user = userEvent.setup();
    const onImport = vi.fn(async () => {});
    render(<WalletFileDialog onImport={onImport} />);
    await user.click(
      screen.getByRole("button", { name: "Import wallet file" }),
    );
    await user.upload(
      screen.getByLabelText("Import wallet file", { selector: "input" }),
      walletFile(light),
    );
    const field = await screen.findByLabelText("File passphrase");
    await user.type(field, "wrong");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Incorrect passphrase",
    );
    expect(onImport).not.toHaveBeenCalled();
    await user.clear(field);
    await user.type(field, "QRL public fixture 2026");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(onImport).toHaveBeenCalledWith(
        expect.objectContaining({
          address: expect.stringMatching(
            new RegExp("^" + light.address + "$", "i"),
          ),
        }),
      );
    });
  });

  it("imports a 1.0.4 Export Backup using the old extension password", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const user = userEvent.setup();
    const onImport = vi.fn(async () => {});
    render(<WalletFileDialog onImport={onImport} />);
    await user.click(
      screen.getByRole("button", { name: "Import wallet file" }),
    );
    await user.upload(
      screen.getByLabelText("Import wallet file", { selector: "input" }),
      walletFile({
        version: "0.1.1",
        exportedAt: "2026-12-20T12:00:00.000Z",
        keystores: [light],
        accounts: [light.address],
        activeChain: { chainId: "0x7e7e", chainName: "QRL v2.0 RC1 Testnet" },
      }),
    );
    await user.type(
      await screen.findByLabelText("Backup wallet password"),
      "QRL public fixture 2026",
    );
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(onImport).toHaveBeenCalledTimes(1);
    });
    expect(onImport).toHaveBeenCalledWith(
      expect.objectContaining({
        address: expect.stringMatching(
          new RegExp("^" + light.address + "$", "i"),
        ),
      }),
    );
  });

  it("recovers only the selected keystore and ignores backup account labels", async () => {
    vi.stubGlobal("crypto", webcrypto);
    const user = userEvent.setup();
    const onImport = vi.fn(async () => {});
    const other = "Q" + "01".repeat(64);
    render(<WalletFileDialog onImport={onImport} />);
    await user.click(
      screen.getByRole("button", { name: "Import wallet file" }),
    );
    await user.upload(
      screen.getByLabelText("Import wallet file", { selector: "input" }),
      walletFile({
        version: "0.1.1",
        exportedAt: new Date().toISOString(),
        keystores: [{ ...light, address: other }, light],
        accounts: [other],
        activeChain: { chainId: "0x1", chainName: "Test" },
      }),
    );
    const selector = await screen.findByRole("combobox");
    await user.type(
      screen.getByLabelText("Backup wallet password"),
      "QRL public fixture 2026",
    );
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /Incorrect passphrase/,
    );
    expect(onImport).not.toHaveBeenCalled();
    await user.selectOptions(selector, "1");
    await user.click(screen.getByRole("button", { name: "Import" }));
    await waitFor(() => {
      expect(onImport).toHaveBeenCalledTimes(1);
    });
    expect(onImport).toHaveBeenCalledWith(
      expect.objectContaining({
        address: expect.stringMatching(
          new RegExp("^" + light.address + "$", "i"),
        ),
      }),
    );
  });

  it("rejects a legacy file whose address does not match its seed", async () => {
    const user = userEvent.setup();
    const onImport = vi.fn(async () => {});
    render(<WalletFileDialog onImport={onImport} />);
    await user.click(
      screen.getByRole("button", { name: "Import wallet file" }),
    );
    await user.upload(
      screen.getByLabelText("Import wallet file", { selector: "input" }),
      walletFile({
        "Public Information": { Address: "Q" + "0".repeat(128) },
        "Private Information": {
          "Hex Seed": seed,
          "Mnemonic Phrases": getMnemonicFromHexSeed(seed),
        },
      }),
    );
    expect(await screen.findByText(/unencrypted seed/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Invalid");
    expect(onImport).not.toHaveBeenCalled();
  });
});

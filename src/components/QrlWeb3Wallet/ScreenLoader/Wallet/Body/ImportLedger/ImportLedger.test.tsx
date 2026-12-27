import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import ImportLedger from "./ImportLedger";

const {
  mockNavigate,
  mockAddLedgerAccountToAllAccounts,
  mockSetLedgerAccounts,
  mockGetLedgerAccounts,
  mockGetAllAccounts,
} = vi.hoisted(() => ({
  mockNavigate: vi.fn(),
  mockAddLedgerAccountToAllAccounts: vi.fn<any>().mockResolvedValue(undefined),
  mockSetLedgerAccounts: vi.fn<any>().mockResolvedValue(undefined),
  mockGetLedgerAccounts: vi.fn<any>().mockResolvedValue([]),
  mockGetAllAccounts: vi.fn<any>().mockResolvedValue([]),
}));

vi.mock("react-router-dom", async () => ({
  ...await vi.importActual<typeof import("react-router-dom")>("react-router-dom"),
  useNavigate: () => mockNavigate,
}));

vi.mock("@/utilities/storageUtil", async () => {
  const addFn = (...args: any[]) => mockAddLedgerAccountToAllAccounts(...args);
  const setFn = (...args: any[]) => mockSetLedgerAccounts(...args);
  const getFn = (...args: any[]) => mockGetLedgerAccounts(...args);
  const getAllFn = (...args: any[]) => mockGetAllAccounts(...args);
  return {
    __esModule: true,
    default: {
      addLedgerAccountToAllAccounts: addFn,
      setLedgerAccounts: setFn,
      getLedgerAccounts: getFn,
      getAllAccounts: getAllFn,
    },
  };
});

describe("ImportLedger", () => {
  afterEach(() => {
    cleanup();
    mockNavigate.mockClear();
    mockAddLedgerAccountToAllAccounts.mockReset().mockResolvedValue(undefined);
    mockSetLedgerAccounts.mockReset().mockResolvedValue(undefined);
    mockGetLedgerAccounts.mockReset().mockResolvedValue([]);
    mockGetAllAccounts.mockReset().mockResolvedValue([]);
    mockImportAccounts.mockReset().mockImplementation(async (accounts: unknown) => accounts);
    mockClearPageAccounts.mockReset();
  });

  // What the wizard uses of the Ledger store beyond the shared mock:
  // the page of device addresses, which is not the imported list
  // (CIPH-QRLWEXT-21), and the import itself.
  const mockImportAccounts = vi.fn<any>(async (accounts: unknown) => accounts);
  const mockClearPageAccounts = vi.fn<any>();

  const renderComponent = (
    storeOverrides: { ledgerStore?: any; qrlStore?: any } = {},
  ) =>
    render(
      <StoreProvider
        value={mockedStore({
          ...storeOverrides,
          ledgerStore: {
            pageAccounts: [],
            importAccounts: mockImportAccounts,
            clearPageAccounts: mockClearPageAccounts,
            ...storeOverrides.ledgerStore,
          },
        })}
      >
        <MemoryRouter>
          <ImportLedger />
        </MemoryRouter>
      </StoreProvider>,
    );

  describe("Step 1: Connect", () => {
    it("should render the connect step initially", () => {
      renderComponent();

      expect(screen.getByText("Connect Ledger Device")).toBeInTheDocument();
      expect(
        screen.getByText(/Connect your Ledger device and open the QRL v2.0 app/),
      ).toBeInTheDocument();
      expect(screen.getByText("Before connecting:")).toBeInTheDocument();
      expect(
        screen.getByText("Connect your Ledger device via USB"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Unlock your device with your PIN"),
      ).toBeInTheDocument();
      expect(
        screen.getByText("Open the QRL v2.0 app on your device"),
      ).toBeInTheDocument();
    });

    it("should show Connect Ledger button", () => {
      renderComponent();

      const button = screen.getByRole("button", { name: /Connect Ledger/i });
      expect(button).toBeInTheDocument();
      expect(button).toBeEnabled();
    });

    it("should call ledgerStore.connect when button is clicked", async () => {
      const mockConnect = vi.fn<any>().mockResolvedValue(undefined);

      renderComponent({
        ledgerStore: { connect: mockConnect } as any,
      });

      const button = screen.getByRole("button", { name: /Connect Ledger/i });
      await userEvent.click(button);

      expect(mockConnect).toHaveBeenCalled();
    });

    it("should show Connecting... when isConnecting is true", () => {
      renderComponent({
        ledgerStore: { isConnecting: true } as any,
      });

      expect(screen.getByText("Connecting...")).toBeInTheDocument();
      const button = screen.getByRole("button", { name: /Connecting/i });
      expect(button).toBeDisabled();
    });

    it("should display connectionError from store", () => {
      renderComponent({
        ledgerStore: { connectionError: "Device not found" } as any,
      });

      expect(screen.getByText("Device not found")).toBeInTheDocument();
    });

    it("should display error when connect throws an Error", async () => {
      const mockConnect = vi.fn<any>().mockRejectedValue(new Error("WebHID not supported"));

      renderComponent({
        ledgerStore: { connect: mockConnect } as any,
      });

      await userEvent.click(screen.getByRole("button", { name: /Connect Ledger/i }));

      await waitFor(() => {
        expect(screen.getByText("WebHID not supported")).toBeInTheDocument();
      });
    });

    it("should display generic error when connect throws a non-Error", async () => {
      const mockConnect = vi.fn<any>().mockRejectedValue("unknown error");

      renderComponent({
        ledgerStore: { connect: mockConnect } as any,
      });

      await userEvent.click(screen.getByRole("button", { name: /Connect Ledger/i }));

      await waitFor(() => {
        expect(screen.getByText("Failed to connect to Ledger device. Check the USB connection.")).toBeInTheDocument();
      });
    });
  });

  describe("Step 2: Select Accounts", () => {
    const ledgerAccounts = [
      { address: "Q0000000000000000000000000000000000000000000000000000000020aaa111bbb222ccc333ddd444eee555fff6660A00000000000000000000000000000000", index: 0, derivationPath: "m/44'/238'/0'/0/0", publicKey: "0xpub1" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020bbb222ccc333ddd444eee555fff666aaa7770B00000000000000000000000000000000", index: 1, derivationPath: "m/44'/238'/0'/0/1", publicKey: "0xpub2" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020ccc333ddd444eee555fff666aaa777bbb8880C00000000000000000000000000000000", index: 2, derivationPath: "m/44'/238'/0'/0/2", publicKey: "0xpub3" },
    ];

    it("should transition to select step when device is connected", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(screen.getByText("Select Accounts")).toBeInTheDocument();
      expect(
        screen.getByText(/Choose which accounts you want to import/),
      ).toBeInTheDocument();
    });

    it("should show device info when available", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          deviceInfo: { model: "Nano S Plus", version: "1.2.3" },
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(
        screen.getByText(/Connected to Nano S Plus \(v1\.2\.3\)/),
      ).toBeInTheDocument();
    });

    it("should show loading state when loading accounts with no accounts yet", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: [],
          isLoadingAccounts: true,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(screen.getByText("Loading accounts...")).toBeInTheDocument();
    });

    it("should display account list with addresses rendered in full", () => {
      // This list is where the user chooses which accounts to import, so each
      // address must be distinguishable from the others. These three fixtures
      // share their first 58 and last 33 characters and differ only in the
      // middle — under the previous head-8/tail-6 rendering all three displayed
      // identically as `Q0000000...000000`, which is why this test used to assert
      // a count of 3 for one string.
      const { container } = renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      const text = container.textContent.toLowerCase();
      for (const account of ledgerAccounts) {
        expect(text).toContain(account.address.toLowerCase());
      }
      expect(screen.getByText("Account #1")).toBeInTheDocument();
      expect(screen.getByText("Account #2")).toBeInTheDocument();
      expect(screen.getByText("Account #3")).toBeInTheDocument();
    });

    it("should toggle account selection when account is clicked", async () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      // Initially the button says "Import 0 accounts" and is disabled
      const importButton = screen.getByRole("button", { name: /Import 0 accounts/i });
      expect(importButton).toBeDisabled();

      // Click first account to select
      await userEvent.click(screen.getByText("Account #1"));

      // Now it should say "Import 1 account"
      expect(screen.getByRole("button", { name: /Import 1 account$/i })).toBeEnabled();

      // Click second account
      await userEvent.click(screen.getByText("Account #2"));
      expect(screen.getByRole("button", { name: /Import 2 accounts/i })).toBeEnabled();

      // Click first account again to deselect
      await userEvent.click(screen.getByText("Account #1"));
      expect(screen.getByRole("button", { name: /Import 1 account$/i })).toBeEnabled();
    });

    it("should show Import button as disabled when no accounts selected", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      const importButton = screen.getByRole("button", { name: /Import 0 accounts/i });
      expect(importButton).toBeDisabled();
    });

    it("should hand the selected accounts to the store's import and refresh the wallet's accounts", async () => {
      const mockFetchAccounts = vi.fn<any>().mockResolvedValue(undefined);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
        qrlStore: {
          fetchAccounts: mockFetchAccounts,
        },
      });

      // Select first and third accounts
      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(screen.getByText("Account #3"));

      // Click Import
      await userEvent.click(
        screen.getByRole("button", { name: /Import 2 accounts/i }),
      );

      await waitFor(() => {
        expect(mockImportAccounts).toHaveBeenCalledTimes(1);
      });
      expect(mockImportAccounts).toHaveBeenCalledWith([
        ledgerAccounts[0],
        ledgerAccounts[2],
      ]);
      // The wizard writes nothing itself: the store merges into the stored
      // list (CIPH-QRLWEXT-21).
      expect(mockSetLedgerAccounts).not.toHaveBeenCalled();
      expect(mockAddLedgerAccountToAllAccounts).not.toHaveBeenCalled();
      expect(mockFetchAccounts).toHaveBeenCalled();

      // Should transition to success step
      expect(await screen.findByText("Import Successful")).toBeInTheDocument();
      expect(screen.getByText("2 accounts imported")).toBeInTheDocument();
    });

    it("should show error when import fails", async () => {
      mockImportAccounts.mockReset().mockRejectedValue(
        new Error("The connected Ledger does not hold this account."),
      );
      const mockFetchAccounts = vi.fn<any>().mockResolvedValue(undefined);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
        qrlStore: { fetchAccounts: mockFetchAccounts },
      });

      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      );

      await waitFor(() => {
        expect(
          screen.getByText("The connected Ledger does not hold this account."),
        ).toBeInTheDocument();
      });
      // Still on the selection step, and the selection can be tried again.
      expect(screen.queryByText("Import Successful")).not.toBeInTheDocument();
      expect(mockFetchAccounts).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      ).toBeEnabled();
    });

    it("should show generic error when import fails with non-Error", async () => {
      mockImportAccounts.mockReset().mockRejectedValue("unknown");

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      );

      await waitFor(() => {
        expect(screen.getByText("Failed to import accounts")).toBeInTheDocument();
      });
    });

    it("should show the page of device addresses, not the wallet's imported Ledger accounts", () => {
      // CIPH-QRLWEXT-21: the two lists are separate.
      const { container } = renderComponent({
        ledgerStore: {
          isConnected: true,
          accounts: [ledgerAccounts[2]],
          pageAccounts: [ledgerAccounts[0]],
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      const text = container.textContent.toLowerCase();
      expect(text).toContain(ledgerAccounts[0].address.toLowerCase());
      expect(text).not.toContain(ledgerAccounts[2].address.toLowerCase());
    });

    it("should clear the page and disconnect when the wizard is left", () => {
      const mockDisconnect = vi.fn<any>().mockResolvedValue(undefined);
      const { unmount } = renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          disconnect: mockDisconnect,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      unmount();

      expect(mockClearPageAccounts).toHaveBeenCalled();
      expect(mockDisconnect).toHaveBeenCalled();
    });
  });

  // CIPH-QRLWEXT-23
  describe("Step 2: Verify on device", () => {
    const ledgerAccounts = [
      { address: "Q0000000000000000000000000000000000000000000000000000000020aaa111bbb222ccc333ddd444eee555fff6660A00000000000000000000000000000000", index: 0, derivationPath: "m/44'/238'/0'/0/0", publicKey: "" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020bbb222ccc333ddd444eee555fff666aaa7770B00000000000000000000000000000000", index: 1, derivationPath: "m/44'/238'/0'/0/1", publicKey: "" },
    ];
    const renderSelect = (verifyAddress: any) =>
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          verifyAddress,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });
    const verifyButtons = () =>
      screen.getAllByRole("button", { name: /Verify on device/i });

    it("should offer it for every listed address", () => {
      renderSelect(vi.fn<any>());

      expect(verifyButtons()).toHaveLength(2);
    });

    it("should show the address on the device and report a match, without selecting the account", async () => {
      const verifyAddress = vi.fn<any>().mockResolvedValue(true);
      renderSelect(verifyAddress);

      await userEvent.click(verifyButtons()[1]);

      expect(verifyAddress).toHaveBeenCalledWith(ledgerAccounts[1].address);
      expect(
        await screen.findByText("The Ledger shows this address."),
      ).toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Import 0 accounts/i }),
      ).toBeDisabled();
    });

    it("should ask to compare on the device while it waits", async () => {
      let answer: (matches: boolean) => void = () => undefined;
      const verifyAddress = vi.fn<any>(
        () =>
          new Promise<boolean>((resolve) => {
            answer = resolve;
          }),
      );
      renderSelect(verifyAddress);

      await userEvent.click(verifyButtons()[0]);

      expect(
        await screen.findByText(/Compare the address shown on your Ledger/),
      ).toBeInTheDocument();
      // One request at a time goes to the device.
      for (const button of verifyButtons()) expect(button).toBeDisabled();
      expect(screen.getByRole("button", { name: /Next/i })).toBeDisabled();

      answer(true);
      await waitFor(() => {
        expect(verifyButtons()[0]).toBeEnabled();
      });
    });

    it("should warn when the device reports another address", async () => {
      renderSelect(vi.fn<any>().mockResolvedValue(false));

      await userEvent.click(verifyButtons()[0]);

      expect(await screen.findByRole("alert")).toHaveTextContent(
        /holds a different address/i,
      );
    });

    it("should show the device's error when the check fails", async () => {
      renderSelect(vi.fn<any>().mockRejectedValue(new Error("User rejected on device")));

      await userEvent.click(verifyButtons()[0]);

      expect(
        await screen.findByText("User rejected on device"),
      ).toBeInTheDocument();
    });
  });

  describe("Step 2: Pagination", () => {
    const ledgerAccounts = [
      { address: "Q0000000000000000000000000000000000000000000000000000000020aaa111bbb222ccc333ddd444eee555fff6660A00000000000000000000000000000000", index: 0, derivationPath: "m/44'/238'/0'/0/0", publicKey: "0xpub1" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020bbb222ccc333ddd444eee555fff666aaa7770B00000000000000000000000000000000", index: 1, derivationPath: "m/44'/238'/0'/0/1", publicKey: "0xpub2" },
    ];

    it("should show Previous and Next buttons", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(screen.getByRole("button", { name: /Previous/i })).toBeInTheDocument();
      expect(screen.getByRole("button", { name: /Next/i })).toBeInTheDocument();
    });

    it("should disable Previous button on first page", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(screen.getByRole("button", { name: /Previous/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /Next/i })).toBeEnabled();
    });

    it("should call fetchPageAccounts with next page offset when Next is clicked", async () => {
      const mockFetchPageAccounts = vi.fn<any>().mockResolvedValue(undefined);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: mockFetchPageAccounts,
        } as any,
      });

      // Clear the initial call from useEffect
      mockFetchPageAccounts.mockClear();

      await userEvent.click(screen.getByRole("button", { name: /Next/i }));

      expect(mockFetchPageAccounts).toHaveBeenCalledWith(5, 5);
    });

    it("should call fetchPageAccounts with previous page offset when Previous is clicked after Next", async () => {
      const mockFetchPageAccounts = vi.fn<any>().mockResolvedValue(undefined);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: mockFetchPageAccounts,
        } as any,
      });

      mockFetchPageAccounts.mockClear();

      // Go to page 2
      await userEvent.click(screen.getByRole("button", { name: /Next/i }));
      expect(mockFetchPageAccounts).toHaveBeenCalledWith(5, 5);

      mockFetchPageAccounts.mockClear();

      // Go back to page 1
      await userEvent.click(screen.getByRole("button", { name: /Previous/i }));
      expect(mockFetchPageAccounts).toHaveBeenCalledWith(5, 0);
    });

    it("should disable both pagination buttons when loading", () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          isLoadingAccounts: true,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      expect(screen.getByRole("button", { name: /Previous/i })).toBeDisabled();
      expect(screen.getByRole("button", { name: /Next/i })).toBeDisabled();
    });

    it("should show error when pagination fails", async () => {
      const mockFetchPageAccounts = vi.fn<any>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("Transport error"));

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: mockFetchPageAccounts,
        } as any,
      });

      await userEvent.click(screen.getByRole("button", { name: /Next/i }));

      await waitFor(() => {
        expect(screen.getByText("Transport error")).toBeInTheDocument();
      });
    });

    it("should show generic error when pagination fails with non-Error", async () => {
      const mockFetchPageAccounts = vi.fn<any>()
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce("unknown");

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: mockFetchPageAccounts,
        } as any,
      });

      await userEvent.click(screen.getByRole("button", { name: /Next/i }));

      await waitFor(() => {
        expect(screen.getByText("Failed to load accounts")).toBeInTheDocument();
      });
    });
  });

  describe("Step 2: Already Imported Accounts", () => {
    const ledgerAccounts = [
      { address: "Q0000000000000000000000000000000000000000000000000000000020aaa111bbb222ccc333ddd444eee555fff6660A00000000000000000000000000000000", index: 0, derivationPath: "m/44'/238'/0'/0/0", publicKey: "0xpub1" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020bbb222ccc333ddd444eee555fff666aaa7770B00000000000000000000000000000000", index: 1, derivationPath: "m/44'/238'/0'/0/1", publicKey: "0xpub2" },
      { address: "Q0000000000000000000000000000000000000000000000000000000020ccc333ddd444eee555fff666aaa777bbb8880C00000000000000000000000000000000", index: 2, derivationPath: "m/44'/238'/0'/0/2", publicKey: "0xpub3" },
    ];

    // An imported account has a Ledger record and is in the wallet's
    // account list. The list is in lower case here: addresses are compared
    // without regard to case.
    beforeEach(() => {
      mockGetAllAccounts.mockResolvedValue(
        ledgerAccounts.map((account) => account.address.toLowerCase()),
      );
    });

    it("should show 'Already imported' for previously imported accounts", async () => {
      mockGetLedgerAccounts.mockReset().mockResolvedValue([
        ledgerAccounts[0],
        ledgerAccounts[2],
      ]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      await waitFor(() => {
        const importedLabels = screen.getAllByText("Already imported");
        expect(importedLabels).toHaveLength(2);
      });
    });

    it("should not toggle already-imported accounts when clicked", async () => {
      mockGetLedgerAccounts.mockReset().mockResolvedValue([ledgerAccounts[0]]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      await waitFor(() => {
        expect(screen.getByText("Already imported")).toBeInTheDocument();
      });

      // Click already imported account
      await userEvent.click(screen.getByText("Account #1"));

      // Import button should still show 0 (already-imported is not counted)
      expect(screen.getByRole("button", { name: /Import 0 accounts/i })).toBeDisabled();
    });

    it("should only count newly selected accounts in Import button", async () => {
      mockGetLedgerAccounts.mockReset().mockResolvedValue([ledgerAccounts[0]]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      await waitFor(() => {
        expect(screen.getByText("Already imported")).toBeInTheDocument();
      });

      // Select a non-imported account
      await userEvent.click(screen.getByText("Account #2"));

      // Should show 1 (only the newly selected, not the already-imported)
      expect(screen.getByRole("button", { name: /Import 1 account$/i })).toBeEnabled();
    });

    it("should not hand already-imported accounts to the import", async () => {
      mockGetLedgerAccounts.mockReset().mockResolvedValue([ledgerAccounts[0]]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
        qrlStore: {
          fetchAccounts: vi.fn<any>().mockResolvedValue(undefined),
        },
      });

      await waitFor(() => {
        expect(screen.getByText("Already imported")).toBeInTheDocument();
      });

      // Account #1 is imported already; select account #2.
      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(screen.getByText("Account #2"));

      await userEvent.click(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      );

      await waitFor(() => {
        expect(screen.getByText("Import Successful")).toBeInTheDocument();
      });

      expect(mockImportAccounts).toHaveBeenCalledWith([ledgerAccounts[1]]);
    });

    it("should let an address be imported again when only the wallet's account list holds it", async () => {
      // Its Ledger record was lost or did not pass validation: importing
      // it again restores the record (CIPH-QRLWEXT-23).
      mockGetAllAccounts.mockReset().mockResolvedValue([ledgerAccounts[0].address]);
      mockGetLedgerAccounts.mockReset().mockResolvedValue([]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
      });

      await userEvent.click(screen.getByText("Account #1"));

      expect(screen.queryByText("Already imported")).not.toBeInTheDocument();
      expect(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      ).toBeEnabled();
    });

    it("should let an address be imported again when it has a Ledger record but is not in the wallet's account list", async () => {
      // The import stored the record and then failed: the account is not
      // in the wallet yet, and importing it again finishes the job.
      mockGetLedgerAccounts.mockReset().mockResolvedValue([
        ledgerAccounts[0],
        ledgerAccounts[1],
      ]);
      mockGetAllAccounts.mockReset().mockResolvedValue([ledgerAccounts[1].address]);

      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
        qrlStore: {
          fetchAccounts: vi.fn<any>().mockResolvedValue(undefined),
        },
      });

      // Only account #2 is complete.
      await waitFor(() => {
        expect(screen.getAllByText("Already imported")).toHaveLength(1);
      });

      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      );

      await waitFor(() => {
        expect(screen.getByText("Import Successful")).toBeInTheDocument();
      });
      expect(mockImportAccounts).toHaveBeenCalledWith([ledgerAccounts[0]]);
    });
  });

  describe("Step 3: Success", () => {
    const ledgerAccounts = [
      { address: "Q0000000000000000000000000000000000000000000000000000000020aaa111bbb222ccc333ddd444eee555fff6660A00000000000000000000000000000000", index: 0, derivationPath: "m/44'/238'/0'/0/0", publicKey: "0xpub1" },
    ];

    it("should show success step after import and navigate home on Done", async () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: ledgerAccounts,
          fetchPageAccounts: vi.fn<any>().mockResolvedValue(undefined),
        } as any,
        qrlStore: {
          fetchAccounts: vi.fn<any>().mockResolvedValue(undefined),
        },
      });

      // Select and import
      await userEvent.click(screen.getByText("Account #1"));
      await userEvent.click(
        screen.getByRole("button", { name: /Import 1 account$/i }),
      );

      await waitFor(() => {
        expect(screen.getByText("Import Successful")).toBeInTheDocument();
      });

      expect(
        screen.getByText("Your Ledger accounts have been imported successfully."),
      ).toBeInTheDocument();
      expect(screen.getByText("1 account imported")).toBeInTheDocument();
      expect(
        screen.getByText(/You can now use these accounts to sign transactions/),
      ).toBeInTheDocument();

      // Click Done
      await userEvent.click(screen.getByRole("button", { name: "Done" }));

      expect(mockNavigate).toHaveBeenCalledWith("/");
    });
  });

  describe("fetchPageAccounts error in useEffect", () => {
    it("should show error when initial fetchPageAccounts fails with Error", async () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: [],
          fetchPageAccounts: vi.fn<any>().mockRejectedValue(new Error("App not open")),
        } as any,
      });

      await waitFor(() => {
        expect(screen.getByText("App not open")).toBeInTheDocument();
      });
    });

    it("should show generic error when initial fetchPageAccounts fails with non-Error", async () => {
      renderComponent({
        ledgerStore: {
          isConnected: true,
          pageAccounts: [],
          fetchPageAccounts: vi.fn<any>().mockRejectedValue("unknown"),
        } as any,
      });

      await waitFor(() => {
        expect(screen.getByText("Failed to load accounts from device")).toBeInTheDocument();
      });
    });
  });
});

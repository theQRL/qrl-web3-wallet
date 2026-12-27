import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import StringUtil from "@/utilities/stringUtil";
import Receive from "./Receive";

// The screen shows, encodes and copies the checksummed form of an address.
const checksummed = (address: string) => {
  const display = StringUtil.getDisplayAddress(address);
  if (!display) throw new Error("fixture is not a QRL address");
  return display;
};
const ACTIVE_ADDRESS = checksummed(
  "Q0000000000000000000000000000000000000000000000000000000020b714091cf2a62dadda2847803e3f1b9d2d377900000000000000000000000000000000",
);
const STATE_ADDRESS = checksummed(
  "Q0000000000000000000000000000000000000000000000000000000020fb08ff1f1376a14c055e9f56df80563e16722b00000000000000000000000000000000",
);

vi.mock("qrcode.react", () => ({
  QRCodeSVG: ({ value }: { value: string }) => (
    <div data-testid="qr-code" data-value={value} />
  ),
}));

const renderComponent = (
  mockedStoreValues = mockedStore(),
  locationState?: { accountAddress: string },
) =>
  render(
    <StoreProvider value={mockedStoreValues}>
      <MemoryRouter
        initialEntries={[{ pathname: "/receive", state: locationState }]}
      >
        <Receive />
      </MemoryRouter>
    </StoreProvider>,
  );

describe("Receive", () => {
  afterEach(cleanup);

  it("should render the Receive heading", () => {
    renderComponent();

    expect(screen.getByText("Receive")).toBeInTheDocument();
  });

  it("should render a QR code for the active account", () => {
    const address = ACTIVE_ADDRESS;
    renderComponent(
      mockedStore({
        qrlStore: { activeAccount: { accountAddress: address } },
      }),
    );

    const qr = screen.getByTestId("qr-code");
    expect(qr).toBeInTheDocument();
    expect(qr).toHaveAttribute("data-value", address);
  });

  it("should use accountAddress from location state when provided", () => {
    const stateAddress = STATE_ADDRESS;
    renderComponent(mockedStore(), { accountAddress: stateAddress });

    const qr = screen.getByTestId("qr-code");
    expect(qr).toHaveAttribute("data-value", stateAddress);
  });

  it("should display the split address", () => {
    const address = ACTIVE_ADDRESS;
    renderComponent(
      mockedStore({
        qrlStore: { activeAccount: { accountAddress: address } },
      }),
    );

    // Address is rendered as "Q 00000 00000 ... 020B7 14091 ..." (prefix + space-separated chunks)
    expect(screen.getByText(/Q\s+00000\s+00000.*020B7\s+14091/i)).toBeInTheDocument();
  });

  it("should copy address to clipboard on click", async () => {
    const address = ACTIVE_ADDRESS;
    const mockedWriteText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: mockedWriteText },
      writable: true,
    });

    renderComponent(
      mockedStore({
        qrlStore: { activeAccount: { accountAddress: address } },
      }),
    );

    const copyButton = screen.getByRole("button", { name: "Copy address" });
    await userEvent.click(copyButton);

    expect(mockedWriteText).toHaveBeenCalledWith(address);
  });

  // CIPH-QRLWEXT-23
  describe("a Ledger account", () => {
    const renderLedgerAccount = (verifyAddress: any = vi.fn<any>()) =>
      renderComponent(
        mockedStore({
          qrlStore: { activeAccount: { accountAddress: ACTIVE_ADDRESS } },
          ledgerStore: {
            isLedgerAccount: (address: string) => address === ACTIVE_ADDRESS,
            verifyAddress,
          } as any,
        }),
      );
    const verifyButton = () =>
      screen.getByRole("button", { name: "Verify on device" });

    it("should not offer the check for an account that is not on a Ledger", () => {
      renderComponent(
        mockedStore({
          qrlStore: { activeAccount: { accountAddress: ACTIVE_ADDRESS } },
        }),
      );

      expect(
        screen.queryByRole("button", { name: "Verify on device" }),
      ).not.toBeInTheDocument();
      expect(screen.queryByText(/This is a Ledger account/)).not.toBeInTheDocument();
    });

    it("should say that the address is to be verified, and offer the check", () => {
      renderLedgerAccount();

      expect(screen.getByText(/This is a Ledger account/)).toBeInTheDocument();
      expect(verifyButton()).toBeEnabled();
    });

    it("should show the address on the device and report a match", async () => {
      const verifyAddress = vi.fn<any>().mockResolvedValue(true);
      renderLedgerAccount(verifyAddress);

      await userEvent.click(verifyButton());

      expect(verifyAddress).toHaveBeenCalledWith(ACTIVE_ADDRESS);
      expect(
        await screen.findByText("The Ledger shows this address."),
      ).toBeInTheDocument();
    });

    it("should ask to compare on the device while it waits, and send one request", async () => {
      let answer: (matches: boolean) => void = () => undefined;
      const verifyAddress = vi.fn<any>(
        () =>
          new Promise<boolean>((resolve) => {
            answer = resolve;
          }),
      );
      renderLedgerAccount(verifyAddress);

      await userEvent.click(verifyButton());

      expect(
        screen.getByText(/Compare the address shown on your Ledger/),
      ).toBeInTheDocument();
      expect(verifyButton()).toBeDisabled();
      await userEvent.click(verifyButton());
      expect(verifyAddress).toHaveBeenCalledTimes(1);

      answer(true);
      await waitFor(() => {
        expect(verifyButton()).toBeEnabled();
      });
    });

    it("should warn when the device holds another address", async () => {
      renderLedgerAccount(vi.fn<any>().mockResolvedValue(false));

      await userEvent.click(verifyButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        /holds a different address.*Do not use this address/,
      );
    });

    it("should show the device's error when the check could not be made, and allow another try", async () => {
      const verifyAddress = vi
        .fn<any>()
        .mockRejectedValueOnce(new Error("User rejected on device"))
        .mockResolvedValueOnce(true);
      renderLedgerAccount(verifyAddress);

      await userEvent.click(verifyButton());
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "User rejected on device",
      );

      await userEvent.click(verifyButton());
      expect(
        await screen.findByText("The Ledger shows this address."),
      ).toBeInTheDocument();
      expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });

    it("should show a general message when the failure carries none", async () => {
      renderLedgerAccount(vi.fn<any>().mockRejectedValue("unknown"));

      await userEvent.click(verifyButton());

      expect(await screen.findByRole("alert")).toHaveTextContent(
        "The address could not be verified on the device.",
      );
    });
  });
});

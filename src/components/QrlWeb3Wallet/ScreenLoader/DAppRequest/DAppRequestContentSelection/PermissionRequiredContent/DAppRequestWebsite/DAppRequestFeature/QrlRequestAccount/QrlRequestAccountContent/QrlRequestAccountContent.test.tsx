import DAppRequestStore from "@/stores/dAppRequestStore";
import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import StorageUtil from "@/utilities/storageUtil";
import QrlRequestAccountContent from "./QrlRequestAccountContent";

// The props each selection was last rendered with.
const { lastProps } = vi.hoisted(() => ({
  lastProps: {} as { accounts?: any; blockchains?: any },
}));

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/PermissionRequiredContent/DAppRequestWebsite/DAppRequestFeature/QrlRequestAccount/QrlRequestAccountContent/QrlRequestAccountAccountSelection/QrlRequestAccountAccountSelection",
  () => ({
    default: (props: any) => {
      lastProps.accounts = props;
      return <div>Mocked Qrl Request Account Account Selection</div>;
    },
  }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/PermissionRequiredContent/DAppRequestWebsite/DAppRequestFeature/QrlRequestAccount/QrlRequestAccountContent/QrlRequestAccountBlockchainSelection/QrlRequestAccountBlockchainSelection",
  () => ({
    default: (props: any) => {
      lastProps.blockchains = props;
      return <div>Mocked Qrl Request Account Blockchain Selection</div>;
    },
  }),
);

describe("QrlRequestAccountContent", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete lastProps.accounts;
    delete lastProps.blockchains;
  });

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <QrlRequestAccountContent />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the qrl request account content component", async () => {
    renderComponent(
      mockedStore({
        qrlStore: { qrlAccounts: { isLoading: false } },
        dAppRequestStore: {
          currentTabData: {
            connectedAccounts: ["Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000"],
          },
        },
      }),
    );

    const accountsTab = screen.getByRole("tab", { name: "Accounts" });
    expect(accountsTab).toBeInTheDocument();
    const blockchainsTab = screen.getByRole("tab", { name: "Blockchains" });
    expect(blockchainsTab).toBeInTheDocument();
    expect(
      screen.getByText("Mocked Qrl Request Account Account Selection"),
    ).toBeInTheDocument();
    await userEvent.click(blockchainsTab);
    expect(
      screen.getByText("Mocked Qrl Request Account Blockchain Selection"),
    ).toBeInTheDocument();
  });

  const chain = { chainId: "0x1", chainName: "Test" } as any;

  it("preselects only the requesting frame's accounts and chains", async () => {
    const other = { ...chain, chainId: "0x2" };
    const grants = new Map([
      ["https://frame.example", { accounts: ["QA"], blockchains: [chain] }],
      ["https://tab.example", { accounts: ["QB"], blockchains: [other] }],
    ]);
    vi.spyOn(StorageUtil, "getAllBlockChains").mockResolvedValue([chain, other]);
    vi.spyOn(StorageUtil, "getAllAccounts").mockResolvedValue(["QA", "QB"]);
    vi.spyOn(StorageUtil, "getDAppsConnectedAccountsData")
      .mockImplementation(async (origin = "") => {
        const grant = grants.get(origin);
        return grant && { ...grant, urlOrigin: origin, permissions: [] };
      });
    // Exercise the real origin lookup without starting the store's browser listeners.
    const request = Object.create(DAppRequestStore.prototype) as DAppRequestStore;
    request.dAppRequestData = {
      requestData: { senderData: { url: "https://frame.example/connect" } },
    } as DAppRequestStore["dAppRequestData"];
    renderComponent(mockedStore({
      dAppRequestStore: {
        currentTabData: {
          urlOrigin: "https://tab.example",
          connectedAccounts: ["QB"],
          connectedBlockchains: [other],
        },
        getRequestingOriginGrants: () => request.getRequestingOriginGrants(),
      },
    }));

    await waitFor(() => {
      expect(lastProps.accounts.selectedAccounts).toEqual(["QA"]);
    });
    await userEvent.click(screen.getByRole("tab", { name: "Blockchains" }));
    expect(lastProps.blockchains.selectedBlockchains).toEqual([chain]);
  });

  it("should stop loading and preselect nothing when the site's grants cannot be read", async () => {
    vi.spyOn(StorageUtil, "getAllBlockChains").mockResolvedValue([chain]);
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          getRequestingOriginGrants: () => Promise.reject(new Error("storage")),
        },
      }),
    );
    await userEvent.click(screen.getByRole("tab", { name: "Blockchains" }));

    await waitFor(() => { expect(lastProps.blockchains?.isLoading).toBe(false); });
    expect(lastProps.blockchains.allBlockchains).toEqual([chain]);
    expect(lastProps.blockchains.selectedBlockchains).toEqual([]);
    expect(lastProps.accounts.selectedAccounts).toEqual([]);
    warn.mockRestore();
  });

  it("should not let grants that arrive late undo the user's account choice", async () => {
    vi.spyOn(StorageUtil, "getAllBlockChains").mockResolvedValue([chain]);
    let resolveGrants!: (grants: { accounts: string[]; blockchains: any[] }) => void;
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          getRequestingOriginGrants: () =>
            new Promise((resolve) => {
              resolveGrants = resolve;
            }),
        },
      }),
    );

    await waitFor(() => { expect(resolveGrants).toBeDefined(); });
    act(() => {
      lastProps.accounts.onAccountSelection("QB", true);
    });
    await act(async () => {
      resolveGrants({ accounts: ["QA"], blockchains: [chain] });
    });

    await userEvent.click(screen.getByRole("tab", { name: "Blockchains" }));
    await waitFor(() => { expect(lastProps.blockchains?.isLoading).toBe(false); });
    expect(lastProps.blockchains.selectedBlockchains).toEqual([chain]);
    await userEvent.click(screen.getByRole("tab", { name: "Accounts" }));
    expect(lastProps.accounts.selectedAccounts).toEqual(["QB"]);
  });
});

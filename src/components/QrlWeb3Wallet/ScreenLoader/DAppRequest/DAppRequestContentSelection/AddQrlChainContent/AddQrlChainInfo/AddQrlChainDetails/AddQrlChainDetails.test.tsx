import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import AddQrlChainDetails from "./AddQrlChainDetails";

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/AddQrlChainContent/AddQrlChainInfo/AddQrlChainDetails/CurrencyImagePreload/CurrencyImagePreload",
  () => ({ default: () => <div>Mocked Currency Image Preload</div> }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/AddQrlChainContent/AddQrlChainInfo/AddQrlChainDetails/AddQrlChainUrlList/AddQrlChainUrlList",
  () => ({ default: () => <div>Mocked Add Qrl Chain Url List</div> }),
);

describe("AddQrlChainDetails", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <AddQrlChainDetails />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the add qrl chain details component", () => {
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [
              {
                chainId: "0x5",
                chainName: "Test chain name",
                rpcUrls: ["https://testDefaultRpcUrl"],
                blockExplorerUrls: [],
                iconUrls: [],
                nativeCurrency: {
                  name: "Test native currency",
                  symbol: "TSTA",
                  decimals: 18,
                },
              },
            ],
          },
        },
      }),
    );

    expect(screen.getByText("Chain name")).toBeInTheDocument();
    expect(screen.getByText("Test chain name")).toBeInTheDocument();
    expect(screen.getByText("Chain ID")).toBeInTheDocument();
    expect(screen.getByText("5")).toBeInTheDocument();
    expect(screen.getByText("Symbol")).toBeInTheDocument();
    expect(screen.getByText("TSTA")).toBeInTheDocument();
    expect(screen.getByText("Decimals")).toBeInTheDocument();
    expect(screen.getByText("18")).toBeInTheDocument();
    expect(
      screen.getByText("Mocked Currency Image Preload"),
    ).toBeInTheDocument();
    expect(screen.getByText("Currency name")).toBeInTheDocument();
    expect(screen.getByText("Test native currency")).toBeInTheDocument();
    // The block explorer and icon lists; the RPC URL is shown on its own.
    expect(screen.getAllByText("Mocked Add Qrl Chain Url List")).toHaveLength(
      2,
    );
    expect(screen.getByText("RPC URL the wallet will use")).toBeInTheDocument();
    expect(screen.getByText("https://testdefaultrpcurl/")).toBeInTheDocument();
  });

  const renderWithRpcUrls = (rpcUrls: unknown) =>
    renderComponent(
      mockedStore({
        dAppRequestStore: {
          dAppRequestData: {
            params: [
              {
                chainId: "0x5",
                chainName: "Test chain name",
                rpcUrls,
                nativeCurrency: { name: "Coin", symbol: "TSTA", decimals: 18 },
              },
            ],
          },
        },
      }),
    );

  it("should show only the RPC URL the wallet will use, not the ones it skips (CIPH-QRLWEXT-19)", () => {
    renderWithRpcUrls([
      "http://trusted-looking.example/rpc",
      "https://user:secret@rpc.example/rpc",
      "https://used.example/rpc",
      "https://also-acceptable.example/rpc",
    ]);

    expect(screen.getByText("https://used.example/rpc")).toBeInTheDocument();
    expect(
      screen.queryByText(/trusted-looking\.example/),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/secret/)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/also-acceptable\.example/),
    ).not.toBeInTheDocument();
  });

  it.each([
    ["no URL passes the URL policy", ["http://rpc.example/rpc"]],
    ["the list is empty", []],
    ["the list is not a list", "https://rpc.example/rpc"],
  ])("should say that no RPC URL can be used when %s", (_label, rpcUrls) => {
    renderWithRpcUrls(rpcUrls);

    expect(
      screen.getByText("None of the offered RPC URLs can be used"),
    ).toBeInTheDocument();
  });
});

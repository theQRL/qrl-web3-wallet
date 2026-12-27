import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import GrantUtil from "@/utilities/grantUtil";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MemoryRouter } from "react-router-dom";
import ConnectedSites from "./ConnectedSites";

vi.mock("@/utilities/grantUtil", () => ({
  __esModule: true,
  default: { getAllGrants: vi.fn(), revokeGrant: vi.fn() },
}));

const ALICE = `Q${"aa".repeat(64)}`;
const BOB = `Q${"bb".repeat(64)}`;
const grant = (urlOrigin: string, accounts: string[], chainIds: string[]) => ({
  urlOrigin,
  accounts,
  blockchains: chainIds.map(
    (chainId) => ({ chainId, chainName: `Chain ${chainId}` }) as never,
  ),
  permissions: [],
});

describe("ConnectedSites (CIPH-QRLWEXT-26)", () => {
  let grants: ReturnType<typeof grant>[] = [];

  beforeEach(() => {
    grants = [
      grant("https://a.example", [ALICE, BOB], ["0x1"]),
      grant("https://not-the-active-tab.example", [BOB], ["0x1", "0x2"]),
    ];
    vi.mocked(GrantUtil.getAllGrants).mockImplementation(async () => grants);
  });

  afterEach(cleanup);

  const renderComponent = (
    revokeOrigin = vi.fn<(origin: string) => Promise<void>>(async () => {}),
  ) => {
    render(
      <StoreProvider
        value={mockedStore({
          dAppRequestStore: { revokeOrigin } as never,
        })}
      >
        <MemoryRouter>
          <ConnectedSites />
        </MemoryRouter>
      </StoreProvider>,
    );
    return revokeOrigin;
  };

  it("lists every site that holds a grant, with its accounts and chains", async () => {
    renderComponent();

    expect(await screen.findAllByTestId("connected-site")).toHaveLength(2);
    expect(screen.getByText("https://a.example")).toBeInTheDocument();
    expect(
      screen.getByText("https://not-the-active-tab.example"),
    ).toBeInTheDocument();
    expect(screen.getByText("Accounts (2)")).toBeInTheDocument();
    expect(screen.getByText("Accounts (1)")).toBeInTheDocument();
    expect(screen.getByText(ALICE)).toBeInTheDocument();
    expect(screen.getAllByText(BOB)).toHaveLength(2);
    expect(screen.getByText("Blockchains (2)")).toBeInTheDocument();
    expect(screen.getByText("Chain 0x2 (0x2)")).toBeInTheDocument();
  });

  it("revokes the grant of a site and lists what is left", async () => {
    const revokeOrigin = renderComponent(
      vi.fn(async (origin: string) => {
        grants = grants.filter((g) => g.urlOrigin !== origin);
      }),
    );
    await screen.findAllByTestId("connected-site");

    await userEvent.click(
      screen.getByRole("button", {
        name: "Revoke https://not-the-active-tab.example",
      }),
    );

    expect(revokeOrigin).toHaveBeenCalledTimes(1);
    expect(revokeOrigin).toHaveBeenCalledWith(
      "https://not-the-active-tab.example",
    );
    await waitFor(() => {
      expect(screen.getAllByTestId("connected-site")).toHaveLength(1);
    });
    expect(
      screen.queryByText("https://not-the-active-tab.example"),
    ).not.toBeInTheDocument();
    expect(screen.getByText("https://a.example")).toBeInTheDocument();
  });

  it("says so when no site is connected", async () => {
    grants = [];
    renderComponent();

    expect(await screen.findByText("No site is connected.")).toBeInTheDocument();
    expect(screen.queryByTestId("connected-site")).not.toBeInTheDocument();
  });

  it("reports grants that cannot be read, instead of saying that no site is connected", async () => {
    vi.mocked(GrantUtil.getAllGrants).mockRejectedValueOnce(
      new Error("storage"),
    );
    renderComponent();

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The connected sites could not be read.",
    );
    expect(screen.queryByText("No site is connected.")).not.toBeInTheDocument();
    expect(screen.queryByTestId("connected-site")).not.toBeInTheDocument();

    // The next read succeeds.
    await userEvent.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findAllByTestId("connected-site")).toHaveLength(2);
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("reports a revocation that failed, and keeps the site listed", async () => {
    const revokeOrigin = renderComponent(
      vi.fn(async () => {
        throw new Error("storage");
      }),
    );
    await screen.findAllByTestId("connected-site");

    await userEvent.click(
      screen.getByRole("button", { name: "Revoke https://a.example" }),
    );

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "https://a.example could not be disconnected and is still connected. Try again.",
    );
    expect(screen.getAllByTestId("connected-site")).toHaveLength(2);
    // The buttons work again, and a revocation that succeeds clears the
    // message.
    revokeOrigin.mockImplementation(async (...args: unknown[]) => {
      grants = grants.filter((g) => g.urlOrigin !== args[0]);
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Revoke https://a.example" }),
    );

    await waitFor(() => {
      expect(screen.getAllByTestId("connected-site")).toHaveLength(1);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("does not report a revocation that removed the grant and failed afterwards", async () => {
    renderComponent(
      vi.fn(async (origin: string) => {
        grants = grants.filter((g) => g.urlOrigin !== origin);
        throw new Error("active tab");
      }),
    );
    await screen.findAllByTestId("connected-site");

    await userEvent.click(
      screen.getByRole("button", { name: "Revoke https://a.example" }),
    );

    await waitFor(() => {
      expect(screen.getAllByTestId("connected-site")).toHaveLength(1);
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });
});

import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import DAppRequestWebsite from "./DAppRequestWebsite";

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/DAppRequest/DAppRequestContentSelection/PermissionRequiredContent/DAppRequestWebsite/DAppRequestFeature/DAppRequestFeature",
  () => ({ default: () => <div>Mocked DApp Request Feature</div> }),
);

describe("DAppRequestWebsite", () => {
  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <DAppRequestWebsite />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the dapp request website component", () => {
    renderComponent();

    // Who is asking is shown once, above every approval, by
    // DAppRequestOrigin; this card holds the details of the request.
    expect(screen.queryByText("http://localhost")).not.toBeInTheDocument();
    expect(screen.getByText("Mocked DApp Request Feature")).toBeInTheDocument();
  });
});

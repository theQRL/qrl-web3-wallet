import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import userEvent from "@testing-library/user-event";
import Onboarding, {
  ONBOARDING_STEPS,
  type OnboardingStepType,
} from "./Onboarding";

vi.mock("@theqrl/web3", () => ({
  default: class {
    qrl = {
      accounts: {
        create: () => ({ address: "Q" + "a".repeat(128), seed: "test" }),
      },
    };
  },
}));

vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Lock/LockPassword/Onboarding/Welcome/Welcome",
  () => ({
    default: ({
      selectStep,
    }: {
      selectStep: (step: OnboardingStepType) => void;
    }) => (
      <button
        onClick={() => {
          selectStep(ONBOARDING_STEPS.ADD_OR_IMPORT_ACCOUNT);
        }}
      >
        Mocked Welcome
      </button>
    ),
  }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Lock/LockPassword/Onboarding/LockPasswordSetup/LockPasswordSetup",
  () => ({ default: () => <div>Mocked Lock Password Setup</div> }),
);

describe("Onboarding", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <Onboarding />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the welcome screen as the first step", async () => {
    renderComponent(
      mockedStore({
        lockStore: { encryptAccount: async () => {} },
        qrlStore: {
          setActiveAccount: async (_accountAddress: string) => {},
        },
      }),
    );

    expect(screen.getByText("Mocked Welcome")).toBeInTheDocument();
  });

  it("retries only activation and preserves the encrypted file step", async () => {
    const setOnboarding = vi.fn();
    const encryptAccount = vi.fn(async () => {});
    const store = mockedStore({
      lockStore: { setOnboarding, encryptAccount },
      qrlStore: { activeAccount: { accountAddress: "" } },
    });
    const activate = vi.fn(async (address?: string) => {
      store.qrlStore.activeAccount.accountAddress = address ?? "";
    });
    activate.mockImplementationOnce(async (address) => {
      store.qrlStore.activeAccount.accountAddress = address ?? "";
      throw Error("account list write failed");
    });
    store.qrlStore.setActiveAccount = activate;
    renderComponent(store);
    await userEvent.click(screen.getByText("Mocked Welcome"));
    await userEvent.click(screen.getByText("Create a new account"));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /account was saved/i,
    );
    expect(screen.queryByText("Continue")).not.toBeInTheDocument();
    await userEvent.click(screen.getByText("Retry activation"));
    expect(
      await screen.findByText("Download encrypted wallet"),
    ).toBeInTheDocument();
    expect(activate.mock.calls).toEqual([
      ["Q" + "a".repeat(128)],
      ["Q" + "a".repeat(128)],
    ]);
    expect(encryptAccount).toHaveBeenCalledTimes(1);
    expect(setOnboarding.mock.calls).toEqual([[true]]);
  });
});

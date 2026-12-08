import { mockedStore } from "@/__mocks__/mockedStore";
import { StoreProvider } from "@/stores/store";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import LockPassword from "./LockPassword";

vi.mock("webextension-polyfill", async () => {
  const originalModule: any = await vi.importActual("webextension-polyfill");
  return {
    ...originalModule,
    default: {
      ...originalModule.default,
      tabs: {
        ...originalModule.default?.tabs,
        create: vi.fn(),
      },
      runtime: {
        ...originalModule.default?.runtime,
        getURL: vi.fn().mockReturnValue("chrome-extension://id/index.html"),
      },
    },
  };
});
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Lock/LockPassword/Onboarding/Onboarding",
  () => ({ default: () => <div>Mocked Onboarding</div> }),
);
vi.mock(
  "@/components/QrlWeb3Wallet/ScreenLoader/Lock/LockPassword/LockPasswordCheck/LockPasswordCheck",
  () => ({ default: () => <div>Mocked Lock Password Check</div> }),
);

describe("LockPassword", () => {
  afterEach(cleanup);

  const renderComponent = (mockedStoreValues = mockedStore()) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <LockPassword />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should render the onboarding screen if the password has not been set", async () => {
    renderComponent(
      mockedStore({
        lockStore: { hasPasswordSet: false, isLocked: true },
        settingsStore: { isPopupWindow: false },
      }),
    );

    await waitFor(() => {
      expect(screen.getByText("Mocked Onboarding")).toBeInTheDocument();
      expect(
        screen.queryByText("Mocked Lock Password Check"),
      ).not.toBeInTheDocument();
    });
  });

  it("does not hold the screen for an onboarding that has created nothing yet", async () => {
    // A second page that still shows the first steps must give way when the
    // wallet is created in another page. The onboarding marks itself when
    // it stores the first account; see Onboarding.
    const setOnboarding = vi.fn();
    renderComponent(
      mockedStore({
        lockStore: { hasPasswordSet: false, isLocked: true, setOnboarding },
        settingsStore: { isPopupWindow: false },
      }),
    );

    await screen.findByText("Mocked Onboarding");
    expect(setOnboarding).not.toHaveBeenCalled();
  });

  it("does not mark an onboarding when the password was set", async () => {
    const setOnboarding = vi.fn();
    renderComponent(
      mockedStore({
        lockStore: { hasPasswordSet: true, isLocked: true, setOnboarding },
        settingsStore: { isPopupWindow: false },
      }),
    );

    await screen.findByText("Mocked Lock Password Check");
    expect(setOnboarding).not.toHaveBeenCalled();
  });

  describe("a lock during the onboarding", () => {
    // The store doubles are plain objects, so each lock state is a new
    // render of the same tree, as an observed store change would be.
    const view = (lockStore: Record<string, unknown>) => (
      <StoreProvider
        value={mockedStore({
          lockStore,
          settingsStore: { isPopupWindow: false },
        })}
      >
        <MemoryRouter>
          <LockPassword />
        </MemoryRouter>
      </StoreProvider>
    );

    it("keeps the onboarding on screen while the new wallet is unlocked", async () => {
      const setOnboarding = vi.fn();
      const { rerender } = render(
        view({ hasPasswordSet: false, isLocked: true, setOnboarding }),
      );
      await screen.findByText("Mocked Onboarding");

      // The first keystore is written: the wallet reads as unlocked.
      rerender(view({ hasPasswordSet: true, isLocked: false, setOnboarding }));

      expect(screen.getByText("Mocked Onboarding")).toBeInTheDocument();
      expect(setOnboarding).not.toHaveBeenCalled();
    });

    it("ends the onboarding and asks for the password once the wallet locks", async () => {
      const setOnboarding = vi.fn();
      const { rerender } = render(
        view({ hasPasswordSet: false, isLocked: true, setOnboarding }),
      );
      await screen.findByText("Mocked Onboarding");
      rerender(view({ hasPasswordSet: true, isLocked: false, setOnboarding }));

      // The auto-lock: the recovery step, and the account it held, are gone.
      rerender(view({ hasPasswordSet: true, isLocked: true, setOnboarding }));

      await screen.findByText("Mocked Lock Password Check");
      expect(screen.queryByText("Mocked Onboarding")).not.toBeInTheDocument();
      expect(setOnboarding).toHaveBeenCalledWith(false);
    });
  });

  it("should render the lock password check screen if the password was set", async () => {
    renderComponent(
      mockedStore({
        lockStore: { hasPasswordSet: true, isLocked: true },
        settingsStore: { isPopupWindow: false },
      }),
    );

    await waitFor(() => {
      expect(
        screen.getByText("Mocked Lock Password Check"),
      ).toBeInTheDocument();
      expect(screen.queryByText("Mocked Onboarding")).not.toBeInTheDocument();
    });
  });
});

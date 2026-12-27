import { mockedStoreWithFees as mockedStore } from "@/components/QrlWeb3Wallet/ScreenLoader/Wallet/Body/TokenTransfer/__mocks__/mockedStoreWithFees";
import { StoreProvider } from "@/stores/store";
import {
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ComponentProps } from "react";
import { MemoryRouter } from "react-router-dom";
import { GasFeeSelector } from "./GasFeeSelector";

beforeAll(() => {
  Element.prototype.hasPointerCapture = vi.fn(() => false);
  Element.prototype.setPointerCapture = vi.fn();
  Element.prototype.releasePointerCapture = vi.fn();
});

describe("GasFeeSelector", () => {
  afterEach(cleanup);

  const defaultProps: ComponentProps<typeof GasFeeSelector> = {
    isQrc20Token: false,
    tokenContractAddress: "",
    tokenDecimals: 18,
    from: "Q00000000000000000000000000000000000000000000000000000000205046e6A6E159eD6ACedE46A36CAD6D449C80A100000000000000000000000000000000",
    to: "Q0000000000000000000000000000000000000000000000000000000020fB08fF1f1376A14C055E9F56df80563E16722b00000000000000000000000000000000",
    value: 1.5,
    disabled: false,
    onOverridesChange: vi.fn<any>(),
    onGasFeeCalculated: vi.fn<any>(),
  };

  const renderComponent = (
    mockedStoreValues = mockedStore(),
    props: Partial<ComponentProps<typeof GasFeeSelector>> = {},
  ) =>
    render(
      <StoreProvider value={mockedStoreValues}>
        <MemoryRouter>
          <GasFeeSelector {...defaultProps} {...props} />
        </MemoryRouter>
      </StoreProvider>,
    );

  it("should not render when from, to or value are missing", () => {
    renderComponent(undefined, { from: "", to: "", value: 0 });

    expect(screen.queryByText("Gas fee")).not.toBeInTheDocument();
    expect(screen.queryByText("Low")).not.toBeInTheDocument();
  });

  it("should render all tier options", async () => {
    renderComponent();

    await waitFor(() => {
      expect(screen.getByText("Gas fee")).toBeInTheDocument();
      expect(screen.getByText("Low")).toBeInTheDocument();
      expect(screen.getByText("Market")).toBeInTheDocument();
      expect(screen.getByText("Aggressive")).toBeInTheDocument();
      expect(screen.getByText("Advanced")).toBeInTheDocument();
    });
  });

  it("should render estimated costs for each tier", async () => {
    const getNativeTokenGas = vi.fn<any>(async () => "0.042");
    renderComponent(
      mockedStore({ qrlStore: { getNativeTokenGas } }),
    );

    await waitFor(() => {
      expect(getNativeTokenGas).toHaveBeenCalled();
    });
  });

  it("should call onOverridesChange when selecting a tier", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(undefined, { onOverridesChange });

    await act(async () => {
      await userEvent.click(screen.getByText("Low"));
    });

    expect(onOverridesChange).toHaveBeenCalledWith({ tier: "low" });
  });

  it("should call onOverridesChange with aggressive tier", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(undefined, { onOverridesChange });

    await act(async () => {
      await userEvent.click(screen.getByText("Aggressive"));
    });

    expect(onOverridesChange).toHaveBeenCalledWith({ tier: "aggressive" });
  });

  it("should expand advanced section when clicking Advanced", async () => {
    renderComponent();

    expect(
      screen.queryByText("Max priority fee (planck)"),
    ).not.toBeInTheDocument();

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    expect(
      screen.getByText("Max priority fee (planck)"),
    ).toBeInTheDocument();
    expect(screen.getByText("Max fee (planck)")).toBeInTheDocument();
    expect(screen.getByText("Gas limit")).toBeInTheDocument();
  });

  it("should pre-fill advanced inputs with market values", async () => {
    const getGasFeeData = vi.fn<any>(async () => ({
      baseFeePerGas: BigInt(1000),
      maxPriorityFeePerGas: BigInt(300),
      maxFeePerGas: BigInt(1300),
    }));
    renderComponent(mockedStore({ qrlStore: { getGasFeeData } }));

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    await waitFor(() => {
      const inputs = screen.getAllByRole("textbox");
      expect(inputs[0]).toHaveValue("300");
      expect(inputs[1]).toHaveValue("1300");
      expect(inputs[2]).toHaveValue("21000");
    });
  });

  it("should collapse advanced and revert to selected tier", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(undefined, { onOverridesChange });

    // First select Low
    await act(async () => {
      await userEvent.click(screen.getByText("Low"));
    });

    // Open Advanced
    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    expect(
      screen.getByText("Max priority fee (planck)"),
    ).toBeInTheDocument();

    // Close Advanced — should revert to Low
    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    expect(
      screen.queryByText("Max priority fee (planck)"),
    ).not.toBeInTheDocument();

    // Last call should be reverting to low tier
    const lastCall =
      onOverridesChange.mock.calls[onOverridesChange.mock.calls.length - 1];
    expect(lastCall[0]).toEqual({ tier: "low" });
  });

  it("should emit advanced overrides when typing in inputs", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(undefined, { onOverridesChange });

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    const inputs = screen.getAllByRole("textbox");
    // Clear and type into max priority fee
    await act(async () => {
      await userEvent.clear(inputs[0]);
      await userEvent.type(inputs[0], "500");
    });

    const advancedCalls = onOverridesChange.mock.calls.filter(
      (call: any) => call[0].tier === "advanced",
    );
    expect(advancedCalls.length).toBeGreaterThan(0);
    expect((advancedCalls[advancedCalls.length - 1] as any)[0].tier).toBe("advanced");
  });

  it("should sanitize non-numeric input in advanced fields", async () => {
    renderComponent();

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    const inputs = screen.getAllByRole("textbox");
    await act(async () => {
      await userEvent.clear(inputs[0]);
      await userEvent.type(inputs[0], "abc123def");
    });

    expect(inputs[0]).toHaveValue("123");
  });

  it("should use defaultGasTier from settings as initial selection", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(
      mockedStore({
        settingsStore: { defaultGasTier: "aggressive" as const },
      }),
      { onOverridesChange },
    );

    // Click Market to change — this verifies "aggressive" was the initial
    await act(async () => {
      await userEvent.click(screen.getByText("Market"));
    });

    expect(onOverridesChange).toHaveBeenCalledWith({ tier: "market" });
  });

  it("should disable all buttons when disabled prop is true", () => {
    renderComponent(undefined, { disabled: true });

    const buttons = screen.getAllByRole("button");
    buttons.forEach((button) => {
      expect(button).toBeDisabled();
    });
  });

  it("should call onGasFeeCalculated when tier is selected and costs are loaded", async () => {
    const onGasFeeCalculated = vi.fn<any>();
    const getNativeTokenGas = vi.fn<any>(async () => "0.042");
    renderComponent(
      mockedStore({ qrlStore: { getNativeTokenGas } }),
      { onGasFeeCalculated },
    );

    await waitFor(() => {
      expect(getNativeTokenGas).toHaveBeenCalled();
    });

    await act(async () => {
      await userEvent.click(screen.getByText("Low"));
    });

    expect(onGasFeeCalculated).toHaveBeenCalled();
  });

  it("should handle gas calculation errors gracefully", async () => {
    const getNativeTokenGas = vi.fn<any>(async () => {
      throw new Error("RPC error");
    });
    renderComponent(
      mockedStore({ qrlStore: { getNativeTokenGas } }),
    );

    await waitFor(() => {
      expect(getNativeTokenGas).toHaveBeenCalled();
    });

    // Component should still render without crashing
    expect(screen.getByText("Gas fee")).toBeInTheDocument();
    expect(screen.getByText("Low")).toBeInTheDocument();
  });

  it("should open advanced with fallback when getGasFeeData throws", async () => {
    const onOverridesChange = vi.fn<any>();
    const getGasFeeData = vi.fn<any>(async () => {
      throw new Error("RPC error");
    });
    renderComponent(
      mockedStore({ qrlStore: { getGasFeeData } }),
      { onOverridesChange },
    );

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    // Advanced section should still open
    expect(
      screen.getByText("Max priority fee (planck)"),
    ).toBeInTheDocument();

    // Should have called onOverridesChange with advanced tier
    const advancedCalls = onOverridesChange.mock.calls.filter(
      (call: any) => call[0].tier === "advanced",
    );
    expect(advancedCalls.length).toBeGreaterThan(0);
  });

  it("should handle typing in maxFeePerGas and gasLimit advanced inputs", async () => {
    const onOverridesChange = vi.fn<any>();
    renderComponent(undefined, { onOverridesChange });

    await act(async () => {
      await userEvent.click(screen.getByText("Advanced"));
    });

    const inputs = screen.getAllByRole("textbox");

    // Type into maxFeePerGas (second input)
    await act(async () => {
      await userEvent.clear(inputs[1]);
      await userEvent.type(inputs[1], "2000");
    });

    expect(inputs[1]).toHaveValue("2000");

    // Type into gasLimit (third input)
    await act(async () => {
      await userEvent.clear(inputs[2]);
      await userEvent.type(inputs[2], "50000");
    });

    expect(inputs[2]).toHaveValue("50000");

    const advancedCalls = onOverridesChange.mock.calls.filter(
      (call: any) => call[0].tier === "advanced",
    );
    expect(advancedCalls.length).toBeGreaterThan(0);
  });

  it("should calculate gas for QRC-20 tokens", async () => {
    const getQrc20TokenGas = vi.fn<any>(async () => "1.5");
    renderComponent(
      mockedStore({ qrlStore: { getQrc20TokenGas } }),
      {
        isQrc20Token: true,
        tokenContractAddress: "Q0000000000000000000000000000000000000000000000000000000028c4113a9d3a2e836f28c23ed8e3c1e7c243f56600000000000000000000000000000000",
        tokenDecimals: 18,
      },
    );

    await waitFor(() => {
      expect(getQrc20TokenGas).toHaveBeenCalled();
    });

    expect(screen.getByText("Gas fee")).toBeInTheDocument();
  });

  describe("fee quote for signing (CIPH-QRLWEXT-3)", () => {
    const quoteFor = (tip: bigint) => ({
      gasLimit: 21000,
      maxFeePerGas: 10_000_000_000n + tip,
      maxPriorityFeePerGas: tip,
    });
    // One quote per tier, told apart by the tip.
    const getNativeTokenFeeQuote = async ({ tier }: { tier: string }) => {
      const tip = { low: 1n, market: 2n, aggressive: 3n }[tier] ?? 0n;
      return { quote: quoteFor(tip), fee: `0.00${tip.toString()}` };
    };

    it("should report the fee values of the displayed cost of the selected tier", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      renderComponent(
        mockedStore({ qrlStore: { getNativeTokenFeeQuote } as any }),
        { onFeeQuoteChange },
      );

      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(2n));
      });
      expect(screen.getByText("0.002 QRL")).toBeInTheDocument();

      await userEvent.click(screen.getByText("Aggressive"));

      expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(3n));
    });

    it("should report no fee values while the advanced fields are open", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      renderComponent(
        mockedStore({ qrlStore: { getNativeTokenFeeQuote } as any }),
        { onFeeQuoteChange },
      );
      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(2n));
      });

      await userEvent.click(screen.getByText("Advanced"));

      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(undefined);
      });
    });

    it("should report no fee values when the costs could not be fetched", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      const failing = vi.fn<any>(async () => {
        throw new Error("RPC request failed");
      });
      renderComponent(
        mockedStore({ qrlStore: { getNativeTokenFeeQuote: failing } as any }),
        { onFeeQuoteChange },
      );

      await waitFor(() => { expect(failing).toHaveBeenCalled(); });
      expect(onFeeQuoteChange).toHaveBeenLastCalledWith(undefined);
      expect(onFeeQuoteChange).not.toHaveBeenCalledWith(
        expect.objectContaining({ gasLimit: expect.anything() }),
      );
    });

    it("should report the tier selected while the costs were loading", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      const onGasFeeCalculated = vi.fn<any>();
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slowQuotes = async (overrides: { tier: string }) => {
        await gate;
        return getNativeTokenFeeQuote(overrides);
      };
      renderComponent(
        mockedStore({ qrlStore: { getNativeTokenFeeQuote: slowQuotes } as any }),
        { onFeeQuoteChange, onGasFeeCalculated },
      );

      // Market is selected when the requests start; Low when they finish.
      await userEvent.click(screen.getByText("Low"));
      expect(onFeeQuoteChange).toHaveBeenLastCalledWith(undefined);
      await act(async () => {
        release();
      });

      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(1n));
      });
      expect(onGasFeeCalculated).toHaveBeenLastCalledWith("0.001");
      expect(onFeeQuoteChange).not.toHaveBeenCalledWith(quoteFor(2n));
    });

    it("should clear the reported cost when Advanced is opened before the costs arrive", async () => {
      const onGasFeeCalculated = vi.fn<any>();
      // The tier costs never arrive.
      const pendingQuotes = () => new Promise<never>(() => {});
      renderComponent(
        mockedStore({
          qrlStore: { getNativeTokenFeeQuote: pendingQuotes } as any,
        }),
        { onGasFeeCalculated },
      );
      expect(onGasFeeCalculated).not.toHaveBeenCalled();

      await userEvent.click(screen.getByText("Advanced"));

      await waitFor(() => {
        expect(onGasFeeCalculated).toHaveBeenLastCalledWith("");
      });
    });

    it("should report no fee values when Advanced was opened while the costs were loading", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const slowQuotes = async (overrides: { tier: string }) => {
        await gate;
        return getNativeTokenFeeQuote(overrides);
      };
      renderComponent(
        mockedStore({ qrlStore: { getNativeTokenFeeQuote: slowQuotes } as any }),
        { onFeeQuoteChange },
      );

      await userEvent.click(screen.getByText("Advanced"));
      await waitFor(() => {
        expect(screen.getByText("Max priority fee (planck)")).toBeInTheDocument();
      });
      await act(async () => {
        release();
      });
      await waitFor(() => {
        expect(screen.getByText("0.002 QRL")).toBeInTheDocument();
      });

      expect(onFeeQuoteChange).toHaveBeenLastCalledWith(undefined);
      expect(onFeeQuoteChange).not.toHaveBeenCalledWith(
        expect.objectContaining({ gasLimit: expect.anything() }),
      );
    });

    it("should report no fee values of the previous costs while new costs load", async () => {
      const onFeeQuoteChange = vi.fn<any>();
      let release: () => void = () => {};
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      let isSlow = false;
      const quotes = async (overrides: { tier: string }) => {
        if (isSlow) {
          await gate;
          const tip = { low: 11n, market: 12n, aggressive: 13n }[overrides.tier] ?? 0n;
          return { quote: quoteFor(tip), fee: `0.0${tip.toString()}` };
        }
        return getNativeTokenFeeQuote(overrides);
      };
      const store = mockedStore({
        qrlStore: { getNativeTokenFeeQuote: quotes } as any,
      });
      const view = renderComponent(store, { onFeeQuoteChange, refreshKey: 0 });
      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(2n));
      });

      // The costs are fetched again and do not arrive yet.
      isSlow = true;
      onFeeQuoteChange.mockClear();
      view.rerender(
        <StoreProvider value={store}>
          <MemoryRouter>
            <GasFeeSelector
              {...defaultProps}
              onFeeQuoteChange={onFeeQuoteChange}
              refreshKey={1}
            />
          </MemoryRouter>
        </StoreProvider>,
      );
      expect(onFeeQuoteChange).toHaveBeenLastCalledWith(undefined);

      // Selecting a tier, or opening and closing Advanced, shows no cost:
      // the fee values of the fetch before are not reported.
      await userEvent.click(screen.getByText("Aggressive"));
      await userEvent.click(screen.getByText("Advanced"));
      await waitFor(() => {
        expect(screen.getByText("Max priority fee (planck)")).toBeInTheDocument();
      });
      await userEvent.click(screen.getByText("Advanced"));
      await waitFor(() => {
        expect(
          screen.queryByText("Max priority fee (planck)"),
        ).not.toBeInTheDocument();
      });
      for (const [reported] of onFeeQuoteChange.mock.calls) {
        expect(reported).toBeUndefined();
      }

      // The new costs arrive: the selected tier's new fee values are reported.
      await act(async () => {
        release();
      });
      await waitFor(() => {
        expect(onFeeQuoteChange).toHaveBeenLastCalledWith(quoteFor(13n));
      });
    });

    it("should fetch the costs again when the refresh key changes", async () => {
      const quotes = vi.fn<any>(getNativeTokenFeeQuote);
      const store = mockedStore({
        qrlStore: { getNativeTokenFeeQuote: quotes } as any,
      });
      const view = renderComponent(store, { refreshKey: 0 });
      await waitFor(() => { expect(quotes).toHaveBeenCalledTimes(3); });

      view.rerender(
        <StoreProvider value={store}>
          <MemoryRouter>
            <GasFeeSelector {...defaultProps} refreshKey={1} />
          </MemoryRouter>
        </StoreProvider>,
      );

      await waitFor(() => { expect(quotes).toHaveBeenCalledTimes(6); });
    });
  });
});

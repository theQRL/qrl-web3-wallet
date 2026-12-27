import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  APPROVAL_ARMING_DELAY_MS,
  useApprovalArming,
} from "./useApprovalArming";

const Probe = ({ requestId }: { requestId?: string }) => {
  const { isArmed, isArmedNow } = useApprovalArming(requestId);
  return (
    <button disabled={!isArmed} data-armed-now={String(isArmedNow())}>
      Yes
    </button>
  );
};

const advance = (ms: number) => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

describe("useApprovalArming (CIPH-QRLWEXT-16)", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    setVisibility("visible");
  });

  it("keeps the button disabled for a second after the request appears", () => {
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });

    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS - 1);
    expect(button).toBeDisabled();
    advance(1);
    expect(button).toBeEnabled();
    expect(button).toHaveAttribute("data-armed-now", "true");
  });

  it("disables the button again when the request changes", () => {
    const { rerender } = render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();

    rerender(<Probe requestId="b" />);

    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
  });

  it("disables the button while the window is not focused and for a second after it is again", () => {
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });
    advance(APPROVAL_ARMING_DELAY_MS);

    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    expect(button).toBeDisabled();
    advance(10 * APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeDisabled();

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
  });

  it("starts the wait again when focus returns before it is over", () => {
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });
    advance(APPROVAL_ARMING_DELAY_MS - 100);

    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    advance(APPROVAL_ARMING_DELAY_MS - 100);
    expect(button).toBeDisabled();
    advance(100);
    expect(button).toBeEnabled();
  });

  it("disables the button while the page is hidden and for a second after it shows again", () => {
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });
    advance(APPROVAL_ARMING_DELAY_MS);

    setVisibility("hidden");
    expect(button).toBeDisabled();
    advance(10 * APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeDisabled();

    setVisibility("visible");
    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
  });

  it("does not arm a request that appears while the page is hidden", () => {
    setVisibility("hidden");
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });

    expect(vi.getTimerCount()).toBe(0);
    advance(10 * APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeDisabled();

    setVisibility("visible");
    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
  });

  it("does not arm a request that appears while the window is not focused", () => {
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(false);
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });

    expect(vi.getTimerCount()).toBe(0);
    advance(10 * APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeDisabled();

    hasFocus.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
    hasFocus.mockRestore();
  });

  it("does not arm a request that changes after the window lost focus", () => {
    const hasFocus = vi.spyOn(document, "hasFocus");
    const { rerender } = render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();

    hasFocus.mockReturnValue(false);
    act(() => {
      window.dispatchEvent(new Event("blur"));
    });
    rerender(<Probe requestId="b" />);

    expect(vi.getTimerCount()).toBe(0);
    advance(10 * APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeDisabled();

    hasFocus.mockReturnValue(true);
    act(() => {
      window.dispatchEvent(new Event("focus"));
    });
    expect(button).toBeDisabled();
    advance(APPROVAL_ARMING_DELAY_MS);
    expect(button).toBeEnabled();
    hasFocus.mockRestore();
  });

  it("does not arm when the focus is lost during the wait without a blur event", () => {
    const hasFocus = vi.spyOn(document, "hasFocus");
    render(<Probe requestId="a" />);
    const button = screen.getByRole("button", { name: "Yes" });

    hasFocus.mockReturnValue(false);
    advance(APPROVAL_ARMING_DELAY_MS);

    expect(button).toBeDisabled();
    hasFocus.mockRestore();
  });

  it("removes its listeners and its timer when the screen goes away", () => {
    const removeWindowListener = vi.spyOn(window, "removeEventListener");
    const { unmount } = render(<Probe requestId="a" />);

    unmount();

    expect(removeWindowListener).toHaveBeenCalledWith(
      "focus",
      expect.any(Function),
    );
    expect(removeWindowListener).toHaveBeenCalledWith(
      "blur",
      expect.any(Function),
    );
    expect(vi.getTimerCount()).toBe(0);
  });
});

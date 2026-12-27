import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ApprovalErrorBoundary, {
  ApprovalErrorFallback,
} from "./ApprovalErrorBoundary";

const Broken = (): never => {
  throw new Error("Cannot convert [object Object] to a BigInt");
};

describe("ApprovalErrorBoundary (CIPH-QRLWEXT-15)", () => {
  beforeEach(() => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("shows the approval screen when it renders", () => {
    render(
      <ApprovalErrorBoundary fallback={<div>Fallback</div>}>
        <div>Approval screen</div>
      </ApprovalErrorBoundary>,
    );

    expect(screen.getByText("Approval screen")).toBeInTheDocument();
    expect(screen.queryByText("Fallback")).not.toBeInTheDocument();
  });

  it("shows the origin and a way to reject when the approval screen throws", async () => {
    const onReject = vi.fn();
    render(
      <ApprovalErrorBoundary
        fallback={
          <ApprovalErrorFallback
            origin="https://dapp.example"
            isRejecting={false}
            onReject={onReject}
          />
        }
      >
        <Broken />
      </ApprovalErrorBoundary>,
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(
      screen.getByText("This request cannot be displayed"),
    ).toBeInTheDocument();
    expect(screen.getByText("https://dapp.example")).toBeInTheDocument();
    // There is nothing to confirm with.
    expect(screen.queryByRole("button", { name: "Yes" })).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("button", { name: "Reject request" }),
    );
    expect(onReject).toHaveBeenCalledTimes(1);
  });

  it("says so when the origin is not known", () => {
    render(
      <ApprovalErrorFallback origin="" isRejecting={false} onReject={vi.fn()} />,
    );

    expect(screen.getByText("Unknown origin")).toBeInTheDocument();
  });

  it("disables the reject button while the rejection is under way", () => {
    render(
      <ApprovalErrorFallback
        origin="https://dapp.example"
        isRejecting={true}
        onReject={vi.fn()}
      />,
    );

    expect(screen.getByRole("button", { name: "Reject request" })).toBeDisabled();
  });
});

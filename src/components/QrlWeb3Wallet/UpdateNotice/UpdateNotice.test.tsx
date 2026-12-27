import { RELEASES_PAGE_URL, checkForUpdate } from "@/utilities/versionCheck";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import UpdateNotice from "./UpdateNotice";

vi.mock("@/utilities/versionCheck", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/utilities/versionCheck")>()),
  checkForUpdate: vi.fn(),
}));

const mockedCheck = vi.mocked(checkForUpdate);

describe("UpdateNotice", () => {
  afterEach(cleanup);

  it("shows both versions and a link to the official releases page", async () => {
    mockedCheck.mockResolvedValue({
      currentVersion: "1.1.1",
      latestVersion: "1.2.0",
      updateAvailable: true,
    });

    render(<UpdateNotice />);

    const notice = await screen.findByTestId("update-notice");
    expect(notice).toHaveTextContent("A newer version is available");
    expect(notice).toHaveTextContent("Version 1.2.0 has been released");
    expect(notice).toHaveTextContent("this wallet is version 1.1.1");

    const link = screen.getByRole("link", {
      name: "Open the official releases page",
    });
    expect(link).toHaveAttribute("href", RELEASES_PAGE_URL);
    expect(link).toHaveAttribute("target", "_blank");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it.each([
    [
      "the wallet is current",
      {
        currentVersion: "1.2.0",
        latestVersion: "1.2.0",
        updateAvailable: false,
      },
    ],
    [
      "the latest version is unknown",
      { currentVersion: "1.1.1", latestVersion: null, updateAvailable: false },
    ],
  ])("renders nothing when %s", async (_name, status) => {
    mockedCheck.mockResolvedValue(status);

    const { container } = render(<UpdateNotice />);

    await waitFor(() => {
      expect(mockedCheck).toHaveBeenCalled();
    });
    expect(container).toBeEmptyDOMElement();
  });

  it("renders nothing before the check answers", () => {
    mockedCheck.mockReturnValue(new Promise(() => undefined));

    const { container } = render(<UpdateNotice />);
    expect(container).toBeEmptyDOMElement();
  });
});

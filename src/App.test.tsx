import App from "@/App";
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";

// The update notice asks the releases API: no test reaches the network.
vi.mock("@/utilities/versionCheck", () => ({
  RELEASES_PAGE_URL: "https://releases.example/",
  checkForUpdate: vi.fn(async () => ({
    currentVersion: "1.0.0",
    latestVersion: null,
    updateAvailable: false,
  })),
}));

describe("App", () => {
  it("should render the application", () => {
    render(<App />);

    expect(document.body).toBeInTheDocument();
  });
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { version } from "../../../package.json";
import { AboutText } from "./About";
import { HOLIDAY_LINES } from "./holidaySources";
import { clearToasts, Toasts } from "../../design/ui/Toast";

const opener = vi.hoisted(() => ({ openUrl: vi.fn<(url: string) => Promise<void>>() }));

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opener.openUrl }));

beforeEach(() => {
  opener.openUrl.mockReset();
});

afterEach(() => {
  cleanup();
  clearToasts();
});

const press = async (): Promise<void> => {
  await act(async () => {
    fireEvent.click(screen.getByRole("link", { name: "Privacy policy" }));
    await Promise.resolve();
  });
};

describe("AboutText", () => {
  it("shows the mark above the app name, then the privacy policy and a line for each holiday source", () => {
    const { container } = render(<AboutText />);
    const mark = container.querySelector("img.about-mark");
    if (mark === null) throw new Error("About renders no img.about-mark");
    expect(mark.getAttribute("src")).toBe("/logo-mark.svg");
    expect(mark.getAttribute("alt")).toBe("");
    expect(mark.getAttribute("width")).toBe("48");
    expect(mark.getAttribute("height")).toBe("48");
    expect([...container.querySelectorAll("p, [role=link]")].map((p) => p.textContent)).toEqual([`WebBoard ${version}`, "Privacy policy", ...Object.values(HOLIDAY_LINES)]);
    const name = container.querySelector("p");
    if (name === null) throw new Error("About renders no app name line");
    expect(mark.compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("opens the privacy policy in the system browser", async () => {
    opener.openUrl.mockResolvedValue();
    render(
      <>
        <AboutText />
        <Toasts />
      </>,
    );
    await press();
    expect(opener.openUrl.mock.calls).toEqual([["https://rokass.org/en/webboard/privacy/"]]);
    expect(document.querySelectorAll(".toast").length).toBe(0);
  });

  it("says when the privacy policy could not be opened", async () => {
    opener.openUrl.mockRejectedValue("no browser");
    render(
      <>
        <AboutText />
        <Toasts />
      </>,
    );
    await press();
    expect([...document.querySelectorAll(".toast")].map((t) => t.textContent)).toEqual([expect.stringContaining("https://rokass.org/en/webboard/privacy/ could not be opened: no browser")]);
  });
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { paintNative } from "../../design/theme/apply";
import { useNativeBackground, useNativeScheme } from "../../design/theme/ThemeContext";
import { ThemeBody } from "../../design/ui/ThemePanel";
import { stampPlatform } from "../../platform";
import { ANDROID_PHONE, setPlatform } from "../../test/platform";
import { resetTauri, tauri } from "../../test/tauriMock";
import { themed } from "../../test/theme";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

function Native(): null {
  useNativeBackground("android");
  useNativeScheme();
  return null;
}

const settled = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const schemes = (): unknown[] => tauri.calls.filter((c) => c.cmd === "appearance_set").map((c) => c.args);

beforeEach(() => {
  setPlatform(ANDROID_PHONE);
  stampPlatform(document.documentElement, ANDROID_PHONE);
  resetTauri({});
  vi.mocked(paintNative).mockClear();
});

afterEach(() => {
  cleanup();
  delete document.documentElement.dataset.os;
  delete document.documentElement.dataset.idiom;
});

describe("the theme on Android", () => {
  it("describes Follow the system with Android's own light and dark mode", () => {
    render(themed(<ThemeBody hover={false} />));
    expect(screen.getByRole("switch", { name: "Follow the system" }).getAttribute("aria-describedby")).toBe(screen.getByText("Switch with Android's light and dark mode").id);
  });

  it("sends the scheme of the shown theme, and never paints the window", async () => {
    render(
      themed(
        <>
          <Native />
          <ThemeBody hover={false} />
        </>,
      ),
    );
    await settled();
    fireEvent.click(screen.getByRole("button", { name: /^Paper/ }));
    await settled();
    expect([schemes(), vi.mocked(paintNative).mock.calls]).toEqual([[{ scheme: "dark" }, { scheme: "light" }], []]);
  });
});

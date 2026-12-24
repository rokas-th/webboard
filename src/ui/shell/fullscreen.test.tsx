import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, IPHONE, LINUX, MAC, WINDOWS, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resizeListenerCount, resizeWindow, windowState } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  clearToasts();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const DEVICES: Readonly<Record<Platform["os"], Partial<Registry>>> = {
  macos: {},
  linux: { device: { deviceId: "pc", name: "PC", platform: "linux" } },
  windows: { device: { deviceId: "pc", name: "PC", platform: "windows" } },
  ios: { device: { deviceId: "ipad", name: "iPad", platform: "ios" } },
  android: { device: { deviceId: "tablet", name: "Android tablet", platform: "android" } },
};

const shown = async (platform: Platform, size: readonly [number, number], state: Partial<typeof windowState>): Promise<void> => {
  setPlatform(platform);
  setScreen(size[0], size[1]);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  Object.assign(windowState, state);
  render(withSync(shellFor(t, DEVICES[platform.os]).ui));
  await settle();
};

const bar = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>("header.toolbar");
  if (found === null) throw new Error("no toolbar");
  return found;
};

describe("the toolbar in macOS full screen", () => {
  it("gives the Mac toolbar toolbar-fullscreen while the window is in full screen, and takes it away after a resize out of it", async () => {
    await shown(MAC, [1440, 900], { fullscreen: true });
    expect([...bar().classList]).toEqual(["toolbar", "toolbar-mac", "toolbar-fullscreen"]);
    expect([windowState.fullscreenReads, resizeListenerCount()]).toEqual([2, 1]);
    windowState.fullscreen = false;
    act(() => resizeWindow());
    await settle();
    expect([...bar().classList]).toEqual(["toolbar", "toolbar-mac"]);
    expect(windowState.fullscreenReads).toBe(3);
  });

  it("keeps the Mac inset while the window is not in full screen", async () => {
    await shown(MAC, [1440, 900], { fullscreen: false });
    expect([...bar().classList]).toEqual(["toolbar", "toolbar-mac"]);
    expect(windowState.fullscreenReads).toBe(2);
  });

  it("shows one toast for a run of failed reads, however many resizes it spans", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    await shown(MAC, [1440, 900], { fullscreen: true, fullscreenFailure: new Error("window not found") });
    act(() => resizeWindow());
    act(() => resizeWindow());
    act(() => resizeWindow());
    await settle();
    expect(windowState.fullscreenReads).toBe(5);
    expect(screen.getAllByText("Could not read the window's full-screen state: window not found")).toHaveLength(1);
    expect(logged).toHaveBeenCalledTimes(4);
    logged.mockRestore();
  });

  it("says that full screen is no longer followed when the resize listener fails", async () => {
    await shown(MAC, [1440, 900], { fullscreen: true, resizeListenFailure: new Error("event.listen not allowed") });
    expect(screen.getByText("WebBoard cannot follow full screen until it restarts: event.listen not allowed").className).toBe("toast bad");
    expect(screen.queryByText(/Could not read the window's full-screen state/)).toBeNull();
    expect([...bar().classList]).toEqual(["toolbar", "toolbar-mac", "toolbar-fullscreen"]);
  });

  it.each([
    ["Linux", LINUX, [1440, 900]],
    ["Windows", WINDOWS, [1440, 900]],
    ["the iPad", IPAD, [1194, 834]],
    ["the iPhone", IPHONE, [390, 844]],
    ["an Android tablet", ANDROID_TABLET, [1280, 800]],
    ["an Android phone", ANDROID_PHONE, [412, 915]],
  ] as const)("never reads the full-screen state on %s", async (_name, platform, size) => {
    await shown(platform, size, { fullscreen: true });
    expect([windowState.fullscreenReads, resizeListenerCount()]).toEqual([0, 0]);
    expect(document.querySelector(".toolbar-fullscreen")).toBeNull();
  });

  it("shows the exact error when the read fails, and keeps the inset", async () => {
    await shown(MAC, [1440, 900], { fullscreen: true, fullscreenFailure: new Error("window not found") });
    expect(screen.getByText("Could not read the window's full-screen state: window not found").className).toBe("toast bad");
    expect([...bar().classList]).toEqual(["toolbar", "toolbar-mac"]);
  });
});

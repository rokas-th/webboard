import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { ANDROID_TABLET, IPAD, LINUX, MAC, WINDOWS, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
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

const start = async (platform: Platform, size: readonly [number, number]): Promise<Element> => {
  setPlatform(platform);
  setScreen(size[0], size[1]);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  render(withSync(shellFor(t, DEVICES[platform.os]).ui));
  await settle();
  const found = document.querySelector(".toolbar-start");
  if (found === null) throw new Error("no .toolbar-start");
  return found;
};

describe("the brand in the toolbar", () => {
  it.each([
    ["the Mac", MAC, [1440, 900], ["brand", "sync"]],
    ["Linux", LINUX, [1440, 900], ["brand", "sync"]],
    ["Windows", WINDOWS, [1440, 900], ["brand", "sync"]],
    ["the iPad", IPAD, [1194, 834], ["brand", "Plan list", "sync"]],
    ["an Android tablet", ANDROID_TABLET, [1280, 800], ["brand", "Plan list"]],
    ["the sheet form", MAC, [820, 760], ["brand", "Plans", "sync"]],
  ] as const)("leads the start group on %s with the mark and the two-tone wordmark", async (_name, platform, size, order) => {
    const group = await start(platform, size);
    const kids = Array.from(group.children).map((el) =>
      el.classList.contains("brand") ? "brand" : el.classList.contains("sync-chip") ? "sync" : (el.getAttribute("aria-label") ?? el.textContent),
    );
    expect(kids).toEqual(order);
    const brand = group.firstElementChild;
    if (brand === null) throw new Error("no brand");
    const mark = brand.querySelector("img.brand-mark");
    expect([mark?.getAttribute("src"), mark?.getAttribute("alt"), mark?.getAttribute("width"), mark?.getAttribute("height"), mark?.getAttribute("draggable")]).toEqual([
      "/logo-mark.svg",
      "",
      "22",
      "22",
      "false",
    ]);
    const word = brand.querySelector(".wordmark");
    expect([word?.textContent, word?.querySelector("b")?.textContent]).toEqual(["WebBoard", "Board"]);
    expect(brand.querySelector("button, a, [tabindex]")).toBeNull();
  });
});

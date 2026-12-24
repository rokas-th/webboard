import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stampGlass } from "../platform";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, IPHONE, LINUX, MAC, MAC_GLASS, WINDOWS, setPlatform } from "../test/platform";
import { resetTauri, tauri, windowState } from "../test/tauriMock";
import { setNativeScheme, usesNativeScheme } from "./appearance";
import { AppError } from "./ipc";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

beforeEach(() => {
  setPlatform(IPHONE);
  resetTauri({});
});

afterEach(() => setPlatform(MAC));

describe("setNativeScheme", () => {
  it.each(["light", "dark", "system"] as const)("sends %s to appearance_set and resolves once it answers", async (scheme) => {
    await expect(setNativeScheme(scheme)).resolves.toBeUndefined();
    expect(tauri.calls).toEqual([{ cmd: "appearance_set", args: { scheme }, options: undefined }]);
  });

  it("works on the iPad too", async () => {
    setPlatform(IPAD);
    await setNativeScheme("dark");
    expect(tauri.calls.map((c) => c.cmd)).toEqual(["appearance_set"]);
  });

  it.each([ANDROID_PHONE, ANDROID_TABLET])("sends appearance_set on Android $idiom and never the window theme", async (p) => {
    setPlatform(p);
    await setNativeScheme("light");
    expect(tauri.calls).toEqual([{ cmd: "appearance_set", args: { scheme: "light" }, options: undefined }]);
    expect(windowState.themes).toEqual([]);
  });

  it("takes only light, dark or system at the call site", async () => {
    resetTauri({ appearance_set: () => null });
    // @ts-expect-error auto is not a NativeScheme
    await setNativeScheme("auto");
  });

  it("propagates a rejected call with its code and message", async () => {
    const message = "The dark appearance cannot be set on the window: its view is in no window.";
    resetTauri({
      appearance_set: () => {
        throw { code: "appearance.no_window", message };
      },
    });
    const e = await setNativeScheme("dark").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "appearance.no_window", message });
  });

  it.each([undefined, "ok", true, {}])("refuses the answer %o, which is not the command's null", async (out) => {
    resetTauri({ appearance_set: () => out });
    await expect(setNativeScheme("dark")).rejects.toMatchObject({ code: "ipc.shape", message: `appearance_set answered ${JSON.stringify(out)} instead of null` });
  });

  it.each([MAC, { ...MAC, glass: "none" } as const, LINUX])("refuses on $os without glass, calling neither Rust nor the window", async (p) => {
    setPlatform(p);
    await expect(setNativeScheme("light")).rejects.toMatchObject({
      code: "appearance.platform",
      message: `The native appearance was set to light on ${p.os}, where only iOS, Android, Windows and a Mac window with glass have one`,
    });
    expect(tauri.calls).toEqual([]);
    expect(windowState.themes).toEqual([]);
  });
});

describe.each([
  ["a Mac with glass", MAC_GLASS],
  ["Windows", WINDOWS],
] as const)("setNativeScheme on %s", (_, platform) => {
  beforeEach(() => setPlatform(platform));

  it.each([
    ["light", "light"],
    ["dark", "dark"],
    ["system", null],
  ] as const)("sets the window theme for %s to %s and sends no command", async (scheme, theme) => {
    await expect(setNativeScheme(scheme)).resolves.toBeUndefined();
    expect(windowState.themes).toEqual([theme]);
    expect(tauri.calls).toEqual([]);
  });

  it("turns a refusal into an AppError that keeps the cause", async () => {
    windowState.themeFailure = "core:window:allow-set-theme not allowed";
    const e = await setNativeScheme("dark").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({
      code: "appearance.window",
      message: "The window appearance could not be set to dark: core:window:allow-set-theme not allowed",
      cause: "core:window:allow-set-theme not allowed",
    });
  });
});

describe("usesNativeScheme", () => {
  it.each([
    [IPHONE, true],
    [IPAD, true],
    [MAC_GLASS, true],
    [{ os: "macos", idiom: null, updates: "store", glass: "vibrancy", sync: "offered" } as const, true],
    [MAC, false],
    [{ ...MAC, glass: "none" } as const, false],
    [LINUX, false],
    [WINDOWS, true],
    [ANDROID_PHONE, true],
    [ANDROID_TABLET, true],
  ] as const)("on %o is %s", (p, want) => {
    setPlatform(p);
    expect(usesNativeScheme()).toBe(want);
  });

  it("is false on a Mac whose promised glass the shell confirmed did not attach", () => {
    setPlatform(MAC_GLASS);
    stampGlass(document.documentElement, "none");
    expect(usesNativeScheme()).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, IPHONE, LINUX, MAC, setPlatform, WINDOWS } from "../../test/platform";
import { systemBars } from "./systemBars";

const safe = (top: string, right: string, bottom: string, left: string): void =>
  Object.entries({ top, right, bottom, left }).forEach(([side, value]) => document.documentElement.style.setProperty(`--safe-${side}`, value));

const BASE = import.meta.glob<string>("/src/styles/base.css", { query: "?raw", import: "default", eager: true })["/src/styles/base.css"];

describe("systemBars", () => {
  it("reads the four safe area insets on Android, whole or not", () => {
    safe("24px", "0px", "47.6px", "12px");
    [ANDROID_PHONE, ANDROID_TABLET].forEach((p) => {
      setPlatform(p);
      expect(systemBars()).toEqual({ top: 24, right: 0, bottom: 47.6, left: 12 });
    });
  });

  it("is nothing anywhere else, where the menus keep to the window as they always did", () => {
    safe("24px", "24px", "24px", "24px");
    [MAC, LINUX, WINDOWS, IPHONE, IPAD].forEach((p) => {
      setPlatform(p);
      expect(systemBars()).toEqual({ top: 0, right: 0, bottom: 0, left: 0 });
    });
  });

  it("throws, naming the side, when the stylesheet gives no px length", () => {
    setPlatform(ANDROID_PHONE);
    safe("24px", "0px", "", "0px");
    expect(() => systemBars()).toThrow("system bars: the stylesheet's --safe-bottom is \"\", not a px length");
  });

  it("has its four variables from the web view's own insets", () => {
    expect(["top", "right", "bottom", "left"].filter((side) => !BASE.includes(`--safe-${side}: env(safe-area-inset-${side});`))).toEqual([]);
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Color } from "@tauri-apps/api/window";
import { stampGlass } from "../design/host";
import { LINUX, LINUX_BLUR, MAC, MAC_GLASS, WINDOWS, setPlatform } from "../test/platform";
import { applyLook, applyTokens, CLEAR, MATERIAL, paintNative, themeNative, zoomNative } from "./apply";
import { BLUR_ALPHA, derive, glassTokens, type Seeds } from "./derive";
import { PRESETS, tokensOf } from "./presets";

const windowSet = vi.fn<(c: Color) => Promise<void>>();
const webviewSet = vi.fn<(c: Color) => Promise<void>>();
const webviewZoom = vi.fn<(f: number) => Promise<void>>();
const windowTheme = vi.fn<(t: "light" | "dark" | null) => Promise<void>>();

vi.unmock("./apply");
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => ({ setBackgroundColor: windowSet, setTheme: windowTheme }) }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ setBackgroundColor: webviewSet, setZoom: webviewZoom }) }));

const preset = (id: string) => {
  const t = PRESETS.find((p) => p.id === id);
  if (t === undefined) throw new Error(`no preset ${id}`);
  return t;
};

describe("applyTokens", () => {
  it("writes every token, channel token and the scheme for Cyberdeck", () => {
    const el = document.createElement("div");
    applyTokens(el, tokensOf(preset("cyberdeck")), "liquid");
    expect(el.style.getPropertyValue("--amber")).toBe("#FFB000");
    expect(el.style.getPropertyValue("--amber-rgb")).toBe("255, 176, 0");
    expect(el.style.getPropertyValue("--void")).toBe("#0A0A14");
    expect(el.style.getPropertyValue("--on-accent-rgb")).toBe("0, 0, 0");
    expect(el.style.getPropertyValue("--scrim")).toBe("rgba(4, 4, 10, 0.72)");
    expect(el.style.getPropertyValue("--hover")).toBe("rgba(36, 224, 255, 0.06)");
    expect(el.style.getPropertyValue("--s-orchid")).toBe("#E68BF0");
    expect([el.style.getPropertyValue("--phosphor-bg"), el.style.getPropertyValue("--amber-lift")]).toEqual(["#0C0A04", "#FFC94D"]);
    expect(el.style.getPropertyValue("--scheme")).toBe("");
    expect(el.style.getPropertyValue("--glass-canvas")).toBe("rgba(10, 10, 20, 0.78)");
    expect(el.style.getPropertyValue("--glass-sidebar")).toBe("rgba(16, 16, 30, 0.48)");
    expect(el.style.getPropertyValue("--glass-canvas-rgb")).toBe("");
    expect(el.dataset.scheme).toBe("dark");
    expect(el.style.colorScheme).toBe("dark");
  });

  it("marks Paper as light", () => {
    const el = document.createElement("div");
    applyTokens(el, tokensOf(preset("paper")), "none");
    expect(el.dataset.scheme).toBe("light");
    expect(el.style.colorScheme).toBe("light");
    expect(el.style.getPropertyValue("--void")).toBe("#FFFFFF");
  });

  it("maps the Mac materials to the matched kind and the Linux blur to any", () => {
    expect(MATERIAL).toEqual({ liquid: "matched", vibrancy: "matched", blur: "any" });
  });

  it.each([
    ["liquid", "rgba(10, 10, 20, 0.78)", "rgba(16, 16, 30, 0.48)"],
    ["vibrancy", "rgba(10, 10, 20, 0.78)", "rgba(16, 16, 30, 0.48)"],
    ["blur", "rgba(10, 10, 20, 0.78)", "rgba(16, 16, 30, 0.78)"],
  ] as const)("writes the glass tints for the %s glass that attached", (glass, canvas, sidebar) => {
    const el = document.createElement("div");
    applyTokens(el, tokensOf(preset("cyberdeck")), glass);
    expect(el.style.getPropertyValue("--glass-canvas")).toBe(canvas);
    expect(el.style.getPropertyValue("--glass-sidebar")).toBe(sidebar);
  });

  it("writes the light blur's denser sidebar for a light preset", () => {
    const el = document.createElement("div");
    const t = tokensOf(preset("paper"));
    applyTokens(el, t, "blur");
    expect(el.style.getPropertyValue("--glass-canvas")).toBe("rgba(255, 255, 255, 0.82)");
    expect(el.style.getPropertyValue("--glass-sidebar")).toBe(glassTokens(t, BLUR_ALPHA.light)["glass-sidebar"]);
    expect(glassTokens(t, BLUR_ALPHA.light)["glass-sidebar"]).toMatch(/, 0\.65\)$/);
  });

  it.each([
    ["liquid", 0.78],
    ["vibrancy", 0.78],
    ["blur", 0.9],
  ] as const)("writes a denser sidebar on the %s glass for a custom theme whose secondary text needs it", (glass, sidebar) => {
    const muted: Seeds = { ground: "#0D0707", text: "#9D7B7B", accent: "#24E0FF", highlight: "#FFB000", danger: "#FF3B6B" };
    const t = derive(muted);
    const el = document.createElement("div");
    applyTokens(el, t, glass);
    expect(el.style.getPropertyValue("--glass-canvas")).toBe(glassTokens(t, { canvas: 0.78, sidebar })["glass-canvas"]);
    expect(el.style.getPropertyValue("--glass-sidebar")).toBe(glassTokens(t, { canvas: 0.78, sidebar })["glass-sidebar"]);
  });

  it("writes no glass tints when no glass attached", () => {
    const el = document.createElement("div");
    applyTokens(el, tokensOf(preset("cyberdeck")), "none");
    expect(el.style.getPropertyValue("--glass-canvas")).toBe("");
    expect(el.style.getPropertyValue("--glass-sidebar")).toBe("");
    expect(el.style.getPropertyValue("--void")).toBe("#0A0A14");
  });
});

describe("paintNative", () => {
  beforeEach(() => {
    windowSet.mockReset();
    webviewSet.mockReset();
  });

  it("sets the window and webview background to the ground", async () => {
    windowSet.mockResolvedValue(undefined);
    webviewSet.mockResolvedValue(undefined);
    await paintNative("#FFFFFF");
    expect(windowSet).toHaveBeenCalledWith("#FFFFFF");
    expect(webviewSet).toHaveBeenCalledWith("#FFFFFF");
  });

  it("rejects when one setter rejects", async () => {
    windowSet.mockResolvedValue(undefined);
    webviewSet.mockRejectedValue(new Error("not allowed"));
    await expect(paintNative("#0A0A14")).rejects.toThrow("not allowed");
  });

  describe("with glass behind the window", () => {
    afterEach(() => setPlatform(MAC));

    it("paints the window and webview clear instead of the ground", async () => {
      setPlatform(MAC_GLASS);
      windowSet.mockResolvedValue(undefined);
      webviewSet.mockResolvedValue(undefined);
      await paintNative("#0A0A14");
      expect(CLEAR).toEqual([0, 0, 0, 0]);
      expect(windowSet.mock.calls).toEqual([[CLEAR]]);
      expect(webviewSet.mock.calls).toEqual([[CLEAR]]);
    });

    it("paints the window and webview clear for the Linux blur", async () => {
      setPlatform(LINUX_BLUR);
      windowSet.mockResolvedValue(undefined);
      webviewSet.mockResolvedValue(undefined);
      await paintNative("#0A0A14");
      expect(windowSet.mock.calls).toEqual([[CLEAR]]);
      expect(webviewSet.mock.calls).toEqual([[CLEAR]]);
    });

    it("paints the ground when a Wayland session promised the blur but the shell confirmed none", async () => {
      setPlatform(LINUX_BLUR);
      stampGlass(document.documentElement, "none");
      windowSet.mockResolvedValue(undefined);
      webviewSet.mockResolvedValue(undefined);
      await paintNative("#0A0A14");
      expect(windowSet.mock.calls).toEqual([["#0A0A14"]]);
      expect(webviewSet.mock.calls).toEqual([["#0A0A14"]]);
    });

    it("paints the ground when the shell attached none, on linux and on windows", async () => {
      windowSet.mockResolvedValue(undefined);
      webviewSet.mockResolvedValue(undefined);
      setPlatform({ ...MAC, glass: "none" });
      await paintNative("#0A0A14");
      setPlatform(LINUX);
      await paintNative("#FFFFFF");
      setPlatform(WINDOWS);
      await paintNative("#0A0A14");
      expect(windowSet.mock.calls).toEqual([["#0A0A14"], ["#FFFFFF"], ["#0A0A14"]]);
      expect(webviewSet.mock.calls).toEqual([["#0A0A14"], ["#FFFFFF"], ["#0A0A14"]]);
    });

    it("paints the ground when the global promised glass but the shell confirmed none", async () => {
      setPlatform(MAC_GLASS);
      stampGlass(document.documentElement, "none");
      windowSet.mockResolvedValue(undefined);
      webviewSet.mockResolvedValue(undefined);
      await paintNative("#0A0A14");
      expect(windowSet.mock.calls).toEqual([["#0A0A14"]]);
      expect(webviewSet.mock.calls).toEqual([["#0A0A14"]]);
    });

    it("still rejects when a setter rejects", async () => {
      setPlatform(MAC_GLASS);
      windowSet.mockRejectedValue(new Error("not allowed"));
      webviewSet.mockResolvedValue(undefined);
      await expect(paintNative("#0A0A14")).rejects.toThrow("not allowed");
    });
  });
});

describe("themeNative", () => {
  beforeEach(() => {
    windowTheme.mockReset();
  });

  it.each(["light", "dark", null] as const)("sets the window theme to %s", async (scheme) => {
    windowTheme.mockResolvedValue(undefined);
    await themeNative(scheme);
    expect(windowTheme.mock.calls).toEqual([[scheme]]);
  });

  it("rejects when the window refuses", async () => {
    windowTheme.mockRejectedValue("core:window:allow-set-theme not allowed");
    await expect(themeNative("dark")).rejects.toBe("core:window:allow-set-theme not allowed");
  });
});

describe("applyLook", () => {
  it("stamps density, text size and glow on the root", () => {
    const el = document.createElement("html");
    applyLook(el, { density: "compact", text: "small", glow: "reduced" });
    expect([el.dataset.density, el.dataset.textSize, el.dataset.glow]).toEqual(["compact", "small", "reduced"]);
    applyLook(el, { density: "comfortable", text: "default", glow: "full" });
    expect([el.getAttribute("data-density"), el.getAttribute("data-text-size"), el.getAttribute("data-glow")]).toEqual(["comfortable", "default", "full"]);
  });
});

describe("zoomNative", () => {
  beforeEach(() => {
    webviewZoom.mockReset();
  });

  it("sets the webview zoom to the factor", async () => {
    webviewZoom.mockResolvedValue(undefined);
    await zoomNative(1.15);
    expect(webviewZoom.mock.calls).toEqual([[1.15]]);
  });

  it("rejects when the webview refuses", async () => {
    webviewZoom.mockRejectedValue(new Error("not allowed"));
    await expect(zoomNative(0.92)).rejects.toThrow("not allowed");
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import main from "../main.tsx?raw";
import type { Boot } from "../text/lang";
import { LANGUAGE_KEY } from "../text/lang";
import { commandsSince, resetTauri, tauri } from "../test/tauriMock";
import { startLanguage, tellLanguage } from "./language";

const toasted = vi.hoisted((): [string, string | undefined][] => []);

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

vi.mock("../design/ui/Toast", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../design/ui/Toast")>()),
  toast: (text: string, tone?: string) => {
    toasted.push([text, tone]);
  },
}));

beforeEach(() => {
  toasted.length = 0;
});

afterEach(() => {
  window.localStorage.clear();
  document.documentElement.removeAttribute("lang");
});

const BOOT: Boot = { choice: "system", lang: "en", unreadable: false, failure: null };

const start = (boot: Partial<Boot>, storage: () => Storage = () => window.localStorage): HTMLElement => {
  const root = document.createElement("div");
  startLanguage({ ...BOOT, ...boot }, storage, document.documentElement, root);
  return root;
};

describe("startLanguage", () => {
  it("names the language of the page", () => {
    expect([start({ choice: "de", lang: "de" }).textContent, document.documentElement.lang]).toEqual(["", "de"]);
    start({});
    expect([document.documentElement.lang, toasted]).toEqual(["en", []]);
  });

  it("removes a choice it cannot read, says so, and keeps every other setting", () => {
    window.localStorage.setItem(LANGUAGE_KEY, "{");
    window.localStorage.setItem("webboard.place", "kept");
    start({ unreadable: true });
    expect([window.localStorage.getItem(LANGUAGE_KEY), window.localStorage.getItem("webboard.place")]).toEqual([null, "kept"]);
    expect(toasted).toEqual([["The saved language could not be read; WebBoard follows the system.", "bad"]]);
  });

  it("shows a failure to read the choice in place of the app, and throws it", () => {
    const denied = new Error("The operation is insecure.");
    const root = document.createElement("div");
    expect(() => startLanguage({ ...BOOT, failure: { cause: denied } }, () => window.localStorage, document.documentElement, root)).toThrow(denied);
    expect(root.textContent).toBe("WebBoard could not start: its language setting could not be loaded (The operation is insecure.).");
  });

  it("shows a failure to remove an unreadable choice, and throws it", () => {
    const root = document.createElement("div");
    const full = (): never => {
      throw new Error("The disk is full.");
    };
    expect(() => startLanguage({ ...BOOT, unreadable: true }, full, document.documentElement, root)).toThrow("The disk is full.");
    expect(root.textContent).toBe("WebBoard could not start: its language setting could not be loaded (The disk is full.).");
    expect(toasted).toEqual([]);
  });
});

describe("tellLanguage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("tells the native side the language once and says nothing", async () => {
    resetTauri({ ui_language: () => null });
    await tellLanguage("de");
    expect(commandsSince(0)).toEqual(["ui_language"]);
    expect(tauri.calls[0].args).toEqual({ lang: "de" });
    expect(toasted).toEqual([]);
  });

  it("is called once at the start, with the language of the page", () => {
    expect(main.match(/tellLanguage\(.*\)/g)).toEqual(["tellLanguage(BOOT.lang)"]);
  });

  it("shows a toast when the native side cannot take it", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    resetTauri({
      ui_language: () => {
        throw { code: "device.menu", message: "Could not rebuild the menu bar: gone." };
      },
    });
    await tellLanguage("de");
    expect(toasted).toEqual([["The menu bar and the file dialogs kept their language: Could not rebuild the menu bar: gone.", "bad"]]);
  });
});

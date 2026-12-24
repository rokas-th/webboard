import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAC, setPlatform } from "../test/platform";
import { DEFAULT_STORE, loadStore, saveStore, THEME_BACKUP_KEY, THEME_KEY, THEME_UNREADABLE, type ThemeStore } from "../theme/store";
import { SYSTEM_KEPT } from "../theme/ThemeContext";
import { usePanes, type PaneSet, type PanesRecord } from "../ui/shell/panes";
import { appId, appName, haptic, INSPECTOR_ID, listPaneName, PANES_KEY, PLAN_LIST_ID, platform } from "./host";

const SOURCES = import.meta.glob<string>("../**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true });
const MODULES = import.meta.glob("../**/*.{ts,tsx}");

const HOST = "../design/host";

const COPIED: readonly string[] = [
  "../ui/common/CloseGlyph.tsx",
  "../ui/common/Switch.tsx",
  "../ui/common/Toast.tsx",
  "../ui/common/inFlight.ts",
  "../ui/common/stepFocus.ts",
  "../ui/detail/clickPair.ts",
  "../ui/settings/Row.tsx",
  "../ui/shell/PaneDivider.tsx",
  "../ui/shell/PaneEdge.tsx",
  "../ui/shell/paneEdgeReveal.ts",
  "../ui/shell/paneLayout.ts",
  "../ui/shell/paneTitle.ts",
  "../ui/shell/panes.ts",
  "../ui/shell/sidebarWidth.ts",
];

const SHARED: readonly string[] = [...Object.keys(SOURCES).filter((f) => /^\.\.\/(?:theme|ui\/theme)\//.test(f) && !/\.test\.tsx?$/.test(f)), ...COPIED];

const sourceOf = (file: string): string => {
  const text = SOURCES[file];
  if (text === undefined) throw new Error(`the shared file ${file} does not exist`);
  return text;
};

const specifiersIn = (code: string): string[] => [...code.matchAll(/\b(?:from|import)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map((m) => m[1]);

const resolved = (file: string, specifier: string): string => {
  const path = specifier.split("/").reduce<string[]>((at, part) => (part === "." ? at : part === ".." ? at.slice(0, -1) : [...at, part]), file.split("/").slice(1, -1));
  return `../${path.join("/")}`;
};

const bare = (file: string): string => file.replace(/\.tsx?$/, "");

const strays = (file: string, code: string): string[] =>
  specifiersIn(code)
    .filter((s) => s.startsWith(".") || s.startsWith("/"))
    .filter((s) => {
      const target = s.startsWith("/") ? s : bare(resolved(file, s));
      return target !== HOST && !SHARED.some((f) => bare(f) === target);
    })
    .map((s) => `${file} imports ${s}`);

beforeEach(() => {
  setPlatform(MAC);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.resetModules();
  window.localStorage.clear();
});

describe("the shared files", () => {
  it("are the twelve theme files and the copied shell files", () => {
    expect(SHARED.filter((f) => !COPIED.includes(f))).toHaveLength(12);
    expect(SHARED.filter((f) => SOURCES[f] === undefined)).toEqual([]);
  });

  it("reach the app only through design/host", () => {
    expect(SHARED.flatMap((f) => specifiersIn(sourceOf(f))).length).toBeGreaterThan(40);
    expect(SHARED.flatMap((f) => strays(f, sourceOf(f)))).toEqual([]);
  });

  it("would be caught reaching past it, in every form an import takes", () => {
    const at = "../ui/theme/ThemePanel.tsx";
    expect(strays(at, 'import { toast } from "../common/Toast";\nimport { toast as t } from "../../design/host";\nimport { useId } from "react";')).toEqual([]);
    expect(strays(at, 'import {\n  readGlass,\n} from "../../platform";')).toEqual([`${at} imports ../../platform`]);
    expect(strays(at, 'export { call } from "../../services/ipc";')).toEqual([`${at} imports ../../services/ipc`]);
    expect(strays(at, 'import "../state";')).toEqual([`${at} imports ../state`]);
    expect(strays(at, 'const m = await import("../run");')).toEqual([`${at} imports ../run`]);
    expect(strays(at, 'import x from "/src/platform";')).toEqual([`${at} imports /src/platform`]);
  });

  it("name no app and no list pane of their own", () => {
    const named = /webboard|plan list/i;
    expect(named.test("the Plan list")).toBe(true);
    expect(SHARED.filter((f) => named.test(sourceOf(f)))).toEqual([]);
  });

  it.each([...SHARED, "./host.ts"])("read the host's names whichever file loads first: %s", async (file) => {
    vi.resetModules();
    const load = MODULES[file];
    if (load === undefined) throw new Error(`no module ${file}`);
    await load();
    const store = await import("../theme/store");
    const panes = await import("../ui/shell/panes");
    const context = await import("../theme/ThemeContext");
    expect([store.THEME_KEY, store.THEME_BACKUP_KEY, store.THEME_UNREADABLE, panes.PANES_KEY, context.SYSTEM_KEPT]).toEqual([THEME_KEY, THEME_BACKUP_KEY, THEME_UNREADABLE, PANES_KEY, SYSTEM_KEPT]);
  });
});

describe("WebBoard's host", () => {
  it("keeps the names, the ids and the stored keys byte for byte", () => {
    expect([appId, appName, listPaneName, PLAN_LIST_ID, INSPECTOR_ID]).toEqual(["webboard", "WebBoard", "Plan list", "plan-list", "inspector"]);
    expect([THEME_KEY, THEME_BACKUP_KEY, PANES_KEY]).toEqual(["webboard.theme", "webboard.theme.unreadable", "webboard.panes"]);
    expect(THEME_UNREADABLE).toBe("Theme settings were unreadable, so WebBoard uses Cyberdeck.");
    expect(SYSTEM_KEPT).toBe(" WebBoard keeps the last known system appearance until the theme changes again.");
  });

  it("answers the platform the shell injected and offers haptics", () => {
    expect(platform()).toEqual(MAC);
    expect(haptic).toBeTypeOf("function");
  });

  it("loads a theme record a user already has and writes it back unchanged", () => {
    const raw = '{"v":1,"mode":"system","active":"paper","dark":"phosphor","light":"daylight","mine":[]}';
    window.localStorage.setItem("webboard.theme", raw);
    const expected: ThemeStore = { ...DEFAULT_STORE, mode: "system", active: "paper", dark: "phosphor", light: "daylight" };
    const loaded = loadStore(window.localStorage);
    expect(loaded).toEqual({ store: expected, unreadable: null });
    saveStore(window.localStorage, loaded.store);
    expect(Object.entries({ ...window.localStorage })).toEqual([["webboard.theme", raw]]);
  });

  it("keeps an unreadable theme record under the key it always had", () => {
    window.localStorage.setItem("webboard.theme", "{broken");
    expect(loadStore(window.localStorage).store).toEqual(DEFAULT_STORE);
    expect(window.localStorage.getItem("webboard.theme.unreadable")).toBe("{broken");
  });

  it("loads a pane record a user already has and leaves it as it was", () => {
    const set: PaneSet = { list: { open: false, w: 312 }, outline: { open: true, w: null }, inspector: { open: true, w: 420 } };
    const record: PanesRecord = { v: 1, desk: set, padLandscape: set, padPortrait: set };
    const raw = JSON.stringify(record);
    window.localStorage.setItem("webboard.panes", raw);
    expect(renderHook(() => usePanes("desk")).result.current.panes).toEqual(set);
    expect(Object.entries({ ...window.localStorage })).toEqual([["webboard.panes", raw]]);
  });
});

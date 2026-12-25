import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const SOURCES = import.meta.glob<string>("./**/*.{ts,tsx,mjs,css}", { query: "?raw", import: "default", eager: true });
const MODULES = import.meta.glob(["./**/*.{ts,tsx}", "!./**/*.test.{ts,tsx}"]);

const HOST = "./host.ts";

const SELF = "./host.test.ts";

const isTest = (file: string): boolean => /\.test\.(?:tsx?|mjs)$/.test(file);

const FOLDER = Object.keys(SOURCES).filter((f) => f !== HOST);

const SHARED = FOLDER.filter((f) => /\.tsx?$/.test(f) && !isTest(f));

const HARNESS: Readonly<Record<string, readonly string[]>> = {
  "../test/matchMedia": ["./theme/ThemeContext.test.tsx"],
  "../test/platform": ["./theme/ThemeContext.test.tsx", "./theme/apply.test.ts", "./ui/PaneDivider.test.tsx", "./ui/panes.test.ts"],
  "../test/tauriMock": ["./theme/ThemeContext.test.tsx", "./ui/PaneDivider.test.tsx"],
  "../styles/scaleExceptions": ["./scale.test.ts"],
};

const PACKAGES = /^(?:react(?:-dom)?|@tauri-apps\/api\/\w+)$/;

const TEST_PACKAGES = /^(?:vitest|@testing-library\/react)$/;

const NODE = /^node:[\w/]+$/;

const WORDS = /webboard|gantt|milestone|timeline|(?<![a-z])(?:plans?|tasks?|boards?)(?![a-z])/i;

const KEPT_NAMES: Readonly<Record<string, readonly string[]>> = {
  "./shell.css": ["#plan-list", ".plan-failed", ".plan-overlay", ".plan-overlay-layer", ".plan-overlay-scrim"],
  "./ui/PaneDivider.test.tsx": ["PLAN_LIST_ID"],
  "./ui/PaneEdge.tsx": ["PLAN_LIST_ID"],
};

const sourceOf = (file: string): string => {
  const text = SOURCES[file];
  if (text === undefined) throw new Error(`the shared file ${file} does not exist`);
  return text;
};

const specifiersIn = (code: string): string[] =>
  [...code.matchAll(/(?:\b(?:from|import)\s*\(?|\bvi\.(?:mock|doMock|unmock|importActual|importMock)(?:<[^\n]*?>)?\()\s*["'`]([^"'`\n]+)["'`]/g)].map((m) => m[1]);

const resolved = (file: string, specifier: string): string => {
  const start = file.split("/").slice(1, -1);
  const path = specifier.split("/").reduce<string[]>((at, part) => (part === "." ? at : part === ".." ? (at.length === 0 || at[at.length - 1] === ".." ? [...at, ".."] : at.slice(0, -1)) : [...at, part]), start);
  return path[0] === ".." ? path.join("/") : `./${path.join("/")}`;
};

const bare = (file: string): string => file.replace(/\?.*$/, "").replace(/\.tsx?$/, "");

const INSIDE = new Set(Object.keys(SOURCES).map(bare));

const strays = (file: string, code: string): string[] =>
  specifiersIn(code)
    .filter((s) => {
      if (!s.startsWith(".") && !s.startsWith("/")) return !(PACKAGES.test(s) || (isTest(file) && TEST_PACKAGES.test(s)) || (file.endsWith(".mjs") && NODE.test(s)));
      const target = s.startsWith("/") ? s : bare(resolved(file, s));
      return !INSIDE.has(target) && !(HARNESS[target] ?? []).includes(file);
    })
    .map((s) => `${file} imports ${s}`);

const spelled = (code: string): string => code.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/_/g, " ");

const named = (file: string, code: string): string[] =>
  (KEPT_NAMES[file] ?? [])
    .reduce((text, name) => text.replace(new RegExp(`${name.replace(".", "\\.")}(?![\\w-])`, "g"), ""), code)
    .split("\n")
    .filter((line) => WORDS.test(spelled(line)))
    .map((line) => `${file}: ${line.trim()}`);

beforeEach(() => window.localStorage.clear());

afterEach(() => {
  vi.resetModules();
  window.localStorage.clear();
});

describe("the design folder", () => {
  it("is read whole: the theme code, the components, the sheets and the check", () => {
    expect(SHARED.filter((f) => f.startsWith("./theme/"))).toHaveLength(9);
    expect(SHARED.filter((f) => f.startsWith("./ui/"))).toHaveLength(18);
    expect(SHARED).toHaveLength(27);
    expect(FOLDER.filter((f) => f.endsWith(".css")).sort()).toEqual(["./base.css", "./controls.css", "./ios.css", "./settings.css", "./shell.css", "./theme.css", "./tokens.css"]);
    expect(FOLDER).toContain("./check.mjs");
    expect(SOURCES[HOST]).toBeTypeOf("string");
  });

  it("reaches the app only through the host, and its tests through the named harness", () => {
    expect(FOLDER.flatMap((f) => specifiersIn(sourceOf(f))).length).toBeGreaterThan(100);
    expect(FOLDER.filter((f) => f !== SELF).flatMap((f) => strays(f, sourceOf(f)))).toEqual([]);
  });

  it("names no harness import that no test makes", () => {
    const made = (target: string, file: string): boolean => specifiersIn(sourceOf(file)).some((s) => s.startsWith(".") && bare(resolved(file, s)) === target);
    expect(Object.entries(HARNESS).flatMap(([target, files]) => files.filter((f) => !made(target, f)).map((f) => `${f} ${target}`))).toEqual([]);
  });

  it("would be caught reaching past the host, in every form an import takes", () => {
    const at = "./ui/ThemePanel.tsx";
    expect(strays(at, 'import { toast } from "./Toast";\nimport { derive } from "../theme/derive";\nimport { toast as t } from "../host";\nimport { useId } from "react";')).toEqual([]);
    expect(strays(at, 'import {\n  readGlass,\n} from "../../platform";')).toEqual([`${at} imports ../../platform`]);
    expect(strays(at, 'export { call } from "../../services/ipc";')).toEqual([`${at} imports ../../services/ipc`]);
    expect(strays(at, 'import "../../ui/state";')).toEqual([`${at} imports ../../ui/state`]);
    expect(strays(at, 'const m = await import("../../ui/run");')).toEqual([`${at} imports ../../ui/run`]);
    expect(strays(at, 'import x from "/src/platform";')).toEqual([`${at} imports /src/platform`]);
    expect(strays(at, 'import * as Y from "yjs";')).toEqual([`${at} imports yjs`]);
    expect(strays(at, 'import { readFile } from "node:fs/promises";')).toEqual([`${at} imports node:fs/promises`]);
    expect(strays(at, 'import { MAC } from "../../test/platform";')).toEqual([`${at} imports ../../test/platform`]);
    expect(strays("./ui/Switch.test.tsx", 'vi.mock("../../services/appearance", () => ({}));')).toEqual(["./ui/Switch.test.tsx imports ../../services/appearance"]);
    expect(strays("./ui/panes.test.ts", 'import { MAC } from "../../test/platform";')).toEqual([]);
  });

  it("speaks of no app and of nothing one app alone has", () => {
    expect(FOLDER.filter((f) => f !== SELF).flatMap((f) => named(f, sourceOf(f)))).toEqual([]);
  });

  it("would be caught naming one", () => {
    const line = (code: string): number => named("./ui/Row.tsx", code).length;
    expect(["WebBoard", '"webboard.theme"', "the Plan list", "planLocked", "PLAN_LIST_ID", "onTask", "a board", ".tl-timeline"].map(line)).toEqual([1, 1, 1, 1, 1, 1, 1, 1]);
    expect(["navigator.clipboard", "KeyboardEvent", "align-items: baseline", "an explanation"].map(line)).toEqual([0, 0, 0, 0]);
    expect(named("./shell.css", ".plan-overlay-layer, .plan-overlay {}")).toEqual([]);
    expect(named("./shell.css", ".plan-overlays {}")).toHaveLength(1);
  });

  it("keeps no name it no longer uses", () => {
    expect(Object.entries(KEPT_NAMES).flatMap(([file, names]) => names.filter((n) => !sourceOf(file).includes(n)).map((n) => `${file} ${n}`))).toEqual([]);
  });

  it.each([...SHARED, HOST])("reads the host's names whichever file loads first: %s", async (file) => {
    const read = async (): Promise<string[]> => {
      const host = await import("./host");
      const store = await import("./theme/store");
      const panes = await import("./ui/panes");
      const context = await import("./theme/ThemeContext");
      expect(panes.PANES_KEY).toBe(host.PANES_KEY);
      expect(store.THEME_KEY).toBe(`${host.appId}.theme`);
      expect(store.THEME_BACKUP_KEY).toBe(`${host.appId}.theme.unreadable`);
      return [host.appId, host.appName, store.THEME_UNREADABLE, context.SYSTEM_KEPT];
    };
    vi.resetModules();
    const load = MODULES[file];
    if (load === undefined) throw new Error(`no module ${file}`);
    await load();
    const [appId, appName, unreadable, kept] = await read();
    expect([appId, appName].filter((n) => n === "" || n === undefined)).toEqual([]);
    expect([unreadable.includes(`so ${appName} uses`), kept.startsWith(` ${appName} keeps`)]).toEqual([true, true]);
  });
});

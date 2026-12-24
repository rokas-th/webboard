import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appId, appName, haptic, INSPECTOR_ID, listPaneName, PANES_KEY, PLAN_LIST_ID, platform } from "./design/host";
import { DEFAULT_STORE, loadStore, saveStore, THEME_BACKUP_KEY, THEME_KEY, THEME_UNREADABLE, type ThemeStore } from "./design/theme/store";
import { SYSTEM_KEPT } from "./design/theme/ThemeContext";
import { usePanes, type PaneSet, type PanesRecord } from "./design/ui/panes";
import { MAC, setPlatform } from "./test/platform";

beforeEach(() => {
  setPlatform(MAC);
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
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

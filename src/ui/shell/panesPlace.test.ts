import { cleanup, render, renderHook } from "@testing-library/react";
import { createElement } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { listPaneSeed } from "../../design/host";
import { PANES_KEY, PANES_UNREADABLE, seedPanes, usePanes, type PaneSet, type PanesRecord } from "../../design/ui/panes";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { PLACE_KEY } from "../state";

beforeEach(() => window.localStorage.clear());

afterEach(() => {
  cleanup();
  clearToasts();
  window.localStorage.clear();
});

const SET: PaneSet = { list: { open: false, w: 312 }, outline: { open: true, w: null }, inspector: { open: true, w: 420 } };
const FULL: PanesRecord = { v: 1, desk: SET, padLandscape: { ...SET, list: { open: true, w: null } }, padPortrait: { ...SET, outline: { open: false, w: 180 } } };

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const stored = (): unknown => JSON.parse(window.localStorage.getItem(PANES_KEY) ?? "null");

const DEFAULT_SET: PaneSet = { list: { open: true, w: null }, outline: { open: true, w: null }, inspector: { open: true, w: null } };

describe("the panes and the place record", () => {
  it("takes every device's list from a readable place", () => {
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: "p1", view: "board", zoom: "M", collapsed: [], sidebarOpen: false, sidebarWidth: 344 }));
    const seeded = seedPanes(listPaneSeed());
    expect([seeded.desk.list, seeded.padLandscape.list, seeded.padPortrait.list]).toEqual(Array.from({ length: 3 }, () => ({ open: false, w: 344 })));
    expect([seeded.desk.outline, seeded.desk.inspector]).toEqual([DEFAULT_SET.outline, DEFAULT_SET.inspector]);
  });

  it("ignores a missing or unreadable place", () => {
    expect(listPaneSeed()).toBeNull();
    window.localStorage.setItem(PLACE_KEY, "{not json");
    expect(listPaneSeed()).toBeNull();
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ sidebarWidth: -4 }));
    expect(listPaneSeed()).toBeNull();
  });

  it("seeds every list from the place once", () => {
    const place = JSON.stringify({ plan: null, view: "timeline", zoom: "W", collapsed: [], sidebarOpen: false, sidebarWidth: 330 });
    window.localStorage.setItem(PLACE_KEY, place);
    const first = renderHook(() => usePanes("padPortrait"));
    expect(first.result.current.panes.list).toEqual({ open: false, w: 330 });
    expect(stored()).toEqual(seedPanes({ open: false, w: 330 }));
    first.unmount();
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: null, view: "timeline", zoom: "W", collapsed: [], sidebarOpen: true, sidebarWidth: 250 }));
    const second = renderHook(() => usePanes("desk"));
    expect(second.result.current.panes.list).toEqual({ open: false, w: 330 });
    expect(stored()).toEqual(seedPanes({ open: false, w: 330 }));
    expect(window.localStorage.getItem(PLACE_KEY)).toBe(JSON.stringify({ plan: null, view: "timeline", zoom: "W", collapsed: [], sidebarOpen: true, sidebarWidth: 250 }));
  });

  it("an unreadable record resets only its key, toasts once", () => {
    const place = JSON.stringify({ plan: null, view: "timeline", zoom: "W", collapsed: [], sidebarOpen: false, sidebarWidth: 330 });
    window.localStorage.setItem(PLACE_KEY, place);
    window.localStorage.setItem(PANES_KEY, JSON.stringify({ ...FULL, v: 2 }));
    render(createElement(Toasts));
    const { result, rerender } = renderHook(() => usePanes("desk"));
    rerender();
    expect(result.current.panes).toEqual(DEFAULT_SET);
    expect(stored()).toEqual(seedPanes(null));
    expect(window.localStorage.getItem(PLACE_KEY)).toBe(place);
    expect(toastTexts().filter((t) => t === PANES_UNREADABLE)).toHaveLength(1);
    expect(document.querySelector(".toasts .toast")?.className).toBe("toast bad");
  });
});

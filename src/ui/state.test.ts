import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearToasts } from "../design/ui/Toast";
import { uiState } from "../test/ui";
import { dialogIn, forgetLastPlan, parsePlace, patchUi, PLACE_KEY, useUi, type DialogState } from "./state";

beforeEach(() => window.localStorage.clear());

afterEach(() => {
  clearToasts();
  window.localStorage.clear();
});

const OLD = { plan: "p1", view: "list", zoom: "M", collapsed: ["g1"] };

describe("parsePlace and the plan list", () => {
  it("reads a place saved before the plan list could hide with the list shown at the stylesheet's width", () => {
    const place = parsePlace(JSON.stringify(OLD), "timeline");
    expect(place).not.toBeNull();
    expect([place?.sidebarOpen, place?.sidebarWidth]).toEqual([true, null]);
    expect(place?.view).toBe("list");
  });

  it("reads a hidden list and a stored width", () => {
    const place = parsePlace(JSON.stringify({ ...OLD, sidebarOpen: false, sidebarWidth: 312 }), "timeline");
    expect([place?.sidebarOpen, place?.sidebarWidth]).toEqual([false, 312]);
    expect(parsePlace(JSON.stringify({ ...OLD, sidebarWidth: null }), "timeline")?.sidebarWidth).toBeNull();
  });

  it.each([
    ["sidebarOpen", "yes"],
    ["sidebarOpen", 1],
    ["sidebarOpen", null],
    ["sidebarWidth", "300"],
    ["sidebarWidth", true],
    ["sidebarWidth", 0],
    ["sidebarWidth", -40],
    ["sidebarWidth", 300.5],
  ])("finds a place with %s %o unreadable", (key, value) => {
    expect(parsePlace(JSON.stringify({ ...OLD, [key]: value }), "timeline")).toBeNull();
  });

  it("finds a non-finite width unreadable", () => {
    expect(parsePlace(`{"plan":null,"sidebarWidth":1e999}`, "timeline")).toBeNull();
  });

  it("saves both fields and reads them back", () => {
    const first = renderHook(() => useUi("timeline"));
    act(() => first.result.current[1]({ sidebarOpen: false, sidebarWidth: 344 }));
    const saved: unknown = JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null");
    expect(saved).toEqual({ plan: null, view: "timeline", zoom: "W", collapsed: [], sidebarOpen: false, sidebarWidth: 344 });
    first.unmount();
    const second = renderHook(() => useUi("timeline"));
    expect([second.result.current[0].sidebarOpen, second.result.current[0].sidebarWidth]).toEqual([false, 344]);
    act(() => second.result.current[1]({ sidebarOpen: true, sidebarWidth: null }));
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toMatchObject({ sidebarOpen: true, sidebarWidth: null });
  });

  it("starts with the list shown at the stylesheet's width without a saved place", () => {
    const { result } = renderHook(() => useUi("timeline"));
    expect([result.current[0].sidebarOpen, result.current[0].sidebarWidth]).toEqual([true, null]);
  });
});

describe("the default tab", () => {
  it("the stored view beats the default tab", () => {
    expect(parsePlace(JSON.stringify(OLD), "board")?.view).toBe("list");
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ ...OLD, view: "timeline" }));
    const { result } = renderHook(() => useUi("board"));
    expect(result.current[0].view).toBe("timeline");
  });

  it("the default tab opens without a place, after an unreadable place, and without a view", () => {
    const fresh = renderHook(() => useUi("list"));
    expect(fresh.result.current[0].view).toBe("list");
    fresh.unmount();
    window.localStorage.setItem(PLACE_KEY, "{not json");
    const unreadable = renderHook(() => useUi("board"));
    expect(unreadable.result.current[0].view).toBe("board");
    unreadable.unmount();
    const noView = Object.fromEntries(Object.entries(OLD).filter(([k]) => k !== "view"));
    expect(parsePlace(JSON.stringify(noView), "board")).toMatchObject({ plan: "p1", view: "board", zoom: "M" });
    window.localStorage.setItem(PLACE_KEY, JSON.stringify(noView));
    const viewless = renderHook(() => useUi("list"));
    expect([viewless.result.current[0].view, viewless.result.current[0].plan]).toEqual(["list", "p1"]);
  });

  it("forgetting the last plan keeps a viewless place viewless, so the default tab still applies", () => {
    const noView = Object.fromEntries(Object.entries(OLD).filter(([k]) => k !== "view"));
    window.localStorage.setItem(PLACE_KEY, JSON.stringify(noView));
    forgetLastPlan();
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toEqual({ plan: null, zoom: "M", collapsed: ["g1"], sidebarOpen: true, sidebarWidth: null });
    const { result } = renderHook(() => useUi("board"));
    expect([result.current[0].view, result.current[0].plan]).toEqual(["board", null]);
  });

  it("forgetting the last plan keeps a stored view, and a null view is still unreadable", () => {
    window.localStorage.setItem(PLACE_KEY, JSON.stringify(OLD));
    forgetLastPlan();
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toEqual({ plan: null, view: "list", zoom: "M", collapsed: ["g1"], sidebarOpen: true, sidebarWidth: null });
    expect(parsePlace(JSON.stringify({ ...OLD, view: null }), "board")).toBeNull();
  });
});

describe("the search query", () => {
  it("starts blank, is never saved with the place, and clears when the plan changes", () => {
    const { result } = renderHook(() => useUi("timeline"));
    expect([result.current[0].query, result.current[0].searchAsk]).toEqual(["", 0]);
    act(() => result.current[1]({ plan: "p1", query: "dome", searchAsk: 2 }));
    expect([result.current[0].query, result.current[0].searchAsk]).toEqual(["dome", 2]);
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toEqual({ plan: "p1", view: "timeline", zoom: "W", collapsed: [], sidebarOpen: true, sidebarWidth: null });
    act(() => result.current[1]({ view: "board" }));
    expect(result.current[0].query).toBe("dome");
    act(() => result.current[1]({ plan: "p1" }));
    expect(result.current[0].query).toBe("dome");
    act(() => result.current[1]({ plan: "p2" }));
    expect([result.current[0].query, result.current[0].searchAsk]).toEqual(["", 2]);
  });
});

describe("patchUi", () => {
  it("keeps a task the filter hides while it stays selected, and lets it go with any other selection", () => {
    const made = patchUi(uiState({ selected: "a" }), { selected: "n", kept: "n" });
    expect([made.selected, made.kept]).toEqual(["n", "n"]);
    expect(patchUi(made, { naming: "n" }).kept).toBe("n");
    expect(patchUi(made, { selected: "n", dialog: { t: "item" } }).kept).toBe("n");
    expect([patchUi(made, { selected: "a" }).kept, patchUi(made, { selected: null }).kept, patchUi(made, { kept: null }).kept]).toEqual([null, null, null]);
  });

  it("drops the kept task and the search with the plan, unless the patch brings a search", () => {
    const was = uiState({ plan: "p1", selected: "n", kept: "n", query: "dome" });
    const next = patchUi(was, { plan: "p2" });
    expect([next.kept, next.query]).toEqual([null, ""]);
    expect(patchUi(was, { plan: "p2", query: "pier" }).query).toBe("pier");
    expect(patchUi(was, { plan: "p1" })).toEqual(was);
  });

  const SET: ReadonlySet<string> = new Set(["a", "b"]);

  it("ends a set with every single selection, which becomes the anchor", () => {
    const was = uiState({ picked: SET, pickAnchor: "b", selecting: true });
    const one = patchUi(was, { selected: "c" });
    expect([[...one.picked], one.selected, one.pickAnchor, one.selecting]).toEqual([[], "c", "c", true]);
    const none = patchUi(was, { selected: null });
    expect([[...none.picked], none.selected, none.pickAnchor]).toEqual([[], null, null]);
  });

  it("never holds a set beside a selected item", () => {
    const next = patchUi(uiState({ selected: "a" }), { picked: SET, pickAnchor: "b" });
    expect([next.picked, next.selected, next.pickAnchor]).toEqual([SET, null, "b"]);
    const both = patchUi(uiState(), { picked: SET, selected: "c", pickAnchor: "b" });
    expect([both.picked, both.selected]).toEqual([SET, null]);
    const settled = patchUi(uiState({ picked: SET }), { picked: new Set(), selected: "a", pickAnchor: "b" });
    expect([[...settled.picked], settled.selected, settled.pickAnchor]).toEqual([[], "a", "b"]);
  });

  it("keeps a set through a change of view and drops it, with select mode, on another plan", () => {
    const was = uiState({ plan: "p1", picked: SET, pickAnchor: "b", selecting: true });
    const view = patchUi(was, { view: "board" });
    expect([view.picked, view.pickAnchor, view.selecting]).toEqual([SET, "b", true]);
    const plan = patchUi(was, { plan: "p2" });
    expect([[...plan.picked], plan.pickAnchor, plan.selecting]).toEqual([[], null, false]);
  });

  it("keeps a task the filter hides while it is in the set", () => {
    const made = uiState({ selected: "n", kept: "n" });
    expect(patchUi(made, { picked: new Set(["n", "a"]) }).kept).toBe("n");
    expect(patchUi(made, { picked: SET }).kept).toBeNull();
    expect(patchUi(uiState({ picked: new Set(["n", "a"]), kept: "n" }), { selected: "a" }).kept).toBeNull();
  });
});

describe("the selection of several items", () => {
  it("is never saved with the place", () => {
    const { result } = renderHook(() => useUi("list"));
    act(() => result.current[1]({ plan: "p1" }));
    act(() => result.current[1]({ picked: new Set(["a", "b"]), pickAnchor: "b", selecting: true, sidebarOpen: false }));
    expect([...result.current[0].picked]).toEqual(["a", "b"]);
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toEqual({ plan: "p1", view: "list", zoom: "W", collapsed: [], sidebarOpen: false, sidebarWidth: null });
  });
});

describe("dialogIn", () => {
  it.each<[DialogState, boolean]>([
    [{ t: "choice", id: "c1", side: "a" }, true],
    [{ t: "revert", id: "e1" }, true],
    [{ t: "save-view" }, true],
    [{ t: "palette" }, false],
    [{ t: "item" }, false],
    [{ t: "share-join" }, false],
    [{ t: "share-people" }, false],
  ])("keeps %o in the wide shell, and in the phone's: %s", (dialog, onPhone) => {
    expect([dialogIn("wide", dialog), dialogIn("phone", dialog)]).toEqual([dialog, onPhone ? dialog : null]);
  });

  it("leaves no dialog as no dialog", () => {
    expect([dialogIn("wide", null), dialogIn("phone", null)]).toEqual([null, null]);
  });
});

describe("the Columns ask", () => {
  it("starts at 0 and is neither saved with the place nor a reason to save it", () => {
    const { result } = renderHook(() => useUi("timeline"));
    expect(result.current[0].columnsAsk).toBe(0);
    act(() => result.current[1]({ plan: "p1", columnsAsk: 1 }));
    expect([result.current[0].columnsAsk, JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")]).toEqual([
      1,
      { plan: "p1", view: "timeline", zoom: "W", collapsed: [], sidebarOpen: true, sidebarWidth: null },
    ]);
    window.localStorage.setItem(PLACE_KEY, "untouched");
    act(() => result.current[1]({ columnsAsk: 2 }));
    expect([result.current[0].columnsAsk, window.localStorage.getItem(PLACE_KEY)]).toEqual([2, "untouched"]);
  });
});

describe("the zoom ladder", () => {
  it("accepts exactly the eight zoom ids", () => {
    const read = (zoom: unknown) => parsePlace(JSON.stringify({ ...OLD, zoom }), "timeline")?.zoom ?? null;
    expect(["Y", "Q", "2M", "M", "2W", "W", "D", "F"].map(read)).toEqual(["Y", "Q", "2M", "M", "2W", "W", "D", "F"]);
    expect(["X", "w", "2m", "", 2, null].map(read)).toEqual([null, null, null, null, null, null]);
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ ...OLD, zoom: "X" }));
    const { result } = renderHook(() => useUi("timeline"));
    expect([result.current[0].zoom, result.current[0].plan]).toEqual(["W", null]);
  });

  it("never stores fitPpd", () => {
    const { result } = renderHook(() => useUi("timeline"));
    expect(result.current[0].fitPpd).toBeNull();
    act(() => result.current[1]({ plan: "p1", zoom: "F", fitPpd: 12.5 }));
    expect(result.current[0].fitPpd).toBe(12.5);
    expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toEqual({ plan: "p1", view: "timeline", zoom: "F", collapsed: [], sidebarOpen: true, sidebarWidth: null });
    window.localStorage.setItem(PLACE_KEY, "untouched");
    act(() => result.current[1]({ fitPpd: 7 }));
    expect([result.current[0].fitPpd, window.localStorage.getItem(PLACE_KEY)]).toEqual([7, "untouched"]);
  });
});

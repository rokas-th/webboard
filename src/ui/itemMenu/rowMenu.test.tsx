import { act, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { ItemId } from "../../domain/model";
import { READ_ONLY } from "../../store/session";
import { seedPanesClosed } from "../../test/panes";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, setPlatform } from "../../test/platform";
import { arrange, ask, childrenOf, choose, eachRowTest, finger, hold, made, one, phone, planned, prow, ROW, rows, SEED, settle, toasts, uiNow, undo, undoInPlan, wide } from "../../test/rowMenus";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import type { ViewKind } from "../state";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

eachRowTest();

describe.each(["list", "timeline"] as const)("the menu of a row in the %s", (view) => {
  it("offers what the card menu offers, and selects the row", async () => {
    await wide(view);
    expect(ask(ROW[view]("b"))).toBe(false);
    expect(screen.getByRole("menu", { name: "Item options" })).toBeTruthy();
    const got = rows();
    expect([got[0], got.slice(-4)]).toEqual(["Open", ["Move up", "Move down", "Duplicate", "Delete"]]);
    expect(uiNow().selected).toBe("b");
  });

  it("leaves a closed inspector closed when it selects", async () => {
    seedPanesClosed(["inspector"]);
    await wide(view);
    ask(ROW[view]("b"));
    expect([uiNow().selected, document.querySelector("#inspector .panel")]).toEqual(["b", null]);
  });

  it("opens the item, sets the step, duplicates and deletes, each with its Undo", async () => {
    const t = await wide(view);
    ask(ROW[view]("b"));
    choose("Delete");
    expect(t.session.view().plan.items.get("b")?.trashed).toBe(true);
    undo();
    expect(t.session.view().plan.items.get("b")?.trashed).toBe(false);
    ask(ROW[view]("b"));
    choose("Duplicate");
    expect(childrenOf(t, "g")).toHaveLength(4);
    undoInPlan(t);
    expect(childrenOf(t, "g")).toEqual(["a", "b", "m"]);
    ask(ROW[view]("b"));
    choose("Open");
    expect(uiNow().dialog).toEqual({ t: "item" });
  });

  it("moves among the rows of its group, and offers only what is possible", async () => {
    const t = await wide(view);
    ask(ROW[view]("b"));
    choose("Move up");
    expect(childrenOf(t, "g")).toEqual(["b", "a", "m"]);
    undo();
    expect(childrenOf(t, "g")).toEqual(["a", "b", "m"]);
    ask(ROW[view]("b"));
    choose("Move down");
    expect(childrenOf(t, "g")).toEqual(["a", "m", "b"]);
  });

  it("offers only Open in a view-only plan", async () => {
    const t = await wide(view);
    act(() => t.session.setReadOnly(READ_ONLY));
    ask(ROW[view]("b"));
    expect(rows()).toEqual(["Open"]);
  });

  it("leaves out the steps a milestone cannot take", async () => {
    const t = await wide(view);
    ask(ROW[view]("m"));
    const milestone = rows();
    fireEvent.keyDown(one('[role="menu"]'), { key: "Escape" });
    ask(ROW[view]("b"));
    const task = rows();
    const refused = task.filter((r) => !milestone.includes(r));
    const steps = [...t.session.view().plan.items.keys()];
    expect([steps.length > 0, refused.every((r) => r !== null && !["Open", "Duplicate", "Delete"].includes(r)), refused.length > 0]).toEqual([true, true, true]);
  });

  it.each(["task", "group"] as const)("says so, whatever is chosen, when the %s has left the plan meanwhile", async (kind) => {
    const t = await wide(view);
    const rowOf = (id: ItemId): HTMLElement => (kind === "group" && view === "list" ? one(`tr[data-group-row="outline:${id}"]`) : ROW[view](id));
    const offered = (): (string | null)[] => {
      const id = made(t, kind);
      if (kind === "group" && view === "list") act(() => void t.session.apply({ t: "place", item: "c", parent: id, after: null }));
      ask(rowOf(id));
      const all = rows();
      if (kind === "group" && view === "list") act(() => void t.session.undo());
      undoInPlan(t);
      expect(t.session.view().plan.items.has(id)).toBe(false);
      return all;
    };
    const names = offered();
    const tried = names.map((name, i) => {
      if (i > 0) offered();
      const before = t.session.view().plan;
      if (name === null) throw new Error("a row without a name");
      choose(name);
      const got = [rows().length, t.session.view().plan === before, toasts()];
      act(() => clearToasts());
      return got;
    });
    expect(tried).toEqual(names.map(() => [0, true, [STALE_CONFIRM]]));
  });

  it.each([{ key: "ContextMenu" }, { key: "F10", shiftKey: true }])("opens from the focused row with $key", async (init) => {
    await wide(view);
    act(() => ROW[view]("b").focus());
    expect(fireEvent.keyDown(ROW[view]("b"), init)).toBe(false);
    expect(rows()[0]).toBe("Open");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect([rows(), document.activeElement === ROW[view]("b")]).toEqual([[], true]);
  });
});

describe("the menu of a List row", () => {
  it("offers no move while the List is sorted or grouped by step", async () => {
    await wide("list");
    arrange({ sort: [{ id: "name", dir: "asc" }] });
    ask(ROW.list("b"));
    expect(rows().filter((r) => r?.startsWith("Move") === true)).toEqual([]);
    fireEvent.keyDown(one('[role="menu"]'), { key: "Escape" });
    arrange({ sort: [], group: "step" });
    ask(ROW.list("b"));
    expect(rows().filter((r) => r?.startsWith("Move") === true)).toEqual([]);
  });

  it("leaves the system's menu to a field inside the row", async () => {
    await wide("list");
    fireEvent.doubleClick(ROW.list("b"));
    act(() => ROW.list("b").focus());
    fireEvent.keyDown(ROW.list("b"), { key: "Enter" });
    const field = one('tr[data-lrow="b"] input[type="text"], tr[data-lrow="b"] input:not([type])');
    expect([ask(field), rows()]).toEqual([true, []]);
  });
});

describe("a press while the menu is open", () => {
  const at = (el: HTMLElement, x: number, button = 0): void => {
    act(() => {
      const o = { clientX: x, clientY: 90, button, pointerType: "mouse" };
      fireEvent.pointerDown(el, o);
      fireEvent.mouseDown(el, { ...o, detail: 1 });
      if (button === 2) fireEvent.contextMenu(el, o);
      fireEvent.pointerUp(el, o);
      fireEvent.mouseUp(el, { ...o, detail: 1 });
      if (button === 0) fireEvent.click(el, { ...o, detail: 1 });
    });
  };
  const PLACES: readonly (readonly [string, ViewKind, string, string])[] = [
    ["its own row", "list", 'tr[data-lrow="b"]', 'tr[data-lrow="b"] [data-cell="name"]'],
    ["another row", "list", 'tr[data-lrow="b"]', 'tr[data-lrow="c"] [data-cell="name"]'],
    ["its own bar", "timeline", '[data-bar="b"]', '[data-bar="b"]'],
    ["another row of the outline", "timeline", '[data-bar="b"]', '.tl-row[data-row="c"]'],
    ["its own card", "board", '[data-card="b"]', '[data-card="b"]'],
    ["another card", "board", '[data-card="b"]', '[data-card="c"]'],
  ];

  it.each(PLACES)("on %s in the %s only closes it", async (_, view, from, to) => {
    const t = await wide(view);
    const before = t.session.view().plan;
    ask(one(from));
    const was = uiNow();
    expect(rows()[0]).toBe("Open");
    at(one(to), 80);
    expect([rows(), t.session.view().plan === before, uiNow().selected, uiNow().dialog, document.querySelector("input.cell-input, .cell-edit")]).toEqual([[], true, was.selected, was.dialog, null]);
  });

  it.each(PLACES)("with the right button on %s in the %s opens the menu at the new point", async (_, view, from, to) => {
    await wide(view);
    ask(one(from));
    at(one(to), 333, 2);
    expect([rows()[0], document.querySelectorAll(".context-menu").length, one(".context-menu").style.left]).toEqual(["Open", 1, "333px"]);
  });

  it("stays open when the system asks for the menu once more as the finger lifts", async () => {
    await wide("list");
    ask(ROW.list("b"));
    ask(ROW.list("b"));
    expect(rows()[0]).toBe("Open");
  });
});

describe("a long press on a row's marks", () => {
  const MARKS: readonly (readonly [ViewKind, string])[] = [
    ["list", 'tr[data-lrow="b"] .row-grip'],
    ["list", 'tr[data-lrow="b"] .pick-box'],
    ["timeline", '.tl-row[data-row="b"] .pick-box'],
    ["board", '[data-card="b"] .pick-box'],
  ];

  it.each(MARKS)("opens no menu in the wide %s by touch on %s, and one with the mouse", async (view, mark) => {
    setPlatform(ANDROID_TABLET);
    const t = await planned(view, SEED);
    act(() => setScreen(1812, 2176));
    render(withSync(shellFor(t).ui));
    await settle();
    const el = one(mark);
    finger(el, "down");
    expect([ask(el), rows(), uiNow().selected]).toEqual([false, [], null]);
    finger(el, "up");
    act(() => void fireEvent.pointerDown(el, { button: 2, pointerType: "mouse" }));
    expect([ask(el), rows()[0]]).toEqual([false, "Open"]);
  });
});

describe("the menu in the Timeline", () => {
  it("opens from a bar with the right button, and drags nothing", async () => {
    const t = await wide("timeline");
    const apply = vi.spyOn(t.session, "apply");
    ask(one('[data-bar="b"]'));
    expect([rows()[0], uiNow().selected, apply.mock.calls.length]).toEqual(["Open", "b", 0]);
  });

  it("opens from a held bar let go where it was, and moves the bar when it was dragged", async () => {
    setPlatform(ANDROID_PHONE);
    const t = await planned("timeline", SEED);
    act(() => setScreen(1812, 2176));
    render(withSync(shellFor(t).ui));
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const bar = one('[data-bar="b"]');
    const x = parseFloat(bar.style.left) + 30;
    const y = parseFloat(bar.style.top) + 9;
    finger(bar, "down", x, y);
    hold();
    finger(bar, "up", x + 2, y);
    expect([rows()[0], t.session.view().plan.items.get("b")?.schedule?.start]).toEqual(["Open", "2026-11-12"]);
    fireEvent.keyDown(one('[role="menu"]'), { key: "Escape" });
    finger(bar, "down", x, y);
    hold();
    finger(bar, "move", x + 300, y);
    finger(bar, "up", x + 300, y);
    expect([rows(), t.session.view().plan.items.get("b")?.schedule?.start === "2026-11-12"]).toEqual([[], false]);
  });
});

describe("a held bar", () => {
  it("says so when its group has left the plan by the time the finger lifts", async () => {
    setPlatform(ANDROID_PHONE);
    const t = await planned("timeline", SEED);
    act(() => setScreen(1812, 2176));
    render(withSync(shellFor(t).ui));
    await settle();
    const id = made(t, "group");
    act(() => void t.session.apply({ t: "place", item: "c", parent: id, after: null }));
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const bar = one(`[data-gbar="${id}"]`);
    const chart = one(".tl-chart");
    const at = [parseFloat(bar.style.left) + 10, parseFloat(bar.style.top) + 3] as const;
    finger(bar, "down", ...at);
    hold();
    act(() => void t.session.undo());
    undoInPlan(t);
    finger(chart, "up", ...at);
    expect([t.session.view().plan.items.has(id), rows(), toasts()]).toEqual([false, [], [STALE_CONFIRM]]);
  });
});

describe("a hold on a row", () => {
  const ROWS: readonly (readonly [ViewKind, (id: ItemId) => HTMLElement])[] = [
    ["list", prow],
    ["timeline", ROW.timeline],
  ];

  it.each(ROWS)("opens the menu in the phone's %s as the finger lifts, and the tap after it opens nothing", async (view, rowOf) => {
    await phone(view);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const el = rowOf("b");
    finger(el, "down");
    fireEvent.contextMenu(el);
    hold();
    expect(rows()).toEqual([]);
    finger(el, "up");
    fireEvent.click(el, { detail: 1 });
    expect([rows()[0], uiNow().selected]).toEqual(["Open", null]);
    choose("Open");
    expect(uiNow().selected).toBe("b");
  });

  it.each(ROWS)("is no hold in the phone's %s when the finger scrolls first, and a tap still opens the item", async (view, rowOf) => {
    await phone(view);
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const el = rowOf("b");
    finger(el, "down");
    finger(el, "move", 60, 90);
    hold();
    finger(el, "up", 60, 90);
    expect(rows()).toEqual([]);
    finger(el, "down");
    finger(el, "up");
    fireEvent.click(el, { detail: 1 });
    expect([rows(), uiNow().selected]).toEqual([[], "b"]);
  });

  it("asks for the system's menu on the iPad", async () => {
    setPlatform(IPAD);
    const t = await planned("list", SEED);
    render(withSync(shellFor(t, { device: { deviceId: "mac", name: "iPad", platform: "ios" } }).ui));
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const el = ROW.list("b");
    finger(el, "down");
    hold();
    finger(el, "up");
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    expect([tauri.calls.filter((c) => c.cmd === "menu_show").length, rows(), uiNow().selected, uiNow().picked.size]).toEqual([1, [], "b", 0]);
  });
});

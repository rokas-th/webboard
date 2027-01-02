import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { READ_ONLY } from "../../store/session";
import { ask, childrenOf, choose, eachRowTest, finger, hold, one, phone, ROW, rows, uiNow, undo, undoInPlan, wide } from "../../test/rowMenus";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

eachRowTest();

const GROUP: Readonly<Record<"list" | "timeline", () => HTMLElement>> = {
  list: () => one('tr[data-group-row="outline:g"]'),
  timeline: () => ROW.timeline("g"),
};

describe.each(["list", "timeline"] as const)("the menu of a group in the %s", (view) => {
  const folds = view === "timeline" ? ["Collapse"] : [];

  it("opens, adds a task and deletes, and folds where groups fold", async () => {
    const t = await wide(view);
    ask(GROUP[view]());
    expect([screen.getByRole("menu", { name: "Group options" }).tagName, rows()]).toEqual(["DIV", ["Open", "New task in this group", ...folds, "Delete"]]);
    choose("New task in this group");
    const [added, ...rest] = childrenOf(t, "g");
    expect([rest, uiNow().selected, t.session.view().plan.items.get(added)?.kind]).toEqual([["a", "b", "m"], added, "task"]);
    undoInPlan(t);
    ask(GROUP[view]());
    choose("Delete");
    expect(t.session.view().plan.items.get("g")?.trashed).toBe(true);
    undo();
    expect(t.session.view().plan.items.get("g")?.trashed).toBe(false);
    ask(GROUP[view]());
    choose("Open");
    expect([uiNow().selected, uiNow().dialog]).toEqual(["g", { t: "item" }]);
  });

  it("offers only what changes nothing in a view-only plan", async () => {
    const t = await wide(view);
    act(() => t.session.setReadOnly(READ_ONLY));
    ask(GROUP[view]());
    expect(rows()).toEqual(["Open", ...folds]);
  });

  it("opens from the keyboard", async () => {
    await wide(view);
    act(() => GROUP[view]().focus());
    expect(document.activeElement).toBe(GROUP[view]());
    fireEvent.keyDown(GROUP[view](), { key: "F10", shiftKey: true });
    expect(rows()[0]).toBe("Open");
  });
});

describe("a group in the Timeline", () => {
  it("folds and unfolds from its menu, and unfolds for a new task", async () => {
    const t = await wide("timeline");
    ask(one('[data-gbar="g"]'));
    choose("Collapse");
    expect([uiNow().collapsed.has("g"), document.querySelector('.tl-row[data-row="a"]')]).toEqual([true, null]);
    ask(ROW.timeline("g"));
    choose("Expand");
    expect(uiNow().collapsed.has("g")).toBe(false);
    ask(ROW.timeline("g"));
    choose("Collapse");
    ask(ROW.timeline("g"));
    choose("New task in this group");
    expect([uiNow().collapsed.has("g"), childrenOf(t, "g").length]).toEqual([false, 4]);
  });
});

describe("a group heading on the phone", () => {
  it("opens the group's menu from a heading of the phone's List", async () => {
    await phone("list");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const head = one('[data-psec-head="outline:g"]');
    finger(head, "down");
    hold();
    finger(head, "up");
    fireEvent.click(head, { detail: 1 });
    expect([rows(), uiNow().selected]).toEqual([["Open", "New task in this group", "Delete"], null]);
  });
});

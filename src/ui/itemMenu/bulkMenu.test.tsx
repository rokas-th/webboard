import { act, fireEvent, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { ItemId } from "../../domain/model";
import { projectBoard } from "../../domain/steps";
import { ask, childrenOf, choose, eachRowTest, made, one, ROW, rows, toasts, uiNow, undo, undoInPlan, wide } from "../../test/rowMenus";
import type { TestSession } from "../../test/session";
import { useUi } from "../state";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

eachRowTest();

const pick = (...ids: ItemId[]): void => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  const [, setUi] = r.value;
  act(() => setUi({ picked: new Set(ids), pickAnchor: ids[ids.length - 1] ?? null, selected: null }));
};

const person = (t: TestSession, name: string): string => {
  act(() => void t.session.apply({ t: "person", op: "add", name, initials: name.slice(0, 2).toUpperCase(), colour: "sky", after: null }));
  const found = t.session.view().people.people.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no person ${name}`);
  return found.id;
};

const heldBy = (t: TestSession, id: ItemId): number => (t.session.view().people.assignees.get(id) ?? []).length;

describe.each(["list", "timeline"] as const)("the menu of a selection in the %s", (view) => {
  it("names the tasks, offers step, assignee and delete, and keeps the selection", async () => {
    const t = await wide(view);
    person(t, "Mira Okafor");
    pick("a", "b");
    ask(ROW[view]("a"));
    expect([one(".context-menu-heading").textContent, screen.getByRole("menu", { name: "2 tasks" }).tagName, rows().slice(-2)]).toEqual(["2 tasks", "DIV", ["Mira Okafor", "Delete"]]);
    expect(["Open", "Duplicate", "Move up", "Move down"].filter((r) => rows().includes(r))).toEqual([]);
    expect([...uiNow().picked]).toEqual(["a", "b"]);
  });

  it("changes them all, and one Undo takes it all back", async () => {
    const t = await wide(view);
    person(t, "Mira Okafor");
    pick("a", "b");
    ask(ROW[view]("b"));
    choose("Mira Okafor");
    expect([heldBy(t, "a"), heldBy(t, "b")]).toEqual([1, 1]);
    undo();
    expect([heldBy(t, "a"), heldBy(t, "b")]).toEqual([0, 0]);
    const stepOf = (id: ItemId) => projectBoard(t.session.view().plan, t.session.view().derived).columnOf.get(id);
    const before = stepOf("a");
    ask(ROW[view]("b"));
    expect(stepOf("b")).toBe(before);
    expect([...document.querySelectorAll('[data-row^="step:"][aria-checked="true"]')]).toHaveLength(1);
    fireEvent.click(one('[data-row^="step:"][aria-checked="false"]'), { detail: 0 });
    expect([stepOf("a") === before, stepOf("a") === stepOf("b")]).toEqual([false, true]);
    undo();
    expect([stepOf("a"), stepOf("b")]).toEqual([before, before]);
    ask(ROW[view]("b"));
    choose("Delete");
    expect(childrenOf(t, "g")).toEqual(["m"]);
    undo();
    expect(childrenOf(t, "g")).toEqual(["a", "b", "m"]);
  });

  it("says how many left the plan meanwhile", async () => {
    const t = await wide(view);
    const fresh = made(t, "task");
    pick("a", "b", fresh);
    ask(ROW[view]("a"));
    undoInPlan(t);
    choose("Delete");
    expect([childrenOf(t, "g"), toasts()]).toEqual([["m"], ["2 tasks moved to the Trash. 1 item was left out because it is no longer in the plan. Undo brings them back."]]);
  });

  it("selects the one task it is asked for outside the selection", async () => {
    await wide(view);
    pick("a", "b");
    ask(ROW[view]("c"));
    expect([rows()[0], uiNow().selected, uiNow().picked.size]).toEqual(["Open", "c", 0]);
  });
});

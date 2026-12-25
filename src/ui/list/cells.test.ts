import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { LOG_STYLE } from "../../domain/dates";
import type { PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { DATE_UNREADABLE, DUR_NOT_WHOLE } from "../copy";
import { canEdit, cellText, choiceGone, nextCell, peopleWith, readCell, readPeople, toggled, type CellRead, type EditCol, type TextCol } from "./cells";
import { COLUMNS, rowContext, type RowContext } from "./columns";
import type { ColumnId } from "./prefs";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const SEED: readonly SeedItem[] = [
  { id: "G", name: "Site", kind: "group" },
  { id: "a", name: "Pour footings", parent: "G", start: "2026-11-02", dur: 3, progress: 40 },
  { id: "m", name: "Dome set", kind: "milestone", parent: "G", start: "2026-11-20" },
  { id: "u", name: "Undated", dur: 2, horizon: "next" },
  { id: "d", name: "Done one", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
];

const made = async (): Promise<TestSession> => {
  const t = await testSession(SEED);
  sessions.push(t.session);
  return t;
};

const ctxOf = (s: PlanSession): RowContext => rowContext(s.view(), (id) => s.note(id).toString(), null, LOG_STYLE);

const editable = (ctx: RowContext, id: string): ColumnId[] => COLUMNS.map((c) => c.id).filter((col) => canEdit(ctx, id, col));

const read = (ctx: RowContext, item: string, col: TextCol, text: string): CellRead => readCell(ctx, { item, col }, cellText(ctx, { item, col }), text, LOG_STYLE);

describe("canEdit", () => {
  it("offers the cells each kind of item can change", async () => {
    const ctx = ctxOf((await made()).session);
    expect(editable(ctx, "a")).toEqual(["name", "step", "assignees", "start", "end", "days", "progress", "group"]);
    expect(editable(ctx, "m")).toEqual(["name", "step", "assignees", "start", "group"]);
    expect(editable(ctx, "u")).toEqual(["name", "step", "assignees", "start", "days", "progress", "group"]);
  });

  it("offers nothing for an item in an open delete choice, in the Trash, or gone", async () => {
    const { t, p } = await deleteClash();
    sessions.push(t.session, p.session);
    const ctx = ctxOf(t.session);
    expect(ctx.ghosts.has("A")).toBe(true);
    expect([editable(ctx, "A"), editable(ctx, "never")]).toEqual([[], []]);
    act(() => void t.session.apply({ t: "trash", items: ["B"] }));
    expect(editable(ctxOf(t.session), "B")).toEqual([]);
  });
});

describe("cellText", () => {
  it("gives the stored value as it is typed", async () => {
    const ctx = ctxOf((await made()).session);
    const text = (item: string, cols: readonly TextCol[]): string[] => cols.map((col) => cellText(ctx, { item, col }));
    expect(text("a", ["name", "start", "end", "days", "progress"])).toEqual(["Pour footings", "2026-11-02", "2026-11-04", "3", "40"]);
    expect(text("u", ["start", "days"])).toEqual(["", "2"]);
  });
});

describe("readCell", () => {
  it("has nothing to write for the text it opened with, or the value the plan has by now", async () => {
    const t = await made();
    const ctx = ctxOf(t.session);
    expect(read(ctx, "a", "name", " Pour footings ")).toEqual({ k: "same" });
    expect(read(ctx, "u", "start", "")).toEqual({ k: "same" });
    expect(read(ctx, "a", "days", "03")).toEqual({ k: "same" });
    expect(readCell(ctx, { item: "a", col: "name" }, "Footings", "Pour footings", LOG_STYLE)).toEqual({ k: "same" });
  });

  it("does not write back an old value when nothing was typed", async () => {
    const t = await made();
    act(() => void t.session.apply({ t: "rename", item: "a", name: "Pour piers" }));
    expect(readCell(ctxOf(t.session), { item: "a", col: "name" }, "Pour footings", "Pour footings", LOG_STYLE)).toEqual({ k: "same" });
  });

  it("writes one change for each column", async () => {
    const ctx = ctxOf((await made()).session);
    expect(read(ctx, "a", "name", "Pour piers")).toEqual({ k: "write", intent: { t: "rename", item: "a", name: "Pour piers" } });
    expect(read(ctx, "a", "start", "2026-11-03")).toEqual({ k: "write", intent: { t: "schedule", item: "a", set: { start: "2026-11-03" } } });
    expect(read(ctx, "a", "start", "")).toEqual({ k: "write", intent: { t: "schedule", item: "a", set: { start: null } } });
    expect(read(ctx, "a", "end", "2026-11-06")).toEqual({ k: "write", intent: { t: "resize", item: "a", dur: 5 } });
    expect(read(ctx, "a", "days", "5")).toEqual({ k: "write", intent: { t: "resize", item: "a", dur: 5 } });
    expect(read(ctx, "u", "days", "5")).toEqual({ k: "write", intent: { t: "schedule", item: "u", set: { dur: 5 } } });
    expect(read(ctx, "a", "progress", "55")).toEqual({ k: "write", intent: { t: "schedule", item: "a", set: { progress: 55 } } });
  });

  it("refuses what it cannot read, in the app's own sentences", async () => {
    const ctx = ctxOf((await made()).session);
    const refused = (message: string): CellRead => ({ k: "refused", message });
    expect(read(ctx, "a", "start", "2026-02-31")).toEqual(refused(DATE_UNREADABLE));
    expect(read(ctx, "a", "end", "")).toEqual(refused(DATE_UNREADABLE));
    expect(read(ctx, "a", "end", "2026-10-30")).toEqual(refused("The end cannot come before the start, 2 Nov."));
    expect(read(ctx, "a", "end", "2026-11-07")).toEqual(refused("7 Nov is not a working day. Pick a working day for the end."));
    expect(["", "2.5", "two"].map((text) => read(ctx, "a", "days", text))).toEqual([refused(DUR_NOT_WHOLE), refused(DUR_NOT_WHOLE), refused(DUR_NOT_WHOLE)]);
    expect(["", "half"].map((text) => read(ctx, "a", "progress", text))).toEqual([refused(refusal.progress), refused(refusal.progress)]);
  });
});

describe("readCell for a step and a group", () => {
  it("writes the chosen step", async () => {
    const ctx = ctxOf((await made()).session);
    expect([cellText(ctx, { item: "u", col: "step" }), read(ctx, "u", "step", "next")]).toEqual(["next", { k: "same" }]);
    expect(read(ctx, "u", "step", "later")).toEqual({ k: "write", intent: { t: "toStep", items: ["u"], step: "later" } });
  });

  it("puts the item after the last live one of the chosen group, or at the top level", async () => {
    const t = await made();
    const ctx = ctxOf(t.session);
    expect([cellText(ctx, { item: "a", col: "group" }), cellText(ctx, { item: "u", col: "group" })]).toEqual(["G", ""]);
    expect(read(ctx, "u", "group", "G")).toEqual({ k: "write", intent: { t: "place", item: "u", parent: "G", after: "m" } });
    expect(read(ctx, "m", "group", "")).toEqual({ k: "write", intent: { t: "place", item: "m", parent: null, after: "d" } });
    act(() => void t.session.apply({ t: "trash", items: ["m"] }));
    expect(read(ctxOf(t.session), "u", "group", "G")).toEqual({ k: "write", intent: { t: "place", item: "u", parent: "G", after: "a" } });
  });

  it("writes nothing to a step or a group that is gone", async () => {
    const t = await made();
    const gone = { k: "gone" };
    expect([read(ctxOf(t.session), "a", "step", "never"), read(ctxOf(t.session), "a", "group", "never")]).toEqual([gone, gone]);
    act(() => void t.session.apply({ t: "trash", items: ["G"] }));
    const ctx = ctxOf(t.session);
    expect([read(ctx, "u", "group", "G"), choiceGone(ctx, { item: "u", col: "group" }, "G"), choiceGone(ctx, { item: "u", col: "group" }, ""), choiceGone(ctx, { item: "u", col: "name" }, "x")]).toEqual([gone, true, false, false]);
  });
});

describe("the people ticked in a cell", () => {
  const crewed = async (): Promise<{ t: TestSession; ada: string; bo: string }> => {
    const t = await made();
    t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "cyan", after: null });
    const [ada] = t.session.view().people.people;
    t.session.apply({ t: "person", op: "add", name: "Bo", initials: "BO", colour: "lime", after: ada.id });
    const [, bo] = t.session.view().people.people;
    return { t, ada: ada.id, bo: bo.id };
  };

  it("are the stored ones with the changes made here", () => {
    const ticks = new Map([
      ["b", false],
      ["c", true],
    ]);
    expect([peopleWith(["a", "b"], ticks), peopleWith(["a", "c"], ticks), peopleWith([], ticks)]).toEqual([["a", "c"], ["a", "c"], ["c"]]);
  });

  it("lose a change that is taken back", () => {
    const on = toggled(["a"], new Map(), "b");
    const off = toggled(["a"], new Map(), "a");
    expect([[...on], [...off]]).toEqual([[["b", true]], [["a", false]]]);
    expect([[...toggled(["a"], on, "b")], [...toggled(["a"], off, "a")], [...toggled(["a", "b"], on, "b")]]).toEqual([[], [], [["b", false]]]);
  });

  it("write one list, and nothing without a change", async () => {
    const { t, ada, bo } = await crewed();
    t.session.apply({ t: "assignees", item: "a", people: [ada] });
    const held = ctxOf(t.session);
    expect(readPeople(held, "a", new Map())).toEqual({ k: "same" });
    expect(readPeople(held, "a", new Map([[ada, true]]))).toEqual({ k: "same" });
    expect(readPeople(held, "a", new Map([[bo, true]]))).toEqual({ k: "write", intent: { t: "assignees", item: "a", people: [ada, bo] } });
    expect(readPeople(held, "a", new Map([[ada, false]]))).toEqual({ k: "write", intent: { t: "assignees", item: "a", people: [] } });
  });

  it("are gone when a person ticked here was removed", async () => {
    const { t, bo } = await crewed();
    t.session.apply({ t: "person", op: "remove", person: bo, to: null });
    expect(readPeople(ctxOf(t.session), "a", new Map([[bo, true]]))).toEqual({ k: "gone" });
  });
});

describe("nextCell", () => {
  const ROWS = ["a", "m", "u"];
  const COLS: readonly ColumnId[] = ["name", "status", "start", "days"];
  const can = (id: string, col: ColumnId): col is EditCol => col !== "status" && !(id === "m" && col === "days");
  const go = (item: string, col: EditCol, move: Parameters<typeof nextCell>[3]): string | null => {
    const to = nextCell(ROWS, COLS, { item, col }, move, can);
    return to === null ? null : `${to.item}.${to.col}`;
  };

  it("goes down and up in one column, past rows that cannot be edited there", () => {
    expect([go("a", "name", "down"), go("a", "days", "down"), go("u", "days", "up")]).toEqual(["m.name", "u.days", "a.days"]);
  });

  it("goes to the next and the previous cell, and on to the next and the previous row", () => {
    expect([go("a", "name", "next"), go("a", "days", "next"), go("m", "start", "next"), go("m", "name", "prev"), go("a", "start", "prev")]).toEqual(["a.start", "m.name", "u.name", "a.days", "a.name"]);
  });

  it("ends at both ends", () => {
    expect([go("u", "name", "down"), go("a", "name", "up"), go("u", "days", "next"), go("a", "name", "prev")]).toEqual([null, null, null, null]);
  });

  it("goes nowhere from a row or a column that is not shown", () => {
    expect([go("gone", "name", "down"), go("a", "progress", "next")]).toEqual([null, null]);
  });
});

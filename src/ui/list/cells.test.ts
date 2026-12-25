import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { LOG_STYLE } from "../../domain/dates";
import type { PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { DATE_UNREADABLE, DUR_NOT_WHOLE } from "../copy";
import { canEdit, cellText, nextCell, readCell, type CellRead, type EditCol } from "./cells";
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

const read = (ctx: RowContext, item: string, col: EditCol, text: string): CellRead => readCell(ctx, { item, col }, cellText(ctx, { item, col }), text, LOG_STYLE);

describe("canEdit", () => {
  it("offers the cells each kind of item can change", async () => {
    const ctx = ctxOf((await made()).session);
    expect(editable(ctx, "a")).toEqual(["name", "start", "end", "days", "progress"]);
    expect(editable(ctx, "m")).toEqual(["name", "start"]);
    expect(editable(ctx, "u")).toEqual(["name", "start", "days", "progress"]);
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
    const text = (item: string, cols: readonly EditCol[]): string[] => cols.map((col) => cellText(ctx, { item, col }));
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

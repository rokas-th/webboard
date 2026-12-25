import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanSession } from "../../store/session";
import { testSession, type TestSession } from "../../test/session";
import type { ItemId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { BLANK_FILTER, filterMatcher, type Others, type PlanFilter } from "../filter/filter";
import { rowContext } from "../list/columns";
import { timelineRows, visibleRange, type RowFilter } from "./rows";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (...a: Parameters<typeof testSession>): Promise<TestSession> => {
  const t = await testSession(...a);
  sessions.push(t.session);
  return t;
};

const SEED = [
  { id: "g1", name: "G1", kind: "group" as const },
  { id: "a", name: "A", parent: "g1", start: "2026-11-10", dur: 2 },
  { id: "g2", name: "G2", kind: "group" as const, parent: "g1" },
  { id: "m", name: "M", kind: "milestone" as const, parent: "g2", start: "2026-11-12" },
  { id: "u", name: "U", parent: "g1" },
  { id: "b", name: "B", start: "2026-11-11", dur: 1 },
  { id: "x", name: "X", start: "2026-11-12", dur: 1 },
];

describe("timelineRows", () => {
  it("lists groups and scheduled items in tree order, with depth", async () => {
    const t = await made(SEED);
    expect(timelineRows(t.session.view(), new Set(), null)).toEqual([
      { id: "g1", depth: 0, kind: "group", aside: false },
      { id: "a", depth: 1, kind: "task", aside: false },
      { id: "g2", depth: 1, kind: "group", aside: false },
      { id: "m", depth: 2, kind: "milestone", aside: false },
      { id: "b", depth: 0, kind: "task", aside: false },
      { id: "x", depth: 0, kind: "task", aside: false },
    ]);
  });

  it("hides a collapsed group's children", async () => {
    const t = await made(SEED);
    expect(timelineRows(t.session.view(), new Set(["g2"]), null).map((r) => r.id)).toEqual(["g1", "a", "g2", "b", "x"]);
    expect(timelineRows(t.session.view(), new Set(["g1"]), null).map((r) => r.id)).toEqual(["g1", "b", "x"]);
  });

  it("leaves trashed items out and shows a delete choice's trashed item as a ghost", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "trash", items: ["b"] });
    const p = await t.peer("iphone");
    sessions.push(p.session);
    t.session.apply({ t: "trash", items: ["x"] });
    p.session.apply({ t: "rename", item: "x", name: "X2" });
    p.sync();
    const view = t.session.view();
    expect(view.choices.map((c) => c.kind)).toEqual(["delete"]);
    expect(timelineRows(view, new Set(), null).map((r) => [r.id, r.kind])).toEqual([
      ["g1", "group"],
      ["a", "task"],
      ["g2", "group"],
      ["m", "milestone"],
      ["x", "ghost"],
    ]);
  });
});

describe("timelineRows and gone items", () => {
  it("hides a trashed group's whole subtree", async () => {
    const t = await made(SEED);
    const v = t.session.view();
    const items = new Map([...v.plan.items].map(([id, i]) => [id, id === "g1" ? { ...i, trashed: true } : i]));
    expect(timelineRows({ ...v, plan: { ...v.plan, items } }, new Set(), null).map((r) => r.id)).toEqual(["b", "x"]);
    t.session.apply({ t: "trash", items: ["g1"] });
    expect(timelineRows(t.session.view(), new Set(), null).map((r) => r.id)).toEqual(["b", "x"]);
    t.session.apply({ t: "restore", items: ["g1"] });
    expect(timelineRows(t.session.view(), new Set(), null).map((r) => r.id)).toEqual(["g1", "a", "g2", "m", "b", "x"]);
  });
});

describe("timelineRows under a filter", () => {
  const FILTERED = [
    { id: "g1", name: "G1", kind: "group" as const },
    { id: "a", name: "A", parent: "g1", start: "2026-11-10", dur: 2 },
    { id: "g2", name: "G2", kind: "group" as const, parent: "g1" },
    { id: "m", name: "M", kind: "milestone" as const, parent: "g2", start: "2026-11-12" },
    { id: "g3", name: "G3", kind: "group" as const },
    { id: "u", name: "U", parent: "g3" },
    { id: "g4", name: "G4", kind: "group" as const },
    { id: "b", name: "B", start: "2026-11-11", dur: 1 },
  ];

  const filterOf = (view: PlanView, only: Partial<PlanFilter>, others: Others, keep: readonly ItemId[] = []): RowFilter => {
    const match = filterMatcher(rowContext(view, () => "", null, null), { ...BLANK_FILTER, ...only }, 1);
    if (match === null) throw new Error("fixture: a blank filter");
    return { match, others, keep: new Set(keep) };
  };

  const MILESTONES: Partial<PlanFilter> = { values: [{ f: "kind", v: "milestone" }] };
  const ids = (rows: ReturnType<typeof timelineRows>): ItemId[] => rows.map((r) => r.id);

  it("drops the tasks that do not fit and every group without one that does, empty groups included", async () => {
    const view = (await made(FILTERED)).session.view();
    expect(timelineRows(view, new Set(), filterOf(view, MILESTONES, "hide"))).toEqual([
      { id: "g1", depth: 0, kind: "group", aside: false },
      { id: "g2", depth: 1, kind: "group", aside: false },
      { id: "m", depth: 2, kind: "milestone", aside: false },
    ]);
  });

  it("keeps a group whose match is collapsed away or has no dates", async () => {
    const view = (await made(FILTERED)).session.view();
    expect(ids(timelineRows(view, new Set(["g1"]), filterOf(view, MILESTONES, "hide")))).toEqual(["g1"]);
    expect(ids(timelineRows(view, new Set(["g2"]), filterOf(view, MILESTONES, "hide")))).toEqual(["g1", "g2"]);
    expect(ids(timelineRows(view, new Set(), filterOf(view, { only: "unscheduled" }, "hide")))).toEqual(["g3"]);
  });

  it("keeps every row when the others are dimmed, sets the tasks that do not fit aside, and never a group", async () => {
    const view = (await made(FILTERED)).session.view();
    const rows = timelineRows(view, new Set(), filterOf(view, MILESTONES, "dim"));
    expect(ids(rows)).toEqual(ids(timelineRows(view, new Set(), null)));
    expect(ids(rows.filter((r) => r.aside))).toEqual(["a", "b"]);
  });

  it("gives an item to keep a normal row with the groups above it, in both modes", async () => {
    const view = (await made(FILTERED)).session.view();
    expect(ids(timelineRows(view, new Set(), filterOf(view, { only: "unscheduled" }, "hide", ["m"])))).toEqual(["g1", "g2", "m", "g3"]);
    expect(ids(timelineRows(view, new Set(), filterOf(view, MILESTONES, "hide", ["g4"])))).toEqual(["g1", "g2", "m", "g4"]);
    expect(ids(timelineRows(view, new Set(), filterOf(view, MILESTONES, "dim", ["a"])).filter((r) => r.aside))).toEqual(["b"]);
  });

  it("gives no row to an item to keep that is no longer in the plan", async () => {
    const view = (await made(FILTERED)).session.view();
    expect(ids(timelineRows(view, new Set(), filterOf(view, MILESTONES, "hide", ["nowhere"])))).toEqual(["g1", "g2", "m"]);
  });

  it("keeps an open delete choice and the groups above it", async () => {
    const t = await made(FILTERED);
    const p = await t.peer("iphone");
    sessions.push(p.session);
    t.session.apply({ t: "trash", items: ["a"] });
    p.session.apply({ t: "rename", item: "a", name: "A2" });
    p.sync();
    const view = t.session.view();
    expect(view.choices.map((c) => c.kind)).toEqual(["delete"]);
    expect(timelineRows(view, new Set(), filterOf(view, { only: "unscheduled" }, "hide")).map((r) => [r.id, r.kind])).toEqual([
      ["g1", "group"],
      ["a", "ghost"],
      ["g3", "group"],
    ]);
  });
});

describe("visibleRange", () => {
  it("mounts the rows in view plus the overscan", () => {
    expect(visibleRange(17000, 700, 1000)).toEqual([492, 529]);
    expect(visibleRange(0, 700, 10)).toEqual([0, 10]);
    expect(visibleRange(0, 700, 1000)).toEqual([0, 29]);
    expect(visibleRange(0, 700, 1000, 0)).toEqual([0, 21]);
    expect(visibleRange(34000, 700, 1000)).toEqual([992, 1000]);
    expect(visibleRange(0, 0, 0)).toEqual([0, 0]);
  });
});

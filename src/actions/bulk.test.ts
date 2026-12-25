import { describe, expect, it } from "vitest";
import type { ItemId } from "../domain/model";
import { projectBoard, stepModeOf } from "../domain/steps";
import { LogState } from "../log/state";
import type { Action, Write } from "../log/types";
import { childrenOf } from "../plan/project";
import { planRules } from "../plan/rules";
import { parseKey } from "../plan/units";
import { act } from "../test/act";
import { ctxOf } from "../test/planCtx";
import { buildAction } from "./build";
import { bulkAssign, bulkGroup, bulkMove, bulkPeople, bulkStep, bulkTrash, topMost, type Bulk } from "./bulk";
import { Refused, type Built, type Ctx } from "./intents";
import { buildUndo } from "./undo";

const TODAY = "2026-11-09";

const w = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const sched = (start: string | null, dur: number, status = "todo", progress = 0): unknown[] => [start, dur, status, progress, "later"];

const item = (id: string, kind: "task" | "milestone" | "group", name: string, parent: string | null, order: string, s?: unknown[], trashed = false): Write[] => [
  w(`e:${id}`, { k: kind, t: trashed }),
  w(`n:${id}`, name),
  ...(s === undefined ? [] : [w(`s:${id}`, s)]),
  w(`p:${id}`, [parent, order]),
];

const EIGHT = ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"];

const PLAN: Write[] = [
  w("pn", "MESA 1.0"),
  w("cw", [1, 2, 3, 4, 5]),
  w("cr", null),
  ...item("T1", "task", "Mirror test", null, "a0", sched("2026-11-16", 3)),
  ...item("T2", "task", "Dome survey", null, "a1", sched("2026-12-14", 3)),
  ...item("U", "task", "Lens order", null, "a2", sched(null, 3)),
  ...item("G", "group", "Commission", null, "a3"),
  ...item("C1", "task", "Dry run", "G", "a0", sched("2026-11-18", 2)),
  ...item("In", "group", "Night two", "G", "a1"),
  ...item("D1", "task", "Guide star", "In", "a0", sched("2026-11-19", 1)),
  ...item("D2", "task", "Star list", "In", "a1", sched(null, 1)),
  ...item("E", "group", "Archive", null, "a4"),
  ...item("M", "milestone", "First light", null, "a5", sched("2027-01-15", 0)),
  ...item("K", "task", "Site lease", null, "a6", sched("2026-11-02", 2, "done", 100)),
  ...item("X", "task", "Old", null, "a7", sched("2026-11-20", 2), true),
  w("l:T2>M", ["FS", 0]),
  w("pp:mira", { n: "Mira Okafor", i: "MO", c: "cyan", o: "a0" }),
  w("pp:ole", { n: "Ole Berg", i: "OB", c: "lime", o: "a1" }),
  ...EIGHT.map((id, n) => w(`pp:${id}`, { n: `Person ${n + 1}`, i: `P${n + 1}`, c: "sky", o: `b${n}` })),
  w("pa:T1", ["mira"]),
  w("pa:T2", EIGHT),
];

const STEPPED: Write[] = [...PLAN, w("ws:qa", { n: "QA", c: "amber", o: "a1V" }), w("wi:T1", "qa")];

const ctxFrom = (root: readonly Write[], ...rest: Action[]): Ctx => {
  const log = new LogState(planRules);
  expect(log.add([act("a0", [], root), ...rest]).refused).toEqual([]);
  return ctxOf(log, "d1", TODAY);
};

const plan = (): Ctx => ctxFrom(PLAN);

const stepped = (): Ctx => ctxFrom(STEPPED);

const built = (ctx: Ctx, bulk: Bulk): Built => {
  if (bulk.intent === null) throw new Error("the bulk edit changes nothing");
  return buildAction(ctx, bulk.intent);
};

const applied = (ctx: Ctx, b: Built): Ctx => {
  expect(ctx.log.add([b.action]).refused).toEqual([]);
  return ctxOf(ctx.log, ctx.dev, TODAY, ctx.devices);
};

const kindsOf = (b: Built): string[] => [...new Set(b.action.w.map((x) => parseKey(x.u).kind))].sort();

const names = (ctx: Ctx, parent: ItemId | null): string[] => childrenOf(ctx.view.plan, parent).map((i) => i.name);

const NOTHING: Bulk = { intent: null, count: 0, skipped: [] };

describe("topMost", () => {
  it("drops what a picked group carries, child and grandchild, and repeats", () => {
    const p = plan().view.plan;
    expect(topMost(p, ["D1", "G", "C1", "T1", "In", "T1"])).toEqual(["G", "T1"]);
    expect(topMost(p, ["D1", "In", "C1"])).toEqual(["In", "C1"]);
    expect(topMost(p, ["D1", "D2"])).toEqual(["D1", "D2"]);
    expect(topMost(p, ["D1", "G"])).toEqual(["G"]);
    expect(topMost(p, [])).toEqual([]);
  });

  it("throws for an item that is not in the plan", () => {
    expect(() => topMost(plan().view.plan, ["zz"])).toThrow("Item zz is not in this plan");
  });
});

describe("bulkStep", () => {
  it("takes the tasks, leaves groups out and does not count the ones already there", () => {
    const ctx = stepped();
    const bulk = bulkStep(ctx.view, ["T2", "G", "C1", "T1", "T2"], "qa");
    expect(bulk).toEqual({ intent: { t: "toStep", items: ["T2", "C1"], step: "qa" }, count: 2, skipped: [{ id: "G", reason: "group" }] });
    expect(built(ctx, bulk).action.lbl).toBe("Moved 2 items to “QA”");
  });

  it("leaves a milestone with predecessors out into the completing step and out of done, and takes it elsewhere", () => {
    const ctx = stepped();
    expect(bulkStep(ctx.view, ["T1", "M", "K"], "done")).toEqual({ intent: { t: "toStep", items: ["T1"], step: "done" }, count: 1, skipped: [{ id: "M", reason: "milestoneStatus" }] });
    expect(bulkStep(ctx.view, ["M"], "qa")).toEqual({ intent: { t: "toStep", items: ["M"], step: "qa" }, count: 1, skipped: [] });
    const done = ctxFrom(STEPPED, act("a1", ["a0"], [w("s:T2", sched("2026-12-14", 3, "done", 100))]));
    expect(done.view.derived.status.get("M")).toBe("done");
    expect(bulkStep(done.view, ["M", "K"], "qa")).toEqual({ intent: { t: "toStep", items: ["K"], step: "qa" }, count: 1, skipped: [{ id: "M", reason: "milestoneStatus" }] });
  });

  it("reads the step a plan by dates shows, not the stored one, and switches it to steps once", () => {
    const ctx = plan();
    expect(ctx.view.derived.horizon.get("T1")).toBe("now");
    const bulk = bulkStep(ctx.view, ["T1", "T2", "C1"], "now");
    expect(bulk).toEqual({ intent: { t: "toStep", items: ["T2"], step: "now" }, count: 1, skipped: [] });
    const b = built(ctx, bulk);
    expect(b.sentences).toEqual(["Cards now keep their steps. Undo goes back to dates."]);
    const after = applied(ctx, b);
    expect(stepModeOf(after.view.plan)).toBe("steps");
    expect(projectBoard(after.view.plan, after.view.derived).columnOf.get("T2")).toBe("now");
  });

  it("has no intent when all are left out or unchanged", () => {
    expect(bulkStep(stepped().view, ["G", "M"], "done")).toEqual({
      intent: null,
      count: 0,
      skipped: [
        { id: "G", reason: "group" },
        { id: "M", reason: "milestoneStatus" },
      ],
    });
    expect(bulkStep(stepped().view, ["T1"], "qa")).toEqual(NOTHING);
    expect(bulkStep(stepped().view, [], "qa")).toEqual(NOTHING);
  });

  it("throws for a step that is not in the plan, and refuses an item in the Trash", () => {
    expect(() => bulkStep(stepped().view, ["T1"], "zz")).toThrow("Step zz is not in this plan");
    expect(() => bulkStep(stepped().view, ["T1", "X"], "now")).toThrow(new Refused("“Old” is in the Trash. Restore it first."));
  });
});

describe("bulkPeople", () => {
  it("gives each task its own people in one action, full ones too, and leaves groups and unchanged tasks out", () => {
    const ctx = plan();
    const bulk = bulkPeople(ctx.view, [
      { item: "T1", people: ["ole"] },
      { item: "T2", people: [...EIGHT.slice(1), "ole"] },
      { item: "C1", people: [...EIGHT, "ole"] },
      { item: "U", people: [] },
      { item: "G", people: ["ole"] },
    ]);
    expect(bulk).toEqual({
      intent: {
        t: "assigneesAll",
        sets: [
          { item: "T1", people: ["ole"] },
          { item: "T2", people: [...EIGHT.slice(1), "ole"] },
        ],
      },
      count: 2,
      skipped: [
        { id: "C1", reason: "assigneesFull" },
        { id: "G", reason: "group" },
      ],
    });
    const after = applied(ctx, built(ctx, bulk));
    expect(after.view.plan.people.assignees.get("T1")).toEqual(["ole"]);
  });
});

describe("bulkAssign", () => {
  it("adds the person, keeps the others and leaves full tasks and groups out", () => {
    const ctx = plan();
    const bulk = bulkAssign(ctx.view, ["T1", "T2", "G", "U", "U"], "ole", true);
    expect(bulk).toEqual({
      intent: { t: "assign", items: ["T1", "U"], person: "ole" },
      count: 2,
      skipped: [
        { id: "T2", reason: "assigneesFull" },
        { id: "G", reason: "group" },
      ],
    });
    const after = applied(ctx, built(ctx, bulk));
    expect(after.view.plan.people.assignees.get("T1")).toEqual(["mira", "ole"]);
  });

  it("does not count or name the ones that already hold the person, full or not", () => {
    expect(bulkAssign(plan().view, ["T1", "U"], "mira", true)).toEqual({ intent: { t: "assign", items: ["U"], person: "mira" }, count: 1, skipped: [] });
    expect(bulkAssign(plan().view, ["T2"], "p1", true)).toEqual(NOTHING);
  });

  it("takes a person away from the ones that hold them", () => {
    const ctx = plan();
    const bulk = bulkAssign(ctx.view, ["T1", "T2", "U"], "p1", false);
    expect(bulk).toEqual({ intent: { t: "unassign", items: ["T2"], person: "p1" }, count: 1, skipped: [] });
    expect(built(ctx, bulk).action.w).toEqual([w("pa:T2", EIGHT.slice(1))]);
  });

  it("clears all for nobody, a removed person included", () => {
    const ctx = ctxFrom([...PLAN, w("pa:C1", ["mira"])], act("a1", ["a0"], [w("pp:mira", null)]));
    const bulk = bulkAssign(ctx.view, ["T1", "T2", "U", "G", "C1"], null, false);
    expect(bulk.count).toBe(3);
    expect(bulk.skipped).toEqual([{ id: "G", reason: "group" }]);
    const b = built(ctx, bulk);
    expect(b.action.w).toEqual([w("pa:T1", null), w("pa:T2", null), w("pa:C1", null)]);
    expect(b.action.lbl).toBe("Changed the assignees of 3 items");
    expect(bulkAssign(ctx.view, ["U"], null, false)).toEqual(NOTHING);
  });

  it("throws for a person who is not in the plan", () => {
    expect(() => bulkAssign(plan().view, ["T1"], "nobody", true)).toThrow("Person nobody is not in this plan");
  });
});

describe("bulkMove", () => {
  it("moves the dated ones and leaves the undated out, a group without dates too", () => {
    const ctx = plan();
    const bulk = bulkMove(ctx.view, ["T1", "U", "K", "E"], 1);
    expect(bulk).toEqual({
      intent: { t: "move", items: ["T1", "K"], days: 1 },
      count: 2,
      skipped: [
        { id: "U", reason: "noDates" },
        { id: "E", reason: "noDates" },
      ],
    });
    expect(built(ctx, bulk).action.lbl).toBe("Moved 2 items later by 1 working day");
  });

  it("moves each dated task once when a group and its child are picked, and counts the tasks it moves", () => {
    const ctx = plan();
    const bulk = bulkMove(ctx.view, ["G", "C1", "T1", "D2"], 2);
    expect(bulk).toEqual({ intent: { t: "move", items: ["G", "C1", "T1"], days: 2 }, count: 3, skipped: [{ id: "D2", reason: "noDates" }] });
    const b = built(ctx, bulk);
    expect(b.action.lbl).toBe("Moved 3 items later by 2 working days");
    expect(b.action.w.map((x) => [x.u, (x.v as unknown[])[0]])).toEqual([
      ["s:C1", "2026-11-20"],
      ["s:D1", "2026-11-23"],
      ["s:T1", "2026-11-18"],
    ]);
  });

  it("moves by a week of a six-day calendar to the same weekday", () => {
    const ctx = ctxFrom(PLAN.map((x) => (x.u === "cw" ? w("cw", [1, 2, 3, 4, 5, 6]) : x)));
    const b = built(ctx, bulkMove(ctx.view, ["T1"], ctx.view.plan.calendar.workdays.length));
    expect(b.action.w).toEqual([w("s:T1", sched("2026-11-23", 3))]);
  });

  it("has no intent when nothing has dates", () => {
    expect(bulkMove(plan().view, ["U"], 1)).toEqual({ intent: null, count: 0, skipped: [{ id: "U", reason: "noDates" }] });
  });
});

describe("bulkGroup", () => {
  it("moves a group once with its picked child inside, in plan order", () => {
    const ctx = plan();
    const bulk = bulkGroup(ctx.view, ["T2", "D1", "In", "T1"], "E");
    expect(bulk).toEqual({ intent: { t: "placeAll", items: ["T2", "In", "T1"], parent: "E" }, count: 3, skipped: [] });
    const b = built(ctx, bulk);
    expect(b.action.lbl).toBe("Moved 3 items into “Archive”");
    const after = applied(ctx, b);
    expect(names(after, "E")).toEqual(["Mirror test", "Dome survey", "Night two"]);
    expect(names(after, "In")).toEqual(["Guide star", "Star list"]);
  });

  it("leaves out the target and the groups around it, and still moves what was picked inside them", () => {
    const ctx = plan();
    const bulk = bulkGroup(ctx.view, ["G", "In", "C1", "T1", "D1"], "In");
    expect(bulk).toEqual({
      intent: { t: "placeAll", items: ["C1", "T1"], parent: "In" },
      count: 2,
      skipped: [
        { id: "G", reason: "selfParent" },
        { id: "In", reason: "selfParent" },
      ],
    });
    expect(names(applied(ctx, built(ctx, bulk)), "In")).toEqual(["Guide star", "Star list", "Mirror test", "Dry run"]);
  });

  it("does not count the ones already in the group, and moves out of a group", () => {
    const ctx = plan();
    expect(bulkGroup(ctx.view, ["C1", "In", "D1"], "G")).toEqual(NOTHING);
    expect(bulkGroup(ctx.view, ["G"], "G")).toEqual({ intent: null, count: 0, skipped: [{ id: "G", reason: "selfParent" }] });
    expect(bulkGroup(ctx.view, ["T1", "C1"], null)).toEqual({ intent: { t: "placeAll", items: ["C1"], parent: null }, count: 1, skipped: [] });
  });
});

describe("bulkTrash", () => {
  it("trashes a group once, so restoring it brings a picked child back", () => {
    const ctx = plan();
    const bulk = bulkTrash(ctx.view, ["C1", "G", "T1", "D1"]);
    expect(bulk).toEqual({ intent: { t: "trash", items: ["G", "T1"] }, count: 2, skipped: [] });
    const after = applied(ctx, built(ctx, bulk));
    const back = applied(after, buildAction(after, { t: "restore", items: ["G"] }));
    expect(["G", "C1", "D1"].map((id) => back.view.plan.items.get(id)?.trashed)).toEqual([false, false, false]);
    expect(back.view.derived.status.has("C1")).toBe(true);
  });

  it("does not count what is already in the Trash", () => {
    expect(bulkTrash(plan().view, ["X", "T1"])).toEqual({ intent: { t: "trash", items: ["T1"] }, count: 1, skipped: [] });
    expect(bulkTrash(plan().view, ["X"])).toEqual(NOTHING);
  });
});

describe("bulk edits", () => {
  it("write only the unit kinds single edits write, and one undo takes each back", () => {
    const edits: readonly (readonly [string[], (ctx: Ctx) => Bulk])[] = [
      [["p"], (ctx) => bulkGroup(ctx.view, ["T1", "In", "U"], "E")],
      [["pa"], (ctx) => bulkAssign(ctx.view, ["T1", "T2"], null, false)],
      [["pa"], (ctx) => bulkAssign(ctx.view, ["T1", "U"], "ole", true)],
      [["e"], (ctx) => bulkTrash(ctx.view, ["T1", "G"])],
      [["s"], (ctx) => bulkMove(ctx.view, ["T1", "G"], 1)],
      [["wi"], (ctx) => bulkStep(ctx.view, ["T1", "T2"], "next")],
    ];
    edits.forEach(([kinds, edit]) => {
      const ctx = stepped();
      const b = built(ctx, edit(ctx));
      expect(kindsOf(b)).toEqual(kinds);
      const after = applied(ctx, b);
      expect(after.view.plan).not.toEqual(ctx.view.plan);
      expect(applied(after, buildUndo(after, b.action.id)).view.plan).toEqual(ctx.view.plan);
    });
  });
});

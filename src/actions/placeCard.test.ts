import { describe, expect, it } from "vitest";
import type { ItemId, StepId } from "../domain/model";
import { projectBoard, stepModeOf } from "../domain/steps";
import { LogState } from "../log/state";
import type { Action, Write } from "../log/types";
import { planRules } from "../plan/rules";
import { act } from "../test/act";
import { ctxOf } from "../test/planCtx";
import { buildAction } from "./build";
import { refusal } from "./copy";
import { Refused, type Ctx, type Intent } from "./intents";
import { buildUndo } from "./undo";

const TODAY = "2026-11-09";

const w = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const task = (id: string, order: string, start: string | null, status = "todo", horizon = "now"): Write[] => [
  w(`e:${id}`, { k: "task", t: false }),
  w(`n:${id}`, id),
  w(`s:${id}`, [start, 2, status, status === "done" ? 100 : 0, horizon]),
  w(`p:${id}`, [null, order]),
];

const DATES: Write[] = [
  w("pn", "MESA 1.0"),
  w("cw", [1, 2, 3, 4, 5]),
  w("cr", null),
  ...task("A", "a0", "2026-11-10"),
  ...task("B", "a1", "2026-11-11"),
  ...task("C", "a2", "2026-11-12"),
  ...task("N", "a3", null, "todo", "next"),
  ...task("D1", "a4", "2026-11-02", "done"),
  ...task("D2", "a5", "2026-11-03", "done"),
];

const STEPS: Write[] = [...DATES, ...["A", "B", "C"].map((id) => w(`wi:${id}`, "now")), w("wi:N", "next"), w("wi:D1", "done"), w("wi:D2", "done")];

const ctxFrom = (root: readonly Write[]): Ctx => {
  const log = new LogState(planRules);
  expect(log.add([act("a0", [], root)]).refused).toEqual([]);
  return ctxOf(log, "d1", TODAY);
};

const place = (item: ItemId, step: StepId, before: ItemId | null): Intent => ({ t: "placeCard", item, step, before });

const add = (ctx: Ctx, ...actions: Action[]): Ctx => {
  expect(ctx.log.add(actions).refused).toEqual([]);
  return ctxOf(ctx.log, ctx.dev, TODAY, ctx.devices);
};

const run = (ctx: Ctx, intent: Intent): { ctx: Ctx; action: Action } => {
  const { action } = buildAction(ctx, intent);
  return { ctx: add(ctx, action), action };
};

const column = (ctx: Ctx, step: StepId): ItemId[] =>
  projectBoard(ctx.view.plan, ctx.view.derived)
    .columns.filter((c) => c.step !== null && c.step.id === step)
    .flatMap((c) => c.items.map((i) => i.id));

const kinds = (a: Action): string[] => [...new Set(a.w.map((x) => x.u.split(":")[0]))].sort();

const refused = (ctx: Ctx, intent: Intent): string => {
  try {
    buildAction(ctx, intent);
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  throw new Error("expected a refusal");
};

describe("placeCard in the card's own column", () => {
  it("writes ranks only, keeps a by-dates plan by dates, and one undo and redo replay it", () => {
    const start = ctxFrom(DATES);
    const done = run(start, place("C", "now", "A"));
    expect(kinds(done.action)).toEqual(["wr"]);
    expect(done.action.lbl).toBe("Reordered “C”");
    expect(stepModeOf(done.ctx.view.plan)).toBe("dates");
    expect(column(done.ctx, "now")).toEqual(["C", "A", "B"]);
    const undo = buildUndo(done.ctx, done.action.id).action;
    const back = add(done.ctx, undo);
    expect(undo.w.map((x) => x.u)).toEqual([`a:${done.action.id}`]);
    expect(back.view.plan).toEqual(ctxFrom(DATES).view.plan);
    expect(column(add(back, buildUndo(back, undo.id).action), "now")).toEqual(["C", "A", "B"]);
  });

  it("writes one rank once the column is ranked, and leaves the outline alone", () => {
    const first = run(ctxFrom(STEPS), place("C", "now", "A"));
    const second = run(first.ctx, place("B", "now", "A"));
    expect(second.action.w.map((x) => x.u)).toEqual(["wr:B"]);
    expect(column(second.ctx, "now")).toEqual(["C", "B", "A"]);
    expect([...second.ctx.view.plan.items].map(([id, i]) => [id, i.place])).toEqual([...ctxFrom(STEPS).view.plan.items].map(([id, i]) => [id, i.place]));
  });

  it("refuses its own place with nothing to change, before the next card and at the end", () => {
    expect(refused(ctxFrom(STEPS), place("A", "now", "B"))).toBe(refusal.nothing);
    expect(refused(ctxFrom(STEPS), place("C", "now", null))).toBe(refusal.nothing);
  });

  it("throws on a neighbour of another column", () => {
    expect(() => buildAction(ctxFrom(STEPS), place("A", "now", "N"))).toThrow("card N is not another card of step now");
  });

  it("reorders the completing column and ranks its done part only", () => {
    const stranded: Write[] = [...STEPS.filter((x) => x.u !== "wi:C"), w("wi:C", "done")];
    const ctx = ctxFrom(stranded);
    expect(column(ctx, "done")).toEqual(["C", "D1", "D2"]);
    const done = run(ctx, place("D2", "done", "C"));
    expect(done.action.w.map((x) => x.u).sort()).toEqual(["wr:D1", "wr:D2"]);
    expect(column(done.ctx, "done")).toEqual(["C", "D2", "D1"]);
    expect(refused(ctx, place("C", "done", null))).toBe(refusal.nothing);
  });
});

describe("placeCard into another column", () => {
  it.each([
    ["steps", STEPS],
    ["dates", DATES],
  ])("moves as toStep does and lands at the slot in one undoable action, plan by %s", (_mode, root) => {
    const plain = buildAction(ctxFrom(root), { t: "toStep", items: ["N"], step: "now" }).action;
    const done = run(ctxFrom(root), place("N", "now", "B"));
    expect(done.action.lbl).toBe(plain.lbl);
    expect(done.action.w.filter((x) => !x.u.startsWith("wr:"))).toEqual(plain.w);
    expect(stepModeOf(done.ctx.view.plan)).toBe("steps");
    expect(column(done.ctx, "now")).toEqual(["A", "N", "B", "C"]);
    expect(column(done.ctx, "next")).toEqual([]);
    const back = add(done.ctx, buildUndo(done.ctx, done.action.id).action);
    expect(back.view.plan).toEqual(ctxFrom(root).view.plan);
  });

  it("completes a card dropped into the completing column, at its slot in the done part", () => {
    const done = run(ctxFrom(STEPS), place("A", "done", "D2"));
    expect(done.ctx.view.plan.items.get("A")?.schedule?.status).toBe("done");
    expect(column(done.ctx, "done")).toEqual(["D1", "A", "D2"]);
  });

  it("writes no rank into an empty column", () => {
    const emptied = run(ctxFrom(STEPS), { t: "toStep", items: ["N"], step: "now" }).ctx;
    expect(run(emptied, place("A", "next", null)).action.w.map((x) => x.u)).toEqual(["wi:A"]);
  });
});

describe("two devices", () => {
  it("rank one card differently and agree with no choice; undoing the last one gives the other's place back", () => {
    const base = run(ctxFrom(STEPS), place("C", "now", "A")).ctx;
    const mac = buildAction(base, place("B", "now", "C")).action;
    const phone = buildAction(ctxOf(base.log.fork(), "d2", TODAY), place("B", "now", "A")).action;
    const both = [
      [mac, phone],
      [phone, mac],
    ].map((actions) => add(ctxOf(base.log.fork(), "d1", TODAY), ...actions));
    expect(both.map((c) => c.view.choices)).toEqual([[], []]);
    expect(both[0].view.plan).toEqual(both[1].view.plan);
    const last = both[0].log.unit("wr:B")?.from;
    const places = new Map([
      [mac.id, ["B", "C", "A"]],
      [phone.id, ["C", "B", "A"]],
    ]);
    expect(column(both[0], "now")).toEqual(places.get(last ?? ""));
    const owner = last === mac.id ? "d1" : "d2";
    const other = last === mac.id ? phone.id : mac.id;
    const at = ctxOf(both[0].log, owner, TODAY);
    const back = add(at, buildUndo(at, last ?? "").action);
    expect(back.view.choices).toEqual([]);
    expect(column(back, "now")).toEqual(places.get(other));
  });
});

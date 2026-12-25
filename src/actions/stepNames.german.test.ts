import { afterEach, describe, expect, it, vi } from "vitest";
import type { StepId } from "../domain/model";
import { guessColumns } from "../import/table/columns";
import { readRows } from "../import/table/read";
import { parseTable } from "../import/table/text";
import { LogState } from "../log/state";
import type { Action, Write } from "../log/types";
import { planRules } from "../plan/rules";
import type { PlanSession } from "../store/session";
import { act } from "../test/act";
import { ctxOf } from "../test/planCtx";
import { testSession } from "../test/session";
import { T } from "../text";
import { buildAction } from "./build";
import { refusal } from "./copy";
import type { Ctx, Intent } from "./intents";
import { placeRows } from "./table";
import { buildUndo } from "./undo";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const w = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const ROOT: Write[] = [
  w("pn", "MESA 1.0"),
  w("cw", [1, 2, 3, 4, 5]),
  w("cr", null),
  w("e:A", { k: "task", t: false }),
  w("n:A", "Lens order"),
  w("s:A", [null, 3, "todo", 0, "now"]),
  w("p:A", [null, "a0"]),
];

const mac = { dev: "d1" };
const iph = { dev: "d2" };

const ctxFrom = (...rest: Action[]): Ctx => {
  const log = new LogState(planRules);
  expect(log.add([act("a0", [], ROOT, mac), ...rest]).refused).toEqual([]);
  return ctxOf(log, "d1", "2026-11-09", new Map([["d1", "Mac"], ["d2", "iPhone"]]));
};

const refusedText = (ctx: Ctx, intent: Intent): string => {
  try {
    buildAction(ctx, intent);
  } catch (e) {
    if (e instanceof Error) return e.message;
    throw e;
  }
  throw new Error("the intent was not refused");
};

const rename = (step: StepId, name: string): Intent => ({ t: "step", op: "rename", step, name });

describe("steps nobody renamed, in German", () => {
  it("keep their English name in the plan and in History when something else changes", () => {
    const b = buildAction(ctxFrom(), { t: "step", op: "colour", step: "now", colour: "amber" });
    expect(b.action.w.find((x) => x.u === "ws:now")?.v).toEqual({ n: "Now", c: "amber", o: "a0" });
    expect(b.action.lbl).toContain("“Now”");
  });

  it("block both of their names for another step", () => {
    const taken = refusal.stepNameTaken("Jetzt");
    expect([taken.includes("Now"), refusedText(ctxFrom(), rename("later", "now")), refusedText(ctxFrom(), rename("later", "JETZT"))]).toEqual([false, taken, taken]);
  });

  it("are refused by their shown name", () => {
    const ctx = ctxFrom();
    expect(refusedText(ctx, { t: "step", op: "delete", step: "now", to: null })).toBe(refusal.stepNotEmpty("Jetzt", 1, 0));
    expect(refusedText(ctx, { t: "step", op: "completes", step: "now", completes: true })).toBe(refusal.stepHoldsOpen("Jetzt", 1));
    expect(refusedText(ctx, { t: "defaults", field: "step", value: "next" })).toBe(refusal.defaultStepByDates("Später"));
  });

  it("have their shown name in a line about what an undo kept", () => {
    const step = (c: string): Write => w("ws:later", { n: "Later", c, o: "a2" });
    const ctx = ctxFrom(act("m", ["a0"], [step("amber")], mac), act("i", ["m"], [step("lime")], iph));
    expect(buildUndo(ctx, "m").preview.kept).toEqual([T.actions.kept.changed({ k: "step", name: "Später", removed: false }, "iPhone")]);
  });

  it("have their shown name when a choice is settled, and their English one in History", () => {
    const step = (c: string): Write => w("ws:later", { n: "Later", c, o: "a2" });
    const ctx = ctxFrom(act("m", ["a0"], [step("amber")], mac), act("i", ["a0"], [step("lime")], iph));
    expect(ctx.view.choices).toHaveLength(1);
    const b = buildAction(ctx, { t: "step", op: "colour", step: "later", colour: "coral" });
    expect(b.toast).toContain(T.actions.sentence.settled({ k: "step", name: "Später", removed: false }));
    expect(b.action.lbl).toContain("“Later”");
  });

  it("are found in a table by both names and shown by the German one", async () => {
    const t = await testSession([{ id: "a", name: "Lens order", horizon: "next" }]);
    sessions.push(t.session);
    t.session.apply({ t: "step", op: "colour", step: "next", colour: "amber" });
    const table = parseTable("Name,Step\nA,Next\nB,als nächstes\nC,Später\nD,Erledigt");
    if (table === null) throw new Error("the test has no table");
    const placed = placeRows({ view: t.session.view(), into: "this", cachedHolidays: () => null }, readRows(table, guessColumns(table.head), "dmy"));
    expect([placed.rows.map((r) => r.cells.step), placed.problems]).toEqual([["Als Nächstes", "Als Nächstes", "Später", "Erledigt"], []]);
  });
});

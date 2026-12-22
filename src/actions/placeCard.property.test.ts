import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { derive } from "../domain/derive";
import type { ItemId } from "../domain/model";
import { projectBoard, stepModeOf, type BoardProjection } from "../domain/steps";
import { LogState } from "../log/state";
import { applyWrites, childrenOf } from "../plan/project";
import { planRules } from "../plan/rules";
import { parseKey } from "../plan/units";
import { CH_ZH } from "../test/fixtures/calendars";
import { ctxOf } from "../test/planCtx";
import { simulate, SIM_TODAY, type SimResult } from "../test/sim";
import { lostWrites, viewOf } from "../test/simChecks";
import { buildAction, initialAction } from "./build";
import { Refused, type Ctx, type Intent } from "./intents";
import { buildUndo } from "./undo";

const ids = vi.hoisted(() => {
  let n = 0;
  return {
    reset(): void {
      n = 0;
    },
    newId(): string {
      n += 1;
      return `id${String(n).padStart(9, "0")}`;
    },
  };
});

vi.mock("../log/ids", () => ({ newId: () => ids.newId() }));

const NUM_RUNS = 100;
const PARAMS = { numRuns: NUM_RUNS, seed: 20261222, endOnFailure: true };
const TIMEOUT = { timeout: 120_000 };

const memo = new Map<number, SimResult>();

const run = (seed: number): SimResult => {
  const known = memo.get(seed);
  if (known !== undefined) return known;
  ids.reset();
  const result = simulate(seed, { steps: true, ranks: true });
  memo.set(seed, result);
  return result;
};

const arbSeed = fc.integer({ min: 0, max: 2 ** 31 - 1 });

const property = (check: (sim: SimResult) => void): void => fc.assert(fc.property(arbSeed, (seed) => check(run(seed))), PARAMS);

const boardOf = (log: LogState): BoardProjection => {
  const v = viewOf(log);
  return projectBoard(v.plan, derive(v.plan, v.held, SIM_TODAY));
};

const idsIn = (board: BoardProjection, step: string | null): ItemId[] => board.columns.filter((c) => (c.step === null ? null : c.step.id) === step).flatMap((c) => c.items.map((i) => i.id));

describe("simulated devices placing cards", () => {
  it("agree on plan, choices and card order in every delivery order", TIMEOUT, () => {
    property((sim) => {
      const expected = viewOf(sim.shuffled);
      const board = boardOf(sim.shuffled);
      sim.devices.forEach((d) => {
        const v = viewOf(d.log);
        expect(v.plan).toEqual(expected.plan);
        expect(v.choices).toEqual(expected.choices);
        expect(boardOf(d.log)).toEqual(board);
      });
    });
  });

  it("raise no choice about a rank, lose no write, and undo through a: units only", TIMEOUT, () => {
    property((sim) => {
      const choices = [...sim.built.flatMap((b) => b.view.choices), ...viewOf(sim.shuffled).choices];
      expect(choices.flatMap((c) => c.units).filter((u) => parseKey(u).kind === "wr")).toEqual([]);
      expect(lostWrites(sim.shuffled)).toEqual([]);
      const undone = sim.built.filter((b) => b.kind === "undo" || b.kind === "redo" || b.kind === "revert");
      expect(undone.flatMap((b) => b.action.w).filter((x) => parseKey(x.u).kind !== "a")).toEqual([]);
    });
  });

  it("the runs exercise same-column and other-column drops in both modes, rank races and undone drops", TIMEOUT, () => {
    const sims = fc.sample(arbSeed, { numRuns: NUM_RUNS, seed: PARAMS.seed }).map(run);
    const count = (f: (s: SimResult) => boolean): number => sims.filter(f).length;
    const drop = (mode: string, moved: boolean) => (s: SimResult) =>
      s.built.some((b) => b.kind === "placeCard" && stepModeOf(b.view.plan) === mode && b.action.w.some((x) => parseKey(x.u).kind === "wi") === moved);
    const placed = (s: SimResult): Set<string> => new Set(s.built.filter((b) => b.kind === "placeCard").map((b) => b.action.id));
    const hits = {
      sameByDates: count(drop("dates", false)),
      sameBySteps: count(drop("steps", false)),
      otherByDates: count(drop("dates", true)),
      otherBySteps: count(drop("steps", true)),
      races: count((s) =>
        [...s.shuffled.units()].some(([u]) => {
          const writers = parseKey(u).kind === "wr" ? s.shuffled.writers(u) : [];
          return writers.some((a) => writers.some((b) => a !== b && !s.shuffled.seen(a, b) && !s.shuffled.seen(b, a)));
        }),
      ),
      undone: count((s) => s.built.some((b) => b.kind === "undo" && b.action.w.some((x) => placed(s).has(parseKey(x.u).arg)))),
    };
    console.info(`rank simulation coverage over ${NUM_RUNS} runs: ${JSON.stringify(hits)}`);
    Object.values(hits).forEach((n) => expect(n).toBeGreaterThanOrEqual(NUM_RUNS / 20));
  });
});

type Op = { k: "create" | "trash" | "restore" | "outline" | "toStep" | "place" | "qa"; a: number; b: number; c: number };

const arbOp: fc.Arbitrary<Op> = fc.record({
  k: fc.constantFrom("create", "trash", "restore", "outline", "toStep", "place", "place", "place", "qa"),
  a: fc.nat(1000),
  b: fc.nat(1000),
  c: fc.nat(1000),
});

const at = <T>(xs: readonly T[], n: number): T | null => (xs.length === 0 ? null : xs[n % xs.length]);

const intentOf = (ctx: Ctx, op: Op): Intent | null => {
  const { plan, derived } = ctx.view;
  const board = projectBoard(plan, derived);
  const cards = [...board.columnOf.keys()];
  const card = at(cards, op.a);
  const step = at(board.steps, op.b);
  if (op.k === "create") {
    const after = at([null, ...childrenOf(plan, null).map((i) => i.id)], op.a);
    return { t: "create", kind: "task", name: "Mirror", parent: null, after, start: op.b % 3 === 0 ? null : at(["2026-11-10", "2026-12-20", "2027-03-01"], op.b), dur: 1 };
  }
  if (op.k === "restore") {
    const gone = at([...plan.items.values()].filter((i) => i.trashed), op.a);
    return gone === null ? null : { t: "restore", items: [gone.id] };
  }
  if (op.k === "qa") return op.a % 4 === 0 ? { t: "step", op: "add", name: `QA ${op.b}`, colour: "amber", after: null } : null;
  if (card === null || step === null) return null;
  if (op.k === "trash") return { t: "trash", items: [card] };
  if (op.k === "outline") return { t: "place", item: card, parent: null, after: at([null, ...cards.filter((id) => id !== card)], op.b) };
  if (op.k === "toStep") return { t: "toStep", items: [card], step: step.id };
  return { t: "placeCard", item: card, step: step.id, before: at([null, ...idsIn(board, step.id).filter((id) => id !== card)], op.c) };
};

const built = (ctx: Ctx, intent: Intent) => {
  try {
    return buildAction(ctx, intent);
  } catch (e) {
    if (e instanceof Refused) return null;
    throw e;
  }
};

const now = (log: LogState): Ctx => ctxOf(log, "d1", SIM_TODAY);

const orders = (ctx: Ctx): [string | null, ItemId[]][] => projectBoard(ctx.view.plan, ctx.view.derived).columns.map((c) => [c.step === null ? null : c.step.id, c.items.map((i) => i.id)]);

describe("a board edited step by step", () => {
  it("lands every drop where it was aimed, moves no card on a create, and undo and redo restore the exact board", TIMEOUT, () => {
    const seen = { drops: 0, creates: 0, restores: 0 };
    fc.assert(
      fc.property(fc.array(arbOp, { minLength: 8, maxLength: 28 }), (ops) => {
        ids.reset();
        const log = new LogState(planRules);
        log.add([initialAction({ dev: "d1", ses: "s-d1", now: 0, name: "MESA 1.0", calendar: CH_ZH })]);
        ops.forEach((op) => {
          const ctx = now(log);
          const intent = intentOf(ctx, op);
          const b = intent === null ? null : built(ctx, intent);
          if (intent === null || b === null) return;
          const before = projectBoard(ctx.view.plan, ctx.view.derived);
          expect(log.add([b.action]).refused).toEqual([]);
          const after = now(log);
          const board = projectBoard(after.view.plan, after.view.derived);
          if (intent.t === "placeCard") {
            seen.drops += 1;
            const isDone = (id: ItemId): boolean => after.view.plan.items.get(id)?.schedule?.status === "done";
            const others = idsIn(before, intent.step).filter((id) => id !== intent.item);
            const wanted = intent.before === null ? others.length : others.indexOf(intent.before);
            const raw = [...others.slice(0, wanted), intent.item, ...others.slice(wanted)];
            const parted = board.completing?.id === intent.step ? [...raw.filter((id) => !isDone(id)), ...raw.filter(isDone)] : raw;
            expect(idsIn(board, intent.step)).toEqual(parted);
            const undo = buildUndo(after, b.action.id).action;
            const fork = log.fork();
            fork.add([undo]);
            expect(orders(now(fork))).toEqual(orders(ctx));
            expect(now(fork).view.plan).toEqual(ctx.view.plan);
            fork.add([buildUndo(now(fork), undo.id).action]);
            expect(orders(now(fork))).toEqual(orders(after));
          }
          if (intent.t === "create") {
            seen.creates += 1;
            const old = new Set(before.columnOf.keys());
            board.columns.forEach((c) => {
              const step = c.step === null ? null : c.step.id;
              expect(idsIn(board, step).filter((id) => old.has(id))).toEqual(idsIn(before, step));
            });
          }
          if (intent.t === "trash") {
            const back = { ...after, log: log.fork() };
            const restored = built(back, { t: "restore", items: intent.items });
            if (restored === null) throw new Error("the restore was refused");
            back.log.add([restored.action]);
            expect(orders(now(back.log))).toEqual(orders(ctx));
            seen.restores += 1;
          }
        });
      }),
      { numRuns: 300, seed: 20261222 },
    );
    console.info(`step by step coverage: ${JSON.stringify(seen)}`);
    Object.values(seen).forEach((n) => expect(n).toBeGreaterThan(100));
  });

  it("a reorder in a by-dates column never switches the plan to steps", TIMEOUT, () => {
    property((sim) => {
      sim.built
        .filter((b) => b.kind === "placeCard" && stepModeOf(b.view.plan) === "dates")
        .forEach((b) => {
          const before = projectBoard(b.view.plan, b.view.derived).columnOf;
          const target = applyWrites(b.view.plan, b.action.w);
          const after = projectBoard(target, derive(target, b.view.held, SIM_TODAY)).columnOf;
          const moved = [...before].some(([id, step]) => after.get(id) !== step);
          expect(stepModeOf(target)).toBe(moved ? "steps" : "dates");
        });
    });
  });
});

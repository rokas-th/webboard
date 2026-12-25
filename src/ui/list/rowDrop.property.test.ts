import fc from "fast-check";
import { describe, expect, it, vi } from "vitest";
import { buildAction } from "../../actions/build";
import { Refused, type Built, type Ctx, type Intent } from "../../actions/intents";
import { buildUndo } from "../../actions/undo";
import { LOG_STYLE } from "../../domain/dates";
import type { ItemId, Status } from "../../domain/model";
import type { LogState } from "../../log/state";
import { ctxOf } from "../../test/planCtx";
import { simulate, SIM_TODAY, type SimResult } from "../../test/sim";
import { searchMatcher } from "../search/match";
import { rowContext, type RowContext } from "./columns";
import { BLANK_FILTER, filterMatcher, type Only } from "../filter/filter";
import { listModel, type ListModel } from "./model";
import { DEFAULT_LIST_PREFS, type GroupBy, type ListPrefs } from "./prefs";
import { aimRow, nudgeRow, type RowAim, type RowSpot } from "./rowDrop";

const ids = vi.hoisted(() => {
  let n = 0;
  return {
    newId(): string {
      n += 1;
      return `id${String(n).padStart(9, "0")}`;
    },
  };
});

vi.mock("../../log/ids", () => ({ newId: () => ids.newId() }));

const memo = new Map<number, SimResult>();

const run = (seed: number): SimResult => {
  const known = memo.get(seed);
  if (known !== undefined) return known;
  const result = simulate(seed, { steps: true, ranks: true, people: true });
  memo.set(seed, result);
  return result;
};

interface Try {
  seed: number;
  group: GroupBy;
  only: Only;
  query: string | null;
  sorted: boolean;
  item: number;
  to: number;
  half: "before" | "after" | "head" | "up" | "down";
}

const arbTry: fc.Arbitrary<Try> = fc.record({
  seed: fc.integer({ min: 0, max: 80 }),
  group: fc.constantFrom<GroupBy>("outline", "step", "assignee", "none"),
  only: fc.constantFrom<Only>("any", "any", "open", "unscheduled"),
  query: fc.constantFrom(null, null, "a", "e"),
  sorted: fc.constantFrom(false, false, false, true),
  item: fc.nat(1000),
  to: fc.nat(1000),
  half: fc.constantFrom<Try["half"]>("before", "after", "before", "after", "head", "up", "down"),
});

interface Seen {
  ctx: RowContext;
  model: ListModel;
}

const readOf = (log: LogState, prefs: ListPrefs, { only, query }: Try): Seen => {
  const ctx = rowContext(ctxOf(log, "d1", SIM_TODAY).view, () => "", null, LOG_STYLE);
  return { ctx, model: listModel(ctx, prefs, { filter: filterMatcher(ctx, { ...BLANK_FILTER, only }, 1), kept: null, search: query === null ? null : searchMatcher(ctx, query) }) };
};

const sectionsOf = (model: ListModel): [string, ItemId[]][] => model.sections.map((s) => [s.key, [...s.rows]]);

const keyOf = (model: ListModel, id: ItemId): string | null => model.sections.find((s) => s.rows.includes(id))?.key ?? null;

const spotOf = (t: Try, model: ListModel): RowSpot => {
  if (t.half === "head") return { k: "head", section: model.sections[t.to % model.sections.length].key };
  return { k: "row", item: model.order[t.to % model.order.length], after: t.half === "after" };
};

const aimOf = (t: Try, prefs: ListPrefs, { ctx, model }: Seen, item: ItemId): RowAim =>
  t.half === "up" || t.half === "down" ? nudgeRow(ctx, prefs, model, item, t.half === "up" ? -1 : 1) : aimRow(ctx, prefs, model, item, spotOf(t, model));

const buildOrRefuse = (ctx: Ctx, intent: Intent): Built | null => {
  try {
    return buildAction(ctx, intent);
  } catch (e) {
    if (e instanceof Refused) return null;
    throw e;
  }
};

describe("dropping rows in random plans", () => {
  it("lands every row where the line was, moves no other row to another section, and one undo restores the plan", { timeout: 240_000 }, () => {
    const seen: Record<string, number> = {};
    const count = (k: string): void => {
      seen[k] = (seen[k] ?? 0) + 1;
    };
    fc.assert(
      fc.property(arbTry, (t) => {
        const prefs: ListPrefs = { ...DEFAULT_LIST_PREFS, group: t.group, sort: t.sorted ? [{ id: "name", dir: "asc" }] : [] };
        const { shuffled } = run(t.seed);
        const before = readOf(shuffled, prefs, t);
        if (before.model.order.length === 0) return;
        const item = before.model.order[t.item % before.model.order.length];
        const aim = aimOf(t, prefs, before, item);
        if (aim.k !== "move") {
          count(aim.k);
          return;
        }
        expect(before.ctx.ghosts.has(item)).toBe(false);
        expect((aim.line === null) !== (aim.lit === null)).toBe(true);
        const log = shuffled.fork();
        const built = buildOrRefuse(ctxOf(log, "d1", SIM_TODAY), aim.intent);
        if (built === null) {
          expect([aim.intent.t === "placeCard" || aim.intent.t === "toStep", before.ctx.view.plan.items.get(item)?.kind]).toEqual([true, "milestone"]);
          count("refused by the plan");
          return;
        }
        expect(log.add([built.action]).refused).toEqual([]);
        const after = readOf(log, prefs, t);
        const status = (r: Seen, id: ItemId): Status | undefined => r.ctx.view.derived.status.get(id);
        const followers = [...before.ctx.view.plan.items.values()].filter((i) => i.id !== item && status(before, i.id) !== status(after, i.id));
        if (followers.length > 0) {
          expect(followers.every((i) => i.kind !== "task")).toBe(true);
          count("a milestone followed");
          return;
        }
        const others = (m: ListModel): [string, ItemId][] => m.sections.flatMap((s) => s.rows.filter((id) => id !== item).map((id): [string, ItemId] => [s.key, id]));
        const target = aim.lit ?? keyOf(before.model, aim.line?.row ?? item);
        const settled = (rows: [string, ItemId][]): [string, ItemId][] => (t.group === "step" ? [...rows].sort((a, b) => a.join(" ").localeCompare(b.join(" "))) : rows);
        const targetRows = (rows: [string, ItemId][]): [string, ItemId][] => rows.filter(([key]) => key === target);
        const otherRows = (rows: [string, ItemId][]): [string, ItemId][] => settled(rows.filter(([key]) => key !== target));
        expect(targetRows(others(after.model))).toEqual(targetRows(others(before.model)));
        expect(otherRows(others(after.model))).toEqual(otherRows(others(before.model)));
        const lands = keyOf(after.model, item);
        if (lands === null) {
          count("left the filter");
        } else if (aim.line !== null) {
          const { row, side } = aim.line;
          count(`line ${t.group}`);
          const want = sectionsOf(before.model).map(([key, rows]): [string, ItemId[]] => {
            if (!rows.includes(row)) return [key, rows.filter((id) => id !== item)];
            if (row === item) return [key, rows];
            const rest = rows.filter((id) => id !== item);
            const at = rest.indexOf(row) + (side === "after" ? 1 : 0);
            return [key, [...rest.slice(0, at), item, ...rest.slice(at)]];
          });
          const targetOf = (all: [string, ItemId[]][]): ItemId[] | undefined => all.find(([key]) => key === target)?.[1];
          expect(targetOf(sectionsOf(after.model))).toEqual(targetOf(want));
        } else {
          count(`lit ${t.group}`);
          if (t.group === "assignee" && lands !== aim.lit) expect(aim.say).toContain("the List shows it under");
          else expect(lands).toBe(aim.lit);
        }
        if (built.action.w.some((w) => shuffled.unit(w.u) === undefined && shuffled.writers(w.u).length > 0)) {
          count("a unit whose writers are all undone");
          return;
        }
        log.add([buildUndo(ctxOf(log, "d1", SIM_TODAY), built.action.id).action]);
        expect(ctxOf(log, "d1", SIM_TODAY).view.plan).toEqual(ctxOf(shuffled, "d1", SIM_TODAY).view.plan);
      }),
      { numRuns: 4000, seed: 20261223 },
    );
    console.info(`row drop coverage: ${JSON.stringify(seen)}`);
    ["none", "sorted", "line outline", "line step", "line assignee", "line none", "lit outline", "lit step", "lit assignee"].forEach((k) => expect(seen[k] ?? 0, k).toBeGreaterThan(15));
  });
});

import type { OutcomeRow, ResolvePreview } from "../../actions/resolve";
import type { DateStyle, Day } from "../../domain/dates";
import type { ItemId, PlanState } from "../../domain/model";
import { childrenOf } from "../../plan/project";
import { T } from "../../text";
import { planGroupPath } from "../list/groups";
import { dayLabel } from "../timeline/dayText";

export interface RowSection {
  group: ItemId | null;
  title: string;
  rows: OutcomeRow[];
}

type Span = { start: Day; end: Day } | null;

const differs = (a: Span, b: Span): boolean => (a === null || b === null ? a !== b : a.start !== b.start || a.end !== b.end);

export function sideSummary(rp: ResolvePreview): string {
  const moves = rp.rows.filter((r) => differs(r.before, r.after)).length;
  return T.choices.summary(moves, rp.preview.conflictsAfter);
}

const startOf = (s: Span, style: DateStyle): string | null => (s === null ? null : dayLabel(s.start, style));

export function outcomeLine(row: OutcomeRow, plan: PlanState, style: DateStyle): string {
  const it = plan.items.get(row.item);
  if (it === undefined) throw new Error(`No item ${row.item}`);
  return T.choices.outcome(it.name, startOf(row.before, style), startOf(row.after, style), row.shift);
}

function treeOrder(plan: PlanState): ReadonlyMap<ItemId, number> {
  const walk = (parent: ItemId | null): ItemId[] => childrenOf(plan, parent).flatMap((i) => (i.kind === "group" ? [i.id, ...walk(i.id)] : [i.id]));
  return new Map(walk(null).map((id, i) => [id, i]));
}

export function groupRows(rows: readonly OutcomeRow[], plan: PlanState): RowSection[] {
  const order = treeOrder(plan);
  const at = (id: ItemId): number => {
    const n = order.get(id);
    if (n === undefined) throw new Error(`No item ${id}`);
    return n;
  };
  const groups = [...new Set(rows.map((r) => r.group))];
  const placed = groups
    .filter((g): g is ItemId => g !== null)
    .map((g) => ({ g, n: at(g) }))
    .sort((a, b) => a.n - b.n)
    .map((x) => x.g);
  const keys: (ItemId | null)[] = [...placed, ...(groups.includes(null) ? [null] : [])];
  return keys.map((group) => ({
    group,
    title: group === null ? T.choices.notInGroup : planGroupPath(plan, group),
    rows: rows
      .filter((r) => r.group === group)
      .map((r) => ({ r, n: at(r.item) }))
      .sort((a, b) => a.n - b.n)
      .map((x) => x.r),
  }));
}

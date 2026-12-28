import { weekStartOf, type WeekStart } from "../../domain/dates";
import { meId } from "../../domain/me";
import type { Item, ItemId, Link, Status } from "../../domain/model";
import { linksAt, stepOf, type RowContext } from "../list/columns";
import { heldOf } from "../people/assign";
import type { Matcher } from "../search/match";
import { derivedStatus } from "../status";

export type FilterField = "step" | "assignee" | "kind" | "group";

export interface FilterValue {
  f: FilterField;
  v: string | null;
}

export type When = "any" | "now" | "next" | "late";

export type Only = "any" | "open" | "soon" | "blocked" | "unscheduled" | "done" | "mine";

export interface PlanFilter {
  values: readonly FilterValue[];
  when: When;
  only: Only;
}

export type Others = "hide" | "dim";

export const OTHERS: readonly Others[] = ["hide", "dim"];

export const FILTER_FIELDS: readonly FilterField[] = ["step", "assignee", "kind", "group"];

export const WHENS: readonly When[] = ["any", "now", "next", "late"];

export const ONLIES: readonly Only[] = ["any", "open", "soon", "blocked", "unscheduled", "done", "mine"];

export const MAX_VALUES = 32;

export const MAX_VIEWS = 20;

export const MAX_VIEW_NAME = 80;

export const NEXT_DAYS = 30;

const SOON_WORKDAYS = 7;

export const BLANK_FILTER: PlanFilter = Object.freeze({ values: Object.freeze([]), when: "any", only: "any" });

export const isBlank = (f: PlanFilter): boolean => f.values.length === 0 && f.when === "any" && f.only === "any";

export const sameValue = (a: FilterValue, b: FilterValue): boolean => a.f === b.f && a.v === b.v;

export const sameFilter = (a: PlanFilter, b: PlanFilter): boolean =>
  a.when === b.when && a.only === b.only && a.values.length === b.values.length && a.values.every((x) => b.values.some((y) => sameValue(x, y)));

export function toggleValue(f: PlanFilter, value: FilterValue): PlanFilter | null {
  if (f.values.some((x) => sameValue(x, value))) return { ...f, values: f.values.filter((x) => !sameValue(x, value)) };
  return f.values.length >= MAX_VALUES ? null : { ...f, values: [...f.values, value] };
}

const itemOf = (ctx: RowContext, id: ItemId): Item => {
  const item = ctx.view.plan.items.get(id);
  if (item === undefined) throw new Error(`Filter: no item ${id}`);
  return item;
};

const groupsAbove = (ctx: RowContext, id: ItemId): ItemId[] => {
  const parent = itemOf(ctx, id).place.parent;
  return parent === null ? [] : [parent, ...groupsAbove(ctx, parent)];
};

const statusOf = (ctx: RowContext, id: ItemId): Status => derivedStatus(ctx.view, id, "Filter");

const done = (ctx: RowContext, id: ItemId): boolean => statusOf(ctx, id) === "done";

const waitsOn = (ctx: RowContext, l: Link): boolean => {
  const from = statusOf(ctx, l.from);
  return l.type === "SS" || l.type === "SF" ? from === "todo" : from !== "done";
};

const VALUE_TEST: Readonly<Record<FilterField, (ctx: RowContext, id: ItemId, v: string | null) => boolean>> = {
  step: (ctx, id, v) => (stepOf(ctx, id)?.id ?? null) === v,
  assignee: (ctx, id, v) => {
    const held = heldOf(ctx.view, id);
    return v === null ? held.length === 0 : held.includes(v);
  },
  kind: (ctx, id, v) => itemOf(ctx, id).kind === v,
  group: (ctx, id, v) => {
    const above = groupsAbove(ctx, id);
    return v === null ? above.length === 0 : above.includes(v);
  },
};

const WHEN_TEST: Readonly<Record<When, (ctx: RowContext, id: ItemId, week: WeekStart) => boolean>> = {
  any: () => true,
  now: (ctx, id, week) => {
    const start = ctx.view.derived.start.get(id);
    const end = ctx.view.derived.end.get(id);
    const first = weekStartOf(ctx.today, week);
    return start !== undefined && end !== undefined && start <= first + 6 && end >= first;
  },
  next: (ctx, id) => {
    const start = ctx.view.derived.start.get(id);
    return start !== undefined && start >= ctx.today && start <= ctx.today + NEXT_DAYS;
  },
  late: (ctx, id) => ctx.view.derived.late.has(id),
};

const ONLY_TEST: Readonly<Record<Only, (ctx: RowContext, id: ItemId) => boolean>> = {
  any: () => true,
  open: (ctx, id) => !done(ctx, id),
  soon: (ctx, id) => {
    const end = ctx.view.derived.end.get(id);
    return !done(ctx, id) && end !== undefined && end >= ctx.today && end <= ctx.cal.addWork(ctx.today, SOON_WORKDAYS);
  },
  blocked: (ctx, id) => !done(ctx, id) && linksAt(ctx.links, "to", id).some((l) => waitsOn(ctx, l)),
  unscheduled: (ctx, id) => {
    const s = itemOf(ctx, id).schedule;
    return s === null || s.start === null;
  },
  done,
  mine: (ctx, id) => !done(ctx, id) && heldOf(ctx.view, id).some((p) => p === meId(ctx.me)),
};

const passesValues = (ctx: RowContext, values: readonly FilterValue[], id: ItemId): boolean =>
  FILTER_FIELDS.every((f) => {
    const chosen = values.filter((x) => x.f === f);
    return chosen.length === 0 || chosen.some((x) => VALUE_TEST[f](ctx, id, x.v));
  });

export function passes(ctx: RowContext, f: PlanFilter, week: WeekStart, id: ItemId): boolean {
  if (f.only === "mine" && meId(ctx.me) === null) return false;
  if (ctx.ghosts.has(id)) return true;
  if (itemOf(ctx, id).kind === "group") throw new Error(`Filter: ${id} is a group`);
  return passesValues(ctx, f.values, id) && WHEN_TEST[f.when](ctx, id, week) && ONLY_TEST[f.only](ctx, id);
}

const liveTasks = (ctx: RowContext): ItemId[] => [...ctx.view.derived.status.keys()];

export function filterMatcher(ctx: RowContext, f: PlanFilter, week: WeekStart): Matcher | null {
  if (isBlank(f)) return null;
  const memo = new Map<ItemId, boolean>();
  const fits = (id: ItemId): boolean => {
    const seen = memo.get(id);
    if (seen !== undefined) return seen;
    const hit = passes(ctx, f, week, id);
    memo.set(id, hit);
    return hit;
  };
  let lit: ReadonlySet<ItemId> | null = null;
  const litGroups = (): ReadonlySet<ItemId> => {
    lit ??= new Set(liveTasks(ctx).filter(fits).flatMap((id) => groupsAbove(ctx, id)));
    return lit;
  };
  return (id) => (ctx.ghosts.has(id) || itemOf(ctx, id).kind !== "group" ? fits(id) : litGroups().has(id));
}

export function filterCount(ctx: RowContext, match: Matcher): { shown: number; total: number } {
  const all = liveTasks(ctx);
  return { shown: all.filter(match).length, total: all.length };
}

export interface Narrow {
  filter: Matcher | null;
  kept: ItemId | null;
  search: Matcher | null;
}

export const ALL_SHOWN: Narrow = Object.freeze({ filter: null, kept: null, search: null });

export const fitting = ({ filter, search }: Narrow, id: ItemId): boolean => (filter === null || filter(id)) && (search === null || search(id));

export function narrowMatcher(n: Narrow): Matcher | null {
  if (n.filter === null && n.search === null) return null;
  const kept: Narrow = { ...n, filter: null };
  return (id) => fitting(n.kept === id ? kept : n, id);
}

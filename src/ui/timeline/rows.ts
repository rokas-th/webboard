import { goneSet } from "../../domain/derive";
import type { Item, ItemId, ItemKind } from "../../domain/model";
import { childrenOf } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import type { Others } from "../filter/filter";
import { ghostIds } from "../ghosts";
import type { Matcher } from "../search/match";
import { ROW } from "./geometry";

export interface Row {
  id: ItemId;
  depth: number;
  kind: ItemKind | "ghost";
  aside: boolean;
}

export interface RowFilter {
  match: Matcher;
  others: Others;
  keep: ReadonlySet<ItemId>;
}

export const rowFilter = (view: PlanView, match: Matcher | null, others: Others, keep: readonly (ItemId | null)[]): RowFilter | null =>
  match === null || view.derived.status.size === 0 ? null : { match, others, keep: new Set(keep.filter((id): id is ItemId => id !== null)) };

const withGroupsAbove = (view: PlanView, id: ItemId): ItemId[] => {
  const item = view.plan.items.get(id);
  if (item === undefined) return [];
  return item.place.parent === null ? [id] : [id, ...withGroupsAbove(view, item.place.parent)];
};

export function timelineRows(view: PlanView, collapsed: ReadonlySet<ItemId>, filter: RowFilter | null): Row[] {
  const ghosts = ghostIds(view);
  const gone = goneSet(view.plan);
  const held = new Set(filter === null ? [] : [...filter.keep, ...ghosts].flatMap((id) => withGroupsAbove(view, id)));
  const fits = (id: ItemId): boolean => filter === null || held.has(id) || filter.match(id);
  const hides = filter !== null && filter.others === "hide";
  const walk = (parent: ItemId | null, depth: number): Row[] =>
    childrenOf(view.plan, parent).flatMap((item): Row[] => {
      const below = item.kind === "group" && !collapsed.has(item.id) ? walk(item.id, depth + 1) : [];
      if (ghosts.has(item.id)) return [{ id: item.id, depth, kind: "ghost", aside: false }, ...below];
      if (gone.has(item.id)) return below;
      if (item.kind === "group") return hides && !fits(item.id) ? [] : [{ id: item.id, depth, kind: "group", aside: false }, ...below];
      if (item.schedule === null || item.schedule.start === null) return [];
      const aside = !fits(item.id);
      return hides && aside ? [] : [{ id: item.id, depth, kind: item.kind, aside }];
    });
  return walk(null, 0);
}

export const nothingFits = (view: PlanView, rows: readonly Row[], { match, keep }: RowFilter): boolean =>
  ![...view.derived.status.keys(), ...ghostIds(view)].some(match) && !rows.some((r) => keep.has(r.id));

export function outlineItems(view: PlanView): Item[] {
  const gone = goneSet(view.plan);
  const walk = (parent: ItemId | null): Item[] => childrenOf(view.plan, parent).flatMap((item) => (gone.has(item.id) ? [] : [item, ...(item.kind === "group" ? walk(item.id) : [])]));
  return walk(null);
}

export function visibleRange(scrollTop: number, height: number, count: number, overscan = 8): [number, number] {
  const first = Math.max(0, Math.floor(scrollTop / ROW) - overscan);
  const last = Math.min(count, Math.ceil((scrollTop + height) / ROW) + overscan);
  return [Math.min(first, last), last];
}

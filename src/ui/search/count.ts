import type { ItemId } from "../../domain/model";
import { projectBoard } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import { fitting, type Narrow } from "../filter/filter";
import { ghostIds } from "../ghosts";
import type { ViewKind } from "../state";
import { outlineItems } from "../timeline/rows";

export interface SearchCount {
  shown: number;
  total: number;
}

function onTimeline(view: PlanView): ItemId[] {
  const items = outlineItems(view);
  const parents = new Map(items.map((i) => [i.id, i.place.parent]));
  const above = (id: ItemId | null | undefined): ItemId[] => (id === null || id === undefined ? [] : [id, ...above(parents.get(id))]);
  const holding = new Set(items.filter((i) => i.kind !== "group").flatMap((i) => above(i.place.parent)));
  return [...items.filter((i) => !holding.has(i.id)).map((i) => i.id), ...ghostIds(view)];
}

const liveOn = (view: PlanView, tab: ViewKind): readonly ItemId[] => {
  if (tab === "board") return [...projectBoard(view.plan, view.derived).columnOf.keys()];
  if (tab === "timeline") return onTimeline(view);
  return outlineItems(view)
    .filter((i) => i.kind !== "group")
    .map((i) => i.id);
};

export function searchCount(view: PlanView, tab: ViewKind, narrow: Narrow): SearchCount | null {
  if (narrow.search === null) return null;
  const fits = liveOn(view, tab).filter((id) => fitting({ ...narrow, search: null }, id));
  return { shown: fits.filter((id) => fitting(narrow, id)).length, total: fits.length };
}

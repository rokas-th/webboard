import type { ItemId } from "../../domain/model";
import { projectBoard } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import { fitting, type Narrow } from "../filter/filter";
import type { ViewKind } from "../state";
import { outlineItems } from "../timeline/rows";

export interface SearchCount {
  shown: number;
  total: number;
}

const liveOn = (view: PlanView, tab: ViewKind): readonly ItemId[] =>
  tab === "board"
    ? [...projectBoard(view.plan, view.derived).columnOf.keys()]
    : outlineItems(view)
        .filter((i) => i.kind !== "group")
        .map((i) => i.id);

export function searchCount(view: PlanView, tab: ViewKind, narrow: Narrow): SearchCount | null {
  if (narrow.search === null) return null;
  const fits = liveOn(view, tab).filter((id) => fitting({ ...narrow, search: null }, id));
  return { shown: fits.filter((id) => fitting(narrow, id)).length, total: fits.length };
}

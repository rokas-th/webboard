import type { ItemId, PlanState } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import type { UiState } from "../state";

const itemOf = (plan: PlanState, id: ItemId) => {
  const it = plan.items.get(id);
  if (it === undefined) throw new Error(`No item ${id}`);
  return it;
};

const ancestors = (plan: PlanState, id: ItemId): ItemId[] => {
  const { parent } = itemOf(plan, id).place;
  return parent === null ? [] : [parent, ...ancestors(plan, parent)];
};

const hasRow = (plan: PlanState, id: ItemId): boolean => {
  const it = itemOf(plan, id);
  return it.kind === "group" || (it.schedule !== null && it.schedule.start !== null);
};

function openTo(plan: PlanState, collapsed: ReadonlySet<ItemId>, id: ItemId): ReadonlySet<ItemId> {
  const up = new Set(ancestors(plan, id));
  return [...collapsed].some((c) => up.has(c)) ? new Set([...collapsed].filter((c) => !up.has(c))) : collapsed;
}

export const revealPatch = (view: PlanView, collapsed: ReadonlySet<ItemId>, id: ItemId): Pick<UiState, "view" | "collapsed" | "reveal"> => ({
  view: "timeline",
  collapsed: openTo(view.plan, collapsed, id),
  reveal: hasRow(view.plan, id) ? id : null,
});

export const followPatch = (view: PlanView, collapsed: ReadonlySet<ItemId>, id: ItemId): Pick<UiState, "selected" | "collapsed" | "follow"> => ({
  selected: id,
  collapsed: openTo(view.plan, collapsed, id),
  follow: hasRow(view.plan, id) ? id : null,
});

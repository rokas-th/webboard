import type { Intent } from "../../actions/intents";
import type { Item, ItemId, PlanState } from "../../domain/model";
import { childrenOf } from "../../plan/project";

export function placeStep(plan: PlanState, it: Item, by: 1 | -1, shown: (id: ItemId) => boolean = () => true): Intent | null {
  const siblings = childrenOf(plan, it.place.parent).filter((s) => !s.trashed || s.id === it.id);
  const at = siblings.findIndex((s) => s.id === it.id);
  if (at < 0) throw new Error(`placeStep: item ${it.id} is not among its parent's children`);
  const ahead = siblings.flatMap((s, i) => ((by < 0 ? i < at : i > at) && shown(s.id) ? [i] : []));
  const past = by < 0 ? ahead[ahead.length - 1] : ahead[0];
  if (past === undefined) return null;
  const after = by > 0 ? siblings[past].id : past === 0 ? null : siblings[past - 1].id;
  return { t: "place", item: it.id, parent: it.place.parent, after };
}

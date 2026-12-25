import type { Intent } from "../../actions/intents";
import type { ItemId, PlanState } from "../../domain/model";
import { childrenOf } from "../../plan/project";
import { T } from "../../text";
import { planGroupPath } from "../list/groups";

export const TOP_LEVEL = T.panel.item.topLevel;

export interface GroupOption {
  id: ItemId | null;
  label: string;
}

export function groupOptions(plan: PlanState, item: ItemId): GroupOption[] {
  const walk = (parent: ItemId | null): GroupOption[] =>
    childrenOf(plan, parent)
      .filter((g) => g.kind === "group" && !g.trashed && g.id !== item)
      .flatMap((g) => [{ id: g.id, label: planGroupPath(plan, g.id) }, ...walk(g.id)]);
  return [{ id: null, label: TOP_LEVEL }, ...walk(null)];
}

export function regroupIntent(plan: PlanState, item: ItemId, parent: ItemId | null): Intent {
  const rest = childrenOf(plan, parent).filter((c) => c.id !== item && !c.trashed);
  return { t: "place", item, parent, after: rest.length === 0 ? null : rest[rest.length - 1].id };
}

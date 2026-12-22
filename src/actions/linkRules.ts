import type { ItemId, PlanState } from "../domain/model";
import { loopFinder, wouldLoop, type LoopSide } from "../domain/schedule";
import { liveLinks } from "../plan/project";
import { refusal } from "./copy";
import { itemOf } from "./lookup";

export function endsRefusal(plan: PlanState, from: ItemId, to: ItemId): string | null {
  if (from === to) return refusal.self;
  return itemOf(plan, from).kind === "group" || itemOf(plan, to).kind === "group" ? refusal.groupLink : null;
}

const loopText = (plan: PlanState, loop: readonly ItemId[] | null): string | null => (loop === null ? null : refusal.loop(loop.map((id) => itemOf(plan, id).name)));

export function loopRefusal(plan: PlanState, from: ItemId, to: ItemId): string | null {
  return loopText(plan, wouldLoop(liveLinks(plan), { from, to, type: "FS", lag: 0 }));
}

export function loopRefusals(plan: PlanState, item: ItemId, side: LoopSide): (other: ItemId) => string | null {
  const find = loopFinder(liveLinks(plan), item, side);
  return (other) => loopText(plan, find(other));
}

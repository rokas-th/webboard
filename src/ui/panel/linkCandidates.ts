import { endsRefusal, loopRefusals } from "../../actions/linkRules";
import { linkKey, type ItemId, type PlanState } from "../../domain/model";
import { outlineOf } from "../../plan/project";
import { fold, searchQuery } from "../search/fold";
import { ALREADY_LINKED, type Side } from "./linkText";

export const PICKER_LIMIT = 40;

interface Indexed {
  id: ItemId;
  name: string;
  path: string;
  folded: string;
}

export interface Candidate {
  id: ItemId;
  name: string;
  path: string;
  refusal: string | null;
}

export interface Found {
  shown: readonly Candidate[];
  more: number;
}

export type Finder = (query: string) => Found;

export const linkEnds = (side: Side, item: ItemId, other: ItemId): { from: ItemId; to: ItemId } => (side === "waits" ? { from: other, to: item } : { from: item, to: other });

export function linkFinder(plan: PlanState, side: Side, item: ItemId): Finder {
  const all = outlineOf(plan).map(({ item: it, path }): Indexed => ({ id: it.id, name: it.name, path: path.join(" › "), folded: fold(it.name) }));
  const loopOf = loopRefusals(plan, item, side === "waits" ? "into" : "outOf");
  const refusalOf = (other: ItemId): string | null => {
    const { from, to } = linkEnds(side, item, other);
    const ends = endsRefusal(plan, from, to);
    if (ends !== null) return ends;
    return plan.links.has(linkKey(from, to)) ? ALREADY_LINKED : loopOf(other);
  };
  return (query) => {
    const q = searchQuery(query);
    const hits = q === "" ? all : all.filter((c) => c.folded.includes(q));
    return {
      shown: hits.slice(0, PICKER_LIMIT).map((c) => ({ id: c.id, name: c.name, path: c.path, refusal: refusalOf(c.id) })),
      more: Math.max(0, hits.length - PICKER_LIMIT),
    };
  };
}

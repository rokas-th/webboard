import type { ItemId, PersonId, PlanState, StepId } from "../domain/model";
import { goneSet } from "../domain/derive";
import type { PlanView } from "../store/doc";
import { datedIn, isInside } from "./build";
import { refusal } from "./copy";
import { Refused, type AssigneeSet, type Intent } from "./intents";
import { itemOf, live } from "./lookup";
import { assignVerdicts, listVerdict } from "./people";
import { unique } from "./settle";
import { stepVerdicts } from "./steps";
import { changedTo, refusedFor, UNCHANGED, type SkipReason, type Verdict } from "./verdict";

export type { SkipReason };

type Ids = readonly ItemId[];

export interface Skipped {
  id: ItemId;
  reason: SkipReason;
}

export interface Bulk {
  intent: Intent | null;
  count: number;
  skipped: readonly Skipped[];
}

interface Judged<T> {
  ids: Ids;
  changes: readonly T[];
  skipped: readonly Skipped[];
}

const judged = <T>(ids: Ids, of: (id: ItemId) => Verdict<T>): Judged<T> => {
  const all = unique(ids).map((id) => ({ id, v: of(id) }));
  const changed = all.flatMap(({ id, v }) => (v.k === "changed" ? [{ id, change: v.change }] : []));
  return {
    ids: changed.map((c) => c.id),
    changes: changed.map((c) => c.change),
    skipped: all.flatMap(({ id, v }) => (v.k === "refused" ? [{ id, reason: v.reason }] : [])),
  };
};

const bulkOf = (items: Ids, skipped: readonly Skipped[], intent: Intent, count = items.length): Bulk => ({ intent: items.length === 0 ? null : intent, count, skipped });

const ancestorsOf = (plan: PlanState, id: ItemId): Ids => {
  const { parent } = itemOf(plan, id).place;
  return parent === null ? [] : [parent, ...ancestorsOf(plan, parent)];
};

export const topMost = (plan: PlanState, ids: Ids): Ids => {
  const picked = new Set(ids);
  return [...picked].filter((id) => !ancestorsOf(plan, id).some((a) => picked.has(a)));
};

export function bulkStep(view: PlanView, ids: Ids, step: StepId): Bulk {
  const j = judged(ids, stepVerdicts(view, step));
  return bulkOf(j.ids, j.skipped, { t: "toStep", items: j.ids, step });
}

export function bulkAssign(view: PlanView, ids: Ids, person: PersonId | null, adding: boolean): Bulk {
  if (person === null) {
    const j = judged(ids, (id) => listVerdict(view.plan, id, []));
    return bulkOf(j.ids, j.skipped, { t: "assigneesAll", sets: j.ids.map((item) => ({ item, people: [] })) });
  }
  const j = judged(ids, assignVerdicts(view.plan, person, adding));
  return bulkOf(j.ids, j.skipped, { t: adding ? "assign" : "unassign", items: j.ids, person });
}

export function bulkPeople(view: PlanView, sets: readonly AssigneeSet[]): Bulk {
  const wanted = new Map(sets.map((s) => [s.item, s.people]));
  const peopleOf = (id: ItemId): readonly PersonId[] => {
    const people = wanted.get(id);
    if (people === undefined) throw new Error(`No people are given for item ${id}`);
    return people;
  };
  const j = judged([...wanted.keys()], (id) => listVerdict(view.plan, id, peopleOf(id)));
  return bulkOf(j.ids, j.skipped, { t: "assigneesAll", sets: j.ids.map((item) => ({ item, people: peopleOf(item) })) });
}

export function bulkMove(view: PlanView, ids: Ids, days: number): Bulk {
  const j = judged(ids, (id) => {
    const it = live(view.plan, id);
    const dated = datedIn(view.plan, it);
    return dated.length === 0 ? refusedFor("noDates", new Refused(refusal.noDates(it.name))) : changedTo(dated);
  });
  return bulkOf(j.ids, j.skipped, { t: "move", items: j.ids, days }, unique(j.changes.flat()).length);
}

export function bulkGroup(view: PlanView, ids: Ids, group: ItemId | null): Bulk {
  const { plan } = view;
  const around = judged(ids, (id) => (isInside(plan, group, live(plan, id).id) ? refusedFor("selfParent", new Refused(refusal.selfParent)) : changedTo(id)));
  const j = judged(topMost(plan, around.ids), (id) => (itemOf(plan, id).place.parent === group ? UNCHANGED : changedTo(id)));
  return bulkOf(j.ids, around.skipped, { t: "placeAll", items: j.ids, parent: group });
}

export function bulkTrash(view: PlanView, ids: Ids): Bulk {
  const gone = goneSet(view.plan);
  const items = topMost(view.plan, ids).filter((id) => !gone.has(id));
  return bulkOf(items, [], { t: "trash", items });
}

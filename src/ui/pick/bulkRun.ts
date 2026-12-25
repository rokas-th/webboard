import { bulkAssign, bulkGroup, bulkMove, bulkPeople, bulkStep, bulkTrash, type Bulk } from "../../actions/bulk";
import { pushSuffix, refusal } from "../../actions/copy";
import type { AssigneeSet, Built } from "../../actions/intents";
import { toast } from "../../design/ui/Toast";
import { goneSet } from "../../domain/derive";
import type { ItemId, PersonId, StepId } from "../../domain/model";
import { stepsOf } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { planGroupPath } from "../list/groups";
import { heldOf } from "../people/assign";
import type { Run } from "../run";
import { PICK_TEXT, type LeftOut, type SkippedBy } from "./text";

export type BulkEdit =
  | { t: "step"; step: StepId }
  | { t: "assign"; person: PersonId; adding: boolean }
  | { t: "people"; sets: readonly AssigneeSet[]; person: PersonId }
  | { t: "nobody" }
  | { t: "move"; days: number }
  | { t: "group"; group: ItemId | null }
  | { t: "trash" };

type Ids = readonly ItemId[];

interface Planned {
  bulk: Bulk;
  said(what: string): string;
}

const nameOf = (view: PlanView, id: ItemId): string => {
  const item = view.plan.items.get(id);
  if (item === undefined) throw new Error(`Select: no item ${id}`);
  return item.name;
};

export const hasGroup = (view: PlanView, ids: Ids): boolean => ids.some((id) => view.plan.items.get(id)?.kind === "group");

export function heldByAll(view: PlanView, ids: Ids): ReadonlySet<PersonId> {
  const held = ids.filter((id) => view.plan.items.get(id)?.kind !== "group").map((id) => new Set(heldOf(view, id)));
  return new Set(view.people.people.map((p) => p.id).filter((id) => held.length > 0 && held.every((h) => h.has(id))));
}

function planned(view: PlanView, ids: Ids, edit: BulkEdit): Planned | null {
  switch (edit.t) {
    case "step": {
      const step = stepsOf(view.plan).find((s) => s.id === edit.step);
      return step === undefined ? null : { bulk: bulkStep(view, ids, step.id), said: (what) => PICK_TEXT.stepDone(what, step.name) };
    }
    case "assign": {
      const person = view.people.people.find((p) => p.id === edit.person);
      if (person === undefined) return null;
      const said = edit.adding ? PICK_TEXT.assigned : PICK_TEXT.noLongerAssigned;
      return { bulk: bulkAssign(view, ids, person.id, edit.adding), said: (what) => said(what, person.name) };
    }
    case "people": {
      const person = view.people.people.find((p) => p.id === edit.person);
      if (person === undefined) return null;
      const still = new Set(ids);
      return { bulk: bulkPeople(view, edit.sets.filter((s) => still.has(s.item))), said: (what) => PICK_TEXT.assigned(what, person.name) };
    }
    case "nobody":
      return { bulk: bulkAssign(view, ids, null, false), said: PICK_TEXT.unassigned };
    case "move":
      return { bulk: bulkMove(view, ids, edit.days), said: (what) => PICK_TEXT.moved(what, edit.days, view.plan.calendar.workdays.length) };
    case "group": {
      const { group } = edit;
      if (group === null) return { bulk: bulkGroup(view, ids, null), said: PICK_TEXT.ungrouped };
      if (view.plan.items.get(group)?.kind !== "group" || goneSet(view.plan).has(group)) return null;
      return { bulk: bulkGroup(view, ids, group), said: (what) => PICK_TEXT.grouped(what, planGroupPath(view.plan, group)) };
    }
    case "trash":
      return { bulk: bulkTrash(view, ids), said: PICK_TEXT.trashed };
  }
}

export function runBulk(session: PlanSession, run: Run["run"], ids: Ids, edit: BulkEdit): Built | null {
  const view = session.view();
  const plan = planned(view, ids, edit);
  if (plan === null) {
    toast(STALE_CONFIRM, "bad");
    return null;
  }
  const { intent, count, skipped } = plan.bulk;
  const by: SkippedBy = edit.t === "step" ? "step" : "assignees";
  const left = skipped.map((s): LeftOut => ({ name: nameOf(view, s.id), reason: s.reason }));
  if (intent === null) {
    toast(left.length === 0 ? refusal.nothing : PICK_TEXT.nothingChanged(left, by), "bad");
    return null;
  }
  const groups = "items" in intent && edit.t !== "move" && hasGroup(view, intent.items);
  return run(intent, (built) => {
    const pushed = edit.t === "move" ? pushSuffix(built.preview.movedLater, built.preview.stopped.map((s) => ({ reason: s.reason, name: nameOf(view, s.id) }))) : "";
    return plan.said(PICK_TEXT.what(count, groups)) + pushed + PICK_TEXT.leftOut(left, by);
  });
}

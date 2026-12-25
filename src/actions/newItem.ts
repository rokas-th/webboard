import { workCalendar } from "../domain/calendar";
import { toDay, toIso, type IsoDate } from "../domain/dates";
import type { ItemId, ItemKind, PersonId, StepId } from "../domain/model";
import type { PlanView } from "../store/doc";
import type { Intent } from "./intents";

export type NewItemAt = { parent: ItemId | null; after: ItemId | null } | { column: StepId };

export type AddAt = { k: "group"; group: ItemId | null } | { k: "step"; step: StepId } | { k: "person"; person: PersonId } | { k: "unassigned" } | { k: "all" };

type CreateIntent = Extract<Intent, { t: "create" }>;

export type CreateManyIntent = Extract<Intent, { t: "createMany" }>;

const defaultStart = (view: PlanView, today: IsoDate): IsoDate | null =>
  view.defaults.dated ? toIso(workCalendar(view.plan.calendar).after(toDay(today))) : null;

export function newItemIntent(view: PlanView, today: IsoDate, kind: ItemKind, name: string, at: NewItemAt): CreateIntent {
  const d = view.defaults;
  const who = kind === "group" || d.who === null ? {} : { who: d.who };
  if ("column" in at) {
    if (kind !== "task") throw new Error(`Board + adds tasks only, not a ${kind}`);
    return { t: "create", kind, name, parent: d.group, after: null, start: null, step: at.column, ...who };
  }
  const place = { parent: at.parent, after: at.after };
  if (kind === "group") return { t: "create", kind, name, ...place, start: null };
  const start = defaultStart(view, today);
  return kind === "task" ? { t: "create", kind, name, ...place, start, dur: d.dur, ...who } : { t: "create", kind, name, ...place, start, ...who };
}

export function newItemsIntent(view: PlanView, today: IsoDate, names: readonly string[], at: AddAt): CreateManyIntent {
  const d = view.defaults;
  const base = { t: "createMany", names, parent: d.group, dur: d.dur, who: d.who } as const;
  switch (at.k) {
    case "group":
      return { ...base, parent: at.group, start: defaultStart(view, today) };
    case "step":
      return { ...base, start: null, step: at.step };
    case "person":
      return { ...base, start: defaultStart(view, today), who: at.person };
    case "unassigned":
      return { ...base, start: defaultStart(view, today), who: null };
    case "all":
      return { ...base, start: defaultStart(view, today) };
  }
}

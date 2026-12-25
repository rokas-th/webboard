import { formerText } from "../../actions/copy";
import { goneSet } from "../../domain/derive";
import type { ItemId } from "../../domain/model";
import type { RowContext } from "../list/columns";
import { planGroupPath } from "../list/groups";
import { MILESTONE, NO_STEP, NOT_IN_A_GROUP, TASK } from "../list/text";
import { UNASSIGNED } from "../people/text";
import { FILTER_FIELDS, sameValue, type FilterField, type FilterValue, type PlanFilter } from "./filter";
import { ALL, chosenText, MORE, moreButton, ONLY_LABELS, personButton, REMOVED_GROUP, REMOVED_STEP, stepButton, WHEN_LABELS } from "./text";

export interface Choice {
  value: FilterValue;
  label: string;
  removed: boolean;
}

const liveGroups = (ctx: RowContext): ItemId[] => {
  const gone = goneSet(ctx.view.plan);
  return [...ctx.outline.keys()].filter((id) => ctx.view.plan.items.get(id)?.kind === "group" && !gone.has(id));
};

const formerName = (ctx: RowContext, id: string): string => {
  const former = [...ctx.view.people.assignees.values()].flat().find((a) => a.kind === "former" && a.id === id);
  return formerText(former === undefined || former.kind !== "former" ? null : former.name);
};

const LIVE: Readonly<Record<FilterField, (ctx: RowContext) => readonly (readonly [string | null, string])[]>> = {
  assignee: (ctx) => [...ctx.view.people.people.map((p) => [p.id, p.name] as const), [null, UNASSIGNED]],
  step: (ctx) => [...ctx.board.steps.map((s) => [s.id, s.name] as const), [null, NO_STEP]],
  kind: () => [
    ["task", TASK],
    ["milestone", MILESTONE],
  ],
  group: (ctx) => [...liveGroups(ctx).map((id) => [id, planGroupPath(ctx.view.plan, id)] as const), [null, NOT_IN_A_GROUP]],
};

const removedLabel = (ctx: RowContext, value: FilterValue): string => {
  if (value.f === "step") return REMOVED_STEP;
  if (value.f === "group") return REMOVED_GROUP;
  if (value.f === "assignee" && value.v !== null) return formerName(ctx, value.v);
  throw new Error(`Filter: ${value.f} ${value.v ?? "null"} has no name to show`);
};

const liveChoices = (ctx: RowContext, f: FilterField): Choice[] => LIVE[f](ctx).map(([v, label]) => ({ value: { f, v }, label, removed: false }));

export function choicesOf(ctx: RowContext, filter: PlanFilter, f: FilterField): Choice[] {
  const live = liveChoices(ctx, f);
  const removed = filter.values.filter((x) => x.f === f && !live.some((c) => sameValue(c.value, x)));
  return [...live, ...removed.map((value) => ({ value, label: removedLabel(ctx, value), removed: true }))];
}

const chosenIn = (ctx: RowContext, filter: PlanFilter, f: FilterField): Choice[] => choicesOf(ctx, filter, f).filter((c) => filter.values.some((x) => sameValue(x, c.value)));

export const namesRemoved = (ctx: RowContext, filter: PlanFilter): boolean => FILTER_FIELDS.some((f) => chosenIn(ctx, filter, f).some((c) => c.removed));

const shortText = (labels: readonly string[]): string => (labels.length === 1 ? labels[0] : chosenText(labels.length));

export type FilterPart = "person" | "step" | "dates" | "more";

export const FILTER_PARTS: readonly FilterPart[] = ["person", "step", "dates", "more"];

const labelsOf = (ctx: RowContext, filter: PlanFilter, part: FilterPart): readonly string[] => {
  const labels = (f: FilterField): string[] => chosenIn(ctx, filter, f).map((c) => c.label);
  switch (part) {
    case "person":
      return labels("assignee");
    case "step":
      return labels("step");
    case "dates":
      return filter.when === "any" ? [] : [WHEN_LABELS[filter.when]];
    case "more":
      return [...(filter.only === "any" ? [] : [ONLY_LABELS[filter.only]]), ...labels("kind"), ...labels("group")];
  }
};

export interface PartLabel {
  text: string;
  on: boolean;
}

export function partLabel(ctx: RowContext, filter: PlanFilter, part: FilterPart): PartLabel {
  const labels = labelsOf(ctx, filter, part);
  const on = labels.length > 0;
  switch (part) {
    case "person":
      return { text: personButton(on ? shortText(labels) : ALL), on };
    case "step":
      return { text: stepButton(on ? shortText(labels) : ALL), on };
    case "dates":
      return { text: WHEN_LABELS[filter.when], on };
    case "more":
      return { text: on ? moreButton(shortText(labels)) : MORE, on };
  }
}

export const partsInUse = (ctx: RowContext, filter: PlanFilter): number => FILTER_PARTS.filter((part) => labelsOf(ctx, filter, part).length > 0).length;

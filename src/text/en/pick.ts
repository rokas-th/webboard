import type { SkipReason } from "../../actions/bulk";
import type { Widen } from "../widen";
import { items, quoted as q, tasks, workingDays } from "./words";

export interface Picked {
  n: number;
  groups: boolean;
}

export interface LeftOut {
  name: string;
  reason: SkipReason;
}

export type SkippedBy = "step" | "assignees";

interface ReasonText {
  alone: string;
  one: string;
  many: string;
}

const NO_FIELD: Readonly<Record<SkippedBy, string>> = { step: "groups have no step", assignees: "groups have no assignees" };

const REASONS: Readonly<Record<Exclude<SkipReason, "group">, ReasonText>> = {
  noDates: { alone: "it has no dates", one: "has no dates", many: "have no dates" },
  milestoneStatus: { alone: "it is done when its predecessors are done", one: "is done when its predecessors are done", many: "are done when their predecessors are done" },
  assigneesFull: { alone: "it already has 8 assignees", one: "already has 8 assignees", many: "already have 8 assignees" },
  selfParent: { alone: "a group cannot go inside itself", one: "is the group itself or contains it", many: "are the group itself or contain it" },
};

const reasonOf = (reason: SkipReason, by: SkippedBy): ReasonText => (reason === "group" ? { alone: NO_FIELD[by], one: "is a group", many: "are groups" } : REASONS[reason]);

function why(skipped: readonly LeftOut[], by: SkippedBy): string {
  if (skipped.length === 1) return reasonOf(skipped[0].reason, by).alone;
  return [...new Set(skipped.map((s) => s.reason))]
    .map((reason) => {
      const n = skipped.filter((s) => s.reason === reason).length;
      const text = reasonOf(reason, by);
      return `${n} ${n === 1 ? text.one : text.many}`;
    })
    .join(", ");
}

function shift(days: number, week: number): string {
  const way = days > 0 ? "later" : "earlier";
  const n = Math.abs(days);
  if (n === 1) return `1 day ${way}`;
  if (n === week) return `1 week ${way}`;
  return n === 2 * week ? `2 weeks ${way}` : `${workingDays(n)} ${way}`;
}

const what = ({ n, groups }: Picked): string => (groups ? items(n) : tasks(n));

export const pick = {
  trashedElsewhere: (n: number): string => `${n} selected tasks were moved to the Trash on another device. Restore them from the Trash.`,
  box: (name: string): string => `Select ${q(name)}`,
  select: "Select",
  doneSelecting: "Done selecting",
  bar: "Selected tasks",
  count: (n: number): string => `${n} selected`,
  step: "Step",
  assign: "Assign",
  dates: "Move dates",
  group: "Group",
  remove: "Delete",
  clear: "Clear selection",
  stepMenu: "Set the step",
  assignMenu: "Assign to",
  datesMenu: "Move by working days",
  groupMenu: "Move to group",
  nobody: "Nobody",
  weekEarlier: "1 week earlier",
  dayEarlier: "1 day earlier",
  dayLater: "1 day later",
  weekLater: "1 week later",
  twoWeeksLater: "2 weeks later",
  what,
  stepDone: (picked: Picked, step: string): string => `${what(picked)} set to ${step}`,
  assigned: (picked: Picked, person: string): string => `${what(picked)} assigned to ${person}`,
  noLongerAssigned: (picked: Picked, person: string): string => `${what(picked)} no longer assigned to ${person}`,
  unassigned: (picked: Picked): string => `${what(picked)} unassigned`,
  moved: (picked: Picked, days: number, week: number): string => `${what(picked)} moved ${shift(days, week)}`,
  grouped: (picked: Picked, group: string): string => `${what(picked)} moved to ${group}`,
  ungrouped: (picked: Picked): string => `${what(picked)} no longer in a group`,
  trashed: (picked: Picked): string => `${what(picked)} moved to the Trash`,
  leftOut: (skipped: readonly LeftOut[], by: SkippedBy): string => {
    if (skipped.length === 0) return "";
    return skipped.length === 1 ? `. ${q(skipped[0].name)} was left out: ${why(skipped, by)}` : `. ${skipped.length} were left out: ${why(skipped, by)}`;
  },
  gone: (n: number): string => `${items(n)} ${n === 1 ? "was left out because it is" : "were left out because they are"} no longer in the plan`,
  nothingChanged: (skipped: readonly LeftOut[], by: SkippedBy): string => `Nothing was changed: ${why(skipped, by)}.`,
  selectAll: "Select all shown",
  selectSeveral: "Select several",
  clearCommand: "Clear the selection",
  extendNext: "Add the next task to the selection",
  extendPrev: "Add the previous task to the selection",
  moveCommand: (picked: Picked, days: number): string => `Move ${what(picked)} ${days > 0 ? "later" : "earlier"} by ${workingDays(Math.abs(days))}`,
  trashCommand: (picked: Picked): string => `Move ${what(picked)} to the Trash`,
  stepCommand: (picked: Picked, step: string): string => `Move ${what(picked)} to ${step}`,
  assignCommand: (picked: Picked, person: string): string => `Assign ${what(picked)} to ${person}`,
  unassignCommand: (picked: Picked, person: string): string => `Unassign ${what(picked)} from ${person}`,
} as const;

export type PickText = Widen<typeof pick>;

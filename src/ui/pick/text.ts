import { q, workingDays } from "../../actions/copy";
import type { SkipReason } from "../../actions/bulk";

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

function whyText(skipped: readonly LeftOut[], by: SkippedBy): string {
  if (skipped.length === 1) return reasonOf(skipped[0].reason, by).alone;
  return [...new Set(skipped.map((s) => s.reason))]
    .map((reason) => {
      const n = skipped.filter((s) => s.reason === reason).length;
      const text = reasonOf(reason, by);
      return `${n} ${n === 1 ? text.one : text.many}`;
    })
    .join(", ");
}

function daysText(days: number, week: number): string {
  const way = days > 0 ? "later" : "earlier";
  const n = Math.abs(days);
  if (n === 1) return `1 day ${way}`;
  if (n === week) return `1 week ${way}`;
  return n === 2 * week ? `2 weeks ${way}` : `${workingDays(n)} ${way}`;
}

const whatText = (n: number, groups: boolean): string => {
  if (groups) return n === 1 ? "1 item" : `${n} items`;
  return n === 1 ? "1 task" : `${n} tasks`;
};

export const PICK_TEXT = {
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
  what: whatText,
  stepDone: (what: string, step: string): string => `${what} set to ${step}`,
  assigned: (what: string, person: string): string => `${what} assigned to ${person}`,
  noLongerAssigned: (what: string, person: string): string => `${what} no longer assigned to ${person}`,
  unassigned: (what: string): string => `${what} unassigned`,
  moved: (what: string, days: number, week: number): string => `${what} moved ${daysText(days, week)}`,
  grouped: (what: string, group: string): string => `${what} moved to ${group}`,
  ungrouped: (what: string): string => `${what} no longer in a group`,
  trashed: (what: string): string => `${what} moved to the Trash`,
  leftOut: (skipped: readonly LeftOut[], by: SkippedBy): string => {
    if (skipped.length === 0) return "";
    return skipped.length === 1 ? `. ${q(skipped[0].name)} was left out: ${whyText(skipped, by)}` : `. ${skipped.length} were left out: ${whyText(skipped, by)}`;
  },
  nothingChanged: (skipped: readonly LeftOut[], by: SkippedBy): string => `Nothing was changed: ${whyText(skipped, by)}.`,
  selectAll: "Select all shown",
  selectSeveral: "Select several",
  clearCommand: "Clear the selection",
  extendNext: "Add the next task to the selection",
  extendPrev: "Add the previous task to the selection",
  moveCommand: (what: string, days: number): string => `Move ${what} ${days > 0 ? "later" : "earlier"} by ${workingDays(Math.abs(days))}`,
  trashCommand: (what: string): string => `Move ${what} to the Trash`,
  stepCommand: (what: string, step: string): string => `Move ${what} to ${step}`,
  assignCommand: (what: string, person: string): string => `Assign ${what} to ${person}`,
  unassignCommand: (what: string, person: string): string => `Unassign ${what} from ${person}`,
};

import { CLOSURE_TOO_LONG } from "../domain/calendar";
import type { Horizon, ItemKind, LinkType, Status, StepColour } from "../domain/model";
import type { Lock } from "../domain/schedule";
import type { DeviceId } from "../log/types";

export { fmtShort } from "../domain/dates";

export interface NamedStop {
  reason: Lock;
  name: string;
}

const MINUS = "−";

const count = (n: number, one: string, many: string): string =>
  `${n < 0 ? MINUS : ""}${Math.abs(n)} ${Math.abs(n) === 1 ? one : many}`;

export const q = (name: string): string => `“${name}”`;

export const items = (n: number): string => count(n, "item", "items");

export const formerText = (name: string | null): string => (name === null ? "Former person" : `Former: ${name}`);

export const workingDays = (n: number): string => count(n, "working day", "working days");

export const deviceName = (devices: ReadonlyMap<DeviceId, string>, id: DeviceId): string =>
  devices.get(id) ?? "Device " + id.slice(0, 4);

const STOP_REASON: Readonly<Record<Lock, string>> = { held: "held", done: "done", doing: "in progress" };

export function stopText(stops: readonly NamedStop[]): string {
  if (stops.length === 0) throw new Error("stopText needs at least one stop");
  const first = `stopped at ${STOP_REASON[stops[0].reason]} ${q(stops[0].name)}`;
  return stops.length === 1 ? first : `${first}, and ${stops.length - 1} more`;
}

export function pushSuffix(moved: number, stops: readonly NamedStop[]): string {
  if (stops.length > 0) return `; ${moved} moved, ${stopText(stops)}`;
  return moved === 0 ? "" : `; ${count(moved, "dependent item", "dependent items")} moved`;
}

export function calendarSuffix(endsChanged: number, movedLater: number): string {
  const parts = [
    ...(endsChanged === 0 ? [] : [count(endsChanged, "end date", "end dates") + " changed"]),
    ...(movedLater === 0 ? [] : [items(movedLater) + " moved later"]),
  ];
  return parts.length === 0 ? "" : "; " + parts.join(", ");
}

export const toastOf = (label: string, sentences: readonly string[]): string =>
  label + "." + sentences.map((s) => " " + s).join("");

const toFix = (conflicts: number): string => (conflicts === 0 ? "." : ` — ${count(conflicts, "conflict", "conflicts")} to fix`);

export const importedToast = (n: number, conflicts: number): string => `Imported ${count(n, "task", "tasks")}${toFix(conflicts)}`;

export const importedPlanToast = (name: string, n: number, conflicts: number): string => `Imported ${q(name)} with ${count(n, "task", "tasks")}${toFix(conflicts)}`;

const STATUS: Readonly<Record<Status, string>> = { done: "done", doing: "in progress", todo: "to do" };

const HORIZON: Readonly<Record<Horizon, string>> = { now: "Now", next: "Next", later: "Later" };

export const linkText = (from: string, to: string): string => `${q(from)} → ${q(to)}`;

export const label = {
  moved: (what: string, days: number): string =>
    `Moved ${what} ${days < 0 ? "earlier" : "later"} by ${workingDays(Math.abs(days))}`,
  resized: (name: string, dur: number): string => `Resized ${q(name)} to ${workingDays(dur)}`,
  added: (kind: ItemKind, name: string): string => `Added ${kind} ${q(name)}`,
  addedMany: (n: number, group: string | null): string => `Added ${count(n, "task", "tasks")}${group === null ? "" : ` to ${q(group)}`}`,
  renamed: (from: string, to: string): string => `Renamed ${q(from)} to ${q(to)}`,
  scheduled: (name: string, shown: string): string => `Scheduled ${q(name)} from ${shown}`,
  unscheduled: (name: string): string => `Unscheduled ${q(name)}`,
  marked: (name: string, status: Status): string => `Marked ${q(name)} ${STATUS[status]}`,
  progress: (name: string, progress: number): string => `Set ${q(name)} to ${progress} %`,
  horizon: (name: string, horizon: Horizon): string => `Moved ${q(name)} to ${HORIZON[horizon]}`,
  changed: (name: string): string => `Changed ${q(name)}`,
  into: (what: string, group: string): string => `Moved ${what} into ${q(group)}`,
  top: (what: string): string => `Moved ${what} to the top level`,
  reordered: (name: string): string => `Reordered ${q(name)}`,
  trashed: (what: string): string => `Moved ${what} to the Trash`,
  restored: (what: string): string => `Restored ${what} from the Trash`,
  linked: (from: string, to: string, type: LinkType): string => `Linked ${linkText(from, to)} (${type})`,
  linkChanged: (from: string, to: string): string => `Changed the link ${linkText(from, to)}`,
  unlinked: (from: string, to: string): string => `Removed the link ${linkText(from, to)}`,
  calendar: (endsChanged: number, movedLater: number): string => `Changed the calendar${calendarSuffix(endsChanged, movedLater)}`,
  snapped: (name: string, shown: string): string => `Moved ${q(name)} to its first working day, ${shown}`,
  earliest: (name: string, shown: string): string => `Moved ${q(name)} to its earliest allowed date, ${shown}`,
  shortened: (from: string, to: string, lag: number): string => `Shortened the lag of ${linkText(from, to)} to ${workingDays(lag)}`,
  baselineSaved: (name: string): string => `Saved baseline ${q(name)}`,
  baselineRenamed: (from: string, to: string): string => `Renamed baseline ${q(from)} to ${q(to)}`,
  baselineRemoved: (name: string): string => `Removed baseline ${q(name)}`,
  planRenamed: (name: string): string => `Renamed the plan to ${q(name)}`,
  created: (name: string): string => `Created the plan ${q(name)}`,
  copied: (name: string): string => `Copied from ${q(name)}`,
  fromTemplate: (name: string): string => `Created from the template ${q(name)}`,
  importedTable: (n: number): string => `Imported ${count(n, "task", "tasks")} from a CSV table`,
  duplicated: (kind: ItemKind, from: string, to: string, n: number, links: number): string => {
    const parts = [...(n === 0 ? [] : [items(n)]), ...(links === 0 ? [] : [count(links, "link", "links")])];
    return `Duplicated ${kind} ${q(from)} as ${q(to)}${parts.length === 0 ? "" : " with " + parts.join(" and ")}`;
  },
  stepAdded: (name: string): string => `Added step ${q(name)}`,
  stepRenamed: (from: string, to: string): string => `Renamed step ${q(from)} to ${q(to)}`,
  stepColoured: (name: string, colour: StepColour): string => `Coloured step ${q(name)} ${colour}`,
  stepReordered: (name: string): string => `Reordered step ${q(name)}`,
  stepLimit: (name: string, limit: number | null): string => (limit === null ? `Removed the limit of ${q(name)}` : `Set the limit of ${q(name)} to ${limit}`),
  stepCompletes: (name: string, on: boolean): string => `${q(name)} ${on ? "now completes" : "no longer completes"} items`,
  noneCompletes: (names: readonly string[]): string => `No step completes items: ${names.map(q).join(", ")} no longer ${names.length === 1 ? "does" : "do"}`,
  stepDeleted: (name: string, moved: number, to: string | null): string =>
    to === null || moved === 0 ? `Deleted step ${q(name)}` : `Deleted step ${q(name)} and moved ${items(moved)} to ${q(to)}`,
  toStep: (what: string, step: string): string => `Moved ${what} to ${q(step)}`,
  personAdded: (name: string): string => `Added ${q(name)} to people`,
  personRenamed: (from: string, to: string): string => `Renamed person ${q(from)} to ${q(to)}`,
  personInitials: (name: string, initials: string): string => `Set the initials of ${q(name)} to ${initials}`,
  personColoured: (name: string, colour: StepColour): string => `Coloured ${q(name)} ${colour}`,
  personReordered: (name: string): string => `Moved ${q(name)} in people`,
  personRemoved: (name: string, n: number, to: string | null): string =>
    n === 0 ? `Removed ${q(name)} from people` : to === null ? `Removed ${q(name)} from people and from ${items(n)}` : `Removed ${q(name)} and gave ${items(n)} to ${q(to)}`,
  assigned: (name: string, what: string): string => `Assigned ${q(name)} to ${what}`,
  unassigned: (name: string, what: string): string => `Unassigned ${q(name)} from ${what}`,
  assigneesSet: (what: string): string => `Changed the assignees of ${what}`,
  defaultDur: (dur: number): string => `New tasks now last ${workingDays(dur)}`,
  defaultDated: (dated: boolean): string => `New items are now ${dated ? "dated" : "undated"}`,
  defaultWho: (name: string | null): string => (name === null ? "New items are now unassigned" : `New items are now assigned to ${q(name)}`),
  defaultGroup: (name: string | null): string => `Board + now adds to ${name === null ? "the plan root" : q(name)}`,
  defaultStep: (name: string | null): string => `New undated items now go to ${name === null ? "the first open step" : q(name)}`,
};

export const sentence = {
  trashUndo: "Undo brings it back.",
  trashUndoMany: "Undo brings them back.",
  calendarUndo: "Undo puts the old one back.",
  switched: "Cards now keep their steps. Undo goes back to dates.",
};

export const refusal = {
  emptyName: "The name is empty. Type at least one character.",
  nothing: "Nothing to change.",
  loop: (names: readonly string[]): string => `This link would close a loop: ${[...names, names[0]].map(q).join(" → ")}.`,
  self: "An item cannot depend on itself.",
  groupLink: "Groups take no dependencies; link the tasks inside them.",
  noWorkdays: "A calendar needs at least one working day.",
  closure: "A closure needs a name and a first day.",
  closureOrder: "The last day is before the first day.",
  closureLength: CLOSURE_TOO_LONG,
  taskDur: "A task lasts 1 to 3650 working days.",
  dateRange: "Dates run from 1 Jan 1900 to 31 Dec 2199.",
  lagRange: "A lag is at most 1000 working days either way.",
  movedPast: (name: string): string => `${q(name)} would move past 31 Dec 2199.`,
  stretched: (name: string): string => `${q(name)} would last more than 3650 working days on this calendar.`,
  milestoneDur: "Milestones have no duration.",
  progress: "Progress is a whole number from 0 to 100.",
  noDates: (name: string): string => `${q(name)} has no dates yet. Schedule it first.`,
  trashed: (name: string): string => `${q(name)} is in the Trash. Restore it first.`,
  inside: (name: string, group: string): string => `${q(name)} is inside ${q(group)}, which is in the Trash. Restore ${q(group)} first.`,
  selfParent: "A group cannot go inside itself.",
  keptLoop: (group: string): string => `Keeping this would put ${q(group)} inside itself. Keep the other side, or move one of the groups first.`,
  milestoneStatus: (name: string): string => `${q(name)} is done when its predecessors are done.`,
  lockedFix: (name: string, lock: "done" | "doing"): string =>
    `${q(name)} is ${STATUS[lock]}; done and in-progress items keep their dates. Shorten the lag or remove the link.`,
  heldFix: (name: string): string => `${q(name)} is held in an open choice. Choose a version first.`,
  loopFix: "A loop is fixed by removing one of its links.",
  fixed: "This conflict is already fixed.",
  doneProgress: "A done item is at 100 %.",
  doneSetProgress: (name: string): string => `${q(name)} is done. Mark it in progress to set its progress.`,
  stepNameLong: "A step name has at most 32 characters.",
  stepNameTaken: (name: string): string => `There is already a step named ${q(name)}.`,
  lastStep: "A plan keeps at least one step.",
  stepNotEmpty: (name: string, n: number, hidden: number): string =>
    `${q(name)} holds ${items(n)}${hidden === 0 ? "" : hidden === n ? ` that ${n === 1 ? "is" : "are"} done or in the Trash` : `, ${hidden} of them done or in the Trash`}. Choose a step to move them to.`,
  lastOpenStep: "A plan keeps at least one step that does not complete items.",
  stepHoldsOpen: (name: string, n: number): string => `${q(name)} holds ${items(n)} that ${n === 1 ? "is not done. Move it" : "are not done. Move them"} to another step first.`,
  noOpenStep: "This plan has no step for new items. Add a step first.",
  stepLimit: "A limit is a whole number from 1 to 99.",
  horizonInSteps: "This plan uses steps. Move the item to a step instead.",
  personNameLong: "A name has at most 64 characters.",
  personNameTaken: (name: string): string => `There is already a person named ${q(name)}.`,
  initials: "Initials are 1 to 3 characters without spaces.",
  assigneesFull: (name: string): string => `${q(name)} already has 8 assignees.`,
  assigneesMax: "An item has at most 8 assignees.",
  defaultDur: "A new task lasts 1 to 3650 working days.",
  defaultStepByDates: "This plan follows dates, so new undated items go to “Later”. Use steps first.",
  copyUnreadable: "This plan holds changes this version of WebBoard cannot read, so a copy would miss them. Update WebBoard, then try again.",
  copyPending: "This plan is still waiting for changes from another device, so a copy would miss them. Try again when it has synced.",
};

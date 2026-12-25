import { logDateText, type LogDate } from "../domain/logDate";
import type { Horizon, ItemKind, LinkType, Status, StepColour } from "../domain/model";
import type { Lock } from "../domain/schedule";
import { devicesText, startText, type SideDevice } from "../plan/side";

export interface NamedStop {
  reason: Lock;
  name: string;
}

export type Subject =
  | { k: "item"; name: string }
  | { k: "items"; n: number }
  | { k: "calendar" }
  | { k: "planName" }
  | { k: "defaults" }
  | { k: "change" }
  | { k: "baseline"; name: string }
  | { k: "step"; name: string | null; removed: boolean }
  | { k: "person"; name: string | null; removed: boolean }
  | { k: "several"; of: readonly Subject[] };

const MINUS = "−";

const count = (n: number, one: string, many: string): string => `${n < 0 ? MINUS : ""}${Math.abs(n)} ${Math.abs(n) === 1 ? one : many}`;

const q = (name: string): string => `“${name}”`;

const items = (n: number): string => count(n, "item", "items");

const tasks = (n: number): string => count(n, "task", "tasks");

const workingDays = (n: number): string => count(n, "working day", "working days");

const link = (from: string, to: string): string => `${q(from)} → ${q(to)}`;

const known = (what: "step" | "person", name: string | null, removed: boolean): string =>
  name === null ? `a removed ${what}` : removed ? `the removed ${what} ${q(name)}` : `the ${what} ${q(name)}`;

export function subjectText(s: Subject): string {
  switch (s.k) {
    case "item":
      return q(s.name);
    case "items":
      return items(s.n);
    case "calendar":
      return "the calendar";
    case "planName":
      return "the plan name";
    case "defaults":
      return "the plan’s defaults";
    case "change":
      return "the change";
    case "baseline":
      return `baseline ${q(s.name)}`;
    case "step":
    case "person":
      return known(s.k, s.name, s.removed);
    case "several":
      return s.of.map(subjectText).join(" and ");
  }
}

export const itemsSubject = (names: readonly string[]): Subject => (names.length === 1 ? { k: "item", name: names[0] } : { k: "items", n: names.length });

export const STATUS: Readonly<Record<Status, string>> = { done: "done", doing: "in progress", todo: "to do" };

export const HORIZON: Readonly<Record<Horizon, string>> = { now: "Now", next: "Next", later: "Later" };

export const STOP_REASON: Readonly<Record<Lock, string>> = { held: "held", done: "done", doing: "in progress" };

const stopped = (stops: readonly NamedStop[]): string =>
  `stopped at ${STOP_REASON[stops[0].reason]} ${q(stops[0].name)}${stops.length === 1 ? "" : `, and ${stops.length - 1} more`}`;

export const logLabel = {
  moved: (what: Subject, days: number): string => `Moved ${subjectText(what)} ${days < 0 ? "earlier" : "later"} by ${workingDays(Math.abs(days))}`,
  resized: (name: string, dur: number): string => `Resized ${q(name)} to ${workingDays(dur)}`,
  added: (kind: ItemKind, name: string): string => `Added ${kind} ${q(name)}`,
  addedMany: (n: number, group: string | null): string => `Added ${tasks(n)}${group === null ? "" : ` to ${q(group)}`}`,
  renamed: (from: string, to: string): string => `Renamed ${q(from)} to ${q(to)}`,
  scheduled: (name: string, start: LogDate): string => `Scheduled ${q(name)} from ${logDateText(start)}`,
  unscheduled: (name: string): string => `Unscheduled ${q(name)}`,
  marked: (name: string, status: Status): string => `Marked ${q(name)} ${STATUS[status]}`,
  progress: (name: string, progress: number): string => `Set ${q(name)} to ${progress} %`,
  horizon: (name: string, horizon: Horizon): string => `Moved ${q(name)} to ${HORIZON[horizon]}`,
  changed: (name: string): string => `Changed ${q(name)}`,
  into: (what: Subject, group: string): string => `Moved ${subjectText(what)} into ${q(group)}`,
  top: (what: Subject): string => `Moved ${subjectText(what)} to the top level`,
  reordered: (name: string): string => `Reordered ${q(name)}`,
  trashed: (what: Subject): string => `Moved ${subjectText(what)} to the Trash`,
  restored: (what: Subject): string => `Restored ${subjectText(what)} from the Trash`,
  linked: (from: string, to: string, type: LinkType): string => `Linked ${link(from, to)} (${type})`,
  linkChanged: (from: string, to: string): string => `Changed the link ${link(from, to)}`,
  unlinked: (from: string, to: string): string => `Removed the link ${link(from, to)}`,
  calendar: (): string => "Changed the calendar",
  snapped: (name: string, start: LogDate): string => `Moved ${q(name)} to its first working day, ${logDateText(start)}`,
  earliest: (name: string, start: LogDate): string => `Moved ${q(name)} to its earliest allowed date, ${logDateText(start)}`,
  shortened: (from: string, to: string, lag: number): string => `Shortened the lag of ${link(from, to)} to ${workingDays(lag)}`,
  baselineSaved: (name: string): string => `Saved baseline ${q(name)}`,
  baselineRenamed: (from: string, to: string): string => `Renamed baseline ${q(from)} to ${q(to)}`,
  baselineRemoved: (name: string): string => `Removed baseline ${q(name)}`,
  planRenamed: (name: string): string => `Renamed the plan to ${q(name)}`,
  created: (name: string): string => `Created the plan ${q(name)}`,
  example: (): string => "Created the example plan",
  copied: (name: string): string => `Copied from ${q(name)}`,
  fromTemplate: (name: string): string => `Created from the template ${q(name)}`,
  importedTable: (n: number): string => `Imported ${tasks(n)} from a CSV table`,
  imported: (file: string): string => `Imported from ${file}`,
  converted: (file: string): string => `Converted from ${file}`,
  updated: (file: string): string => `Updated from ${file}`,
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
  toStep: (what: Subject, step: string): string => `Moved ${subjectText(what)} to ${q(step)}`,
  personAdded: (name: string): string => `Added ${q(name)} to people`,
  personRenamed: (from: string, to: string): string => `Renamed person ${q(from)} to ${q(to)}`,
  personInitials: (name: string, initials: string): string => `Set the initials of ${q(name)} to ${initials}`,
  personColoured: (name: string, colour: StepColour): string => `Coloured ${q(name)} ${colour}`,
  personReordered: (name: string): string => `Moved ${q(name)} in people`,
  personRemoved: (name: string, n: number, to: string | null): string =>
    n === 0 ? `Removed ${q(name)} from people` : to === null ? `Removed ${q(name)} from people and from ${items(n)}` : `Removed ${q(name)} and gave ${items(n)} to ${q(to)}`,
  assigned: (name: string, what: Subject): string => `Assigned ${q(name)} to ${subjectText(what)}`,
  unassigned: (name: string, what: Subject): string => `Unassigned ${q(name)} from ${subjectText(what)}`,
  assigneesSet: (what: Subject): string => `Changed the assignees of ${subjectText(what)}`,
  defaultDur: (dur: number): string => `New tasks now last ${workingDays(dur)}`,
  defaultDated: (dated: boolean): string => `New items are now ${dated ? "dated" : "undated"}`,
  defaultWho: (name: string | null): string => (name === null ? "New items are now unassigned" : `New items are now assigned to ${q(name)}`),
  defaultGroup: (name: string | null): string => `Board + now adds to ${name === null ? "the plan root" : q(name)}`,
  defaultStep: (name: string | null): string => `New undated items now go to ${name === null ? "the first open step" : q(name)}`,
  pushed: (moved: number, stops: readonly NamedStop[]): string =>
    stops.length > 0 ? `; ${moved} moved, ${stopped(stops)}` : moved === 0 ? "" : `; ${count(moved, "dependent item", "dependent items")} moved`,
  calendarEffect: (endsChanged: number, movedLater: number): string => {
    const parts = [
      ...(endsChanged === 0 ? [] : [`${count(endsChanged, "end date", "end dates")} changed`]),
      ...(movedLater === 0 ? [] : [`${items(movedLater)} moved later`]),
    ];
    return parts.length === 0 ? "" : `; ${parts.join(", ")}`;
  },
  undid: (): string => "Undid: ",
  redid: (): string => "Redid: ",
  reverted: (): string => "Reverted: ",
  broughtBack: (): string => "Brought back: ",
  recorded: (lbl: string): string => lbl,
  keptOf: (devices: readonly SideDevice[], what: Subject): string => `Kept the ${devicesText(devices)} version of ${subjectText(what)}`,
  keptChanges: (devices: readonly SideDevice[], n: number): string => `Kept the ${devicesText(devices)} version of ${n} changes`,
  keptSo: (devices: readonly SideDevice[]): string => `Kept the ${devicesText(devices)} version, so `,
  stays: (on: boolean): string => (on ? " stays" : " is undone"),
  keptWhere: (): string => "Kept the version where ",
  sideStarts: (item: string, start: LogDate | null, moves: number): string => startText(item, start, moves),
};

export type LabelArgs = { [K in keyof typeof logLabel]: Parameters<(typeof logLabel)[K]> };

export type LabelTable = { readonly [K in keyof LabelArgs]: (...a: LabelArgs[K]) => string };

export type LabelPart<K extends keyof LabelArgs = keyof LabelArgs> = { [P in K]: { k: P; a: LabelArgs[P] } }[K];

export type Label = readonly LabelPart[];

const sayPart = <K extends keyof LabelArgs>(p: LabelPart<K>, t: LabelTable): string => t[p.k](...p.a);

export const sayLabel = (l: Label, t: LabelTable): string => l.map((p) => sayPart(p, t)).join("");

export const writeLabel = (l: Label): string => sayLabel(l, logLabel);

export const labelOf = <K extends keyof LabelArgs>(k: K, ...a: LabelArgs[K]): readonly LabelPart<K>[] => [{ k, a }];

export const pushEffect = (moved: number, stops: readonly NamedStop[]): Label => (moved === 0 && stops.length === 0 ? [] : labelOf("pushed", moved, stops));

export const calendarEffect = (endsChanged: number, movedLater: number): Label =>
  endsChanged === 0 && movedLater === 0 ? [] : labelOf("calendarEffect", endsChanged, movedLater);

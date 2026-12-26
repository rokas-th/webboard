import type { Widen } from "../widen";
import { list } from "../plural";
import { count, quoted as q } from "./words";

export interface Unopened {
  name: string | null;
  why: string;
}

const aPlan = (name: string | null): string => (name === null ? "A plan" : q(name));

const unopenedLine = (plan: Unopened): string => `${aPlan(plan.name)}: ${plan.why}`;

const leftOut = (left: readonly Unopened[]): string =>
  left.length === 0 ? "" : [` ${count(left.length, "plan", "plans")} could not be opened and ${left.length === 1 ? "is" : "are"} missing from the backup:`, ...left.map(unopenedLine)].join("\n");

const unread = (n: number): string => {
  if (n === 0) return "";
  return n === 1
    ? " 1 plan holds changes this app cannot read yet; Import will refuse it until they are resolved."
    : ` ${n} plans hold changes this app cannot read yet; Import will refuse them until they are resolved.`;
};

const undated = (n: number): string => {
  if (n === 0) return "";
  return n === 1 ? " 1 milestone without a date was left out." : ` ${n} milestones without dates were left out.`;
};

const noPlans = "There are no plans to back up.";

export const files = {
  foreign: "This file is not a WebBoard plan.",
  truncated: (n: number, all: number): string => `This file is incomplete (${n} of ${all} bytes); export it again.`,
  newer: (format: number): string => `This file comes from a newer WebBoard (format ${format}); update WebBoard to open it.`,
  damaged: (why: string): string => `This file is damaged: ${why}`,
  unknownUnits: (units: readonly string[], damage: string | null): string =>
    `This plan uses data this WebBoard does not know (${units.join(", ")}); update WebBoard to open it.${damage === null ? "" : ` It is also damaged: ${damage}`}`,
  damage: {
    headerUnreadable: (why: string): string => `its header is not readable: ${why}`,
    headerNoObject: "its header is not an object",
    headerLacks: (field: string): string => `its header has no ${field}`,
    headerLength: "its header has no valid updateLength",
    version: (version: number): string => `its format version is ${version}`,
    extraBytes: (n: number): string => `${n} bytes follow the plan`,
    dataUnreadable: (why: string): string => `its plan data cannot be read: ${why}`,
    dataMissing: "its plan data refers to parts that are missing",
    parentsMissing: (n: number): string => `${n} actions refer to missing parents`,
    noteNoText: (item: string): string => `the note of ${item} is not text`,
    noteNoItem: (item: string): string => `a note belongs to no item (${item})`,
  },
  listName: (plan: string): string => `${plan} List`,
  milestonesName: (plan: string): string => `${plan} Milestones`,
  backupName: (date: string): string => `WebBoard backup ${date}`,
  unwritable: "The plan name holds a character that cannot be written to a file name; rename the plan and export again.",
  exported: (file: string): string => `Exported to ${file}`,
  exportedUnread: (n: number): string => `Exported. This file holds ${count(n, "action", "actions")} this app cannot read yet, so Import will refuse it until they are resolved.`,
  imported: (plan: string, conflicts: number): string => `Imported ${q(plan)}${conflicts === 0 ? "" : ` — ${count(conflicts, "conflict", "conflicts")} to fix`}`,
  csv: {
    empty: "The List shows no items, so there is nothing to export.",
    prefsUnreadable: "Saved List settings for this plan could not be read, so nothing was exported. Open the List to reset them.",
    filterUnreadable: "The saved filter could not be read, so nothing was exported.",
    noneFits: "No task fits the filter, so there is nothing to export.",
    exported: (rows: number, file: string): string => `Exported ${count(rows, "row", "rows")} to ${file}`,
  },
  ics: {
    empty: "This plan has no dated milestones, so there is nothing to export.",
    exported: (milestones: number, file: string, without: number): string => `Exported ${count(milestones, "milestone", "milestones")} to ${file}${undated(without)}`,
  },
  backup: {
    empty: (earlier: string | null): string => (earlier === null ? noPlans : `${noPlans} ${earlier}`),
    made: (plans: number, file: string, unreadable: number, earlier: string | null, left: readonly Unopened[]): string =>
      `Backed up ${count(plans, "plan", "plans")} to ${file}${earlier === null && left.length === 0 ? unread(unreadable) : `.${unread(unreadable)}${earlier === null ? "" : ` ${earlier}`}${leftOut(left)}`}`,
    unopened: (plan: Unopened): string => `${aPlan(plan.name)} could not be opened, so nothing was backed up. ${plan.why}`,
    severalUnopened: (names: readonly (string | null)[]): string =>
      `${list("en", names.map((name, i) => (name !== null ? q(name) : i === 0 ? "A plan" : "a plan")))} could not be opened, so nothing was backed up.`,
    unopenedLine,
    unwritable: (plan: string): string => `The plan name ${q(plan)} holds a character that cannot be written to a file name; rename the plan and back up again.`,
    nameless: (plan: string): string => `The plan ${q(plan)} has no name to back up under; rename it and back up again.`,
    date: (first: number, last: number, shown: string): string => `A backup cannot carry a date before ${first} or after ${last} (${shown}).`,
    plans: (most: number, n: number): string => `A backup holds at most ${most} plans; this one would hold ${n}.`,
    size: (bytes: number): string => `A backup is at most 4 GiB; this one would be ${bytes} bytes.`,
  },
} as const;

export type FilesText = Widen<typeof files>;

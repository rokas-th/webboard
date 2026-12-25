import type { DateOrder } from "./values";

const grouped = (n: number): string => n.toLocaleString("en-US");

const list = (names: readonly string[]): string => names.join(", ");

export const DATE_ORDERS: Readonly<Record<DateOrder, string>> = { dmy: "day.month.year", mdy: "month/day/year" };

export const tableError = {
  notText: (file: string): string => `“${file}” is not a text table. In a spreadsheet, save it as CSV first.`,
  tooLarge: "This table is larger than 2 MB. Split it into smaller tables.",
  tooManyRows: (n: number, most: number): string => `This table has ${grouped(n)} rows. WebBoard imports up to ${grouped(most)} at once; split it into smaller tables.`,
  openQuote: (n: number): string => `The quote opened in row ${n} is never closed, so the table cannot be read.`,
};

export const rowProblem = {
  noName: (n: number): string => `Row ${n} has no task name and is left out.`,
  start: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the start "${cell}" is not a date, so the task has no dates.`,
  end: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the end "${cell}" is not a date, so the task gets 1 day.`,
  milestoneEnd: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the end "${cell}" is not a date, so the milestone has no date.`,
  endWithDays: (n: number, name: string, cell: string, days: number): string =>
    days === 1
      ? `Row ${n}, "${name}": the end "${cell}" is not a date, so the 1 day in the table counts.`
      : `Row ${n}, "${name}": the end "${cell}" is not a date, so the ${days} days in the table count.`,
  endFirst: (n: number, name: string): string => `Row ${n}, "${name}": the end is before the start, so the task gets 1 day.`,
  endAlone: (n: number, name: string): string => `Row ${n}, "${name}": there is an end but no start, so the task has no dates.`,
  dayOff: (n: number, name: string, from: string, to: string): string => `Row ${n}, "${name}": the start ${from} is a day off, so it moves to ${to}.`,
  outOfRange: (n: number, name: string, start: string): string => `Row ${n}, "${name}": no working day follows the start ${start} before the year 2200, so the task has no dates.`,
  days: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the days "${cell}" are not a whole number from 1 to 3650, so the task gets 1 day.`,
  tooLong: (n: number, name: string): string => `Row ${n}, "${name}": from start to end is more than 3650 working days, so the task gets 1 day.`,
  progress: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the progress "${cell}" is not a number from 0 to 100 and is left out.`,
  kind: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": the kind "${cell}" is not known, so it becomes a task.`,
  extraCells: (n: number, name: string): string => `Row ${n}, "${name}": the row has more cells than there are headings; the extra ones are left out.`,
  groupDeep: (n: number, name: string, levels: number, most: number): string =>
    `Row ${n}, "${name}": the group has ${grouped(levels)} levels, but WebBoard imports up to ${grouped(most)}, so the group is left out.`,
  linkUnknown: (n: number, name: string, to: string): string => `Row ${n}, "${name}": no task is called "${to}", so that dependency is left out.`,
  linkSeveral: (n: number, name: string, to: string, count: number): string => `Row ${n}, "${name}": ${count} tasks are called "${to}", so that dependency is left out.`,
  linkLoop: (n: number, name: string, to: string): string => `Row ${n}, "${name}": the dependency on "${to}" would make a loop and is left out.`,
  linkUnusable: (n: number, name: string, to: string): string => `Row ${n}, "${name}": the dependency on "${to}" cannot be used and is left out.`,
  tooManyPeople: (n: number, name: string): string => `Row ${n}, "${name}": more than 8 people; only the first 8 are assigned.`,
  onePerson: (n: number, name: string, cell: string): string => `Row ${n}, "${name}": “${cell}” is read as one person. Put a semicolon between several people.`,
  personLong: (n: number, name: string, person: string): string => `Row ${n}, "${name}": the name "${person}" is longer than 64 characters and is left out.`,
  personRemoved: (n: number, name: string, person: string): string => `Row ${n}, "${name}": "${person}" was removed from the exported plan and is not assigned.`,
  milestoneWaits: (n: number, name: string, cell: string): string =>
    `Row ${n}, "${name}": a milestone that waits on tasks is done when they are, so "${cell}" is not taken over.`,
};

export const tableProblem = {
  headings: (n: number): string => `Row ${n} is read as the headings and is not imported.`,
  bothOrders: (order: DateOrder): string => `Every date here fits both day.month and month/day. WebBoard reads them as ${DATE_ORDERS[order]}.`,
  unread: (names: readonly string[]): string => (names.length === 1 ? `Not read: the column ${names[0]}.` : `Not read: the columns ${list(names)}.`),
  missingSteps: (names: readonly string[], step: string): string =>
    names.length === 1 ? `The step ${names[0]} is not in this plan. Its tasks go to "${step}".` : `The steps ${list(names)} are not in this plan. Their tasks go to "${step}".`,
  missingStepsOpen: (names: readonly string[]): string =>
    names.length === 1 ? `The step ${names[0]} is not in this plan. Its tasks count as not started.` : `The steps ${list(names)} are not in this plan. Their tasks count as not started.`,
  missingStepsRead: (names: readonly string[]): string =>
    names.length === 1
      ? `The step ${names[0]} is not in this plan. The status of its tasks comes from the other columns.`
      : `The steps ${list(names)} are not in this plan. The status of their tasks comes from the other columns.`,
  unknownStatus: (names: readonly string[]): string =>
    `${names.length === 1 ? `The status word ${names[0]} is` : `The status words ${list(names)} are`} not known. The step and the progress of these tasks decide; without them they count as not started.`,
  sameGroups: (path: string, count: number): string => `This plan has ${count} groups called "${path}". The tasks go into the first one.`,
  newPeopleHere: (names: readonly string[]): string =>
    names.length === 1 ? `New in this plan: ${names[0]}. This person is added.` : `New in this plan: ${list(names)}. They are added as people.`,
  newPeople: (names: readonly string[]): string => `People added: ${list(names)}.`,
};

export const columnName = (head: readonly string[], at: number): string => (head[at] === "" ? `Column ${at + 1}` : head[at]);

export const IMPORTED_GROUP = "Imported";

export const MILESTONE_DAYS = "Milestone";

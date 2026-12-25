import { num } from "../plural";
import type { Widen } from "../widen";
import { quoted as q } from "./words";

export type SortWay = "asc" | "desc";

export interface SortedKey {
  title: string;
  dir: SortWay;
}

const way: Readonly<Record<SortWay, string>> = { asc: "ascending", desc: "descending" };

const byHand = "By hand";

const addTask = "Add a task";

const sortedKey = (title: string, dir: SortWay): string => `${title} ${dir === "asc" ? "↑" : "↓"}`;

export const list = {
  prefsUnreadable: "Saved List settings for this plan could not be read; they were reset.",
  sortLimit: "The List sorts by at most 3 columns. Shift-click a sorted column to drop it.",
  sortTitle: "Click to sort · Shift-click adds a key",
  sortWay: (dir: SortWay): string => way[dir],
  sortRank: (rank: number, of: number, dir: SortWay): string => `${way[dir]}, sort key ${rank} of ${of}`,
  column: {
    name: "Name",
    step: "Step",
    status: "Status",
    assignees: "Assignees",
    start: "Start",
    end: "End",
    days: "Days",
    progress: "Progress",
    late: "Late by",
    group: "Group",
    kind: "Kind",
    note: "Note",
  },
  csvColumn: { deps: "Depends on", blocks: "Blocks" },
  noStep: "No step",
  kind: { task: "Task", milestone: "Milestone" },
  grouping: { outline: "Plan outline", step: "Step", assignee: "Assignee", none: "None" },
  status: { conflict: "conflict", held: "held", late: "late", "in progress": "in progress", done: "done", "not started": "not started" },
  notInGroup: "Not in a group",
  groupBy: "Group by",
  groupButton: "Group: ",
  byHand,
  arrangeByHand: "Arrange by hand",
  sorted: (keys: readonly SortedKey[]): string => `Sorted by ${keys.map((k) => sortedKey(k.title, k.dir)).join(", then ")}`,
  sortedKey,
  sortedRefusal: (columns: readonly string[]): string =>
    `The list is sorted by ${columns.join(", then ")}, so rows keep that order. To place rows yourself, switch the order to ${byHand}.`,
  moved: (name: string): string => `Moved ${q(name)}`,
  inGroup: (name: string, group: string | null): string => (group === null ? `${q(name)} is no longer in a group` : `${q(name)} is now in group ${group}`),
  inStep: (name: string, step: string): string => `${q(name)} is now in step ${step}`,
  assigned: (name: string, person: string, under: string | null): string =>
    `${q(name)} is now assigned to ${person}${under === null ? "" : `. ${under} stays, and the List shows it under ${under}`}`,
  unassigned: (name: string): string => `${q(name)} is now unassigned`,
  into: (name: string, group: string): string => `${name} → ${group}`,
  notShown: (name: string): string => `${q(name)} is not shown in this List, so it cannot be moved here.`,
  addTask,
  addTaskTo: (section: string): string => (section === "" ? addTask : `${addTask} to ${section}`),
  tooManyLines: (n: number): string => `That is ${num("en", n)} lines. Paste at most 200 at a time.`,
  groupLost: (text: string): string => `The group is gone. Not added: ${q(text)}`,
  stepLost: (text: string): string => `The step is gone. Not added: ${q(text)}`,
  personLost: (text: string): string => `The person is no longer in the plan. Not added: ${q(text)}`,
  savedHidden: (name: string): string => `${q(name)} is saved. This view does not show it.`,
  savedHiddenMany: (n: number): string => `${num("en", n)} tasks are saved. This view does not show them.`,
  cell: (column: string, task: string, value: string): string => `${column} of ${q(task)}: ${value === "" ? "empty" : value}`,
  editor: (column: string, task: string): string => `${column} of ${q(task)}`,
  oldStays: (why: string): string => `${why} The old value stays.`,
  goneUnsaved: (name: string): string => `${q(name)} is no longer in the plan. Your change was not saved.`,
  changedUnsaved: (name: string): string => `${q(name)} changed on another device. Your change was not saved.`,
  items: (n: number): string => (n === 1 ? "1 item" : `${num("en", n)} items`),
  lateBy: (days: number): string => `${days} d`,
  progress: (percent: number): string => `${percent}%`,
  menu: {
    title: "Column",
    ascending: "Sort ascending",
    descending: "Sort descending",
    second: "Add as second sort key",
    third: "Add as third sort key",
    unsort: "Remove from sort",
    hide: "Hide column",
    fit: "Size to fit",
    auto: "Automatic width",
    columns: "Columns…",
    reset: "Reset columns",
  },
  resize: (title: string): string => `Resize ${title}`,
  columns: "Columns",
  move: (title: string): string => `Move ${title}`,
  handle: (command: boolean): string => `Drag to reorder · ${command ? "⌥↑ ⌥↓" : "Alt ↑ Alt ↓"}`,
  pinned: "pinned",
  sortAndGroup: "Sort and group",
  sortBy: "Sort by",
  noDates: "No dates",
  span: (start: string, end: string): string => `${start} – ${end}`,
  record: (reason: string, raw: string, shown: number): string =>
    `${reason}. The record was: ${raw.length > shown ? `${raw.slice(0, shown)}… (${raw.length} characters)` : raw}`,
} as const;

export type ListText = Widen<typeof list>;

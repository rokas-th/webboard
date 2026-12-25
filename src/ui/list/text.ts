import { q } from "../../actions/copy";
import type { GroupBy, SortDir } from "./prefs";

export const LIST_PREFS_UNREADABLE = "Saved List settings for this plan could not be read; they were reset.";

export const SORT_LIMIT = "The List sorts by at most 3 columns. Shift-click a sorted column to drop it.";

export const SORT_TITLE = "Click to sort · Shift-click adds a key";

export const sortRankText = (rank: number, of: number, dir: SortDir): string => `${dir === "asc" ? "ascending" : "descending"}, sort key ${rank} of ${of}`;

export const sortDirText = (dir: SortDir): string => (dir === "asc" ? "ascending" : "descending");

export const NO_STEP = "No step";

export const TASK = "Task";

export const MILESTONE = "Milestone";

export const SORT_UP = "▲";

export const SORT_DOWN = "▼";

export const GROUP_LABELS: Readonly<Record<GroupBy, string>> = {
  outline: "Plan outline",
  step: "Step",
  assignee: "Assignee",
  none: "None",
};

export const NOT_IN_A_GROUP = "Not in a group";

export const GROUP_BY = "Group by";

export const BY_HAND = "By hand";

export const ARRANGE_BY_HAND = "Arrange by hand";

export const CLOSE = "Close";

export const sortedRefusal = (columns: readonly string[]): string =>
  `The list is sorted by ${columns.join(", then ")}, so rows keep that order. To place rows yourself, switch the order to ${BY_HAND}.`;

export const movedSay = (name: string): string => `Moved ${q(name)}`;

export const inGroupSay = (name: string, group: string | null): string => (group === null ? `${q(name)} is no longer in a group` : `${q(name)} is now in group ${group}`);

export const inStepSay = (name: string, step: string): string => `${q(name)} is now in step ${step}`;

export const assignedSay = (name: string, person: string, under: string | null): string =>
  `${q(name)} is now assigned to ${person}${under === null ? "" : `. ${under} stays, and the List shows it under ${under}`}`;

export const unassignedSay = (name: string): string => `${q(name)} is now unassigned`;

export const intoText = (name: string, group: string): string => `${name} → ${group}`;

export const notShownText = (name: string): string => `${q(name)} is not shown in this List, so it cannot be moved here.`;

export const ADD_TASK = "Add a task";

export const addTaskLabel = (section: string): string => (section === "" ? ADD_TASK : `${ADD_TASK} to ${section}`);

export const tooManyLinesText = (n: number): string => `That is ${n.toLocaleString("en-GB")} lines. Paste at most 200 at a time.`;

export const groupLostText = (text: string): string => `The group is gone. Not added: ${q(text)}`;

export const stepLostText = (text: string): string => `The step is gone. Not added: ${q(text)}`;

export const personLostText = (text: string): string => `The person is no longer in the plan. Not added: ${q(text)}`;

export const savedHiddenText = (name: string): string => `${q(name)} is saved. This view does not show it.`;

export const savedHiddenManyText = (n: number): string => `${n.toLocaleString("en-GB")} tasks are saved. This view does not show them.`;

export const cellLabel = (column: string, task: string, value: string): string => `${column} of ${q(task)}: ${value === "" ? "empty" : value}`;

export const editorLabel = (column: string, task: string): string => `${column} of ${q(task)}`;

export const oldStaysText = (message: string): string => `${message} The old value stays.`;

export const goneUnsavedText = (name: string): string => `${q(name)} is no longer in the plan. Your change was not saved.`;

export const changedUnsavedText = (name: string): string => `${q(name)} changed on another device. Your change was not saved.`;

export const SORT_ASC = "↑";

export const SORT_DESC = "↓";

export const PULL_CARET = "▾";

export const sortedText = (keys: readonly { title: string; dir: SortDir }[]): string =>
  `Sorted by ${keys.map((k) => `${k.title} ${k.dir === "asc" ? SORT_ASC : SORT_DESC}`).join(", then ")}`;

export const itemsText = (n: number): string => (n === 1 ? "1 item" : `${n.toLocaleString("en-GB")} items`);

export const GROUP_PREFIX = "Group: ";

export const lateText = (days: number): string => `${days} d`;

export const progressText = (pct: number): string => `${pct}%`;

export const COLUMN_MENU = "Column";

export const SORT_ASCENDING = "Sort ascending";

export const SORT_DESCENDING = "Sort descending";

export const ADD_SECOND_KEY = "Add as second sort key";

export const ADD_THIRD_KEY = "Add as third sort key";

export const REMOVE_FROM_SORT = "Remove from sort";

export const HIDE_COLUMN = "Hide column";

export const SIZE_TO_FIT = "Size to fit";

export const AUTO_WIDTH = "Automatic width";

export const COLUMNS_MORE = "Columns…";

export const RESET_COLUMNS = "Reset columns";

export const resizeLabel = (title: string): string => `Resize ${title}`;

export const COLUMNS_TITLE = "Columns";

export const moveLabel = (title: string): string => `Move ${title}`;

export const handleTitle = (command: boolean): string => `Drag to reorder · ${command ? "⌥↑ ⌥↓" : "Alt ↑ Alt ↓"}`;

export const PINNED = "pinned";

export const SORT_AND_GROUP = "Sort and group";

export const SORT_BY = "Sort by";

export const NO_DATES = "No dates";

export const META_SEP = " · ";

export const spanText = (start: string, end: string): string => `${start} – ${end}`;

export const recordText = (reason: string, raw: string, shown: number): string =>
  `${reason}. The record was: ${raw.length > shown ? `${raw.slice(0, shown)}… (${raw.length} characters)` : raw}`;

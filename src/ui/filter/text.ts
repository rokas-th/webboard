import { q } from "../../actions/copy";
import { MAX_VALUES, type FilterField, type Only, type Others, type When } from "./filter";

export const FILTER_UNREADABLE = "The saved filter for this plan could not be read; it was reset.";

export const VALUE_LIMIT = `A filter holds at most ${MAX_VALUES} values.`;

export const FILTER = "Filter";

export const CLEAR = "Clear";

export const PERSON = "Person";

export const STEP = "Step";

export const DATES = "Dates";

export const MORE = "More";

export const SHOW = "Show";

export const MORE_TITLES: Readonly<Record<Extract<FilterField, "kind" | "group">, string>> = { kind: "Kind", group: "Group" };

export const ALL = "all";

export const personButton = (value: string): string => `Person: ${value}`;

export const stepButton = (value: string): string => `Step: ${value}`;

export const moreButton = (value: string): string => `More: ${value}`;

export const chosenText = (n: number): string => `${n} chosen`;

export const WHEN_LABELS: Readonly<Record<When, string>> = {
  any: "Any dates",
  now: "Running this week",
  next: "Starts in the next 30 days",
  late: "Late",
};

export const ONLY_LABELS: Readonly<Record<Only, string>> = {
  any: "Everything",
  open: "Open",
  soon: "Due soon",
  blocked: "Blocked",
  unscheduled: "Unscheduled",
  done: "Done",
  mine: "Mine",
};

export const ONLY_HINTS: Readonly<Record<Only, string | null>> = {
  any: null,
  open: "Not done",
  soon: "Ends within 7 working days",
  blocked: "Waits on an unfinished predecessor",
  unscheduled: "No start date",
  done: null,
  mine: null,
};

export const REMOVED_STEP = "a removed step";

export const REMOVED_GROUP = "a removed group";

export const REMOVED_VALUE = "This filter names a person, step or group that was removed. That part matches nothing.";

export const tasksText = (shown: number, total: number): string => `${shown.toLocaleString("en-GB")} of ${total.toLocaleString("en-GB")} ${total === 1 ? "task" : "tasks"}`;

export const NONE_FITS = "No task fits this filter. Press Clear to see all tasks.";

export const ONLY_UNDATED_FIT = "Only tasks without dates fit this filter. Board and List show them.";

export const OTHERS_ARE = "In the Timeline, other tasks are";

export const OTHERS_IN_TIMELINE = "Other tasks in the Timeline";

export const OTHERS_ENDINGS: Readonly<Record<Others, string>> = { hide: "hidden", dim: "dimmed" };

export const OTHER_TASKS = "Other tasks";

export const OTHERS_LABELS: Readonly<Record<Others, string>> = { hide: "Hidden", dim: "Dimmed" };

export const noMatchText = (query: string): string => `Nothing here matches ${q(query)}.`;

export const noMatchInFilterText = (query: string): string => `No task in this filter matches ${q(query)}.`;

export const keptText = (name: string): string => `${q(name)} does not fit the filter. It stays in view while it is selected.`;

export const ALL_TASKS = "All tasks";

export const ALL_TASKS_CHANGED = "All tasks (changed)";

export const filterButton = (n: number): string => (n === 0 ? FILTER : `${FILTER} · ${n}`);

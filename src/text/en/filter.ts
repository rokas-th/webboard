import { num } from "../plural";
import type { Widen } from "../widen";
import { quoted as q } from "./words";

const title = "Filter";

const tasks = (shown: number, total: number): string => `${num("en", shown)} of ${num("en", total)} ${total === 1 ? "task" : "tasks"}`;

export const filter = {
  title,
  unreadable: "The saved filter for this plan could not be read; it was reset.",
  valueLimit: (most: number): string => `A filter holds at most ${most} values.`,
  printNoneFits: "No task fits the filter, so there is nothing to print.",
  printed: (parts: readonly (readonly [string, readonly string[]])[], shown: number, total: number): string =>
    `Filter: ${[...parts.map(([part, labels]) => `${part} ${labels.join(" or ")}`), tasks(shown, total)].join(" · ")}`,
  button: (parts: number): string => (parts === 0 ? title : `${title} · ${parts}`),
  clear: "Clear",
  person: "Person",
  step: "Step",
  dates: "Dates",
  more: "More",
  show: "Show",
  kind: "Kind",
  group: "Group",
  all: "all",
  personIs: (value: string): string => `Person: ${value}`,
  stepIs: (value: string): string => `Step: ${value}`,
  moreIs: (value: string): string => `More: ${value}`,
  chosen: (n: number): string => `${n} chosen`,
  when: { any: "Any dates", now: "Running this week", next: "Starts in the next 30 days", late: "Late" },
  only: { any: "Everything", open: "Open", soon: "Due soon", blocked: "Blocked", unscheduled: "Unscheduled", done: "Done", mine: "Mine" },
  hint: { open: "Not done", soon: "Ends within 7 working days", blocked: "Waits on an unfinished predecessor", unscheduled: "No start date" },
  removedStep: "a removed step",
  removedGroup: "a removed group",
  removedValue: "This filter names a person, step or group that was removed. That part matches nothing.",
  tasks,
  noneFits: "No task fits this filter. Press Clear to see all tasks.",
  onlyUndatedFit: "Only tasks without dates fit this filter. Board and List show them.",
  others: {
    title: "Other tasks",
    label: "Other tasks in the Timeline",
    lead: "In the Timeline, other tasks are",
    ending: { hide: "hidden", dim: "dimmed" },
    choice: { hide: "Hidden", dim: "Dimmed" },
  },
  noMatch: (query: string): string => `Nothing here matches ${q(query)}.`,
  noMatchInFilter: (query: string): string => `No task in this filter matches ${q(query)}.`,
  kept: (name: string): string => `${q(name)} does not fit the filter. It stays in view while it is selected.`,
  view: {
    changed: " (changed)",
    menu: "View menu",
    saveAs: "Save as view…",
    saveTitle: "Save as view",
    name: "Name",
    keeps: "A view keeps the filter and whether you look at Timeline, Board or List. It stays on this device.",
    save: "Save",
    saveChanges: "Save the changes",
    undoChanges: "Undo the changes",
    delete: "Delete this view",
    saved: (name: string): string => `View ${q(name)} saved.`,
    deleted: (name: string): string => `View ${q(name)} deleted. No task was changed.`,
    gone: (name: string): string => `View ${q(name)} was deleted in another window. Nothing was changed.`,
    enterName: "Enter a name.",
    nameTooLong: (most: number): string => `A name can have at most ${most} characters.`,
    nameReserved: (name: string): string => `${q(name)} is always there. Choose another name.`,
    nameTaken: (name: string): string => `A view named ${q(name)} already exists.`,
    limit: (most: number): string => `A plan can have at most ${most} views on this device. Delete one before saving another.`,
  },
  views: {
    unreadable: "The saved views for this plan could not be read. They were not changed.",
    newer: "The saved views for this plan come from a newer WebBoard. Update WebBoard to use them.",
    startOver: "Start over…",
    startOverAsk: "Delete the unreadable views of this plan on this device?",
    delete: "Delete",
    copyFailed: (why: string): string => `Could not copy the details: ${why}. Nothing was changed.`,
  },
} as const;

export type FilterText = Widen<typeof filter>;

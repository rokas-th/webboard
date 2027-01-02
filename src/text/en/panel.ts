import type { ItemKind, LinkType } from "../../domain/model";
import type { SkipReason } from "../../domain/schedule";
import { num } from "../plural";
import type { Widen } from "../widen";
import { quoted as q, workingDays } from "./words";

export type LinkSide = "waits" | "blocks";

export type LinkedKind = Exclude<ItemKind, "group">;

export interface HeldSay {
  start: string;
  from: string;
  type: LinkType;
  counted: string;
  lag: number;
  others: readonly string[];
}

type End = "start" | "finish";

const HELD_END: Readonly<Record<LinkType, End>> = { FS: "start", SS: "start", FF: "finish", SF: "finish" };

const COUNTED_END: Readonly<Record<LinkType, End>> = { FS: "finish", SS: "start", FF: "finish", SF: "start" };

const thirdPerson: Readonly<Record<End, string>> = { start: "starts", finish: "finishes" };

const startsWherePut = (kind: LinkedKind): string => `Nothing. This ${kind} starts when you put it.`;

const sentence = (side: LinkSide, type: LinkType, lag: number): string => {
  const [later, earlier] = side === "waits" ? ["This", "it"] : ["It", "this"];
  const held = HELD_END[type];
  const counted = `${earlier} ${thirdPerson[COUNTED_END[type]]}`;
  if (lag === 0) return `${later} ${thirdPerson[held]} after ${counted}.`;
  return lag > 0 ? `${later} ${thirdPerson[held]} ${workingDays(lag)} after ${counted}.` : `${later} can ${held} ${workingDays(-lag)} before ${counted}.`;
};

const datesTail = (type: LinkType, lag: number): string => {
  const held = HELD_END[type];
  if (lag > 0) return ` and this ${thirdPerson[held]} ${workingDays(lag)} after that`;
  if (lag < 0) return ` and this can ${held} ${workingDays(-lag)} before that`;
  return held === "finish" ? " and this finishes no earlier" : "";
};

const sameDate = (others: readonly string[]): string => {
  if (others.length === 0) return "";
  if (others.length === 1) return ` ${q(others[0])} holds the same date.`;
  return ` ${q(others[0])} and ${others.length - 1} more hold the same date.`;
};

const nothingCounts: Readonly<Record<SkipReason, (name: string) => string>> = {
  loop: (name) => `the link from ${q(name)} is part of a loop`,
  undated: (name) => `${q(name)} has no dates yet`,
};

const impact = (itemsChanged: number, movedLater: number): string => {
  if (itemsChanged === 0) return "No item dates change.";
  const changes = `Changes ${itemsChanged} ${itemsChanged === 1 ? "item" : "items"}`;
  if (movedLater === 0) return changes;
  return `${changes}; ${movedLater} ${movedLater === 1 ? "moves" : "move"} later`;
};

const openAsModal = "Open as modal";

const backToInspector = "Back to the inspector";

export const panel = {
  item: {
    name: "Name",
    status: "Status",
    statuses: { todo: "Not started", doing: "In progress", done: "Done" },
    reached: "reached",
    open: "open",
    fromPredecessors: "· from its predecessors",
    span: "Span",
    items: "Items",
    groupDates: "A group's dates come from the items in it.",
    horizon: "Horizon",
    step: "Step",
    date: "Date",
    start: "Start",
    end: "End",
    duration: "Duration",
    days: workingDays,
    dayUnit: (n: number): string => (n === 1 ? "working day" : "working days"),
    shorter: "Shorter by one working day",
    longer: "Longer by one working day",
    progress: "Progress",
    group: "Group",
    topLevel: "Top level",
    moveUp: "Move up",
    moveDown: "Move down",
    duplicate: "Duplicate",
    unschedule: "Unschedule",
    notes: "Notes",
    notesPlaceholder: "Anything worth knowing about this item",
    delete: "Delete",
  },
  detail: {
    openAsModal,
    openAsModalTitle: (command: boolean): string => `${openAsModal} (Space, ${command ? "⌘↓" : "Ctrl ↓"})`,
    back: backToInspector,
    backTitle: `${backToInspector} (Space)`,
    expand: "Expand to full height",
    collapse: "Back to medium height",
    kind: { task: "TASK", milestone: "MILESTONE", group: "GROUP" },
    position: (at: number, of: number): string => `Item ${at} of ${of}`,
    noPosition: (of: number): string => `No position among ${of === 1 ? "1 item" : `${num("en", of)} items`}`,
    previous: "Previous item",
    previousTitle: "Previous (↑ or K)",
    next: "Next item",
    nextTitle: "Next (↓ or J)",
  },
  links: {
    heading: { waits: "Waits for", blocks: "Blocks" },
    add: { waits: "+ This waits for…", blocks: "+ This blocks…" },
    pickerTitle: { waits: "This waits for…", blocks: "This blocks…" },
    pickerField: "Task name",
    pickerPlaceholder: "Type a task name",
    pickerNone: "No task with that name.",
    pickerMore: (n: number): string => `${num("en", n)} more, keep typing`,
    alreadyLinked: "Already linked.",
    empty: (side: LinkSide, kind: LinkedKind): string => (side === "waits" ? startsWherePut(kind) : `Nothing waits for this ${kind}.`),
    kindGroup: "Kind of link",
    kind: { FS: "One after the other", SS: "Start together", FF: "Finish together", SF: "Finish when it starts" },
    sentence,
    thenWait: "Then wait",
    waitUnit: (lag: number): string => (Math.abs(lag) === 1 ? "working day" : "working days"),
    waitField: "Working days to wait",
    waitLess: "One working day less",
    waitMore: "One working day more",
    edit: (name: string): string => `Change the link with ${q(name)}`,
    remove: (name: string): string => `Unlink ${q(name)}`,
    holds: "holds the date",
    leavesRoom: "leaves room",
    waitingDays: "waiting days",
    room: (days: number): string => (days === 0 ? "leaves no room" : `leaves ${workingDays(days)} of room`),
    needs: (day: string): string => `asks for ${day} or later`,
    notCounted: { loop: "part of a loop, does not count", undated: "has no dates yet, does not count" },
    why: {
      heading: "Why it starts where it starts",
      picture: "Bars for this item and each one it waits for, with a line for every link.",
      free: startsWherePut,
      nothingCounts: (why: SkipReason, name: string): string => `No link holds the date: ${nothingCounts[why](name)}.`,
      held: (h: HeldSay): string => `Starts ${h.start} because ${q(h.from)} ${thirdPerson[COUNTED_END[h.type]]} ${h.counted}${datesTail(h.type, h.lag)}.${sameDate(h.others)}`,
      early: (start: string, required: string): string => `Starts ${start}. Its links ask for ${required} or later.`,
      later: (start: string, required: string, room: number): string => `Starts ${start}, where it was put. Its links allow ${required}, ${workingDays(room)} earlier.`,
    },
  },
  history: {
    title: "History",
    revert: "Revert this action",
    bringBack: "Bring this action back",
    revertShort: "Revert",
    bringBackShort: "Bring back",
    older: "Show older changes",
    impact,
    cancel: "Cancel",
    apply: "Apply",
  },
  trash: { title: "Trash", restore: "Restore" },
  baselines: {
    title: "Baselines",
    name: "Baseline name",
    hide: "Hide",
    show: "Show",
    remove: "Remove",
    save: "Save baseline",
  },
  baselinesNone: {
    title: "No baseline yet",
    what: "A baseline keeps today's dates. Later the Timeline shows how far each task has moved since then.",
  },
  plan: {
    title: "Plan",
    back: "‹ Plan",
    progress: (percent: number): string => `Progress ${percent} %`,
    stat: {
      items: "Items",
      done: "Done",
      unscheduled: "Unscheduled",
      late: "Late",
      held: "Held",
      conflicts: "Conflicts",
      todo: "Not started",
      doing: "In progress",
    },
    workingTime: "Working time",
  },
} as const;

export type PanelText = Widen<typeof panel>;

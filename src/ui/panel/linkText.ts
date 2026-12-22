import { q, workingDays } from "../../actions/copy";
import type { Day } from "../../domain/dates";
import type { ItemId, ItemKind, LinkType } from "../../domain/model";
import type { LinkBound, SkipReason, StartReason } from "../../domain/schedule";

export type Side = "waits" | "blocks";

export type LinkedKind = Exclude<ItemKind, "group">;

export const HEADING: Readonly<Record<Side, string>> = { waits: "Waits for", blocks: "Blocks" };

export const ADD_LINK: Readonly<Record<Side, string>> = { waits: "+ This waits for…", blocks: "+ This blocks…" };

export const PICKER_TITLE: Readonly<Record<Side, string>> = { waits: "This waits for…", blocks: "This blocks…" };

export const startsWherePut = (kind: LinkedKind): string => `Nothing. This ${kind} starts when you put it.`;

export const emptyText = (side: Side, kind: LinkedKind): string => (side === "waits" ? startsWherePut(kind) : `Nothing waits for this ${kind}.`);

export const LINK_TYPES: readonly LinkType[] = ["FS", "SS", "FF", "SF"];

export const KIND_GROUP = "Kind of link";

export const KIND_TITLE: Readonly<Record<LinkType, string>> = {
  FS: "One after the other",
  SS: "Start together",
  FF: "Finish together",
  SF: "Finish when it starts",
};

const HELD_END: Readonly<Record<LinkType, "start" | "finish">> = { FS: "start", SS: "start", FF: "finish", SF: "finish" };

const COUNTED_END: Readonly<Record<LinkType, "start" | "finish">> = { FS: "finish", SS: "start", FF: "finish", SF: "start" };

const thirdPerson = (verb: "start" | "finish"): string => (verb === "start" ? "starts" : "finishes");

export function linkSentence(side: Side, type: LinkType, lag: number): string {
  const [later, earlier] = side === "waits" ? ["This", "it"] : ["It", "this"];
  const held = HELD_END[type];
  const counted = `${earlier} ${thirdPerson(COUNTED_END[type])}`;
  if (lag === 0) return `${later} ${thirdPerson(held)} after ${counted}.`;
  return lag > 0 ? `${later} ${thirdPerson(held)} ${workingDays(lag)} after ${counted}.` : `${later} can ${held} ${workingDays(-lag)} before ${counted}.`;
}

export const THEN_WAIT = "Then wait";

export const waitUnit = (lag: number): string => (Math.abs(lag) === 1 ? "working day" : "working days");

export const WAIT_FIELD = "Working days to wait";

export const WAIT_LESS = "One working day less";

export const WAIT_MORE = "One working day more";

export const editLabel = (name: string): string => `Change the link with ${q(name)}`;

export const removeLabel = (name: string): string => `Unlink ${q(name)}`;

export const HOLDS = "holds the date";

export const LEAVES_ROOM = "leaves room";

export const WAITING_DAYS = "waiting days";

export const roomText = (room: number): string => (room === 0 ? "leaves no room" : `leaves ${workingDays(room)} of room`);

export const needsText = (day: string): string => `asks for ${day} or later`;

export const NOT_COUNTED: Readonly<Record<SkipReason, string>> = {
  loop: "part of a loop, does not count",
  undated: "has no dates yet, does not count",
};

export const WHY_HEADING = "Why it starts where it starts";

export const PICTURE_LABEL = "Bars for this item and each one it waits for, with a line for every link.";

const datesTail = (type: LinkType, lag: number): string => {
  const held = HELD_END[type];
  if (lag > 0) return ` and this ${thirdPerson(held)} ${workingDays(lag)} after that`;
  if (lag < 0) return ` and this can ${held} ${workingDays(-lag)} before that`;
  return held === "finish" ? " and this finishes no earlier" : "";
};

const sameDate = (others: readonly string[]): string => {
  if (others.length === 0) return "";
  if (others.length === 1) return ` ${q(others[0])} holds the same date.`;
  return ` ${q(others[0])} and ${others.length - 1} more hold the same date.`;
};

export interface WhyNames {
  kind: LinkedKind;
  name(id: ItemId): string;
  day(d: Day): string;
}

const NOTHING_COUNTS: Readonly<Record<SkipReason, (name: string) => string>> = {
  loop: (name) => `the link from ${name} is part of a loop`,
  undated: (name) => `${name} has no dates yet`,
};

export const nothingCountsText = (why: SkipReason, name: string): string => `No link holds the date: ${NOTHING_COUNTS[why](q(name))}.`;

function heldText(holders: readonly LinkBound[], start: Day, o: WhyNames): string {
  const [first, ...rest] = holders;
  if (first === undefined) throw new Error("whyText: a held date without a link that holds it");
  const { link } = first;
  const lead = `Starts ${o.day(start)} because ${q(o.name(link.from))} ${thirdPerson(COUNTED_END[link.type])} ${o.day(first.counted)}`;
  return `${lead}${datesTail(link.type, link.lag)}.${sameDate(rest.map((b) => o.name(b.link.from)))}`;
}

export function whyText(r: StartReason, o: WhyNames): string {
  if (r.kind === "held") return heldText(r.holders, r.start, o);
  if (r.required === null) return startsWherePut(o.kind);
  if (r.kind === "early") return `Starts ${o.day(r.start)}. Its links ask for ${o.day(r.required)} or later.`;
  const room = Math.min(...r.bounds.map((b) => b.room));
  return `Starts ${o.day(r.start)}, where it was put. Its links allow ${o.day(r.required)}, ${workingDays(room)} earlier.`;
}

export const PICKER_FIELD = "Task name";

export const PICKER_PLACEHOLDER = "Type a task name";

export const PICKER_NONE = "No task with that name.";

export const ALREADY_LINKED = "Already linked.";

export const moreText = (n: number): string => `${n.toLocaleString("en-GB")} more, keep typing`;

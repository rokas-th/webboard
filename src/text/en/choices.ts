import type { LinkType, Status, StepColour } from "../../domain/model";
import type { Lock } from "../../domain/schedule";
import type { SideState } from "../../plan/choices";
import { sideLabel, type SideSay } from "../../plan/side";
import { list } from "../plural";
import type { Widen } from "../widen";
import { quoted as q, workingDays } from "./words";

export type UnitSay =
  | { k: "item"; name: string }
  | { k: "link"; from: string; to: string }
  | { k: "calendar" }
  | { k: "planName" }
  | { k: "change" }
  | { k: "defaults" }
  | { k: "baseline"; name: string | null }
  | { k: "step"; name: string | null }
  | { k: "person"; name: string | null };

export type GroupSay = { k: "root" } | { k: "in"; name: string } | { k: "missing" } | { k: "trashed"; name: string } | { k: "notGroup"; name: string };

export type StepSay = { k: "firstOpen" } | { k: "removed" } | { k: "open"; name: string } | { k: "completing"; name: string };

export type WhoSay = { k: "nobody" } | { k: "removed" } | { k: "person"; name: string };

export interface DefaultsSay {
  days: number;
  dated: boolean;
  who: WhoSay;
  group: GroupSay;
  step: StepSay;
}

export interface StepLook {
  name: string;
  colour: StepColour;
  completes: boolean;
  limit: number | null;
}

const count = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const signed = (n: number): string => (n < 0 ? `−${-n}` : `+${n}`);

const statusTail: Readonly<Record<Status, string>> = { todo: "", doing: " · in progress", done: " · done" };

const stopReason: Readonly<Record<Lock, string>> = { held: "held", done: "done", doing: "in progress" };

const gone = "removed";

const unscheduled = "unscheduled";

function subject(u: UnitSay): string {
  switch (u.k) {
    case "item":
      return q(u.name);
    case "link":
      return `The link ${q(u.from)} → ${q(u.to)}`;
    case "calendar":
      return "The calendar";
    case "planName":
      return "The plan name";
    case "change":
      return "The change";
    case "defaults":
      return "The plan’s defaults";
    case "baseline":
      return u.name === null ? "A removed baseline" : `Baseline ${q(u.name)}`;
    case "step":
      return u.name === null ? "A removed step" : `The step ${q(u.name)}`;
    case "person":
      return u.name === null ? "A removed person" : `The person ${q(u.name)}`;
  }
}

function side(s: SideState): string {
  switch (s.k) {
    case "side":
      return sideLabel(s.side);
    case "stays":
      return `“${s.item}” stays in the Trash`;
    case "movedOut":
      return `“${s.item}” is moved out of it`;
    case "restored":
      return `“${s.item}” is restored with the ${sideLabel(s.side)}'s edit`;
  }
}

function defaultWho(w: WhoSay): string {
  switch (w.k) {
    case "nobody":
      return "nobody";
    case "removed":
      return "a removed person";
    case "person":
      return q(w.name);
  }
}

function defaultGroup(g: GroupSay): string {
  switch (g.k) {
    case "root":
      return "plan root";
    case "in":
      return `into ${q(g.name)}`;
    case "missing":
      return "into a missing group";
    case "trashed":
      return `into ${q(g.name)} (in the Trash)`;
    case "notGroup":
      return `into ${q(g.name)}, not a group`;
  }
}

function defaultStep(s: StepSay): string {
  switch (s.k) {
    case "firstOpen":
      return "first open step";
    case "removed":
      return "to a removed step";
    case "open":
      return `to ${q(s.name)}`;
    case "completing":
      return `to ${q(s.name)}, which completes items`;
  }
}

export const choices = {
  title: "Choose which to keep",
  choose: "Choose",
  chooseMore: "Choose…",
  calendarBanner: "The calendar was changed on two devices. Nothing moves until you choose.",
  changedOn: (sides: readonly SideSay[]): string => `Changed on ${list("en", sides.map(sideLabel))}. Choose which to keep.`,
  sideName: (s: SideSay): string => sideLabel(s),
  side,
  either: (sides: readonly SideState[]): string => sides.map(side).join(" or "),
  keep: (s: SideSay): string => `Keep ${sideLabel(s)}`,
  keepOther: "Keep the other version",
  showMoves: "Show what moves",
  pushFromPredecessors: "Push from predecessors",
  returnPushed: "Return the items the other side's push moved",
  perItem: "Pick per item",
  asKept: "As the kept side",
  pickDropped: (u: UnitSay): string => `Your pick for ${subject(u)} no longer applies.`,
  conflicts: (n: number): string => count(n, "conflict", "conflicts"),
  goToFirst: "Go to first conflict",
  held: (n: number): string => `${n} held`,
  subject,
  line: (u: UnitSay, value: string): string => `${subject(u)}: ${value}`,
  stopped: (reason: Lock, item: string): string => `stopped at ${stopReason[reason]} ${q(item)}`,
  summary: (moves: number, conflicts: number): string => (conflicts > 0 ? `moves ${moves} · ${count(conflicts, "conflict", "conflicts")}` : `moves ${moves}`),
  outcome: (item: string, before: string | null, after: string | null, shift: number): string => {
    const dates = `${item}  ${before ?? unscheduled} → ${after ?? unscheduled}`;
    if (before === null || after === null) return dates;
    return `${dates} · ${shift === 0 ? "unchanged" : `${shift < 0 ? "−" : "+"}${workingDays(Math.abs(shift))}`}`;
  },
  notInGroup: "Not in a group",
  value: {
    inTrash: "in the Trash",
    inPlan: "in the plan",
    schedule: (start: string | null, dur: number, status: Status): string =>
      `${start === null ? unscheduled : `starts ${start}`}${dur === 0 ? "" : ` · ${workingDays(dur)}`}${statusTail[status]}`,
    place: (group: string | null): string => (group === null ? "at the top level" : `in ${q(group)}`),
    references: (refs: readonly string[]): string => (refs.length === 0 ? "no references" : `${count(refs.length, "reference", "references")}: ${refs.join(", ")}`),
    noLink: "no link",
    link: (type: LinkType, lag: number): string => (lag === 0 ? type : `${type} ${signed(lag)}d`),
    region: (name: string | null): string => (name === null ? "no holiday region" : `holiday region ${name}`),
    noClosure: "no closure",
    closure: (span: string, name: string): string => `closure ${span} ${q(name)}`,
    notTuned: "not tuned",
    dayOff: (name: string): string => `day off ${q(name)}`,
    workDay: "work this day",
    countedOff: "counted as a day off",
    noHolidays: (year: string): string => `${year}: no holiday data`,
    holidays: (year: string, days: number, source: string): string => `${year}: ${count(days, "day", "days")} from ${source}`,
    calendarLink: "a calendar link",
    baseline: (name: string | null): string => (name === null ? gone : `baseline ${q(name)}`),
    stands: "this change stands",
    undone: (lbl: string): string => `this change is undone: ${lbl}`,
    step: (s: StepLook | null): string => (s === null ? gone : `step ${q(s.name)} · ${s.colour}${s.completes ? " · completes" : ""}${s.limit === null ? "" : ` · limit ${s.limit}`}`),
    noStep: "no step",
    inStep: (name: string | null): string => (name === null ? "in a removed step" : `in step ${q(name)}`),
    outlineOrder: "in outline order on the Board",
    byHand: "placed by hand on the Board",
    person: (p: { name: string; initials: string; colour: StepColour } | null): string => (p === null ? gone : `person ${q(p.name)} · ${p.initials} · ${p.colour}`),
    assigned: (names: readonly string[], former: number): string =>
      names.length === 0 && former === 0
        ? "unassigned"
        : `assigned to ${list("en", [...names.map(q), ...(former === 0 ? [] : [former === 1 ? "a former person" : `${former} former people`])])}`,
    defaults: (d: DefaultsSay): string => [count(d.days, "day", "days"), d.dated ? "dated" : "undated", defaultWho(d.who), defaultGroup(d.group), defaultStep(d.step)].join(" · "),
  },
  fix: {
    dayOff: (shownFrom: string): string => `Starts on a day off — shown from ${shownFrom}`,
    snap: "Snap to next working day",
    loop: (from: string): string => `The link from ${q(from)} is part of a loop.`,
    removeLink: "Remove the link",
    shorten: (lag: number): string => `Shorten the lag to ${lag < 0 ? `−${-lag}` : lag}`,
    early: (from: string): string => `Starts earlier than the link from ${q(from)} allows.`,
    openChoice: "Open the choice",
    push: (item: string, day: string): string => `Push ${q(item)} to ${day}`,
  },
} as const;

export type ChoicesText = Widen<typeof choices>;

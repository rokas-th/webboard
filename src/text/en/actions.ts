import type { KeptSubject } from "../../actions/undo";
import { logLabel, subjectText, type Subject } from "../../actions/logLabel";
import type { ItemKind, Status } from "../../domain/model";
import type { Widen } from "../widen";
import { capital, count, items, quoted as q, tasks, workingDays } from "./words";

const status: Readonly<Record<Status, string>> = { done: "done", doing: "in progress", todo: "to do" };

const kind: Readonly<Record<ItemKind, string>> = { task: "task", group: "group", milestone: "milestone" };

const toFix = (conflicts: number): string => (conflicts === 0 ? "." : ` — ${count(conflicts, "conflict", "conflicts")} to fix`);

const link = (from: string, to: string): string => `${q(from)} → ${q(to)}`;

const isPlural = (s: Subject): boolean => s.k === "items" || s.k === "defaults" || (s.k === "several" && s.of.some(isPlural));

const settledLead = (s: Subject): string => `${subjectText(s)} ${isPlural(s) ? "are" : "is"} settled`;

const remaining = (n: number): string => (n === 0 ? "no items remain." : n === 1 ? "1 item in this choice remains." : `${n} items in this choice remain.`);

const keptSubject = (s: KeptSubject): string => (s.k === "link" ? `The link ${link(s.from, s.to)}` : capital(subjectText(s)));

const changedSince = (s: KeptSubject, device: string): string => `${keptSubject(s)} ${s.k === "defaults" ? "were" : "was"} changed since on the ${device}`;

export const actions = {
  label: logLabel,
  quoted: q,
  items,
  workingDays,
  former: (name: string | null): string => (name === null ? "Former person" : `Former: ${name}`),
  unnamedDevice: (id: string): string => `Device ${id}`,
  copyName: (name: string): string => `${name} copy`,
  imported: (n: number, conflicts: number): string => `Imported ${tasks(n)}${toFix(conflicts)}`,
  importedPlan: (name: string, n: number, conflicts: number): string => `Imported ${q(name)} with ${tasks(n)}${toFix(conflicts)}`,
  sentence: {
    trashUndo: "Undo brings it back.",
    trashUndoMany: "Undo brings them back.",
    calendarUndo: "Undo puts the old one back.",
    switched: "Cards now keep their steps. Undo goes back to dates.",
    moved: (n: number): string => `${items(n)} moved.`,
    settled: (s: Subject): string => `${capital(settledLead(s))}.`,
    settledItems: (s: Subject, remain: number): string => `${settledLead(s)}; ${remaining(remain)}`,
  },
  kept: {
    changed: (s: KeptSubject, device: string): string => `${changedSince(s, device)} — kept`,
    trashed: (s: KeptSubject, device: string): string => `${changedSince(s, device)} — moved to the Trash`,
    leftGroup: (name: string, device: string | null): string =>
      `${q(name)} was placed inside it${device === null ? "" : ` on the ${device}`} — moved to the top level`,
  },
  refusal: {
    emptyName: "The name is empty. Type at least one character.",
    nothing: "Nothing to change.",
    loop: (names: readonly string[]): string => `This link would close a loop: ${[...names, names[0]].map(q).join(" → ")}.`,
    self: "An item cannot depend on itself.",
    groupLink: "Groups take no dependencies; link the tasks inside them.",
    noWorkdays: "A calendar needs at least one working day.",
    closure: "A closure needs a name and a first day.",
    closureOrder: "The last day is before the first day.",
    closureLength: (days: number): string => `A closure can last at most ${days} days.`,
    taskDur: "A task lasts 1 to 3650 working days.",
    dateRange: "Dates run from 1 Jan 1900 to 31 Dec 2199.",
    lagRange: "A lag is at most 1000 working days either way.",
    movedPast: (name: string): string => `${q(name)} would move past 31 Dec 2199.`,
    stretched: (name: string): string => `${q(name)} would last more than 3650 working days on this calendar.`,
    milestoneDur: "Milestones have no duration.",
    progress: "Progress is a whole number from 0 to 100.",
    noDates: (name: string): string => `${q(name)} has no dates yet. Schedule it first.`,
    trashed: (name: string): string => `${q(name)} is in the Trash. Restore it first.`,
    inside: (name: string, group: string): string => `${q(name)} is inside ${q(group)}, which is in the Trash. Restore ${q(group)} first.`,
    selfParent: "A group cannot go inside itself.",
    keptLoop: (group: string): string => `Keeping this would put ${q(group)} inside itself. Keep the other side, or move one of the groups first.`,
    milestoneStatus: (name: string): string => `${q(name)} is done when its predecessors are done.`,
    lockedFix: (name: string, lock: "done" | "doing"): string =>
      `${q(name)} is ${status[lock]}; done and in-progress items keep their dates. Shorten the lag or remove the link.`,
    heldFix: (name: string): string => `${q(name)} is held in an open choice. Choose a version first.`,
    loopFix: "A loop is fixed by removing one of its links.",
    fixed: "This conflict is already fixed.",
    doneProgress: "A done item is at 100 %.",
    doneSetProgress: (name: string): string => `${q(name)} is done. Mark it in progress to set its progress.`,
    stepNameLong: "A step name has at most 32 characters.",
    stepNameTaken: (name: string): string => `There is already a step named ${q(name)}.`,
    lastStep: "A plan keeps at least one step.",
    stepNotEmpty: (name: string, n: number, hidden: number): string =>
      `${q(name)} holds ${items(n)}${hidden === 0 ? "" : hidden === n ? ` that ${n === 1 ? "is" : "are"} done or in the Trash` : `, ${hidden} of them done or in the Trash`}. Choose a step to move them to.`,
    lastOpenStep: "A plan keeps at least one step that does not complete items.",
    stepHoldsOpen: (name: string, n: number): string => `${q(name)} holds ${items(n)} that ${n === 1 ? "is not done. Move it" : "are not done. Move them"} to another step first.`,
    noOpenStep: "This plan has no step for new items. Add a step first.",
    stepLimit: "A limit is a whole number from 1 to 99.",
    horizonInSteps: "This plan uses steps. Move the item to a step instead.",
    personNameLong: "A name has at most 64 characters.",
    personNameTaken: (name: string): string => `There is already a person named ${q(name)}.`,
    initials: "Initials are 1 to 3 characters without spaces.",
    assigneesFull: (name: string): string => `${q(name)} already has 8 assignees.`,
    assigneesMax: "An item has at most 8 assignees.",
    defaultDur: "A new task lasts 1 to 3650 working days.",
    defaultStepByDates: (later: string): string => `This plan follows dates, so new undated items go to ${q(later)}. Use steps first.`,
    copyUnreadable: "This plan holds changes this version of WebBoard cannot read, so a copy would miss them. Update WebBoard, then try again.",
    copyPending: "This plan is still waiting for changes from another device, so a copy would miss them. Try again when it has synced.",
    openChoice: "This change is one side of an open choice. Keep the other version to undo it.",
    undoFirst: "The action that created this plan cannot be undone.",
    revertFirst: "The action that created this plan cannot be reverted.",
    table: (why: readonly string[]): string => `WebBoard refuses this import: ${why.join("; ")}`,
  },
  update: {
    status,
    kind,
    field: {
      name: "name",
      kind: "kind",
      start: "start",
      duration: "duration",
      progress: "progress",
      status: "status",
      group: "group",
      position: "position",
      assignees: "assignees",
      note: "note",
      linkFrom: (name: string): string => `link from ${name}`,
    },
    leftOut: {
      planName: "plan name",
      steps: "steps",
      peopleLooks: "people’s initials and colours",
      calendar: "calendar",
      baselines: "baselines",
      defaults: "defaults",
    },
    none: "none",
    emptyNote: "empty",
    topLevel: "top level",
    nobody: "nobody",
    removedPerson: "a removed person",
    days: (n: number): string => `${n} ${n === 1 ? "day" : "days"}`,
    percent: (n: number): string => `${n}%`,
    notesReplaced: (n: number): string => (n === 1 ? "Replaced 1 note; Undo does not bring it back." : `Replaced ${n} notes; Undo does not bring them back.`),
    kindClash: (name: string, inPlan: ItemKind, inFile: ItemKind, file: string): string =>
      `${q(name)} is a ${kind[inPlan]} in this plan and a ${kind[inFile]} in ${file}; WebBoard cannot turn a group into a task or milestone or back.`,
    personGone: (name: string, file: string): string => `${q(name)} is assigned to a person removed in ${file}; assign it again there and export it once more.`,
    refused: (file: string, why: readonly string[]): string => `WebBoard refuses the update from ${file}: ${why.join("; ")}`,
    loop: (file: string, links: readonly { from: string; to: string }[]): string =>
      `The update from ${file} would make a loop of links: ${links.map((l) => link(l.from, l.to)).join("; ")}`,
  },
  example: {
    plan: "Example: Website relaunch",
    closure: "Team offsite",
    baseline: "Agreed plan",
    group: { discovery: "Discovery", design: "Design", build: "Build", backend: "Backend", frontend: "Frontend", launch: "Launch" },
    row: {
      kickoff: "Kickoff",
      interviews: "Stakeholder interviews",
      requirements: "Requirements",
      wireframes: "Wireframes",
      visual: "Visual design",
      signOff: "Design sign-off",
      cms: "CMS setup",
      content: "Content migration",
      search: "Search",
      templates: "Page templates",
      responsive: "Responsive pass",
      qa: "QA and fixes",
      live: "Go live",
      retro: "Retrospective",
    },
    note: {
      kickoff: "Agenda: goals, scope, roles. The slides are in the shared drive.",
      visual: "Two directions presented; the client prefers B. Waiting for the final logo files.",
      qa: "Test in Safari, Chrome and Firefox, on desktop and on a phone.",
    },
  },
};

export type ActionsText = Widen<typeof actions>;

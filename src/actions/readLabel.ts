import { isCalendarDate } from "../domain/dates";
import { LOG_MONTHS, type LogDate } from "../domain/logDate";
import { STEP_COLOURS, type Horizon, type ItemKind, type LinkType, type Status } from "../domain/model";
import type { Lock } from "../domain/schedule";
import type { SideDevice } from "../plan/side";
import { HORIZON, labelOf, logLabel, STATUS, STOP_REASON, writeLabel, type Label, type LabelArgs, type LabelPart, type NamedStop, type Subject } from "./logLabel";

export const READ_AT_MOST = 2000;

type Part = "pushed" | "calendarEffect" | "undid" | "redid" | "reverted" | "broughtBack" | "recorded" | "keptOf" | "keptChanges" | "keptSo" | "stays" | "keptWhere" | "sideStarts";

type Plain = Exclude<keyof LabelArgs, Part>;

const KINDS: readonly ItemKind[] = ["task", "group", "milestone"];
const LINK_TYPES: readonly LinkType[] = ["FS", "SS", "FF", "SF"];
const STATUSES: readonly Status[] = ["done", "doing", "todo"];
const HORIZONS: readonly Horizon[] = ["now", "next", "later"];
const LOCKS: readonly Lock[] = ["held", "done", "doing"];
const LEAP_YEAR = "2000";

const one = <A>(a: A): [A] => [a];

const two = <A, B>(as: readonly A[], bs: readonly B[]): [A, B][] => as.flatMap((a) => bs.map((b): [A, B] => [a, b]));

const three = <A, B, C>(as: readonly A[], bs: readonly B[], cs: readonly C[]): [A, B, C][] => two(as, two(bs, cs)).map(([a, [b, c]]) => [a, b, c]);

const placesOf = (text: string, part: string): number[] => Array.from({ length: text.length }, (_, i) => i).filter((i) => text.startsWith(part, i));

const cut = (text: string, seps: readonly string[]): string[][] => {
  if (seps.length === 0) return [[text]];
  const [sep, ...more] = seps;
  return placesOf(text, sep).flatMap((i) => cut(text.slice(i + sep.length), more).map((rest) => [text.slice(0, i), ...rest]));
};

const between = (text: string, head: string, tail: string, ...seps: readonly string[]): string[][] =>
  text.length > head.length + tail.length && text.startsWith(head) && text.endsWith(tail)
    ? cut(text.slice(head.length, text.length - tail.length), seps).filter((holes) => holes.every((hole) => hole !== ""))
    : [];

const names = (text: string, head: string, tail: string): string[] => between(text, head, tail).flat();

const pairs = (text: string, head: string, sep: string, tail: string): [string, string][] => between(text, head, tail, sep).map(([a, b]) => [a, b]);

const when = <A>(text: string, whole: string, value: A): A[] => (text === whole ? [value] : []);

const wholeNumber = (text: string): number[] => (/^−?\d{1,9}$/.test(text) ? [Number(text.replace("−", "-"))] : []);

const counted = (text: string, unit: string): number[] => {
  const m = /^(−?\d{1,9}) (.+)$/.exec(text);
  return m === null || (m[2] !== unit && m[2] !== `${unit}s`) ? [] : wholeNumber(m[1]);
};

const items = (text: string): number[] => counted(text, "item");

const tasks = (text: string): number[] => counted(text, "task");

const workingDays = (text: string): number[] => counted(text, "working day");

const dates = (text: string): LogDate[] => {
  const m = /^(\d{1,2}) (\w{3})(?: (\d{4}))?$/.exec(text);
  if (m === null) return [];
  const month = LOG_MONTHS.findIndex((x) => x === m[2]) + 1;
  const iso = `${m[3] ?? LEAP_YEAR}-${String(month).padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return isCalendarDate(iso) ? [{ y: m[3] === undefined ? null : Number(m[3]), m: month, d: Number(m[1]) }] : [];
};

const subjects = (text: string): Subject[] => [
  ...names(text, "“", "”").map((name): Subject => ({ k: "item", name })),
  ...items(text).map((n): Subject => ({ k: "items", n })),
];

const READ: { readonly [K in Plain]: (text: string) => LabelArgs[K][] } = {
  moved: (t) => [
    ...pairs(t, "Moved ", " later by ", "").flatMap(([what, days]) => two(subjects(what), workingDays(days))),
    ...pairs(t, "Moved ", " earlier by ", "").flatMap(([what, days]) => two(subjects(what), workingDays(days).map((n) => -n))),
  ],
  resized: (t) => pairs(t, "Resized “", "” to ", "").flatMap(([name, days]) => two([name], workingDays(days))),
  added: (t) => KINDS.flatMap((kind) => two([kind], names(t, `Added ${kind} “`, "”"))),
  addedMany: (t) => [...two(names(t, "Added ", "").flatMap(tasks), [null]), ...pairs(t, "Added ", " to “", "”").flatMap(([n, group]) => two(tasks(n), [group]))],
  renamed: (t) => pairs(t, "Renamed “", "” to “", "”"),
  scheduled: (t) => pairs(t, "Scheduled “", "” from ", "").flatMap(([name, day]) => two([name], dates(day))),
  unscheduled: (t) => names(t, "Unscheduled “", "”").map(one),
  marked: (t) => STATUSES.flatMap((status) => two(names(t, "Marked “", `” ${STATUS[status]}`), [status])),
  progress: (t) => pairs(t, "Set “", "” to ", " %").flatMap(([name, n]) => two([name], wholeNumber(n))),
  horizon: (t) => HORIZONS.flatMap((horizon) => two(names(t, "Moved “", `” to ${HORIZON[horizon]}`), [horizon])),
  changed: (t) => names(t, "Changed “", "”").map(one),
  into: (t) => pairs(t, "Moved ", " into “", "”").flatMap(([what, group]) => two(subjects(what), [group])),
  top: (t) => names(t, "Moved ", " to the top level").flatMap(subjects).map(one),
  reordered: (t) => names(t, "Reordered “", "”").map(one),
  trashed: (t) => names(t, "Moved ", " to the Trash").flatMap(subjects).map(one),
  restored: (t) => names(t, "Restored ", " from the Trash").flatMap(subjects).map(one),
  linked: (t) => LINK_TYPES.flatMap((type) => pairs(t, "Linked “", "” → “", `” (${type})`).map(([from, to]): [string, string, LinkType] => [from, to, type])),
  linkChanged: (t) => pairs(t, "Changed the link “", "” → “", "”"),
  unlinked: (t) => pairs(t, "Removed the link “", "” → “", "”"),
  calendar: (t) => when(t, "Changed the calendar", []),
  snapped: (t) => pairs(t, "Moved “", "” to its first working day, ", "").flatMap(([name, day]) => two([name], dates(day))),
  earliest: (t) => pairs(t, "Moved “", "” to its earliest allowed date, ", "").flatMap(([name, day]) => two([name], dates(day))),
  shortened: (t) =>
    between(t, "Shortened the lag of “", "", "” → “", "” to ").flatMap(([from, to, lag]) => three([from], [to], workingDays(lag))),
  baselineSaved: (t) => names(t, "Saved baseline “", "”").map(one),
  baselineRenamed: (t) => pairs(t, "Renamed baseline “", "” to “", "”"),
  baselineRemoved: (t) => names(t, "Removed baseline “", "”").map(one),
  planRenamed: (t) => names(t, "Renamed the plan to “", "”").map(one),
  created: (t) => names(t, "Created the plan “", "”").map(one),
  example: (t) => when(t, "Created the example plan", []),
  copied: (t) => names(t, "Copied from “", "”").map(one),
  fromTemplate: (t) => names(t, "Created from the template “", "”").map(one),
  importedTable: (t) => names(t, "Imported ", " from a CSV table").flatMap(tasks).map(one),
  imported: (t) => names(t, "Imported from ", "").map(one),
  converted: (t) => names(t, "Converted from ", "").map(one),
  updated: (t) => names(t, "Updated from ", "").map(one),
  duplicated: (t) => {
    const inside = /” with (?:(\d{1,9}) items?)?(?: and )?(?:(\d{1,9}) links?)?$/.exec(t);
    const copies = inside === null ? { head: t, n: 0, links: 0 } : { head: t.slice(0, inside.index + 1), n: Number(inside[1] ?? 0), links: Number(inside[2] ?? 0) };
    return KINDS.flatMap((kind) => pairs(copies.head, `Duplicated ${kind} “`, "” as “", "”").map(([from, to]): LabelArgs["duplicated"] => [kind, from, to, copies.n, copies.links]));
  },
  stepAdded: (t) => names(t, "Added step “", "”").map(one),
  stepRenamed: (t) => pairs(t, "Renamed step “", "” to “", "”"),
  stepColoured: (t) => STEP_COLOURS.flatMap((colour) => two(names(t, "Coloured step “", `” ${colour}`), [colour])),
  stepReordered: (t) => names(t, "Reordered step “", "”").map(one),
  stepLimit: (t) => [
    ...two(names(t, "Removed the limit of “", "”"), [null]),
    ...pairs(t, "Set the limit of “", "” to ", "").flatMap(([name, n]) => two([name], wholeNumber(n))),
  ],
  stepCompletes: (t) => [...two(names(t, "“", "” now completes items"), [true]), ...two(names(t, "“", "” no longer completes items"), [false])],
  noneCompletes: (t) => ["does", "do"].flatMap((verb) => names(t, "No step completes items: “", `” no longer ${verb}`)).map((all) => [all.split("”, “")]),
  stepDeleted: (t) => {
    const emptied = between(t, "Deleted step “", "”", "” and moved ", " to “").flatMap(([name, n, to]) => three([name], items(n), [to]));
    return emptied.length > 0 ? emptied : three(names(t, "Deleted step “", "”"), [0], [null]);
  },
  toStep: (t) => pairs(t, "Moved ", " to “", "”").flatMap(([what, step]) => two(subjects(what), [step])),
  personAdded: (t) => names(t, "Added “", "” to people").map(one),
  personRenamed: (t) => pairs(t, "Renamed person “", "” to “", "”"),
  personInitials: (t) => pairs(t, "Set the initials of “", "” to ", "").filter(([, initials]) => !/\s/u.test(initials)),
  personColoured: (t) => STEP_COLOURS.flatMap((colour) => two(names(t, "Coloured “", `” ${colour}`), [colour])),
  personReordered: (t) => names(t, "Moved “", "” in people").map(one),
  personRemoved: (t) => [
    ...three(names(t, "Removed “", "” from people"), [0], [null]),
    ...pairs(t, "Removed “", "” from people and from ", "").flatMap(([name, n]) => three([name], items(n), [null])),
    ...between(t, "Removed “", "”", "” and gave ", " to “").flatMap(([name, n, to]) => three([name], items(n), [to])),
  ],
  assigned: (t) => pairs(t, "Assigned “", "” to ", "").flatMap(([name, what]) => two([name], subjects(what))),
  unassigned: (t) => pairs(t, "Unassigned “", "” from ", "").flatMap(([name, what]) => two([name], subjects(what))),
  assigneesSet: (t) => names(t, "Changed the assignees of ", "").flatMap(subjects).map(one),
  defaultDur: (t) => names(t, "New tasks now last ", "").flatMap(workingDays).map(one),
  defaultDated: (t) => [...when(t, "New items are now dated", true), ...when(t, "New items are now undated", false)].map(one),
  defaultWho: (t) => [...when(t, "New items are now unassigned", null), ...names(t, "New items are now assigned to “", "”")].map(one),
  defaultGroup: (t) => [...when(t, "Board + now adds to the plan root", null), ...names(t, "Board + now adds to “", "”")].map(one),
  defaultStep: (t) => [...when(t, "New undated items now go to the first open step", null), ...names(t, "New undated items now go to “", "”")].map(one),
};

const isPlain = (k: string): k is Plain => k in READ;

const PLAIN: readonly Plain[] = Object.keys(READ).filter(isPlain);

const PUSHES: readonly Plain[] = ["moved", "resized", "scheduled", "unscheduled", "marked", "progress", "horizon", "changed", "linked", "linkChanged", "snapped", "earliest"];

const readAs = <K extends Plain>(k: K, text: string): (readonly LabelPart<K>[])[] => READ[k](text).map((a) => labelOf(k, ...a));

const readPlain = (text: string): Label[] => PLAIN.flatMap((k) => readAs(k, text));

const readPushing = (text: string): Label[] => PUSHES.flatMap((k) => readAs(k, text));

const stopsOf = (text: string): NamedStop[][] => {
  const more = /, and (\d{1,4}) more$/.exec(text);
  const count = more === null ? 1 : Number(more[1]) + 1;
  const first = more === null ? text : text.slice(0, more.index);
  return LOCKS.flatMap((reason) => names(first, `stopped at ${STOP_REASON[reason]} “`, "”").map((name) => Array.from({ length: count }, (): NamedStop => ({ reason, name }))));
};

const pushes = (text: string): Label[] => [
  ...names(text, "", " moved").flatMap((n) => counted(n, "dependent item").map((moved): Label => labelOf("pushed", moved, []))),
  ...pairs(text, "", " moved, ", "").flatMap(([n, stop]) => wholeNumber(n).flatMap((moved) => stopsOf(stop).map((stops): Label => labelOf("pushed", moved, stops)))),
];

const calendarEffects = (text: string): Label[] => {
  const m = /^(?:(\d{1,9}) end dates? changed)?(?:, )?(?:(\d{1,9}) items? moved later)?$/.exec(text);
  return m === null ? [] : [labelOf("calendarEffect", Number(m[1] ?? 0), Number(m[2] ?? 0))];
};

const withEffect = (text: string, head: (text: string) => Label[], effect: (text: string) => Label[]): Label[] =>
  pairs(text, "", "; ", "").flatMap(([before, said]) => effect(said).flatMap((e) => head(before).map((h): Label => [...h, ...e])));

const EARLIER = " — earlier copy";

const deviceOf = (text: string): SideDevice => {
  const earlier = text.endsWith(EARLIER);
  const said = earlier ? text.slice(0, -EARLIER.length) : text;
  const unnamed = /^Device ([\w-]{4})$/.exec(said);
  return unnamed === null ? { id: "", name: said, earlier } : { id: unnamed[1], name: null, earlier };
};

const devicesOf = (text: string): SideDevice[] => text.split(" + ").map(deviceOf);

const knownIn = (what: "step" | "person", text: string): Subject[] => [
  ...names(text, `the ${what} “`, "”").map((name): Subject => ({ k: what, name, removed: false })),
  ...names(text, `the removed ${what} “`, "”").map((name): Subject => ({ k: what, name, removed: true })),
  ...when<Subject>(text, `a removed ${what}`, { k: what, name: null, removed: true }),
];

const partIn = (text: string): Subject[] => [
  ...when<Subject>(text, "the calendar", { k: "calendar" }),
  ...when<Subject>(text, "the plan name", { k: "planName" }),
  ...when<Subject>(text, "the plan’s defaults", { k: "defaults" }),
  ...when<Subject>(text, "the change", { k: "change" }),
  ...names(text, "baseline “", "”").map((name): Subject => ({ k: "baseline", name })),
  ...knownIn("step", text),
  ...knownIn("person", text),
];

const keptIn = (text: string): Subject[] => {
  const parts = text.split(/ and (?=the |a removed |baseline “)/).map(partIn);
  return parts.length > 1 && parts.every((p) => p.length === 1) ? [{ k: "several", of: parts.flat() }] : [...subjects(text), ...partIn(text)];
};

const readKept = (text: string): Label[] =>
  pairs(text, "Kept the ", " version of ", "").flatMap(([of, what]) => [
    ...keptIn(what).map((s): Label => labelOf("keptOf", devicesOf(of), s)),
    ...names(what, "", " changes").flatMap((n) => wholeNumber(n).map((changes): Label => labelOf("keptChanges", devicesOf(of), changes))),
  ]);

const readKeptCalendar = (text: string): Label[] => (text.endsWith(" version of the calendar") ? readKept(text) : []);

const readKeptSo = (text: string): Label[] =>
  [true, false].flatMap((on) =>
    pairs(text, "Kept the ", " version, so ", logLabel.stays(on))
      .slice(0, 1)
      .map(([of, lbl]): Label => [...labelOf("keptSo", devicesOf(of)), ...labelOf("recorded", lbl), ...labelOf("stays", on)]),
  );

const startsIn = (text: string): Label[] => {
  const m = /^“(.+)” (?:starts (.+?)|has no start)(?:, (\d{1,9}) items? moves?)?$/s.exec(text);
  if (m === null) return [];
  const moves = Number(m[3] ?? 0);
  return m[2] === undefined ? [labelOf("sideStarts", m[1], null, moves)] : dates(m[2]).map((d): Label => labelOf("sideStarts", m[1], d, moves));
};

const readKeptWhere = (text: string): Label[] =>
  names(text, logLabel.keptWhere(), "").flatMap((said) => {
    const starts = startsIn(said);
    return (starts.length === 0 ? [labelOf("recorded", said)] : starts).map((l): Label => [...labelOf("keptWhere"), ...l]);
  });

const HISTORY = ["undid", "redid", "reverted", "broughtBack"] as const;

const readHistory = (text: string): Label[] => HISTORY.flatMap((k) => names(text, logLabel[k](), "").map((lbl): Label => [...labelOf(k), ...labelOf("recorded", lbl)]));

export const readingsOf = (lbl: string): readonly Label[] =>
  [
    ...readPlain(lbl),
    ...withEffect(lbl, readPushing, pushes),
    ...withEffect(lbl, (text) => readAs("calendar", text), calendarEffects),
    ...withEffect(lbl, readKeptCalendar, calendarEffects),
    ...readKept(lbl),
    ...readKeptSo(lbl),
    ...readKeptWhere(lbl),
    ...readHistory(lbl),
  ].filter((l) => writeLabel(l) === lbl);

export function readLabel(lbl: string): Label | null {
  if (lbl.length > READ_AT_MOST) return null;
  const all = readingsOf(lbl);
  return all.length === 1 ? all[0] : null;
}

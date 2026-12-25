import { generateNKeysBetween } from "fractional-indexing";
import { regionKey, workCalendar, type WorkCalendar } from "../domain/calendar";
import { inPlanWindow, toDay, toIso, yearOf, type IsoDate } from "../domain/dates";
import { NO_NAMES, projectDefaults } from "../domain/defaults";
import { derive, type Derived } from "../domain/derive";
import {
  linkKey,
  MAX_ASSIGNEES,
  MAX_LAG,
  MAX_PERSON_NAME,
  MAX_TASK_DUR,
  STEP_COLOURS,
  type Horizon,
  type Item,
  type ItemId,
  type Link,
  type LinkKey,
  type PersonId,
  type PersonValue,
  type Place,
  type PlanId,
  type PlanState,
  type Schedule,
  type Status,
  type StepId,
} from "../domain/model";
import { need } from "../domain/need";
import { initialsOf, peopleOf, personNameKey } from "../domain/people";
import { loopLinks } from "../domain/schedule";
import { projectBoard, stepModeOf, stepNameKey, stepsOf, storedStepOf, type Step } from "../domain/steps";
import { IMPORTED_GROUP, MILESTONE_DAYS, rowProblem, tableProblem } from "../import/table/problems";
import { GROUP_SEPARATOR, groupPath, type BadCell, type Problem, type ReadRow, type ReadTable } from "../import/table/read";
import { splitLinks } from "../import/table/values";
import { newId } from "../log/ids";
import { LogState } from "../log/state";
import type { Action, Write } from "../log/types";
import { applyWrites, cmp, liveLinks, outlineOf, projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import * as codec from "../plan/units";
import { key } from "../plan/units";
import { worded } from "../services/appError";
import type { PlanView } from "../store/doc";
import { previewOf } from "./build";
import { importedToast, refusal } from "./copy";
import { logLabel } from "./logLabel";
import { nothingToChange, Refused, type Built, type Ctx } from "./intents";
import { normalizeName } from "./names";
import { stepLabel } from "../text/step";

export type TableView = Pick<PlanView, "plan" | "derived" | "defaults" | "held" | "today">;

export interface TableTarget {
  view: TableView;
  into: "new" | "this";
  cachedHolidays: Ctx["cachedHolidays"];
}

export type PlacedField = "name" | "group" | "step" | "who" | "start" | "days";

export interface PlacedRow {
  n: number;
  cells: Readonly<Record<PlacedField, string>>;
  bad: ReadonlySet<BadCell>;
}

export interface Placed {
  writes: readonly Write[];
  notes: readonly (readonly [ItemId, string])[];
  newNotes: readonly ItemId[];
  rows: readonly PlacedRow[];
  problems: readonly Problem[];
  lacking: readonly number[];
}

interface Entry {
  id: ItemId;
  row: ReadRow;
}

interface Group {
  id: ItemId;
  path: readonly string[];
}

export const MAX_GROUP_LEVELS = 32;

const NOTHING: Placed = { writes: [], notes: [], newNotes: [], rows: [], problems: [], lacking: [] };

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const nameKey = (name: string): string => name.normalize("NFC").toLowerCase();

const pathKey = (path: readonly string[]): string => nameKey(path.join(GROUP_SEPARATOR));

const general = (text: string): Problem => ({ n: null, text });

const collect = <K, V>(pairs: readonly (readonly [K, V])[]): ReadonlyMap<K, readonly V[]> =>
  pairs.reduce((m, [k, v]) => {
    const list = m.get(k);
    if (list === undefined) m.set(k, [v]);
    else list.push(v);
    return m;
  }, new Map<K, V[]>());

const distinctNames = (names: readonly string[]): string[] => [...collect(names.map((n) => [nameKey(n), n] as const)).values()].map(([first]) => first);

interface PlacedGroups {
  groupOf: ReadonlyMap<ItemId, Group | null>;
  names: ReadonlySet<string>;
  made: readonly ItemId[];
  places: ReadonlyMap<ItemId, Place>;
  writes: readonly Write[];
  rowProblems: readonly Problem[];
  problems: readonly Problem[];
}

const placeGroups = (plan: PlanState, into: TableTarget["into"], entries: readonly Entry[]): PlacedGroups => {
  const liveGroups = outlineOf(plan).flatMap(({ item, path }): Group[] => (item.kind === "group" ? [{ id: item.id, path: [...path, item.name] }] : []));
  const live = collect(liveGroups.map((g) => [pathKey(groupPath(g.path.join(GROUP_SEPARATOR))), g] as const));
  const made = new Map<string, Group>();
  const joining: [ItemId | null, ItemId][] = [];
  const shared = new Map<string, { path: readonly string[]; count: number }>();
  const rowProblems: Problem[] = [];
  const groupAt = (path: readonly string[]): Group | null => {
    const keys = path.map((_, i) => pathKey(path.slice(0, i + 1)));
    const depth = keys.reduce((deepest, k, i) => (live.has(k) ? i + 1 : deepest), 0);
    const there = depth === 0 ? [] : need(live, keys[depth - 1], "group");
    if (there.length > 1) shared.set(keys[depth - 1], { path: there[0].path, count: there.length });
    return path.slice(depth).reduce<Group | null>((parent, name, i) => {
      const k = keys[depth + i];
      const known = made.get(k);
      if (known !== undefined) return known;
      const group: Group = { id: newId(), path: [...(parent === null ? [] : parent.path), name] };
      made.set(k, group);
      joining.push([parent === null ? null : parent.id, group.id]);
      return group;
    }, there[0] ?? null);
  };
  const usablePath = ({ n, name, group }: ReadRow): readonly string[] => {
    if (group.length <= MAX_GROUP_LEVELS || live.has(pathKey(group))) return group;
    rowProblems.push({ n, text: rowProblem.groupDeep(n, name, group.length, MAX_GROUP_LEVELS) });
    return [];
  };
  const groupOf = new Map(
    entries.map(({ id, row }): [ItemId, Group | null] => {
      const path = usablePath(row);
      const group = groupAt(path.length === 0 && into === "this" ? [IMPORTED_GROUP] : path);
      joining.push([group === null ? null : group.id, id]);
      return [id, group];
    }),
  );
  const last = [...plan.items.values()].reduce((m, i) => {
    const known = m.get(i.place.parent);
    return known === undefined || i.place.order > known ? m.set(i.place.parent, i.place.order) : m;
  }, new Map<ItemId | null, string>());
  const places = new Map(
    [...collect(joining)].flatMap(([parent, ids]) => {
      const orders = generateNKeysBetween(last.get(parent) ?? null, null, ids.length);
      return ids.map((id, i): [ItemId, Place] => [id, { parent, order: orders[i] }]);
    }),
  );
  const madeGroups = [...made.values()];
  return {
    groupOf,
    names: new Set([...liveGroups, ...madeGroups].map((g) => nameKey(g.path[g.path.length - 1]))),
    made: madeGroups.map((g) => g.id),
    places,
    writes: madeGroups.flatMap((g) => [
      own(key.e(g.id), codec.existence.enc({ k: "group", t: false })),
      own(key.n(g.id), codec.name.enc(g.path[g.path.length - 1])),
      own(key.p(g.id), codec.place.enc(need(places, g.id, "place"))),
    ]),
    rowProblems,
    problems: [...shared.values()].map(({ path, count }) => general(tableProblem.sameGroups(path.join(GROUP_SEPARATOR), count))),
  };
};

const FORMER = /^former(?:: (.+)| person)$/i;

interface PlacedPeople {
  idsOf: ReadonlyMap<ItemId, readonly PersonId[]>;
  nameOf: ReadonlyMap<PersonId, string>;
  writes: readonly Write[];
  rowProblems: readonly Problem[];
  problems: readonly Problem[];
}

const personKey = (name: string): string => personNameKey(name.normalize("NFC"));

const placePeople = (plan: PlanState, into: TableTarget["into"], entries: readonly Entry[]): PlacedPeople => {
  const people = peopleOf(plan);
  const known = new Map([...people].reverse().map((p): [string, PersonId] => [personKey(p.name), p.id]));
  const alone = new Set(entries.map((e) => e.row.who).filter((who) => who !== "" && !/[;,\r\n]/.test(who)).map((who) => personKey(normalizeName(who))));
  const added = new Map<PersonId, string>();
  const rowProblems: Problem[] = [];
  const parts = (cell: string, by: string | RegExp): string[] => cell.split(by).map((p) => p.trim().replace(/,$/, "")).filter((p) => p.trim() !== "").map(normalizeName);
  const namesIn = ({ n, name, who }: ReadRow): string[] => {
    if (/[;\r\n]/.test(who)) return parts(who, /[;\r\n]/);
    const split = parts(who, ",");
    if (split.length < 2 || split.some((p) => known.has(personKey(p)) || alone.has(personKey(p)))) return known.has(personKey(who)) ? [normalizeName(who)] : split;
    const whole = normalizeName(who);
    if (!known.has(personKey(whole))) rowProblems.push({ n, text: rowProblem.onePerson(n, name, whole) });
    return [whole];
  };
  const usable = ({ n, name }: ReadRow, person: string): boolean => {
    if (known.has(personKey(person))) return true;
    const former = FORMER.exec(person);
    const why = former !== null ? rowProblem.personRemoved(n, name, former[1] ?? person) : [...person].length > MAX_PERSON_NAME ? rowProblem.personLong(n, name, person) : null;
    if (why !== null) rowProblems.push({ n, text: why });
    return why === null;
  };
  const idOf = (person: string): PersonId => {
    const there = known.get(personKey(person));
    if (there !== undefined) return there;
    const id = newId();
    known.set(personKey(person), id);
    added.set(id, person);
    return id;
  };
  const idsOf = new Map(
    entries.map(({ id, row }): [ItemId, readonly PersonId[]] => {
      const named = namesIn(row).filter((person) => usable(row, person));
      const different = [...collect(named.map((person) => [personKey(person), person] as const)).values()].map(([first]) => first);
      if (different.length > MAX_ASSIGNEES) rowProblems.push({ n: row.n, text: rowProblem.tooManyPeople(row.n, row.name) });
      return [id, different.slice(0, MAX_ASSIGNEES).map(idOf)];
    }),
  );
  const unused = STEP_COLOURS.filter((c) => !people.some((p) => p.colour === c));
  const orders = generateNKeysBetween(people.length === 0 ? null : people[people.length - 1].order, null, added.size);
  const names = [...added.values()];
  return {
    idsOf,
    nameOf: new Map([...people.map((p): [PersonId, string] => [p.id, p.name]), ...added]),
    writes: [...added].map(([id, n], i) => {
      const value: PersonValue = { n, i: initialsOf(n), c: i < unused.length ? unused[i] : STEP_COLOURS[(i - unused.length) % STEP_COLOURS.length], o: orders[i] };
      return own(key.pp(id), codec.person.enc(value));
    }),
    rowProblems,
    problems: names.length === 0 ? [] : [general(into === "this" ? tableProblem.newPeopleHere(names) : tableProblem.newPeople(names))],
  };
};

const STATUS_WORDS: ReadonlyMap<string, Status> = new Map(
  (
    [
      ["done", ["finish", "finished", "done", "complete", "completed", "fertig", "fertiggestellt", "fertig gestellt", "erledigt", "abgeschlossen"]],
      ["doing", ["progress", "in progress", "work in progress", "doing", "started", "begonnen", "arbeit", "in arbeit", "bearbeitung", "in bearbeitung", "wird bearbeitet"]],
      ["todo", ["open", "offen", "to do", "todo", "not started", "nicht begonnen", "planned", "geplant"]],
    ] as const
  ).flatMap(([status, words]) => words.map((word): [string, Status] => [word, status])),
);
const SILENT: ReadonlySet<string> = new Set(["", "late", "verspätet", "held", "zurückgehalten", "conflict", "konflikt"]);
const HORIZONS: ReadonlyMap<string, Horizon> = new Map([
  ["now", "now"],
  ["jetzt", "now"],
  ["next", "next"],
  ["als nächstes", "next"],
  ["later", "later"],
  ["später", "later"],
]);

const statusWord = (cell: string): Status | null => STATUS_WORDS.get(nameKey(cell).replace(/[\s_-]+/g, " ")) ?? null;

interface ReadStep {
  step: StepId | null;
  horizon: Horizon;
  status: Status | null;
  decides: boolean;
  missing: boolean;
}

interface Steps {
  read(cell: string): ReadStep;
  open(): Step | null;
}

const stepsIn = (view: TableView): Steps => {
  const { plan } = view;
  const steps = stepsOf(plan);
  const firstOpen = (): Step => {
    const first = steps.find((s) => !s.completes);
    if (first === undefined) throw new Refused(refusal.noOpenStep);
    return first;
  };
  const byDates = stepModeOf(plan) === "dates";
  const forNew = (): Step => steps.find((s) => s.id === view.defaults.step) ?? firstOpen();
  const stepSaying = (status: Status | null): StepId => {
    if (status === "done") return (steps.find((s) => s.completes) ?? firstOpen()).id;
    if (status === "doing") return (steps.find((s) => !s.completes && statusWord(s.name) === "doing") ?? firstOpen()).id;
    return forNew().id;
  };
  return {
    open: () => (byDates ? null : forNew()),
    read: (cell) => {
      const word = statusWord(cell);
      const named = (nameOf: (s: Step) => string): Step | undefined => steps.find((s) => stepNameKey(nameOf(s).normalize("NFC")) === nameKey(cell));
      const same = named((s) => s.name) ?? named(stepLabel);
      const horizon = byDates ? HORIZONS.get(nameKey(cell)) : undefined;
      if (same !== undefined && same.completes) return { step: byDates ? null : same.id, horizon: "later", status: "done", decides: true, missing: false };
      if (horizon !== undefined || same !== undefined) {
        return { step: byDates || same === undefined ? null : same.id, horizon: horizon ?? "later", status: word === "done" ? null : word, decides: false, missing: false };
      }
      return { step: byDates ? null : stepSaying(word), horizon: "later", status: word, decides: true, missing: word === null && !SILENT.has(nameKey(cell)) };
    },
  };
};

interface SaidStatus {
  status: Status;
  cell: string;
}

const statusIn = (row: ReadRow, step: ReadStep): SaidStatus | null => {
  const word = statusWord(row.status);
  const fromStep: SaidStatus[] = step.status === null ? [] : [{ status: step.status, cell: row.step }];
  const fromStatus: SaidStatus[] = word === null ? [] : [{ status: word, cell: row.status }];
  const fromProgress: SaidStatus[] = row.progress === null ? [] : [{ status: row.progress === 0 ? "todo" : row.progress === 100 ? "done" : "doing", cell: `${row.progress} %` }];
  const [first] = step.decides ? [...fromStep, ...fromStatus, ...fromProgress] : [...fromStatus, ...fromStep, ...fromProgress];
  return first ?? null;
};

const statusUnknown = (row: ReadRow, step: ReadStep): boolean => !(step.decides && step.status !== null) && statusWord(row.status) === null && !SILENT.has(nameKey(row.status));

const loopGuard = (links: readonly Link[]): ((link: Link) => boolean) => {
  const at = new Map([...new Set(links.flatMap((l) => [l.from, l.to]))].map((id, i): [ItemId, number] => [id, i]));
  const after = Array.from({ length: at.size }, (_, i) => {
    const bits = new Uint32Array(Math.ceil(at.size / 32));
    bits[i >>> 5] = 1 << (i & 31);
    return bits;
  });
  const reaches = (bits: Uint32Array, i: number): boolean => (bits[i >>> 5] & (1 << (i & 31))) !== 0;
  return (link) => {
    const from = need(at, link.from, "loop entry");
    const to = need(at, link.to, "loop entry");
    const added = after[to];
    if (reaches(added, from)) return false;
    if (reaches(after[from], to)) return true;
    after
      .filter((bits) => reaches(bits, from) && !reaches(bits, to))
      .forEach((bits) => {
        for (let i = 0; i < bits.length; i += 1) bits[i] |= added[i];
      });
    return true;
  };
};

interface PlacedLinks {
  links: readonly Link[];
  problems: readonly Problem[];
}

const placeLinks = (plan: PlanState, entries: readonly Entry[], groups: PlacedGroups): PlacedLinks => {
  interface Target {
    id: ItemId;
    parent: ItemId | null;
  }
  const imported = collect(entries.map(({ id, row }) => [nameKey(row.name), { id, parent: need(groups.places, id, "place").parent }] as const));
  const there = collect(
    [...plan.items.values()].filter((i) => !i.trashed && i.kind !== "group").map((i): readonly [string, Target] => [nameKey(i.name), { id: i.id, parent: i.place.parent }]),
  );
  const isKnown = (name: string): boolean => [imported, there, groups.names].some((names) => names.has(nameKey(name)));
  const problems: Problem[] = [];
  const found = new Map<LinkKey, { link: Link; row: ReadRow; name: string }>();
  entries.forEach(({ id, row }) => {
    const { parent } = need(groups.places, id, "place");
    const refuse = (text: string): void => {
      problems.push({ n: row.n, text });
    };
    splitLinks(row.links, isKnown).forEach(({ name, type, lag }) => {
      const named = imported.get(nameKey(name)) ?? there.get(nameKey(name)) ?? [];
      const others = named.filter((t) => t.id !== id);
      const near = others.filter((t) => t.parent === parent);
      const target = others.length === 1 ? others[0] : near.length === 1 ? near[0] : null;
      if (others.length === 0) refuse(isKnown(name) ? rowProblem.linkUnusable(row.n, row.name, name) : rowProblem.linkUnknown(row.n, row.name, name));
      else if (target === null) refuse(rowProblem.linkSeveral(row.n, row.name, name, others.length));
      else if (Math.abs(lag) > MAX_LAG || found.has(linkKey(target.id, id))) refuse(rowProblem.linkUnusable(row.n, row.name, name));
      else found.set(linkKey(target.id, id), { link: { from: target.id, to: id, type, lag }, row, name });
    });
  });
  const all = [...found].map(([k, f]) => ({ k, ...f }));
  const loops = loopLinks([...liveLinks(plan), ...all.map((f) => f.link)]);
  const joins = loopGuard(all.filter((f) => loops.has(f.k)).map((f) => f.link));
  const kept = all.filter(({ k, link, row, name }) => {
    if (!loops.has(k) || joins(link)) return true;
    problems.push({ n: row.n, text: rowProblem.linkLoop(row.n, row.name, name) });
    return false;
  });
  return { links: kept.map((f) => f.link), problems };
};

interface Timing {
  start: IsoDate | null;
  dur: number;
  bad: readonly BadCell[];
  texts: readonly string[];
}

const timingOf = (row: ReadRow, cal: WorkCalendar): Timing => {
  const milestone = row.kind === "milestone";
  const bare = milestone ? 0 : (row.days ?? 1);
  if (row.start === null) return { start: null, dur: bare, bad: [], texts: [] };
  const start = toIso(cal.snapF(toDay(row.start)));
  if (!inPlanWindow(start)) return { start: null, dur: bare, bad: ["start"], texts: [rowProblem.outOfRange(row.n, row.name, row.start)] };
  const moved = start === row.start ? [] : [rowProblem.dayOff(row.n, row.name, row.start, start)];
  if (milestone || row.end === null) return { start, dur: bare, bad: [], texts: moved };
  const span = Math.max(1, cal.workBetween(toDay(start), toDay(row.end)));
  if (span > MAX_TASK_DUR) return { start, dur: 1, bad: ["days"], texts: [...moved, rowProblem.tooLong(row.n, row.name)] };
  return { start, dur: span, bad: [], texts: moved };
};

export const yearsOf = (read: ReadTable): readonly number[] =>
  [
    ...new Set(
      read.rows.flatMap(({ start, end }) => {
        if (start === null) return [];
        const first = yearOf(toDay(start));
        const last = end === null ? first : yearOf(toDay(end));
        return Array.from({ length: last - first + 1 }, (_, i) => first + i);
      }),
    ),
  ].sort((a, b) => a - b);

export const nearYears = (today: IsoDate, years: readonly number[]): readonly number[] => {
  const now = yearOf(toDay(today));
  return years.filter((y) => y >= now - 1 && y <= now + 5);
};

const newHolidayYears = (at: TableTarget, next: Derived): Write[] => {
  const { region } = at.view.plan.calendar;
  if (region === null) return [];
  return next.missingYears
    .filter((y) => !at.view.derived.missingYears.includes(y))
    .flatMap((y) => {
      const cached = at.cachedHolidays(regionKey(region), y);
      return cached === null ? [] : [own(key.ch(y), codec.holidayYear.enc(cached))];
    });
};

export function placeRows(at: TableTarget, read: ReadTable): Placed {
  if (read.rows.length === 0) return { ...NOTHING, problems: read.problems };
  const { view, into } = at;
  const { plan } = view;
  const entries = read.rows.map((row): Entry => ({ id: newId(), row }));
  const groups = placeGroups(plan, into, entries);
  const people = placePeople(plan, into, entries);
  const steps = stepsIn(view);
  const linked = placeLinks(plan, entries, groups);
  const waiting = new Set(linked.links.map((l) => l.to));
  const stated = new Map(
    entries.map(({ id, row }) => {
      const step = steps.read(row.step);
      const said = statusIn(row, step);
      const waits = row.kind === "milestone" && waiting.has(id);
      const status: Status = waits || said === null ? "todo" : said.status;
      const stepId = waits && step.status === "done" ? (steps.open()?.id ?? null) : step.step;
      return [id, { step, stepId, status, notTaken: waits && said !== null && said.status === "done" ? said.cell : null }] as const;
    }),
  );
  const fixed = entries.flatMap(({ id, row }) => {
    const { stepId } = need(stated, id, "step");
    const who = need(people.idsOf, id, "people");
    return [
      own(key.e(id), codec.existence.enc({ k: row.kind, t: false })),
      own(key.n(id), codec.name.enc(row.name)),
      own(key.p(id), codec.place.enc(need(groups.places, id, "place"))),
      ...(stepId === null ? [] : [own(key.wi(id), codec.stepRef.enc(stepId))]),
      ...(who.length === 0 ? [] : [own(key.pa(id), codec.assignees.enc([...who].sort(cmp)))]),
    ];
  });
  const links = linked.links.map((l) => own(key.l(l.from, l.to), codec.link.enc({ type: l.type, lag: l.lag })));
  const placedWith = (years: readonly Write[]) => {
    const cal = workCalendar(years.length === 0 ? plan.calendar : applyWrites(plan, years).calendar);
    const timings = new Map(entries.map(({ id, row }) => [id, timingOf(row, cal)] as const));
    const schedules = entries.map(({ id, row }) => {
      const { status, step } = need(stated, id, "status");
      const { start, dur } = need(timings, id, "dates");
      const schedule: Schedule = { start, dur, status, progress: status === "done" ? 100 : (row.progress ?? 0), horizon: step.horizon };
      return own(key.s(id), codec.sched.enc(schedule));
    });
    const writes = [...people.writes, ...groups.writes, ...fixed, ...schedules, ...links, ...years];
    const after = applyWrites(plan, writes);
    return { cal, timings, writes, after, next: derive(after, view.held, view.today) };
  };
  const first = placedWith([]);
  const years = newHolidayYears(at, first.next);
  const { cal, timings, writes, after, next } = years.length === 0 ? first : placedWith(years);
  const board = projectBoard(after, next);
  const stepNames = new Map(board.steps.map((s): [StepId, string] => [s.id, stepLabel(s)]));
  const shownStep = (item: Item): string => {
    const column = board.columnOf.has(item.id) ? board.columnOf.get(item.id) : storedStepOf(after, item);
    return column === null || column === undefined ? "" : (stepNames.get(column) ?? "");
  };
  const missing = entries.filter(({ id }) => need(stated, id, "step").step.missing);
  const missingNames = distinctNames(missing.map((e) => e.row.step));
  const unknownStatus = distinctNames(entries.filter(({ id, row }) => statusUnknown(row, need(stated, id, "step").step)).map((e) => e.row.status));
  const open = steps.open();
  const missingText =
    open !== null
      ? tableProblem.missingSteps(missingNames, stepLabel(open))
      : missing.every(({ id }) => need(stated, id, "status").status === "todo")
        ? tableProblem.missingStepsOpen(missingNames)
        : tableProblem.missingStepsRead(missingNames);
  const rowProblems: Problem[] = [
    ...read.problems.filter((p) => p.n !== null),
    ...entries.flatMap(({ id, row }) => need(timings, id, "dates").texts.map((text) => ({ n: row.n, text }))),
    ...groups.rowProblems,
    ...people.rowProblems,
    ...linked.problems,
    ...entries.flatMap(({ id, row }) => {
      const { notTaken } = need(stated, id, "status");
      return notTaken === null || next.status.get(id) === "done" ? [] : [{ n: row.n, text: rowProblem.milestoneWaits(row.n, row.name, notTaken) }];
    }),
  ];
  return {
    writes,
    notes: entries.flatMap(({ id, row }): [ItemId, string][] => (row.note === "" ? [] : [[id, row.note]])),
    newNotes: [...groups.made, ...entries.map((e) => e.id)],
    rows: entries.map(({ id, row }): PlacedRow => {
      const timing = need(timings, id, "dates");
      return {
        n: row.n,
        cells: {
          name: row.name,
          group: need(groups.groupOf, id, "group")?.path.join(GROUP_SEPARATOR) ?? "",
          step: shownStep(need(after.items, id, "plan entry")),
          who: need(people.idsOf, id, "people").map((p) => need(people.nameOf, p, "person")).join(", "),
          start: timing.start ?? "",
          days: row.kind === "milestone" ? MILESTONE_DAYS : String(timing.dur),
        },
        bad: new Set([...row.bad, ...timing.bad]),
      };
    }),
    problems: [
      ...rowProblems.sort((a, b) => (a.n ?? 0) - (b.n ?? 0)),
      ...read.problems.filter((p) => p.n === null),
      ...(missingNames.length === 0 ? [] : [general(missingText)]),
      ...(unknownStatus.length === 0 ? [] : [general(tableProblem.unknownStatus(unknownStatus))]),
      ...groups.problems,
      ...people.problems,
    ],
    lacking: yearsOf(read).filter((y) => cal.missingYears(toDay(`${y}-01-01`), toDay(`${y}-01-01`)).length > 0),
  };
}

const checkedLog = (log: LogState, action: Action): LogState => {
  const trial = log.fork();
  const { refused } = trial.add([action]);
  if (refused.length > 0) throw worded("import.table", refusal.table(refused.map((r) => r.message)));
  return trial;
};

const brokenLinks = (derived: Derived): readonly LinkKey[] => derived.conflicts.flatMap((c) => (c.kind === "dayoff" ? [] : [c.link]));

export function buildTableImport(ctx: Ctx, placed: Placed): Built {
  if (placed.rows.length === 0) throw nothingToChange();
  const action: Action = { id: newId(), dev: ctx.dev, ses: ctx.ses, at: ctx.now, par: [...ctx.log.heads], lbl: logLabel.importedTable(placed.rows.length), w: placed.writes };
  const after = projectPlan(ctx.view.plan.id, checkedLog(ctx.log, action));
  const next = derive(after, ctx.view.held, ctx.view.today);
  const broken = new Set(brokenLinks(ctx.view.derived));
  return {
    action,
    newNotes: placed.newNotes,
    noteTexts: placed.notes,
    toast: importedToast(placed.rows.length, brokenLinks(next).filter((l) => !broken.has(l)).length),
    sentences: [],
    preview: previewOf(ctx, after, { push: null, recal: null }, [], next),
  };
}

export function newPlanView(first: Action, id: PlanId, today: IsoDate): TableView {
  const plan = projectPlan(id, checkedLog(new LogState(planRules), first));
  const held: ReadonlySet<ItemId> = new Set();
  return { plan, derived: derive(plan, held, today), defaults: projectDefaults(plan, NO_NAMES), held, today };
}

export function tablePlanAction(first: Action, placed: Placed): Action {
  if (placed.rows.length === 0) throw nothingToChange();
  const action: Action = { ...first, lbl: logLabel.importedTable(placed.rows.length), w: [...first.w, ...placed.writes] };
  action.w.forEach(codec.validateWrite);
  checkedLog(new LogState(planRules), action);
  return action;
}

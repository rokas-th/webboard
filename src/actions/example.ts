import { generateNKeysBetween } from "fractional-indexing";
import { workCalendar, type Calendar, type Closure, type WorkCalendar } from "../domain/calendar";
import { toDay, toIso, yearOf, type Day, type IsoDate } from "../domain/dates";
import { EMPTY_PEOPLE, EMPTY_WORKFLOW, linkKey, type Baseline, type Item, type ItemId, type Link, type LinkKey, type PlanId, type PlanState, type Status } from "../domain/model";
import { earliest, endOf, type Sched } from "../domain/schedule";
import { newId } from "../log/ids";
import type { Action, DeviceId, SessionId } from "../log/types";
import { stateWrites } from "../plan/units";
import { T } from "../text";
import { logLabel } from "./logLabel";

const TEXT = T.actions.example;

export const EXAMPLE_NAME = TEXT.plan;
export const EXAMPLE_LABEL = logLabel.example();

const STRETCHED = "visual";
const AGREED_DUR = 3;
const LEAD = 3;
const REACH = 40;
const REACH_BACK_DAYS = 60;

type GroupId = keyof typeof TEXT.group;

type RowId = keyof typeof TEXT.row;

interface Row {
  group: readonly GroupId[];
  id: RowId;
  kind: "task" | "milestone";
  dur: number;
  status: Status;
  progress: number;
  from: readonly RowId[];
  note?: string;
}

const row = (group: readonly GroupId[], id: RowId, kind: Row["kind"], dur: number, status: Status, progress: number, from: readonly RowId[], note?: string): Row =>
  note === undefined ? { group, id, kind, dur, status, progress, from } : { group, id, kind, dur, status, progress, from, note };

const ROWS: readonly Row[] = [
  row(["discovery"], "kickoff", "milestone", 0, "done", 100, [], TEXT.note.kickoff),
  row(["discovery"], "interviews", "task", 4, "done", 100, ["kickoff"]),
  row(["discovery"], "requirements", "task", 3, "done", 100, ["interviews"]),
  row(["design"], "wireframes", "task", 4, "done", 100, ["requirements"]),
  row(["design"], "visual", "task", 5, "doing", 60, ["wireframes"], TEXT.note.visual),
  row(["design"], "signOff", "milestone", 0, "todo", 0, ["visual"]),
  row(["build", "backend"], "cms", "task", 4, "done", 100, ["requirements"]),
  row(["build", "backend"], "content", "task", 5, "todo", 0, ["cms", "signOff"]),
  row(["build", "backend"], "search", "task", 3, "todo", 0, ["cms", "signOff"]),
  row(["build", "frontend"], "templates", "task", 6, "doing", 30, ["wireframes"]),
  row(["build", "frontend"], "responsive", "task", 3, "todo", 0, ["templates", "signOff"]),
  row(["launch"], "qa", "task", 4, "todo", 0, ["content", "search", "responsive"], TEXT.note.qa),
  row(["launch"], "live", "milestone", 0, "todo", 0, ["qa"]),
  row(["launch"], "retro", "task", 1, "todo", 0, ["live"]),
];

export function exampleYears(today: IsoDate): number[] {
  const y = yearOf(toDay(today));
  return yearOf(toDay(today) - REACH_BACK_DAYS) < y ? [y - 1, y, y + 1] : [y, y + 1];
}

type Dated = ReadonlyMap<string, Sched>;

function datesFrom(cal: WorkCalendar, anchor: Day, stretched: number): Dated {
  return ROWS.reduce((acc, r) => {
    const dur = r.id === STRETCHED ? stretched : r.dur;
    const draft: Sched = { id: r.id, kind: r.kind, start: anchor, dur, lock: null };
    const start =
      r.from.length === 0
        ? cal.snapF(anchor)
        : Math.max(
            ...r.from.map((f) => {
              const pred = acc.get(f);
              if (pred === undefined) throw new Error(`Example: ${f} comes after ${r.id}`);
              return earliest(draft, { from: f, to: r.id, type: "FS", lag: 0 }, pred, cal);
            }),
          );
    return new Map([...acc, [r.id, { ...draft, start }]]);
  }, new Map<string, Sched>());
}

function dateOf(dated: Dated, name: string): Sched {
  const s = dated.get(name);
  if (s === undefined) throw new Error(`Example: ${name} has no date`);
  return s;
}

const holds = (dated: Dated, cal: WorkCalendar, t: Day): boolean =>
  ROWS.every((r) => {
    const s = dateOf(dated, r.id);
    const end = endOf(s, cal);
    if (r.status === "done") return end < t;
    if (r.status === "doing") return s.start < t && t < end;
    return s.start > t;
  });

function anchorFor(cal: WorkCalendar, t: Day, dur: number): Day {
  const lead = cal.subWork(t, LEAD);
  const doing = ROWS.filter((r) => r.status === "doing");
  const anchor = Array.from({ length: REACH + 1 }, (_, n) => cal.subWork(t, n)).find((a) => {
    const dated = datesFrom(cal, a, dur);
    return doing.every((r) => dateOf(dated, r.id).start === lead);
  });
  if (anchor === undefined) throw new Error(`Example: no anchor day starts the doing work on ${toIso(lead)}`);
  if (!holds(datesFrom(cal, anchor, dur), cal, t)) throw new Error(`Example: with the doing work from ${toIso(lead)}, not all work is done before, doing across or todo after ${toIso(t)}`);
  return anchor;
}

interface Node {
  key: string;
  name: string;
  parent: string | null;
}

function groupNodes(): Node[] {
  const nodes = ROWS.flatMap((r) =>
    r.group.map((id, i): Node => ({ key: r.group.slice(0, i + 1).join("›"), name: TEXT.group[id], parent: i === 0 ? null : r.group.slice(0, i).join("›") })),
  );
  return [...new Map(nodes.map((n) => [n.key, n])).values()];
}

export function buildExample(a: { id: PlanId; dev: DeviceId; ses: SessionId; now: number; today: IsoDate; calendar: Calendar }): {
  action: Action;
  newNotes: readonly ItemId[];
  notes: ReadonlyMap<ItemId, string>;
} {
  const base = workCalendar(a.calendar);
  const t0 = base.snapF(toDay(a.today));
  const closure: Closure = { id: newId(), from: toIso(base.addWork(t0, 6)), to: toIso(base.addWork(t0, 7)), name: TEXT.closure };
  const calendar: Calendar = { ...a.calendar, closures: new Map([...a.calendar.closures, [closure.id, closure]]) };
  const cal = workCalendar(calendar);
  const t = cal.snapF(toDay(a.today));
  const stretched = ROWS.find((r) => r.id === STRETCHED);
  if (stretched === undefined) throw new Error(`Example: no row ${STRETCHED}`);
  const anchor = anchorFor(cal, t, stretched.dur);
  const dated = datesFrom(cal, anchor, stretched.dur);
  const agreed = datesFrom(cal, anchor, AGREED_DUR);

  const groups = groupNodes();
  const ids = new Map([...groups.map((g) => g.key), ...ROWS.map((r) => r.id)].map((k): [string, ItemId] => [k, newId()]));
  const idOf = (k: string): ItemId => {
    const id = ids.get(k);
    if (id === undefined) throw new Error(`Example: no id for ${k}`);
    return id;
  };
  const nodes: Node[] = [...groups, ...ROWS.map((r) => ({ key: r.id, name: TEXT.row[r.id], parent: r.group.join("›") }))];
  const parents = [...new Set(nodes.map((n) => n.parent))];
  const orders = new Map(
    parents.flatMap((p) => {
      const kids = nodes.filter((n) => n.parent === p);
      const keys = generateNKeysBetween(null, null, kids.length);
      return kids.map((k, i): [string, string] => [k.key, keys[i]]);
    }),
  );
  const orderOf = (k: string): string => {
    const o = orders.get(k);
    if (o === undefined) throw new Error(`Example: no order for ${k}`);
    return o;
  };
  const placeOf = (n: Node): Item["place"] => ({ parent: n.parent === null ? null : idOf(n.parent), order: orderOf(n.key) });

  const items = new Map<ItemId, Item>([
    ...groups.map((g): [ItemId, Item] => [idOf(g.key), { id: idOf(g.key), kind: "group", name: g.name, trashed: false, schedule: null, place: placeOf(g), refs: {} }]),
    ...ROWS.map((r): [ItemId, Item] => {
      const id = idOf(r.id);
      const s = dateOf(dated, r.id);
      return [
        id,
        {
          id,
          kind: r.kind,
          name: TEXT.row[r.id],
          trashed: false,
          schedule: { start: toIso(s.start), dur: s.dur, status: r.status, progress: r.progress, horizon: "later" },
          place: placeOf({ key: r.id, name: TEXT.row[r.id], parent: r.group.join("›") }),
          refs: {},
        },
      ];
    }),
  ]);
  const links = new Map(
    ROWS.flatMap((r) =>
      r.from.map((f): [LinkKey, Link] => {
        const from = idOf(f);
        const to = idOf(r.id);
        return [linkKey(from, to), { from, to, type: "FS", lag: 0 }];
      }),
    ),
  );
  const baseline: Baseline = {
    id: newId(),
    name: TEXT.baseline,
    at: toIso(anchor),
    dates: Object.fromEntries(
      ROWS.map((r) => {
        const s = dateOf(agreed, r.id);
        return [idOf(r.id), { start: toIso(s.start), dur: s.dur }];
      }),
    ),
  };
  const plan: PlanState = { id: a.id, name: EXAMPLE_NAME, items, links, calendar, baselines: new Map([[baseline.id, baseline]]), workflow: EMPTY_WORKFLOW, people: EMPTY_PEOPLE, defaults: null };
  const action: Action = { id: newId(), dev: a.dev, ses: a.ses, at: a.now, par: [], lbl: EXAMPLE_LABEL, w: stateWrites(plan, "own", () => false) };
  const notes = new Map(ROWS.flatMap((r): [ItemId, string][] => (r.note === undefined ? [] : [[idOf(r.id), r.note]])));
  return { action, newNotes: [...items.keys()], notes };
}

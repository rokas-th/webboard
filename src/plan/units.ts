import type { HolidayDay, HolidayKind, HolidayYear, RegionRef, Tuning } from "../domain/calendar";
import { FIRST_PLAN_DATE, inPlanWindow, LAST_PLAN_DATE, toDay, WEEKDAYS, type IsoDate, type Weekday } from "../domain/dates";
import {
  MAX_ASSIGNEES,
  MAX_INITIALS,
  MAX_LAG,
  MAX_PERSON_NAME,
  MAX_STEP_LIMIT,
  MAX_STEP_NAME,
  MAX_TASK_DUR,
  STEP_COLOURS,
  type BaselineId,
  type DefaultsValue,
  type Horizon,
  type ItemId,
  type ItemKind,
  type LinkType,
  type PersonId,
  type PersonValue,
  type PlanState,
  type Place,
  type Schedule,
  type Status,
  type StepId,
  type StepValue,
} from "../domain/model";
import type { ActionId, Cause, UnitKey, Write } from "../log/types";

export type UnitKind = "pn" | "cr" | "cw" | "e" | "n" | "s" | "p" | "r" | "l" | "cc" | "ct" | "ch" | "b" | "a" | "ws" | "wi" | "wr" | "pp" | "pa" | "pd";

export interface Codec<T> {
  enc(x: T): unknown;
  dec(v: unknown): T;
}

export interface Existence {
  k: ItemKind;
  t: boolean;
}

export interface LinkValue {
  type: LinkType;
  lag: number;
}

export interface ClosureValue {
  from: IsoDate;
  to: IsoDate;
  name: string;
}

export interface BaselineValue {
  name: string;
  at: IsoDate;
  dates: Readonly<Record<ItemId, { start: IsoDate; dur: number }>>;
}

export interface Codecs {
  name: Codec<string>;
  existence: Codec<Existence>;
  sched: Codec<Schedule>;
  place: Codec<Place>;
  refs: Codec<Readonly<Record<string, string>>>;
  link: Codec<LinkValue | null>;
  region: Codec<RegionRef | null>;
  weekdays: Codec<readonly Weekday[]>;
  closure: Codec<ClosureValue | null>;
  tuning: Codec<Tuning | null>;
  holidayYear: Codec<HolidayYear | null>;
  baseline: Codec<BaselineValue | null>;
  activity: Codec<boolean>;
  step: Codec<StepValue | null>;
  stepRef: Codec<StepId | null>;
  rank: Codec<number | null>;
  person: Codec<PersonValue | null>;
  assignees: Codec<readonly PersonId[] | null>;
  defaults: Codec<DefaultsValue>;
}

const ID = /^[A-Za-z0-9_-]+$/;
const ORDER = /^[0-9A-Za-z]+$/;
const YEAR = /^[0-9]{4}$/;
const ITEM_KINDS: readonly ItemKind[] = ["task", "milestone", "group"];
const STATUSES: readonly Status[] = ["todo", "doing", "done"];
const HORIZONS: readonly Horizon[] = ["now", "next", "later"];
const LINK_TYPES: readonly LinkType[] = ["FS", "SS", "FF", "SF"];
const HOLIDAY_KINDS: readonly HolidayKind[] = ["public", "optional", "half"];
const DIVISIONS = ["england-and-wales", "scotland", "northern-ireland"] as const;
const CAUSES: readonly Cause[] = ["own", "push", "recalendar", "undo", "revert", "resolution"];
const BARE: readonly UnitKind[] = ["pn", "cr", "cw", "pd"];
const BY_ID: readonly UnitKind[] = ["e", "n", "s", "p", "r", "cc", "b", "a", "ws", "wi", "wr", "pp", "pa"];

const fail = (unit: string, message: string): Error => new Error(`${unit}: ${message}`);

const show = (v: unknown): string => (v === undefined ? "nothing" : JSON.stringify(v));

const isRecord = (v: unknown): v is Record<string, unknown> => {
  if (typeof v !== "object" || v === null || Array.isArray(v)) return false;
  const proto: unknown = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
};

const record = (unit: string, field: string, v: unknown, keys: readonly string[]): Record<string, unknown> => recordWith(unit, field, v, keys, []);

const recordWith = (unit: string, field: string, v: unknown, required: readonly string[], optional: readonly string[]): Record<string, unknown> => {
  if (!isRecord(v)) throw fail(unit, `${field} is not an object: ${show(v)}`);
  const extra = Object.keys(v).filter((k) => !required.includes(k) && !optional.includes(k));
  if (extra.length > 0) throw fail(unit, `${field} has unknown fields ${extra.join(", ")}`);
  const missing = required.filter((k) => !(k in v));
  if (missing.length > 0) throw fail(unit, `${field} lacks ${missing.join(", ")}`);
  return v;
};

const tuple = (unit: string, v: unknown, length: number): readonly unknown[] => {
  if (!Array.isArray(v) || v.length !== length) throw fail(unit, `value is not a list of ${length}: ${show(v)}`);
  return v;
};

const str = (unit: string, field: string, v: unknown): string => {
  if (typeof v !== "string") throw fail(unit, `${field} is not a string: ${show(v)}`);
  return v;
};

const bool = (unit: string, field: string, v: unknown): boolean => {
  if (typeof v !== "boolean") throw fail(unit, `${field} is not true or false: ${show(v)}`);
  return v;
};

const int = (unit: string, field: string, v: unknown, min = -Infinity, max = Infinity): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    const range = min === -Infinity ? "" : max === Infinity ? ` of at least ${min}` : ` from ${min} to ${max}`;
    throw fail(unit, `${field} is not a whole number${range}: ${show(v)}`);
  }
  return v;
};

const isOneOf = <T extends string>(options: readonly T[], v: string): v is T => options.some((o) => o === v);

const oneOf = <T extends string>(unit: string, field: string, v: unknown, options: readonly T[]): T => {
  if (typeof v !== "string" || !isOneOf(options, v)) throw fail(unit, `${field} is not one of ${options.join(", ")}: ${show(v)}`);
  return v;
};

const date = (unit: string, field: string, v: unknown): IsoDate => {
  const d = str(unit, field, v);
  if (!isDate(d)) throw fail(unit, `${field} is not a calendar date: ${show(v)}`);
  return d;
};

const planDate = (unit: string, field: string, v: unknown): IsoDate => {
  const d = date(unit, field, v);
  if (!inPlanWindow(d)) throw fail(unit, `${field} is not a date from ${FIRST_PLAN_DATE} to ${LAST_PLAN_DATE}: ${show(v)}`);
  return d;
};

const isDate = (d: string): boolean => {
  try {
    toDay(d);
    return true;
  } catch (e) {
    if (e instanceof RangeError) return false;
    throw e;
  }
};

const id = (unit: string, field: string, v: unknown): string => {
  const s = str(unit, field, v);
  if (!ID.test(s)) throw fail(unit, `${field} is not an id: ${show(v)}`);
  return s;
};

const nameProblem = (field: string, s: string): string | null => {
  if (s.length === 0) return `${field} is empty`;
  if (/[\n\r]/.test(s)) return `${field} holds a line break: ${show(s)}`;
  if (s.trim() !== s) return `${field} has spaces at its start or end: ${show(s)}`;
  return null;
};

const nameRule = (unit: string, field: string, v: unknown): string => {
  const s = str(unit, field, v);
  const why = nameProblem(field, s);
  if (why !== null) throw fail(unit, why);
  return s;
};

const nullable = <T>(read: (v: unknown) => T) => (v: unknown): T | null => (v === null ? null : read(v));

interface Spec<T> {
  enc(x: T): unknown;
  dec(v: unknown, unit: string): T;
}

const codec = <T>(spec: Spec<T>, unit: string): Codec<T> => ({
  enc: (x) => {
    const v = encodeChecked(spec, unit, x);
    spec.dec(v, unit);
    return v;
  },
  dec: (v) => spec.dec(v, unit),
});

const encodeChecked = <T>(spec: Spec<T>, unit: string, x: T): unknown => {
  try {
    return spec.enc(x);
  } catch (e) {
    if (e instanceof TypeError) throw fail(unit, `cannot encode ${show(x)}: ${e.message}`);
    throw e;
  }
};

const orNull = <T>(spec: Spec<T>): Spec<T | null> => ({
  enc: (x) => (x === null ? null : spec.enc(x)),
  dec: (v, unit) => nullable((x) => spec.dec(x, unit))(v),
});

const nameSpec: Spec<string> = {
  enc: (x) => x,
  dec: (v, unit) => nameRule(unit, "name", v),
};

const existenceSpec: Spec<Existence> = {
  enc: (x) => ({ k: x.k, t: x.t }),
  dec: (v, unit) => {
    const r = record(unit, "value", v, ["k", "t"]);
    return { k: oneOf(unit, "k", r.k, ITEM_KINDS), t: bool(unit, "t", r.t) };
  },
};

const schedSpec: Spec<Schedule> = {
  enc: (x) => [x.start, x.dur, x.status, x.progress, x.horizon],
  dec: (v, unit) => {
    const [start, dur, status, progress, horizon] = tuple(unit, v, 5);
    const s: Schedule = {
      start: start === null ? null : planDate(unit, "start", start),
      dur: int(unit, "dur", dur, 0, MAX_TASK_DUR),
      status: oneOf(unit, "status", status, STATUSES),
      progress: int(unit, "progress", progress, 0, 100),
      horizon: oneOf(unit, "horizon", horizon, HORIZONS),
    };
    if (s.status === "done" && s.progress !== 100) throw fail(unit, `progress must be 100 when status is done, not ${s.progress}`);
    return s;
  },
};

const orderRule = (unit: string, field: string, v: unknown): string => {
  const o = str(unit, field, v);
  if (!ORDER.test(o)) throw fail(unit, `${field} is not made of 0-9, A-Z and a-z: ${show(v)}`);
  return o;
};

const placeSpec: Spec<Place> = {
  enc: (x) => [x.parent, x.order],
  dec: (v, unit) => {
    const [parent, order] = tuple(unit, v, 2);
    const o = orderRule(unit, "order", order);
    return { parent: parent === null ? null : id(unit, "parent", parent), order: o };
  },
};

const refsSpec: Spec<Readonly<Record<string, string>>> = {
  enc: (x) => ({ ...x }),
  dec: (v, unit) => {
    if (!isRecord(v)) throw fail(unit, `refs is not an object: ${show(v)}`);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, str(unit, `refs.${k}`, x)]));
  },
};

const linkSpec: Spec<LinkValue> = {
  enc: (x) => [x.type, x.lag],
  dec: (v, unit) => {
    const [type, lag] = tuple(unit, v, 2);
    return { type: oneOf(unit, "type", type, LINK_TYPES), lag: int(unit, "lag", lag, -MAX_LAG, MAX_LAG) };
  },
};

const regionSpec: Spec<RegionRef> = {
  enc: (x) => ({ ...x }),
  dec: (v, unit) => {
    if (!isRecord(v)) throw fail(unit, `region is not an object: ${show(v)}`);
    const src = oneOf(unit, "src", v.src, ["openholidays", "govuk", "opm", "ics"] as const);
    if (src === "openholidays") {
      const r = record(unit, "region", v, ["src", "country", "subdivision"]);
      return { src, country: str(unit, "country", r.country), subdivision: r.subdivision === null ? null : str(unit, "subdivision", r.subdivision) };
    }
    if (src === "govuk") {
      const r = record(unit, "region", v, ["src", "division"]);
      return { src, division: oneOf(unit, "division", r.division, DIVISIONS) };
    }
    if (src === "opm") {
      record(unit, "region", v, ["src"]);
      return { src };
    }
    const r = record(unit, "region", v, ["src", "url", "name"]);
    return { src, url: str(unit, "url", r.url), name: str(unit, "name", r.name) };
  },
};

const weekdaysSpec: Spec<readonly Weekday[]> = {
  enc: (x) => [...x],
  dec: (v, unit) => {
    if (!Array.isArray(v) || v.length === 0) throw fail(unit, `weekdays is not a non-empty list: ${show(v)}`);
    const days = v.map((d) => {
      const n = int(unit, "weekdays", d, 1, 7);
      const day = WEEKDAYS.find((w) => w === n);
      if (day === undefined) throw fail(unit, `weekdays is not a whole number from 1 to 7: ${show(d)}`);
      return day;
    });
    if (new Set(days).size !== days.length) throw fail(unit, `weekdays repeats a day: ${show(v)}`);
    return days;
  },
};

const closureSpec: Spec<ClosureValue> = {
  enc: (x) => [x.from, x.to, x.name],
  dec: (v, unit) => {
    const [from, to, name] = tuple(unit, v, 3);
    const c: ClosureValue = { from: planDate(unit, "from", from), to: planDate(unit, "to", to), name: nameRule(unit, "name", name) };
    if (toDay(c.from) > toDay(c.to)) throw fail(unit, "closure ends before it starts");
    return c;
  },
};

const tuningSpec: Spec<Tuning> = {
  enc: (x) => ({ ...x }),
  dec: (v, unit) => {
    if (!isRecord(v)) throw fail(unit, `tuning is not an object: ${show(v)}`);
    const kind = oneOf(unit, "kind", v.kind, ["off", "work", "add"] as const);
    if (kind === "add") {
      const r = record(unit, "tuning", v, ["kind", "name"]);
      return { kind, name: nameRule(unit, "name", r.name) };
    }
    record(unit, "tuning", v, ["kind"]);
    return { kind };
  },
};

const holidayDay = (unit: string, v: unknown, i: number): HolidayDay => {
  const field = `days[${i}]`;
  const r = record(unit, field, v, ["date", "name", "kind", "sourceId", "scope"]);
  return {
    date: date(unit, `${field}.date`, r.date),
    name: str(unit, `${field}.name`, r.name),
    kind: oneOf(unit, `${field}.kind`, r.kind, HOLIDAY_KINDS),
    sourceId: str(unit, `${field}.sourceId`, r.sourceId),
    scope: r.scope === null ? null : str(unit, `${field}.scope`, r.scope),
  };
};

const holidayYearSpec: Spec<HolidayYear> = {
  enc: (x) => ({ region: x.region, year: x.year, days: x.days.map((d) => ({ ...d })), fetchedAt: x.fetchedAt }),
  dec: (v, unit) => {
    const r = record(unit, "value", v, ["region", "year", "days", "fetchedAt"]);
    if (!Array.isArray(r.days)) throw fail(unit, `days is not a list: ${show(r.days)}`);
    return {
      region: str(unit, "region", r.region),
      year: int(unit, "year", r.year),
      days: r.days.map((d, i) => holidayDay(unit, d, i)),
      fetchedAt: str(unit, "fetchedAt", r.fetchedAt),
    };
  },
};

const baselineSpec: Spec<BaselineValue> = {
  enc: (x) => ({ name: x.name, at: x.at, dates: Object.fromEntries(Object.entries(x.dates).map(([k, d]) => [k, { start: d.start, dur: d.dur }])) }),
  dec: (v, unit) => {
    const r = record(unit, "value", v, ["name", "at", "dates"]);
    if (!isRecord(r.dates)) throw fail(unit, `dates is not an object: ${show(r.dates)}`);
    const dates = Object.fromEntries(
      Object.entries(r.dates).map(([item, d]) => {
        const field = `dates.${item}`;
        id(unit, `${field} key`, item);
        const e = record(unit, field, d, ["start", "dur"]);
        return [item, { start: planDate(unit, `${field}.start`, e.start), dur: int(unit, `${field}.dur`, e.dur, 0, MAX_TASK_DUR) }];
      }),
    );
    return { name: nameRule(unit, "name", r.name), at: planDate(unit, "at", r.at), dates };
  },
};

const activitySpec: Spec<boolean> = {
  enc: (x) => x,
  dec: (v, unit) => bool(unit, "value", v),
};

const stepName = (unit: string, v: unknown): string => {
  const n = nameRule(unit, "n", v);
  if ([...n].length > MAX_STEP_NAME) throw fail(unit, `n is longer than ${MAX_STEP_NAME} characters`);
  return n;
};

const stepSpec: Spec<StepValue> = {
  enc: (x) => ({ n: x.n, c: x.c, o: x.o, ...(x.d === true ? { d: true } : {}), ...(x.l === undefined ? {} : { l: x.l }) }),
  dec: (v, unit) => {
    const r = recordWith(unit, "value", v, ["n", "c", "o"], ["d", "l"]);
    if ("d" in r && r.d !== true) throw fail(unit, `d is not true: ${show(r.d)}`);
    const base: StepValue = { n: stepName(unit, r.n), c: oneOf(unit, "c", r.c, STEP_COLOURS), o: orderRule(unit, "o", r.o) };
    return { ...base, ...("d" in r ? { d: true } : {}), ...("l" in r ? { l: int(unit, "l", r.l, 1, MAX_STEP_LIMIT) } : {}) };
  },
};

const stepRefSpec: Spec<StepId> = {
  enc: (x) => x,
  dec: (v, unit) => id(unit, "value", v),
};

const rankSpec: Spec<number> = {
  enc: (x) => x,
  dec: (v, unit) => {
    if (typeof v !== "number" || !Number.isFinite(v)) throw fail(unit, `value is not a finite number: ${typeof v === "number" ? String(v) : show(v)}`);
    return v;
  },
};

const personNameWhy = (n: string): string | null =>
  nameProblem("n", n) ?? ([...n].length > MAX_PERSON_NAME ? `n is longer than ${MAX_PERSON_NAME} characters` : null);

const personName = (unit: string, v: unknown): string => {
  const n = str(unit, "n", v);
  const why = personNameWhy(n);
  if (why !== null) throw fail(unit, why);
  return n;
};

const initials = (unit: string, v: unknown): string => {
  const i = str(unit, "i", v);
  const length = [...i].length;
  if (length < 1 || length > MAX_INITIALS || /\s/u.test(i)) throw fail(unit, `i is not 1 to ${MAX_INITIALS} characters without spaces: ${show(v)}`);
  return i;
};

const personSpec: Spec<PersonValue> = {
  enc: (x) => ({ n: x.n, i: x.i, c: x.c, o: x.o }),
  dec: (v, unit) => {
    const r = recordWith(unit, "value", v, ["n", "i", "c", "o"], []);
    return { n: personName(unit, r.n), i: initials(unit, r.i), c: oneOf(unit, "c", r.c, STEP_COLOURS), o: orderRule(unit, "o", r.o) };
  },
};

const assigneesSpec: Spec<readonly PersonId[]> = {
  enc: (x) => [...x],
  dec: (v, unit) => {
    if (!Array.isArray(v)) throw fail(unit, `value is not a list: ${show(v)}`);
    if (v.length > MAX_ASSIGNEES) throw fail(unit, `value has ${v.length} people, more than ${MAX_ASSIGNEES}`);
    const ids = v.map((x, n) => id(unit, `value[${n}]`, x));
    const twice = ids.find((x, n) => ids.indexOf(x) !== n);
    if (twice !== undefined) throw fail(unit, `value repeats ${show(twice)}`);
    if (ids.some((x, n) => n > 0 && ids[n - 1] > x)) throw fail(unit, `value is not sorted: ${show(v)}`);
    return ids;
  },
};

const defaultsSpec: Spec<DefaultsValue> = {
  enc: (x) => ({ dur: x.dur, dated: x.dated, who: x.who, group: x.group, step: x.step }),
  dec: (v, unit) => {
    const r = record(unit, "value", v, ["dur", "dated", "who", "group", "step"]);
    const ref = (field: string, x: unknown): string | null => nullable((y) => id(unit, field, y))(x);
    return {
      dur: int(unit, "dur", r.dur, 1, MAX_TASK_DUR),
      dated: bool(unit, "dated", r.dated),
      who: ref("who", r.who),
      group: ref("group", r.group),
      step: ref("step", r.step),
    };
  },
};

export type Value<K extends keyof Codecs> =Codecs[K] extends Codec<infer T> ? T : never;

const SPECS: { [K in keyof Codecs]: Spec<Value<K>> } = {
  name: nameSpec,
  existence: existenceSpec,
  sched: schedSpec,
  place: placeSpec,
  refs: refsSpec,
  link: orNull(linkSpec),
  region: orNull(regionSpec),
  weekdays: weekdaysSpec,
  closure: orNull(closureSpec),
  tuning: orNull(tuningSpec),
  holidayYear: orNull(holidayYearSpec),
  baseline: orNull(baselineSpec),
  activity: activitySpec,
  step: orNull(stepSpec),
  stepRef: orNull(stepRefSpec),
  rank: orNull(rankSpec),
  person: orNull(personSpec),
  assignees: orNull(assigneesSpec),
  defaults: defaultsSpec,
};

export function decodeAs<K extends keyof Codecs>(codec: K, unit: UnitKey, v: unknown): Value<K> {
  return SPECS[codec].dec(v, unit);
}

const CODEC_OF: Readonly<Record<UnitKind, keyof Codecs>> = {
  pn: "name",
  n: "name",
  e: "existence",
  s: "sched",
  p: "place",
  r: "refs",
  l: "link",
  cr: "region",
  cw: "weekdays",
  cc: "closure",
  ct: "tuning",
  ch: "holidayYear",
  b: "baseline",
  a: "activity",
  ws: "step",
  wi: "stepRef",
  wr: "rank",
  pp: "person",
  pa: "assignees",
  pd: "defaults",
};

export const name: Codec<string> = codec(SPECS.name, "name");
export const existence: Codec<Existence> = codec(SPECS.existence, "e");
export const sched: Codec<Schedule> = codec(SPECS.sched, "s");
export const place: Codec<Place> = codec(SPECS.place, "p");
export const refs: Codec<Readonly<Record<string, string>>> = codec(SPECS.refs, "r");
export const link: Codec<LinkValue | null> = codec(SPECS.link, "l");
export const region: Codec<RegionRef | null> = codec(SPECS.region, "cr");
export const weekdays: Codec<readonly Weekday[]> = codec(SPECS.weekdays, "cw");
export const closure: Codec<ClosureValue | null> = codec(SPECS.closure, "cc");
export const tuning: Codec<Tuning | null> = codec(SPECS.tuning, "ct");
export const holidayYear: Codec<HolidayYear | null> = codec(SPECS.holidayYear, "ch");
export const baseline: Codec<BaselineValue | null> = codec(SPECS.baseline, "b");
export const activity: Codec<boolean> = codec(SPECS.activity, "a");
export const step: Codec<StepValue | null> = codec(SPECS.step, "ws");
export const stepRef: Codec<StepId | null> = codec(SPECS.stepRef, "wi");
export const rank: Codec<number | null> = codec(SPECS.rank, "wr");
export const person: Codec<PersonValue | null> = codec(SPECS.person, "pp");
export const assignees: Codec<readonly PersonId[] | null> = codec(SPECS.assignees, "pa");
export const defaults: Codec<DefaultsValue> = codec(SPECS.defaults, "pd");
export const personNameProblem = (n: string): string | null => {
  const why = personNameWhy(n);
  return why === null ? null : `pp: ${why}`;
};

const NAMED: Readonly<Record<keyof Codecs, Codec<unknown>>> = {
  name,
  existence,
  sched,
  place,
  refs,
  link,
  region,
  weekdays,
  closure,
  tuning,
  holidayYear,
  baseline,
  activity,
  step,
  stepRef,
  rank,
  person,
  assignees,
  defaults,
};

export function codecOf(kind: UnitKind): Codec<unknown> {
  return NAMED[CODEC_OF[kind]];
}

const malformed = (u: UnitKey): Error => new Error(`Malformed unit key “${u}”`);

export function parseKey(u: UnitKey): { kind: UnitKind; arg: string; to?: string } {
  const colon = u.indexOf(":");
  const prefix = colon < 0 ? u : u.slice(0, colon);
  const arg = colon < 0 ? "" : u.slice(colon + 1);
  if (isOneOf(BARE, prefix)) {
    if (colon >= 0) throw malformed(u);
    return { kind: prefix, arg };
  }
  if (colon < 0) throw new Error(`Unknown unit key “${u}”`);
  if (isOneOf(BY_ID, prefix)) {
    if (!ID.test(arg)) throw malformed(u);
    return { kind: prefix, arg };
  }
  if (prefix === "l") {
    const ends = arg.split(">");
    if (ends.length !== 2 || !ends.every((e) => ID.test(e))) throw malformed(u);
    return { kind: prefix, arg: ends[0], to: ends[1] };
  }
  if (prefix === "ct") {
    if (!isDate(arg)) throw malformed(u);
    if (!inPlanWindow(arg)) throw new Error(`Unit key “${u}” names a date outside ${FIRST_PLAN_DATE} to ${LAST_PLAN_DATE}`);
    return { kind: prefix, arg };
  }
  if (prefix === "ch") {
    if (!YEAR.test(arg)) throw malformed(u);
    return { kind: prefix, arg };
  }
  throw new Error(`Unknown unit key “${u}”`);
}

const checked = (u: UnitKey): UnitKey => {
  parseKey(u);
  return u;
};

export const key: {
  pn: UnitKey;
  cr: UnitKey;
  cw: UnitKey;
  pd: UnitKey;
  e(i: ItemId): UnitKey;
  n(i: ItemId): UnitKey;
  s(i: ItemId): UnitKey;
  p(i: ItemId): UnitKey;
  r(i: ItemId): UnitKey;
  l(f: ItemId, t: ItemId): UnitKey;
  cc(id: string): UnitKey;
  ct(d: IsoDate): UnitKey;
  ch(y: number): UnitKey;
  b(id: BaselineId): UnitKey;
  a(id: ActionId): UnitKey;
  ws(id: StepId): UnitKey;
  wi(item: ItemId): UnitKey;
  wr(item: ItemId): UnitKey;
  pp(id: PersonId): UnitKey;
  pa(item: ItemId): UnitKey;
} = {
  pn: "pn",
  cr: "cr",
  cw: "cw",
  pd: "pd",
  e: (i) => checked(`e:${i}`),
  n: (i) => checked(`n:${i}`),
  s: (i) => checked(`s:${i}`),
  p: (i) => checked(`p:${i}`),
  r: (i) => checked(`r:${i}`),
  l: (f, t) => checked(`l:${f}>${t}`),
  cc: (i) => checked(`cc:${i}`),
  ct: (d) => checked(`ct:${d}`),
  ch: (y) => checked(`ch:${y}`),
  b: (i) => checked(`b:${i}`),
  a: (i) => checked(`a:${i}`),
  ws: (i) => checked(`ws:${i}`),
  wi: (i) => checked(`wi:${i}`),
  wr: (i) => checked(`wr:${i}`),
  pp: (i) => checked(`pp:${i}`),
  pa: (i) => checked(`pa:${i}`),
};

export function linkEnds(u: UnitKey): { from: ItemId; to: ItemId } {
  const k = parseKey(u);
  if (k.kind !== "l" || k.to === undefined) throw new Error(`Unit ${u} is not a link`);
  return { from: k.arg, to: k.to };
}

export function decodeHolidayYear(u: UnitKey, v: unknown): HolidayYear | null {
  const k = parseKey(u);
  if (k.kind !== "ch") throw new Error(`Unit ${u} is not a holiday year`);
  const value = decodeAs("holidayYear", u, v);
  if (value !== null && value.year !== Number(k.arg)) throw fail(u, `year ${value.year} does not match the key`);
  return value;
}

export function decodeUnit(u: UnitKey, v: unknown): unknown {
  const { kind } = parseKey(u);
  return kind === "ch" ? decodeHolidayYear(u, v) : SPECS[CODEC_OF[kind]].dec(v, u);
}

export function validateWrite(w: Write): void {
  if (!isOneOf(CAUSES, w.c)) throw fail(w.u, `cause is not one of ${CAUSES.join(", ")}: ${show(w.c)}`);
  decodeUnit(w.u, w.v);
  if ((w.c === "push" || w.c === "recalendar") && (parseKey(w.u).kind !== "s" || decodeAs("sched", w.u, w.v).start === null)) {
    throw fail(w.u, `${w.c} cannot write this unit`);
  }
}

export function stateWrites(plan: PlanState, cause: Cause, ownTrashed: (id: ItemId) => boolean): Write[] {
  const w = (u: UnitKey, v: unknown): Write => ({ u, v, c: cause });
  const cal = plan.calendar;
  const writes: Write[] = [
    w(key.pn, name.enc(plan.name)),
    w(key.cr, region.enc(cal.region)),
    w(key.cw, weekdays.enc(cal.workdays)),
    ...[...cal.closures].map(([id, c]) => w(key.cc(id), closure.enc({ from: c.from, to: c.to, name: c.name }))),
    ...[...cal.tuning].map(([date, t]) => w(key.ct(date), tuning.enc(t))),
    ...[...cal.holidays].map(([year, h]) => w(key.ch(year), holidayYear.enc(h))),
    ...[...plan.items.values()].flatMap((i) => [
      w(key.e(i.id), existence.enc({ k: i.kind, t: ownTrashed(i.id) })),
      w(key.n(i.id), name.enc(i.name)),
      ...(i.schedule === null ? [] : [w(key.s(i.id), sched.enc(i.schedule))]),
      w(key.p(i.id), place.enc(i.place)),
      ...(Object.keys(i.refs).length === 0 ? [] : [w(key.r(i.id), refs.enc(i.refs))]),
    ]),
    ...[...plan.links.values()].map((l) => w(key.l(l.from, l.to), link.enc({ type: l.type, lag: l.lag }))),
    ...[...plan.baselines.values()].map((b) => w(key.b(b.id), baseline.enc({ name: b.name, at: b.at, dates: b.dates }))),
    ...[...plan.workflow.steps].map(([id, s]) => w(key.ws(id), step.enc(s))),
    ...[...plan.workflow.items].map(([item, s]) => w(key.wi(item), stepRef.enc(s))),
    ...[...plan.workflow.ranks].map(([item, r]) => w(key.wr(item), rank.enc(r))),
    ...[...plan.people.persons].map(([id, p]) => w(key.pp(id), person.enc(p))),
    ...[...plan.people.assignees].map(([item, a]) => w(key.pa(item), assignees.enc(a))),
    ...(plan.defaults === null ? [] : [w(key.pd, defaults.enc(plan.defaults))]),
  ];
  writes.forEach(validateWrite);
  return writes;
}

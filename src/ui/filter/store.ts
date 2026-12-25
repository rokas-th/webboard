import { useLayoutEffect, useSyncExternalStore } from "react";
import { toast } from "../../design/ui/Toast";
import type { PlanId } from "../../domain/model";
import { listKey, readListRecord, useListPrefs, type OldListFilter, type OldScope } from "../list/prefs";
import { recordText } from "../list/text";
import { BLANK_FILTER, FILTER_FIELDS, isBlank, MAX_VALUES, ONLIES, sameValue, WHENS, type FilterField, type FilterValue, type Others, type PlanFilter } from "./filter";
import { FILTER_UNREADABLE } from "./text";

export interface FilterRecord {
  v: 1;
  filter: PlanFilter;
  view: string | null;
  others: Others;
}

export const BLANK_RECORD: FilterRecord = Object.freeze({ v: 1, filter: BLANK_FILTER, view: null, others: "hide" });

export const filterKey = (plan: PlanId): string => `webboard.filter.${plan}`;

type Read<T> = { ok: true; value: T } | { ok: false; reason: string };

const MAX_CARRIED = MAX_VALUES + 1;
const SHOWN_RAW = 200;
const ID = /^[A-Za-z0-9_-]+$/;
const RECORD_KEYS: readonly string[] = ["filter", "others", "v", "view"];
const PLAN_FILTER_KEYS: readonly string[] = ["only", "values", "when"];
const VALUE_KEYS: readonly string[] = ["f", "v"];
const KINDS: readonly unknown[] = ["task", "milestone"];
const OTHERS: readonly Others[] = ["hide", "dim"];

const fail = (reason: string): { ok: false; reason: string } => ({ ok: false, reason });

const isObject = (v: unknown): v is object => typeof v === "object" && v !== null && !Array.isArray(v);

const field = (v: object, key: string): unknown => Object.getOwnPropertyDescriptor(v, key)?.value;

const hasExactKeys = (v: object, keys: readonly string[]): boolean => {
  const own = Object.keys(v).sort();
  return own.length === keys.length && keys.every((k, i) => own[i] === k);
};

const shape = (keys: readonly string[]): string => `{${keys.join(", ")}}`;

const keysOf = (v: unknown): string => (isObject(v) ? shape(Object.keys(v)) : Array.isArray(v) ? "[]" : JSON.stringify(v));

const isId = (v: unknown): v is string => typeof v === "string" && ID.test(v);

function readOneOf<T extends string>(list: readonly T[], v: unknown, at: string): Read<T> {
  const value = list.find((x) => x === v);
  return value === undefined ? fail(`${at} is ${JSON.stringify(v)}, not one of ${list.join(", ")}`) : { ok: true, value };
}

function readIdOrNull(v: unknown, at: string): Read<string | null> {
  return v === null || isId(v) ? { ok: true, value: v } : fail(`${at} is ${JSON.stringify(v)}, not null or an id`);
}

function readValue(v: unknown, at: string, before: readonly FilterValue[]): Read<FilterValue> {
  if (!isObject(v) || !hasExactKeys(v, VALUE_KEYS)) return fail(`${at} is ${keysOf(v)}, not ${shape(VALUE_KEYS)}`);
  const f = readOneOf(FILTER_FIELDS, field(v, "f"), `${at}.f`);
  if (!f.ok) return f;
  const raw = field(v, "v");
  if (f.value === "kind" && !KINDS.includes(raw)) return fail(`${at}.v is ${JSON.stringify(raw)}, not task or milestone`);
  const id = readIdOrNull(raw, `${at}.v`);
  if (!id.ok) return id;
  const value: FilterValue = { f: f.value, v: id.value };
  return before.some((b) => sameValue(b, value)) ? fail(`${at} repeats ${value.f} ${value.v ?? "null"}`) : { ok: true, value };
}

function readValues(v: unknown): Read<readonly FilterValue[]> {
  if (!Array.isArray(v)) return fail(`filter.values is ${JSON.stringify(v)}, not a list`);
  if (v.length > MAX_CARRIED) return fail(`filter.values holds ${v.length} values, not at most ${MAX_CARRIED}`);
  const list: readonly unknown[] = v;
  return list.reduce<Read<readonly FilterValue[]>>(
    (acc, x, i) => {
      if (!acc.ok) return acc;
      const read = readValue(x, `filter.values[${i}]`, acc.value);
      return read.ok ? { ok: true, value: [...acc.value, read.value] } : read;
    },
    { ok: true, value: [] },
  );
}

function readPlanFilter(v: unknown): Read<PlanFilter> {
  if (!isObject(v) || !hasExactKeys(v, PLAN_FILTER_KEYS)) return fail(`filter is ${keysOf(v)}, not ${shape(PLAN_FILTER_KEYS)}`);
  const values = readValues(field(v, "values"));
  if (!values.ok) return values;
  const when = readOneOf(WHENS, field(v, "when"), "filter.when");
  if (!when.ok) return when;
  const only = readOneOf(ONLIES, field(v, "only"), "filter.only");
  if (!only.ok) return only;
  return { ok: true, value: { values: values.value, when: when.value, only: only.value } };
}

export function readFilterRecord(raw: string): Read<FilterRecord> {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    if (e instanceof SyntaxError) return fail(`it is not JSON (${e.message})`);
    throw e;
  }
  if (!isObject(v) || !hasExactKeys(v, RECORD_KEYS)) return fail(`the record is ${keysOf(v)}, not ${shape(RECORD_KEYS)}`);
  const version = field(v, "v");
  if (version !== 1) return fail(`v is ${JSON.stringify(version)}, not 1`);
  const filter = readPlanFilter(field(v, "filter"));
  if (!filter.ok) return filter;
  const view = readIdOrNull(field(v, "view"), "view");
  if (!view.ok) return view;
  const others = readOneOf(OTHERS, field(v, "others"), "others");
  if (!others.ok) return others;
  return { ok: true, value: { v: 1, filter: filter.value, view: view.value, others: others.value } };
}

const instead = (chips: readonly FilterValue[], f: FilterField, v: string | null): readonly FilterValue[] => [...chips.filter((c) => c.f !== f), { f, v }];

const CARRY: Readonly<Record<OldScope, (chips: readonly FilterValue[]) => PlanFilter>> = {
  open: (values) => (values.length === 0 ? BLANK_FILTER : { values, when: "any", only: "open" }),
  soon: (values) => ({ values, when: "any", only: "soon" }),
  late: (values) => ({ values, when: "late", only: "any" }),
  blocked: (values) => ({ values, when: "any", only: "blocked" }),
  unscheduled: (values) => ({ values, when: "any", only: "unscheduled" }),
  unassigned: (values) => ({ values: instead(values, "assignee", null), when: "any", only: "any" }),
  milestones: (values) => ({ values: instead(values, "kind", "milestone"), when: "any", only: "any" }),
  done: (values) => ({ values, when: "any", only: "done" }),
  all: (values) => ({ values, when: "any", only: "any" }),
  mine: (values) => ({ values, when: "any", only: "mine" }),
};

export const carriedFilter = (list: OldListFilter): PlanFilter => CARRY[list.scope](list.chips);

const oldFilterIn = (rawList: string | null): OldListFilter | null => {
  if (rawList === null) return null;
  const list = readListRecord(rawList);
  return list.ok ? list.value.old : null;
};

const carriedRecord = (rawList: string | null): FilterRecord => {
  const old = oldFilterIn(rawList);
  if (old === null) return BLANK_RECORD;
  const filter = carriedFilter(old);
  return isBlank(filter) ? BLANK_RECORD : { ...BLANK_RECORD, filter };
};

interface Raws {
  filter: string | null;
  list: string | null;
}

const rawsOf = (storage: Storage, plan: PlanId): Raws => {
  const filter = storage.getItem(filterKey(plan));
  return { filter, list: filter === null ? storage.getItem(listKey(plan)) : null };
};

const readRaws = (raws: Raws): { ok: true; value: FilterRecord } | { ok: false; detail: string } => {
  if (raws.filter === null) return { ok: true, value: carriedRecord(raws.list) };
  const read = readFilterRecord(raws.filter);
  return read.ok ? read : { ok: false, detail: recordText(read.reason, raws.filter, SHOWN_RAW) };
};

const listeners = new Set<() => void>();

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export const readSavedFilter = (storage: Storage, plan: PlanId): { ok: true; value: FilterRecord } | { ok: false; detail: string } => readRaws(rawsOf(storage, plan));

export function writeFilter(storage: Storage, plan: PlanId, next: FilterRecord): void {
  const text = JSON.stringify(next);
  const check = readFilterRecord(text);
  if (!check.ok) throw new Error(`The filter for ${plan} would not read back: ${check.reason}`);
  storage.setItem(filterKey(plan), text);
  [...listeners].forEach((cb) => cb());
}

export function keepCarried(storage: Storage, plan: PlanId): void {
  const { filter, list } = rawsOf(storage, plan);
  if (filter === null && oldFilterIn(list) !== null) writeFilter(storage, plan, carriedRecord(list));
}

export function readFilter(storage: Storage, plan: PlanId): FilterRecord {
  const read = readSavedFilter(storage, plan);
  if (read.ok) return read.value;
  writeFilter(storage, plan, BLANK_RECORD);
  toast(FILTER_UNREADABLE, "bad", read.detail);
  return BLANK_RECORD;
}

interface Entry extends Raws {
  record: FilterRecord;
  bad: boolean;
}

const cache = new Map<PlanId, Entry>();

const entryOf = (plan: PlanId): Entry => {
  const raws = rawsOf(window.localStorage, plan);
  const cached = cache.get(plan);
  if (cached !== undefined && cached.filter === raws.filter && cached.list === raws.list) return cached;
  const read = readRaws(raws);
  const entry: Entry = { ...raws, record: read.ok ? read.value : BLANK_RECORD, bad: !read.ok };
  cache.set(plan, entry);
  return entry;
};

export function useFilter(plan: PlanId | null): FilterRecord {
  useListPrefs(plan);
  const bad = useSyncExternalStore(subscribe, () => plan !== null && entryOf(plan).bad);
  useLayoutEffect(() => {
    if (plan !== null) readFilter(window.localStorage, plan);
  }, [plan, bad]);
  return useSyncExternalStore(subscribe, () => (plan === null ? BLANK_RECORD : entryOf(plan).record));
}

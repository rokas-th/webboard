import { generateNKeysBetween } from "fractional-indexing";
import * as Y from "yjs";
import type { Calendar } from "../domain/calendar";
import { FIRST_PLAN_DATE, inPlanWindow, LAST_PLAN_DATE, toDay, toIso, type IsoDate, type Weekday } from "../domain/dates";
import { derive } from "../domain/derive";
import {
  EMPTY_WORKFLOW,
  linkKey,
  MAX_ASSIGNEES,
  MAX_LAG,
  MAX_TASK_DUR,
  STEP_COLOURS,
  type Baseline,
  type Item,
  type ItemId,
  type Link,
  type LinkKey,
  type LinkType,
  type People,
  type PersonId,
  type PersonValue,
  type PlanState,
  type Status,
} from "../domain/model";
import { initialsOf, personNameKey } from "../domain/people";
import type { Conflict } from "../domain/schedule";
import { newId } from "../log/ids";
import { LogState } from "../log/state";
import type { Action, DeviceId, SessionId } from "../log/types";
import { choices, heldItems } from "../plan/choices";
import { projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import { linkEnds, name as nameCodec, personNameProblem, stateWrites } from "../plan/units";
import { PlanDoc } from "../store/doc";
import { buildImport, encodeWbx, type ImportResult } from "../store/file";
import { newPlanId } from "../store/plan-id";

export class GanttError extends Error {}

export interface GanttCounts {
  groups: number;
  tasks: number;
  milestones: number;
  links: number;
  notes: number;
  people: number;
  assignments: number;
}

export interface Resource {
  name: string;
  raw: string;
  id: string | null;
  unit: boolean;
  trimmed: boolean;
}

export interface Pred {
  id: number;
  type: LinkType;
  lag: number;
}

export interface Leaf {
  kind: "task" | "milestone";
  start: IsoDate;
  end: IsoDate;
  dur: number;
  progress: number;
  preds: readonly Pred[];
}

export interface Source {
  id: number;
  name: string;
  trimmed: boolean;
  note: string;
  resources: readonly Resource[];
  coloured: boolean;
  parent: number | null;
  leaf: Leaf | null;
}

export interface GanttTrimmed {
  items: number;
  people: number;
}

export interface GanttCheck {
  sources: readonly Source[];
  ids: ReadonlyMap<number, ItemId>;
  today: IsoDate;
}

export interface GanttPlan {
  plan: PlanState;
  action: Action;
  newNotes: readonly ItemId[];
  notes: ReadonlyMap<ItemId, string>;
  bytes: Uint8Array;
  counts: GanttCounts;
  dropped: readonly string[];
  trimmed: GanttTrimmed;
  check: GanttCheck;
}

export interface GanttReport {
  fileName: string;
  name: string;
  counts: GanttCounts;
  dropped: readonly string[];
  trimmed: GanttTrimmed;
}

export const BASELINE_NAME = "Imported plan";

type Raw = Record<string, unknown>;

const TOP_KEYS = ["data", "resources", "projectStartDate", "projectEndDate", "advanced"];
const TASK_KEYS = ["TaskID", "TaskName", "StartDate", "EndDate", "Duration", "DurationUnit", "Progress", "Predecessor", "resources", "color", "info", "subtasks"];
const RESOURCE_KEYS = ["resourceId", "resourceName", "unit"];
const DISPLAY_KEYS = ["columns", "zoomLevel", "dateFormat", "timeFormat", "firstDayOfWeek"];
const ADVANCED_KEYS = ["timezone", "timezoneOffset", "dependencyConflict", "workWeek", "workTime", "holidays", ...DISPLAY_KEYS];
const LINK_TYPES: readonly LinkType[] = ["FS", "SS", "FF", "SF"];
const LAG_UNITS = ["day", "days"];
const DAYS: Readonly<Record<string, Weekday>> = { Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6, Sunday: 7 };
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const ENTRY = /^(\d+)\s*([A-Za-z]+)(?:\s*([+-])\s*(\S+)\s+([A-Za-z]+))?$/;
const STAMP = / (\d{4})(\d{2})(\d{2})$/;
const LATIN1 = (
  "nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo " +
  "frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve " +
  "Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc " +
  "euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml"
).split(" ");
const ENTITIES: Readonly<Record<string, string>> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  ...Object.fromEntries(LATIN1.map((n, i) => [n, String.fromCodePoint(0xa0 + i)])),
  ndash: "–",
  mdash: "—",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  hellip: "…",
  euro: "€",
};
const ENTITY = /&(#[xX][0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g;
const TAGS = ["p", "br", "div", "span", "b", "strong", "i", "em", "u", "ul", "ol", "li"];
const BLOCKS = ["p", "div", "ul", "ol", "li"];
const ATTRIBUTES = ["style", "class"];
const ATTRIBUTE = /([^\s"'=<>/]+)(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?/g;
const TOKEN = /<!--|<(\/?)([A-Za-z][A-Za-z0-9]*)((?:\s+[^\s"'=<>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*)\s*\/?>|</g;

const fail = (where: string, message: string): GanttError => new GanttError(`${where}: ${message}`);

const show = (v: unknown): string => (v === undefined ? "nothing" : JSON.stringify(v));

const isRecord = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

const isLinkType = (v: string): v is LinkType => LINK_TYPES.some((t) => t === v);

const plural = (n: number, one: string, many: string = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

const lookup = <K, V>(map: ReadonlyMap<K, V>, key: K, what: string): V => {
  const v = map.get(key);
  if (v === undefined) throw new Error(`The converter has no ${what} for ${String(key)}`);
  return v;
};

const recordOf = (where: string, v: unknown): Raw => {
  if (!isRecord(v)) throw fail(where, `is not an object: ${show(v)}`);
  return v;
};

const onlyKeys = (r: Raw, keys: readonly string[], unknown: (k: string) => GanttError): void => {
  const extra = Object.keys(r).find((k) => !keys.includes(k));
  if (extra !== undefined) throw unknown(extra);
};

const listOf = (where: string, field: string, v: unknown): readonly unknown[] => {
  if (!Array.isArray(v)) throw fail(where, `${field} is not a list: ${show(v)}`);
  return v;
};

const textOf = (where: string, field: string, v: unknown): string => {
  if (typeof v !== "string") throw fail(where, `${field} is not text: ${show(v)}`);
  return v;
};

const wholeNumber = (where: string, field: string, v: unknown, min: number, max = Infinity): number => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) {
    throw fail(where, `${field} is not a whole number ${max === Infinity ? `of at least ${min}` : `from ${min} to ${max}`}: ${show(v)}`);
  }
  return v;
};

const decodedName = (where: string, field: string, s: string): string => {
  try {
    return nameCodec.dec(s);
  } catch (e) {
    throw fail(where, `${field} cannot be a WebBoard name (${e instanceof Error ? e.message : String(e)})`);
  }
};

const edgeTrimmed = (s: string): string => (/[\n\r]/.test(s) ? s : s.trim());

const checkedName = (where: string, field: string, v: unknown): string => decodedName(where, field, textOf(where, field, v));

const formatter = (tz: string): Intl.DateTimeFormat => {
  try {
    return new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
  } catch (e) {
    if (e instanceof RangeError) throw fail("advanced.timezone", `is not an IANA time zone: ${show(tz)}`);
    throw e;
  }
};

const partOf = (parts: readonly Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes, where: string): string => {
  const p = parts.find((x) => x.type === type);
  if (p === undefined) throw new GanttError(`${where} has no ${type}`);
  return p.value;
};

export function localDate(instant: unknown, tz: string, where: string): IsoDate {
  if (typeof instant !== "string" || !INSTANT.test(instant)) throw new GanttError(`${where} is not a UTC instant like 2026-09-01T06:00:00.000Z: ${show(instant)}`);
  const at = new Date(instant);
  if (Number.isNaN(at.getTime()) || at.toISOString().slice(0, 19) !== instant.slice(0, 19)) throw new GanttError(`${where} is not a real date and time: ${show(instant)}`);
  const parts = formatter(tz).formatToParts(at);
  const zoned = `${where} in ${tz}`;
  return `${partOf(parts, "year", zoned)}-${partOf(parts, "month", zoned)}-${partOf(parts, "day", zoned)}`;
}

const offsetAt = (tz: string, at: number): number => {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "numeric",
    day: "numeric",
    hour: "numeric",
    minute: "numeric",
    second: "numeric",
  }).formatToParts(new Date(at));
  const n = (type: Intl.DateTimeFormatPartTypes): number => Number(partOf(parts, type, `The time in ${tz}`));
  return (at - Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second"))) / 60000;
};

export function standardOffset(tz: string, year: number): number {
  return Math.max(...Array.from({ length: 12 }, (_, month) => offsetAt(tz, Date.UTC(year, month, 1, 12))));
}

const decodeEntity = (where: string, whole: string, body: string): string => {
  if (body.startsWith("#")) {
    const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0) throw fail(where, `holds an entity that is no character: ${whole}`);
    return String.fromCodePoint(code);
  }
  const named = ENTITIES[body];
  if (named === undefined) throw fail(where, `holds an entity it cannot decode: ${whole}`);
  return named;
};

const decodeText = (text: string, where: string): string => text.replace(ENTITY, (whole, body: string) => decodeEntity(where, whole, body));

const indexOf = (m: RegExpMatchArray): number => {
  if (m.index === undefined) throw new Error(`The match ${m[0]} has no index`);
  return m.index;
};

const endLine = (out: string): string => (out === "" || out.endsWith("\n") ? out : `${out}\n`);

const readTag = (out: string, m: RegExpMatchArray, html: string, where: string): string => {
  const at = indexOf(m);
  if (m[0] === "<!--") throw fail(where, `holds a comment (<!--); the converter keeps no hidden text`);
  if (m[2] === undefined) throw fail(where, `holds a < that starts no allow-listed tag: ${show(html.slice(at, at + 20))}`);
  const tag = m[2].toLowerCase();
  if (!TAGS.includes(tag)) throw fail(where, `holds the tag ${m[0]}, which the converter does not read (it reads ${TAGS.join(", ")})`);
  const odd = [...m[3].matchAll(ATTRIBUTE)].map((a) => a[1]).find((a) => !ATTRIBUTES.includes(a.toLowerCase()));
  if (odd !== undefined) throw fail(where, `holds the attribute ${odd} in ${m[0]}; only ${ATTRIBUTES.join(" and ")} are allowed`);
  if (tag === "br") return `${out}\n`;
  if (!BLOCKS.includes(tag)) return out;
  if (m[1] === "/") return endLine(out);
  return tag === "li" ? `${endLine(out)}• ` : endLine(out);
};

export function htmlToText(html: string, where: string): string {
  const tokens = [...html.matchAll(TOKEN)];
  const ends = [0, ...tokens.map((m) => indexOf(m) + m[0].length)];
  const out = tokens.reduce((acc, m, i) => readTag(acc + decodeText(html.slice(ends[i], indexOf(m)), where), m, html, where), "");
  return (out + decodeText(html.slice(ends[tokens.length]), where)).replace(/\n{3,}/g, "\n\n").trim();
}

export function infoToText(info: string, where: string): string {
  const text = info.trim();
  return text.startsWith("<") ? htmlToText(text, where) : text;
}

const baseName = (fileName: string): string => {
  const file = fileName.slice(fileName.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
};

export function defaultPlanName(fileName: string): string {
  return baseName(fileName).replace(STAMP, "");
}

const stampOf = (fileName: string): IsoDate | null => {
  const m = STAMP.exec(baseName(fileName));
  if (m === null) return null;
  const d = `${m[1]}-${m[2]}-${m[3]}`;
  try {
    toDay(d);
  } catch (e) {
    if (e instanceof RangeError) throw fail("file name", `its date stamp ${m[1]}${m[2]}${m[3]} is not a calendar date`);
    throw e;
  }
  if (!inPlanWindow(d)) throw fail("file name", `its date stamp ${m[1]}${m[2]}${m[3]} is not a date from ${FIRST_PLAN_DATE} to ${LAST_PLAN_DATE}`);
  return d;
};

const parsePreds = (where: string, v: unknown): Pred[] => {
  if (v === undefined || v === null) return [];
  const text = textOf(where, "Predecessor", v).trim();
  if (text === "") return [];
  return text.split(",").map((raw) => {
    const entry = raw.trim();
    const m = ENTRY.exec(entry);
    if (m === null) throw fail(where, `Predecessor entry ${show(entry)} is not <TaskID><type>[+|-<n> days]`);
    const [, id, type, sign, amount, unit] = m;
    if (!isLinkType(type)) throw fail(where, `Predecessor entry ${show(entry)} has link type ${show(type)}, not one of ${LINK_TYPES.join(", ")}`);
    if (sign === undefined) return { id: Number(id), type, lag: 0 };
    if (!LAG_UNITS.includes(unit)) throw fail(where, `Predecessor entry ${show(entry)} has lag unit ${show(unit)}, not day or days`);
    if (!/^\d+$/.test(amount)) throw fail(where, `Predecessor entry ${show(entry)} has lag ${show(amount)}, not a whole number of days`);
    const n = Number(amount);
    if (n > MAX_LAG) throw fail(where, `Predecessor entry ${show(entry)} has a lag beyond ${MAX_LAG} working days either way`);
    return { id: Number(id), type, lag: sign === "-" ? -n : n };
  });
};

const parseResources = (where: string, v: unknown): Resource[] =>
  listOf(where, "resources", v).map((x, i) => {
    const field = `resources[${i}]`;
    const r = recordOf(`${where} ${field}`, x);
    onlyKeys(r, RESOURCE_KEYS, (k) => fail(where, `unknown field ${field}.${k}`));
    const raw = textOf(where, `${field}.resourceName`, r.resourceName);
    if (raw.trim() === "") throw fail(where, `${field}.resourceName is blank`);
    const name = edgeTrimmed(raw);
    return { name, raw, id: resourceIdOf(where, field, r), unit: "unit" in r, trimmed: name !== raw };
  });

const resourceIdOf = (where: string, field: string, r: Raw): string | null => {
  if (!("resourceId" in r)) return null;
  const v = r.resourceId;
  if (typeof v !== "string" && typeof v !== "number") throw fail(where, `${field}.resourceId is not text or a number: ${show(v)}`);
  return show(v);
};

const groupedBy = (pairs: readonly (readonly [string, string])[]): ReadonlyMap<string, readonly string[]> =>
  new Map([...new Set(pairs.map(([k]) => k))].map((k): [string, string[]] => [k, [...new Set(pairs.filter(([x]) => x === k).map(([, v]) => v))]]));

const TRIM_NOTE = "once spaces at the start or end are removed";

const spellingsOf = (named: readonly Resource[]): string => [...new Set(named.map((r) => show(r.raw)))].join(", ");

const spelledAs = (named: readonly Resource[]): string => (named.some((r) => r.trimmed) ? ` ${TRIM_NOTE} (${spellingsOf(named)})` : "");

const checkIdentities = (resources: readonly Resource[]): void => {
  const pairs = resources.flatMap((r): [string, string][] => (r.id === null ? [] : [[r.id, r.name]]));
  const renamed = [...groupedBy(pairs)].find(([, names]) => names.length > 1);
  if (renamed !== undefined) throw new GanttError(`The .gantt file gives resourceId ${renamed[0]} the names ${renamed[1].map(show).join(" and ")}`);
  const split = [...groupedBy(pairs.map(([id, n]) => [n, id]))].find(([, ids]) => ids.length > 1);
  if (split === undefined) return;
  const named = resources.filter((r) => r.id !== null && r.name === split[0]);
  const listed = named.some((r) => r.trimmed)
    ? `${TRIM_NOTE} (${split[1].map((id) => `${id} ${spellingsOf(named.filter((r) => r.id === id))}`).join(", ")})`
    : `(${split[1].join(", ")})`;
  throw new GanttError(`The .gantt file has two resources named ${show(split[0])} ${listed}`);
};

const noteOf = (where: string, info: unknown): string => (info === undefined || info === null ? "" : infoToText(textOf(where, "info", info), `${where} info`));

const checkPersonName = (where: string, field: string, name: string): void => {
  const why = personNameProblem(name);
  if (why !== null) throw fail(where, `${field} cannot be a WebBoard person name (${why})`);
};

const checkAssignable = (where: string, resources: readonly Resource[]): void => {
  resources.forEach((r, i) => checkPersonName(where, `resources[${i}].resourceName`, r.name));
  const twice = resources.find((r, i) => resources.findIndex((q) => q.name === r.name) !== i);
  if (twice !== undefined) throw fail(where, `resources names ${show(twice.name)} twice${spelledAs(resources.filter((r) => r.name === twice.name))}`);
  if (resources.length > MAX_ASSIGNEES) throw fail(where, `has ${resources.length} resources; WebBoard assigns at most ${MAX_ASSIGNEES} people to an item`);
};

const parseLeaf = (where: string, t: Raw, tz: string): Leaf => {
  if (t.DurationUnit !== "day") throw fail(where, `DurationUnit is ${show(t.DurationUnit)}, not "day"`);
  const dur = wholeNumber(where, "Duration", t.Duration, 0, MAX_TASK_DUR);
  const start = localDate(t.StartDate, tz, `${where}: StartDate`);
  if (!inPlanWindow(start)) throw fail(where, `StartDate ${start} is not a date from ${FIRST_PLAN_DATE} to ${LAST_PLAN_DATE}`);
  return {
    kind: dur === 0 ? "milestone" : "task",
    start,
    end: localDate(t.EndDate, tz, `${where}: EndDate`),
    dur,
    progress: wholeNumber(where, "Progress", t.Progress, 0, 100),
    preds: parsePreds(where, t.Predecessor),
  };
};

const flatten = (data: readonly unknown[], parent: number | null, tz: string, seen: Set<number>): Source[] =>
  data.flatMap((x, i) => {
    const t = recordOf(parent === null ? `data[${i}]` : `the subtasks[${i}] of Task ${parent}`, x);
    const id = wholeNumber(`data entry ${show(t.TaskID)}`, "TaskID", t.TaskID, 0);
    if (seen.has(id)) throw new GanttError(`TaskID ${id} appears twice`);
    seen.add(id);
    const where = `Task ${id}`;
    onlyKeys(t, TASK_KEYS, (k) => fail(where, `unknown field ${k}`));
    const subtasks = t.subtasks === undefined ? [] : listOf(where, "subtasks", t.subtasks);
    const resources = parseResources(where, t.resources);
    const rawName = textOf(where, "TaskName", t.TaskName);
    const name = decodedName(where, "TaskName", edgeTrimmed(rawName));
    if (subtasks.length === 0) checkAssignable(where, resources);
    const node: Source = {
      id,
      name,
      trimmed: name !== rawName,
      note: noteOf(where, t.info),
      resources,
      coloured: t.color !== undefined && t.color !== null,
      parent,
      leaf: subtasks.length === 0 ? parseLeaf(where, t, tz) : null,
    };
    if (node.leaf === null && parsePreds(where, t.Predecessor).length > 0) throw fail(where, "is a group (it has subtasks), and WebBoard cannot link a group, but it has a Predecessor");
    return [node, ...flatten(subtasks, id, tz, seen)];
  });

const parseWorkWeek = (v: unknown): Weekday[] => {
  const where = "advanced.workWeek";
  if (!Array.isArray(v) || v.length === 0) throw fail(where, `is not a non-empty list of day names: ${show(v)}`);
  const days = v.map((d) => {
    const day = typeof d === "string" ? DAYS[d] : undefined;
    if (day === undefined) throw fail(where, `names a day it cannot read: ${show(d)}`);
    return day;
  });
  const twice = v.find((d, i) => v.indexOf(d) !== i);
  if (twice !== undefined) throw fail(where, `names ${show(twice)} twice`);
  return [...days].sort((a, b) => a - b);
};

const checkOffset = (adv: Raw, tz: string, year: number): void => {
  if (!("timezoneOffset" in adv)) return;
  const want = standardOffset(tz, year);
  if (adv.timezoneOffset !== want) throw new GanttError(`advanced.timezoneOffset is ${show(adv.timezoneOffset)}, but ${tz}'s standard-time offset is ${want}`);
};

interface Parsed {
  tz: string;
  workdays: Weekday[];
  sources: Source[];
  topResources: readonly Resource[];
  workTime: boolean;
  display: string[];
  dependencyConflict: string | null;
}

const parseSource = (text: string, year: number): Parsed => {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (e) {
    throw new GanttError(`The .gantt file is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const top = recordOf("The .gantt file", raw);
  onlyKeys(top, TOP_KEYS, (k) => new GanttError(`The .gantt file has an unknown top-level field ${k}`));
  ["projectStartDate", "projectEndDate"].forEach((k) => {
    if (top[k] !== undefined && top[k] !== null) throw fail(k, `is set (${show(top[k])}); WebBoard has no project date bounds to put it in`);
  });
  const adv = recordOf("advanced", top.advanced);
  onlyKeys(adv, ADVANCED_KEYS, (k) => new GanttError(`The .gantt file has an unknown field advanced.${k}`));
  if (listOf("advanced", "holidays", adv.holidays).length > 0) throw fail("advanced.holidays", `is not empty (${show(adv.holidays)}); the converter maps no holidays`);
  const tz = textOf("advanced", "timezone", adv.timezone);
  formatter(tz);
  checkOffset(adv, tz, year);
  const workdays = parseWorkWeek(adv.workWeek);
  const dependencyConflict = "dependencyConflict" in adv ? textOf("advanced", "dependencyConflict", adv.dependencyConflict) : null;
  const data = listOf("The .gantt file", "data", top.data);
  if (data.length === 0) throw new GanttError("The .gantt file has no tasks in data");
  const sources = flatten(data, null, tz, new Set());
  const topResources = parseResources("The .gantt file", top.resources);
  checkIdentities([...sources.flatMap((s) => s.resources), ...topResources]);
  return {
    tz,
    workdays,
    sources,
    topResources,
    workTime: adv.workTime !== undefined,
    display: DISPLAY_KEYS.filter((k) => k in adv),
    dependencyConflict,
  };
};

const statusOf = (progress: number): Status => (progress === 100 ? "done" : progress === 0 ? "todo" : "doing");

export function countsOf(plan: PlanState, notes: ReadonlyMap<ItemId, string>): GanttCounts {
  const kinds = [...plan.items.values()].map((i) => i.kind);
  return {
    groups: kinds.filter((k) => k === "group").length,
    tasks: kinds.filter((k) => k === "task").length,
    milestones: kinds.filter((k) => k === "milestone").length,
    links: plan.links.size,
    notes: [...notes.values()].filter((t) => t !== "").length,
    people: [...plan.people.persons.values()].filter((p) => p !== null).length,
    assignments: [...plan.people.assignees.values()].reduce((n, a) => n + (a === null ? 0 : a.length), 0),
  };
}

export const countsText = (c: GanttCounts): string =>
  [
    plural(c.groups, "group"),
    plural(c.tasks, "task"),
    plural(c.milestones, "milestone"),
    plural(c.links, "link"),
    plural(c.notes, "note"),
    ...(c.people > 0 ? [plural(c.people, "person", "people"), plural(c.assignments, "assignment")] : []),
  ].join(", ");

export const trimmedText = (t: GanttTrimmed): string | null => {
  const parts = [...(t.items === 0 ? [] : [plural(t.items, "item name")]), ...(t.people === 0 ? [] : [plural(t.people, "person name")])];
  return parts.length === 0 ? null : parts.join(" and ");
};

const trimmedOf = (sources: readonly Source[]): GanttTrimmed => ({
  items: sources.filter((s) => s.trimmed).length,
  people: new Set(sources.filter((s) => s.leaf !== null).flatMap((s) => s.resources.filter((r) => r.trimmed).map((r) => r.name))).size,
});

const peopleFrom = (sources: readonly Source[], idOf: (task: number) => ItemId): People => {
  const leaves = sources.filter((s) => s.leaf !== null);
  const names = [...new Set(leaves.flatMap((s) => s.resources.map((r) => r.name)))];
  const clash = names.find((n, i) => names.findIndex((m) => personNameKey(m) === personNameKey(n)) !== i);
  if (clash !== undefined) {
    const first = names.find((m) => personNameKey(m) === personNameKey(clash));
    const named = leaves.flatMap((s) => s.resources).filter((r) => r.name === first || r.name === clash);
    throw new GanttError(`The .gantt file names resources ${show(first)} and ${show(clash)}${spelledAs(named)}, which WebBoard would show as one person`);
  }
  const orders = generateNKeysBetween(null, null, names.length);
  const ids = new Map(names.map((n): [string, PersonId] => [n, newId()]));
  const personOf = (n: string): PersonId => lookup(ids, n, "person id");
  return {
    persons: new Map(
      names.map((n, i): [PersonId, PersonValue] => [personOf(n), { n, i: initialsOf(n), c: STEP_COLOURS[i % STEP_COLOURS.length], o: orders[i] }]),
    ),
    assignees: new Map(
      leaves.flatMap((s): [ItemId, readonly PersonId[]][] => (s.resources.length === 0 ? [] : [[idOf(s.id), s.resources.map((r) => personOf(r.name)).sort()]])),
    ),
  };
};

const droppedOf = (p: Parsed): string[] => {
  const groups = p.sources.filter((s) => s.leaf === null).length;
  const staffed = p.sources.filter((s) => s.leaf === null && s.resources.length > 0);
  const coloured = p.sources.filter((s) => s.coloured).length;
  const resources = p.sources.flatMap((s) => s.resources);
  const ids = resources.filter((r) => r.id !== null).length;
  const units = resources.filter((r) => r.unit).length;
  const people = new Set(p.sources.filter((s) => s.leaf !== null).flatMap((s) => s.resources.map((r) => r.name)));
  const idle = [...new Set(p.topResources.map((r) => r.name))].filter((n) => !people.has(n));
  const staffing = staffed.map((s) => `${show(s.name)} has ${s.resources.map((r) => show(r.name)).join(", ")}`).join("; ");
  const top = `${plural(p.topResources.length, "entry", "entries")}${idle.length === 0 ? "" : `; on no task or milestone: ${idle.map(show).join(", ")}`}`;
  return [
    `TaskID on ${plural(p.sources.length, "item")}`,
    ...(coloured === 0 ? [] : [`color on ${plural(coloured, "item")}`]),
    ...(groups === 0 ? [] : [`group dates, duration and progress on ${plural(groups, "group")} (WebBoard derives group spans)`]),
    ...(staffed.length === 0 ? [] : [`resources on ${plural(staffed.length, "group")} (WebBoard assigns people to tasks and milestones only): ${staffing}`]),
    ...(ids === 0 ? [] : [`resources[].resourceId on ${plural(ids, "resource")}`]),
    ...(units === 0 ? [] : [`resources[].unit on ${plural(units, "resource")}`]),
    ...(p.topResources.length === 0 ? [] : [`the top-level resources list (${top})`]),
    ...(p.workTime ? ["advanced.workTime"] : []),
    ...(p.display.length === 0 ? [] : [`advanced display settings: ${p.display.join(", ")}`]),
    ...(p.dependencyConflict === null
      ? []
      : [`dependencyConflict ${show(p.dependencyConflict)} (a scheduling option of the source tool; WebBoard keeps its own link rules)`]),
  ];
};

const lagText = (l: { type: LinkType; lag: number }): string => `${l.type}${l.lag === 0 ? "" : l.lag > 0 ? `+${l.lag}` : l.lag}`;

const labeller = (sources: readonly Source[], ids: ReadonlyMap<number, ItemId>): ((item: ItemId) => string) => {
  const taskOf = new Map(sources.map((s): [ItemId, Source] => [lookup(ids, s.id, "item id"), s]));
  return (item) => {
    const s = lookup(taskOf, item, "source task");
    return `Task ${s.id} ${s.name}`;
  };
};

const describeConflict = (c: Conflict, label: (id: ItemId) => string, plan: PlanState): string => {
  if (c.kind === "dayoff") return `${label(c.item)} starts on a day off and shows from ${toIso(c.shownFrom)}`;
  const { from, to } = linkEnds(`l:${c.link}`);
  const l = plan.links.get(c.link);
  const kind = l === undefined ? "" : ` (${lagText(l)})`;
  return c.kind === "loop"
    ? `the link ${label(from)} → ${label(to)}${kind} is part of a loop`
    : `the link ${label(from)} → ${label(to)}${kind} needs ${label(to)} to start on ${toIso(c.need)} or later`;
};

const logOf = (action: Action, what: string, refusal: (message: string) => Error): LogState => {
  const log = new LogState(planRules);
  const delta = log.add([action]);
  if (delta.refused.length > 0) throw refusal(`${what}: ${delta.refused.map((r) => r.message).join("; ")}`);
  return log;
};

const checkFidelity = (log: LogState, plan: PlanState, check: GanttCheck): void => {
  const { sources, ids, today } = check;
  const cs = choices(log, plan, new Map());
  const held = heldItems(cs, plan);
  const derived = derive(plan, held, today);
  const label = labeller(sources, ids);
  const leaves = sources.flatMap((s) => (s.leaf === null ? [] : [{ item: lookup(ids, s.id, "item id"), leaf: s.leaf }]));
  const dates = leaves.flatMap(({ item, leaf }) => {
    const start = derived.start.get(item);
    const end = derived.end.get(item);
    if (start === undefined || end === undefined) return [`- ${label(item)}: source ${leaf.start} → ${leaf.end}, WebBoard leaves it unscheduled`];
    return toIso(start) === leaf.start && toIso(end) === leaf.end ? [] : [`- ${label(item)}: source ${leaf.start} → ${leaf.end}, WebBoard ${toIso(start)} → ${toIso(end)}`];
  });
  const statuses = leaves.flatMap(({ item, leaf }) => {
    const mapped = statusOf(leaf.progress);
    const shown = derived.status.get(item);
    return shown === mapped ? [] : [`- ${label(item)}: the .gantt file gives ${mapped}, WebBoard derives ${shown ?? "no status"}`];
  });
  const states = [
    ...[...held].map((item) => `- ${label(item)} is held by an open choice`),
    ...(cs.length === 0 ? [] : [`- WebBoard opens ${plural(cs.length, "choice")}: ${cs.map((c) => c.kind).join(", ")}`]),
    ...derived.conflicts.map((c) => `- ${describeConflict(c, label, plan)}`),
  ];
  const parts = [
    ...(dates.length === 0 ? [] : [`WebBoard would show different dates than the .gantt file:\n${dates.join("\n")}`]),
    ...(statuses.length === 0 ? [] : [`WebBoard would show a different status than the .gantt file:\n${statuses.join("\n")}`]),
    ...(states.length === 0 ? [] : [`WebBoard would show the plan in conflict or held:\n${states.join("\n")}`]),
  ];
  if (parts.length > 0) throw new GanttError(parts.join("\n"));
};

const encode = (plan: PlanState, action: Action, newNotes: readonly ItemId[], notes: ReadonlyMap<ItemId, string>, now: number): Uint8Array => {
  const doc = new Y.Doc();
  const planDoc = new PlanDoc(doc);
  doc.transact(() => {
    planDoc.append(action, newNotes);
    notes.forEach((text, item) => planDoc.note(item).insert(0, text));
  });
  const update = Y.encodeStateAsUpdate(doc);
  return encodeWbx({ planId: plan.id, name: plan.name, exportedAt: new Date(now).toISOString(), updateLength: update.length }, update);
};

export function convertGantt(a: { text: string; fileName: string; name?: string; dev: DeviceId; ses: SessionId; now: number }): GanttPlan {
  const parsed = parseSource(a.text, new Date(a.now).getUTCFullYear());
  const { sources } = parsed;
  const planName = checkedName("The plan name", "plan name", a.name ?? defaultPlanName(a.fileName));
  const ids = new Map(sources.map((s): [number, ItemId] => [s.id, newId()]));
  const byTask = new Map(sources.map((s): [number, Source] => [s.id, s]));
  const idOf = (task: number): ItemId => lookup(ids, task, "item id");
  const parents = [...new Set(sources.map((s) => s.parent))];
  const orders = new Map(
    parents.flatMap((p) => {
      const kids = sources.filter((s) => s.parent === p);
      const keys = generateNKeysBetween(null, null, kids.length);
      return kids.map((k, i): [number, string] => [k.id, keys[i]]);
    }),
  );
  const links = new Map(
    sources.flatMap((s) => {
      const leaf = s.leaf;
      if (leaf === null) return [];
      const where = `Task ${s.id}`;
      return leaf.preds.map((p, i): [LinkKey, Link] => {
        const pred = byTask.get(p.id);
        if (pred === undefined) throw fail(where, `Predecessor names unknown TaskID ${p.id}`);
        if (pred.id === s.id) throw fail(where, "Predecessor names the task itself");
        if (pred.leaf === null) throw fail(where, `Predecessor names TaskID ${p.id}, a group (it has subtasks), and WebBoard cannot link a group`);
        if (leaf.preds.findIndex((q) => q.id === p.id) !== i) throw fail(where, `Predecessor names TaskID ${p.id} twice`);
        const from = idOf(p.id);
        const to = idOf(s.id);
        return [linkKey(from, to), { from, to, type: p.type, lag: p.lag }];
      });
    }),
  );
  const items = new Map(
    sources.map((s): [ItemId, Item] => {
      const id = idOf(s.id);
      const place = { parent: s.parent === null ? null : idOf(s.parent), order: lookup(orders, s.id, "order key") };
      if (s.leaf === null) return [id, { id, kind: "group", name: s.name, trashed: false, schedule: null, place, refs: {} }];
      const status = statusOf(s.leaf.progress);
      return [
        id,
        {
          id,
          kind: s.leaf.kind,
          name: s.name,
          trashed: false,
          schedule: { start: s.leaf.start, dur: s.leaf.dur, status, progress: s.leaf.progress, horizon: "later" },
          place,
          refs: {},
        },
      ];
    }),
  );
  const leaves = sources.flatMap((s) => (s.leaf === null ? [] : [{ s, leaf: s.leaf }]));
  const earliestStart = leaves.map((x) => x.leaf.start).sort()[0];
  if (earliestStart === undefined) throw new GanttError("The .gantt file has no task or milestone");
  const at = stampOf(a.fileName) ?? earliestStart;
  const baseline: Baseline = {
    id: newId(),
    name: BASELINE_NAME,
    at,
    dates: Object.fromEntries(leaves.map(({ s, leaf }) => [idOf(s.id), { start: leaf.start, dur: leaf.dur }])),
  };
  const calendar: Calendar = { region: null, workdays: parsed.workdays, closures: new Map(), tuning: new Map(), holidays: new Map() };
  const plan: PlanState = { id: newPlanId(), name: planName, items, links, calendar, baselines: new Map([[baseline.id, baseline]]), workflow: EMPTY_WORKFLOW, people: peopleFrom(sources, idOf), defaults: null };
  const action: Action = { id: newId(), dev: a.dev, ses: a.ses, at: a.now, par: [], lbl: `Converted from ${a.fileName}`, w: stateWrites(plan, "own", () => false) };
  const check: GanttCheck = { sources, ids, today: at };
  const log = logOf(action, "WebBoard refuses the plan", (m) => new GanttError(m));
  checkFidelity(log, projectPlan(plan.id, log), check);
  const notes = new Map(sources.flatMap((s): [ItemId, string][] => (s.note === "" ? [] : [[idOf(s.id), s.note]])));
  const newNotes = [...items.keys()];
  return {
    plan,
    action,
    newNotes,
    notes,
    bytes: encode(plan, action, newNotes, notes, a.now),
    counts: countsOf(plan, notes),
    dropped: droppedOf(parsed),
    trimmed: trimmedOf(sources),
    check,
  };
}

const canonical = (v: unknown): unknown => {
  if (v instanceof Map) return [...v].map(([k, x]): [string, unknown] => [String(k), canonical(x)]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  if (Array.isArray(v)) return v.map(canonical);
  if (isRecord(v)) return Object.fromEntries(Object.keys(v).sort().map((k) => [k, canonical(v[k])]));
  return v;
};

const canonText = (v: unknown): string => JSON.stringify(canonical(v));

const differs = (what: string, got: unknown, want: unknown): string[] => (canonText(got) === canonText(want) ? [] : [`- ${what} reads back as ${canonText(got)}, not ${canonText(want)}`]);

export function readBack(bytes: Uint8Array, fileName: string, g: GanttPlan): GanttCounts {
  return checkImported(buildImport(bytes, fileName, newId(), newId(), Date.now()), g);
}

const textOfBytes = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (e) {
    throw new GanttError(`The .gantt file is not UTF-8 text: ${e instanceof Error ? e.message : String(e)}`);
  }
};

const ownReadBack = (read: () => ImportResult): ImportResult => {
  try {
    return read();
  } catch (e) {
    throw Object.assign(new Error(`The converter wrote a plan it cannot read back: ${e instanceof Error ? e.message : String(e)}`), { cause: e });
  }
};

export function importGantt(a: { bytes: Uint8Array; fileName: string; dev: DeviceId; ses: SessionId; now: number }): { result: ImportResult; report: GanttReport } {
  const g = convertGantt({ text: textOfBytes(a.bytes), fileName: a.fileName, dev: a.dev, ses: a.ses, now: a.now });
  const result = ownReadBack(() => buildImport(g.bytes, a.fileName, a.dev, a.ses, a.now));
  const counts = checkImported(result, g);
  return { result, report: { fileName: a.fileName, name: g.plan.name, counts, dropped: g.dropped, trimmed: g.trimmed } };
}

function checkImported(r: ImportResult, g: GanttPlan): GanttCounts {
  const log = logOf(r.action, "The written plan does not read back", (m) => new Error(m));
  const back = projectPlan(r.planId, log);
  const to = (id: string): string => lookup(r.idMap, id, "read-back id");
  const label = labeller(g.check.sources, g.check.ids);
  const items = [...g.plan.items.values()].flatMap((i) => {
    const b = back.items.get(to(i.id));
    if (b === undefined) return [`- ${label(i.id)} does not read back`];
    return [
      ...differs(`${label(i.id)}: kind`, b.kind, i.kind),
      ...differs(`${label(i.id)}: name`, b.name, i.name),
      ...differs(`${label(i.id)}: parent`, b.place.parent, i.place.parent === null ? null : to(i.place.parent)),
      ...differs(`${label(i.id)}: order`, b.place.order, i.place.order),
      ...differs(`${label(i.id)}: schedule`, b.schedule, i.schedule),
      ...differs(`${label(i.id)}: note`, r.notes.get(to(i.id)) ?? "", g.notes.get(i.id) ?? ""),
      ...differs(`${label(i.id)}: assignees`, back.people.assignees.get(to(i.id)) ?? null, g.plan.people.assignees.get(i.id) ?? null),
    ];
  });
  const links = [...g.plan.links.values()].flatMap((l) => {
    const b = back.links.get(linkKey(to(l.from), to(l.to)));
    const what = `link ${label(l.from)} → ${label(l.to)}`;
    if (b === undefined) return [`- ${what} does not read back`];
    return lagText(b) === lagText(l) ? [] : [`- ${what} reads back as ${lagText(b)}, not ${lagText(l)}`];
  });
  const baselines = [...g.plan.baselines.values()].flatMap((b) => {
    const want = { id: to(b.id), name: b.name, at: b.at, dates: Object.fromEntries(Object.entries(b.dates).map(([k, d]) => [to(k), d])) };
    return differs(`baseline ${b.name}`, back.baselines.get(to(b.id)) ?? null, want);
  });
  const mismatches = [
    ...differs("plan name", back.name, g.plan.name),
    ...differs("the number of items", back.items.size, g.plan.items.size),
    ...items,
    ...differs("the number of links", back.links.size, g.plan.links.size),
    ...links,
    ...differs("calendar", back.calendar, g.plan.calendar),
    ...differs("the number of baselines", back.baselines.size, g.plan.baselines.size),
    ...baselines,
    ...differs("people", back.people.persons, g.plan.people.persons),
  ];
  if (mismatches.length > 0) throw new Error(`The written plan does not read back as the converted plan:\n${mismatches.join("\n")}`);
  checkFidelity(log, back, { ...g.check, ids: new Map([...g.check.ids].map(([task, item]): [number, ItemId] => [task, to(item)])) });
  return countsOf(back, r.notes);
}

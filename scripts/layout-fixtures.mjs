import { createHash } from "node:crypto";
import * as Y from "yjs";

const LETTER = { own: "o", push: "p", recalendar: "r", undo: "u", revert: "v", resolution: "s" };

const DIGITS = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

const DAY_MS = 86_400_000;

export const PLAN_IDS = {
  mesa: "planMesa001",
  blank: "planBlank01",
  scale: "planScale01",
  long: "planLong001",
  longRtl: "planLongRtl",
  phone: "planPhone01",
  status: "planStatus1",
  example: "planExample",
  update: "planUpdate1",
  undated: "planUndated",
};

export const OUT_OF_RANGE = { code: "holidays.out_of_range", message: "OpenHolidays has CH holidays for 2020–2030, not 2031" };

export const HOLIDAYS_OFFLINE = { code: "holidays.offline", message: "No network connection." };

export const UNREADABLE_ID = "badIphone01";

export const UNREADABLE_LINE = `A change from iPhone could not be read: Action ${UNREADABLE_ID} has a malformed lbl. Update WebBoard on this device.`;

const ORDER_LIMIT = 62 + 62 * 62;

const ZH = { src: "openholidays", country: "CH", subdivision: "CH-ZH" };
const ZH_KEY = "oh:CH:CH-ZH";
const FETCHED_AT = "2026-11-01T07:00:00Z";

const holiday = (date, name, kind = "public", scope = null) => ({ date, name, kind, sourceId: `oh-${date}`, scope });

const HOLIDAYS = {
  2026: [
    holiday("2026-01-01", "New Year's Day"),
    holiday("2026-01-02", "Berchtold's Day"),
    holiday("2026-04-03", "Good Friday"),
    holiday("2026-04-06", "Easter Monday"),
    holiday("2026-04-20", "Sechseläuten", "half", "Municipality of Zürich"),
    holiday("2026-05-01", "Labour Day"),
    holiday("2026-05-14", "Ascension Day"),
    holiday("2026-05-25", "Whit Monday"),
    holiday("2026-08-01", "Swiss National Day"),
    holiday("2026-09-14", "Knabenschiessen", "optional", "Municipality of Zürich"),
    holiday("2026-12-25", "Christmas Day"),
    holiday("2026-12-26", "St. Stephen's Day"),
  ],
  2027: [
    holiday("2027-01-01", "New Year's Day"),
    holiday("2027-01-02", "Berchtold's Day"),
    holiday("2027-03-26", "Good Friday"),
    holiday("2027-03-29", "Easter Monday"),
    holiday("2027-04-19", "Sechseläuten", "half", "Municipality of Zürich"),
    holiday("2027-05-01", "Labour Day"),
    holiday("2027-05-06", "Ascension Day"),
    holiday("2027-05-17", "Whit Monday"),
    holiday("2027-08-01", "Swiss National Day"),
    holiday("2027-09-13", "Knabenschiessen", "optional", "Municipality of Zürich"),
    holiday("2027-12-25", "Christmas Day"),
    holiday("2027-12-26", "St. Stephen's Day"),
  ],
};

const holidayYear = (year) => ({ region: ZH_KEY, year, days: HOLIDAYS[year].map((d) => ({ ...d })), fetchedAt: FETCHED_AT });

const own = (u, v) => ({ u, v, c: "own" });

const q = (name) => `“${name}”`;

const idOf = (prefix, n) => `${prefix}${String(n).padStart(11 - prefix.length, "0")}`;

export function orderKey(n) {
  if (!Number.isInteger(n) || n < 0 || n >= ORDER_LIMIT) throw new Error(`layout fixtures: orderKey ${n} out of range`);
  if (n < 62) return `a${DIGITS[n]}`;
  const m = n - 62;
  return `b${DIGITS[Math.floor(m / 62)]}${DIGITS[m % 62]}`;
}

function letterOf(c) {
  if (!Object.hasOwn(LETTER, c)) throw new Error(`layout fixtures: unknown cause ${c}`);
  return LETTER[c];
}

export function encodeTuple(a) {
  const t = [a.dev, a.ses, a.at, [...a.par], a.lbl, a.w.flatMap((w) => [w.u, w.v, letterOf(w.c)])];
  return a.meta === undefined ? t : [...t, { ...a.meta }];
}

export function encodeLoad(l) {
  const entries = [l.snapshot ?? new Uint8Array(), ...(l.records ?? [])];
  const out = new Uint8Array(13 + entries.reduce((n, e) => n + 4 + e.length, 0));
  const view = new DataView(out.buffer);
  view.setUint8(0, l.torn === true ? 1 : 0);
  view.setBigUint64(1, BigInt(l.lastSeq), true);
  view.setUint32(9, entries.length, true);
  entries.reduce((at, e) => {
    view.setUint32(at, e.length, true);
    out.set(e, at + 4);
    return at + 4 + e.length;
  }, 13);
  return out;
}

const frame = (ydoc) => encodeLoad({ snapshot: Y.encodeStateAsUpdate(ydoc), lastSeq: 1 });

function docOf(entries, notes) {
  const ydoc = new Y.Doc();
  const actions = ydoc.getMap("actions");
  const texts = ydoc.getMap("notes");
  ydoc.transact(() => {
    entries.forEach(([id, raw]) => actions.set(id, raw));
    notes.forEach(([item, text]) => {
      const t = new Y.Text();
      texts.set(item, t);
      if (text !== "") t.insert(0, text);
    });
  });
  return ydoc;
}

class Log {
  constructor(prefix, start) {
    this.prefix = prefix;
    this.at = start;
    this.n = 0;
    this.entries = [];
    this.notes = [];
  }

  act({ dev = "mac", ses = "sesMacSetup", par, lbl, w, notes = [] }) {
    const id = idOf(this.prefix, this.n);
    this.n += 1;
    this.at += 7 * 60_000;
    const parents = par ?? (this.entries.length === 0 ? [] : [this.entries[this.entries.length - 1][0]]);
    this.entries.push([id, encodeTuple({ dev, ses, at: this.at, par: parents, lbl, w })]);
    this.notes.push(...notes);
    return id;
  }

  raw(id, value) {
    this.entries.push([id, value]);
  }

  head() {
    return this.entries[this.entries.length - 1][0];
  }

  doc() {
    return docOf(this.entries, this.notes);
  }

}

function rootWrites(name, region) {
  return [
    own("pn", name),
    own("cr", region === null ? null : { ...region }),
    own("cw", [1, 2, 3, 4, 5]),
    ...(region === null ? [] : [own("ch:2026", holidayYear(2026)), own("ch:2027", holidayYear(2027))]),
  ];
}

function itemWrites(item, order) {
  const kind = item.kind ?? "task";
  const base = [own(`e:${item.id}`, { k: kind, t: false }), own(`n:${item.id}`, item.name), own(`p:${item.id}`, [item.parent ?? null, order])];
  if (kind === "group") return base;
  const dur = kind === "milestone" ? 0 : (item.dur ?? 3);
  return [...base, own(`s:${item.id}`, [item.start ?? null, dur, item.status ?? "todo", item.progress ?? 0, item.horizon ?? "later"])];
}

const linkWrite = (from, to, type = "FS", lag = 0) => own(`l:${from}>${to}`, [type, lag]);

function orders(items) {
  const count = new Map();
  return new Map(
    items.map((item) => {
      const parent = item.parent ?? null;
      const n = count.get(parent) ?? 0;
      count.set(parent, n + 1);
      return [item.id, orderKey(n)];
    }),
  );
}

const T = (id, name, o = {}) => ({ id, name, ...o });
const fs = (from) => ({ from, type: "FS", lag: 0 });

const MESA = [
  T("g1", "Site works · dome and pier", { kind: "group" }),
  T("t1", "Pour the pier and the dome footings", { parent: "g1", start: "2026-11-02", dur: 5, status: "done", progress: 100 }),
  T("t2", "Dome shell delivery, crane and bolts", { parent: "g1", start: "2026-11-03", dur: 4, status: "doing", progress: 80 }),
  T("t6", "Telescope mount model chosen", { parent: "g1", start: "2026-11-02", dur: 4, status: "done", progress: 100 }),
  T("m1", "Dome set", { kind: "milestone", parent: "g1", start: "2026-11-06", deps: [fs("t1"), fs("t2"), fs("t6")] }),
  T("g2", "Commission", { kind: "group" }),
  T("t3", "Tracking: review results", { parent: "g2", start: "2026-11-09", dur: 4, deps: [fs("t2")] }),
  T("t4", "Camera and filter kit", { parent: "g2", start: "2026-11-04", dur: 6, status: "doing", progress: 50 }),
  T("t5", "Image quality check: mirror and camera", { parent: "g2", start: "2026-11-11", dur: 5 }),
  T("t7", "First light: dry runs", {
    parent: "g2",
    start: "2026-11-18",
    dur: 3,
    deps: [fs("t3"), fs("t4"), fs("t5")],
    note: "Plan-only task: the guides run it on the night, and it needs no checklist.",
  }),
  T("m2", "Optics ready", { kind: "milestone", parent: "g2", start: "2026-11-23", deps: [fs("t7")] }),
  T("g3", "Visitor services", { kind: "group" }),
  T("t10", "Website: pick a CMS host", { parent: "g3", start: "2026-11-09", dur: 5, status: "doing", progress: 30 }),
  T("t11", "Website: build the programme pages", { parent: "g3", start: "2026-11-16", dur: 10, deps: [fs("t10")] }),
  T("t8", "Signage: trail maps and safety notes", { parent: "g3", start: "2026-11-16", dur: 8 }),
  T("m3", "Signs placed", { kind: "milestone", parent: "g3", start: "2026-11-30", deps: [fs("t8")] }),
  T("t9", "Volunteers: recruit and train crews", {
    parent: "g3",
    start: "2026-11-23",
    dur: 20,
    status: "doing",
    progress: 55,
    note: "Covers each guided evening of the first season, so its progress follows the bookings made so far.",
  }),
  T("t12", "School visits: draft the class offer", { parent: "g3", start: "2026-11-30", dur: 5 }),
  T("g4", "Debut", { kind: "group" }),
  T("t13", "Permits and insurance papers", {
    parent: "g4",
    start: "2027-01-05",
    dur: 6,
    deps: [fs("t9"), fs("t11"), fs("t12")],
    note: "Plan-only task. Filed by the club treasurer alone.",
  }),
  T("m4", "Opening night", { kind: "milestone", parent: "g4", start: "2027-01-15", deps: [fs("m2"), fs("m3"), fs("t13")] }),
  T("u1", "Kids star parties", { horizon: "next" }),
  T("u2", "Solar telescope add-on", { horizon: "later" }),
  T("u3", "Live-stream the eclipse", { horizon: "later" }),
  T("u4", "Membership and season pass", { horizon: "later" }),
  T("u5", "Gift shop counter", { horizon: "later" }),
];

const LINKED_ON_ADD = new Set(["m2", "m3", "t11"]);

const START = Date.UTC(2026, 10, 2, 7, 0);

const nameOf = (items, id) => {
  const found = items.find((i) => i.id === id);
  if (found === undefined) throw new Error(`layout fixtures: no item ${id}`);
  return found.name;
};

function addItems(log, items, linkedOnAdd) {
  const order = orders(items);
  items.forEach((item) => {
    const links = linkedOnAdd.has(item.id) ? (item.deps ?? []).map((d) => linkWrite(d.from, item.id, d.type, d.lag)) : [];
    log.act({
      lbl: `Added ${item.kind ?? "task"} ${q(item.name)}`,
      w: [...itemWrites(item, order.get(item.id)), ...links],
      notes: [[item.id, item.note ?? ""]],
    });
  });
  items
    .filter((item) => !linkedOnAdd.has(item.id))
    .flatMap((item) => (item.deps ?? []).map((d) => ({ ...d, to: item.id })))
    .forEach((d) =>
      log.act({ lbl: `Linked ${q(nameOf(items, d.from))} → ${q(nameOf(items, d.to))} (${d.type})`, w: [linkWrite(d.from, d.to, d.type, d.lag)] }),
    );
}

function mesaLog(prefix) {
  const log = new Log(prefix, START);
  log.act({ lbl: `Created the plan ${q("MESA 1.0")}`, w: rootWrites("MESA 1.0", ZH) });
  addItems(log, MESA, LINKED_ON_ADD);
  return log;
}

const sched = (start, dur, status = "todo", progress = 0, horizon = "later") => [start, dur, status, progress, horizon];

export const STEP_QA = "stepQa00001";
export const STEP_GONE = "stepGone001";

function mesaStepsLog() {
  const log = mesaLog("mesaW");
  log.act({
    lbl: `Renamed step ${q("Next")} to ${q("Review")}`,
    w: [
      own("ws:next", { n: "Review", c: "violet", o: "a1", l: 2 }),
      own(`ws:${STEP_QA}`, { n: "QA", c: "sky", o: "a15" }),
      own("wi:t2", "now"),
      own("wi:t4", "now"),
      own("wi:t3", "next"),
      own("wi:t10", "next"),
      own("wi:t5", STEP_QA),
      own("wi:u2", STEP_GONE),
    ],
  });
  return log;
}

const MESA_PEOPLE = [
  ["mira", { n: "Mira Okafor", i: "MO", c: "violet", o: "a0" }],
  ["ole", { n: "Ole Berg", i: "OB", c: "lime", o: "a1" }],
  ["ana", { n: "Ana Ruiz", i: "AR", c: "coral", o: "a2" }],
  ["dana", { n: "Dana Lee", i: "DL", c: "sky", o: "a3" }],
];

function mesaPeopleLog() {
  const log = mesaLog("mesaO");
  log.act({ lbl: "Added 4 people", w: MESA_PEOPLE.map(([id, value]) => own(`pp:${id}`, { ...value })) });
  log.act({ lbl: "Assigned people to 3 items", w: [own("pa:t2", ["ana", "mira"]), own("pa:t3", ["ole"]), own("pa:t4", ["dana"])] });
  log.act({ lbl: `Removed ${q("Dana Lee")} from people`, w: [own("pp:dana", null)] });
  return log;
}

function mesaDefaultsLog() {
  const log = mesaPeopleLog();
  log.act({ lbl: "Changed the plan’s defaults", w: [own("pd", { dur: 5, dated: false, who: "dana", group: "g2", step: null })] });
  return log;
}

function choicesLog() {
  const log = mesaLog("mesaC");
  const head = log.head();
  const m0 = log.act({ ses: "sesMacOne01", par: [head], lbl: `Renamed ${q("Tracking: review results")} to ${q("Tracking: review results and fixes")}`, w: [own("n:t3", "Tracking: review results and fixes")] });
  const m1 = log.act({ ses: "sesMacOne01", par: [m0], lbl: `Scheduled ${q("Tracking: review results and fixes")} from 10 Nov`, w: [own("s:t3", sched("2026-11-10", 4))] });
  const mDel = log.act({ ses: "sesMacOne01", par: [m1], lbl: `Moved ${q("Gift shop counter")} to the Trash`, w: [own("e:u5", { k: "task", t: true })] });
  log.act({ ses: "sesMacOne01", par: [mDel], lbl: "Changed the calendar", w: [own("ct:2026-12-24", { kind: "off" })] });
  const i1 = log.act({ dev: "iphone", ses: "sesIphone01", par: [m0], lbl: `Scheduled ${q("Tracking: review results and fixes")} from 11 Nov`, w: [own("s:t3", sched("2026-11-11", 4))] });
  const iDel = log.act({ dev: "iphone", ses: "sesIphone01", par: [i1], lbl: `Renamed ${q("Gift shop counter")} to ${q("Gift shop counter v2")}`, w: [own("n:u5", "Gift shop counter v2")] });
  log.act({ dev: "iphone", ses: "sesIphone01", par: [iDel], lbl: "Changed the calendar", w: [own("ct:2026-12-24", { kind: "add", name: "Christmas Eve" })] });
  log.act({ ses: "sesMacBack1", par: [head], lbl: `Scheduled ${q("Tracking: review results")} from 12 Nov`, w: [own("s:t3", sched("2026-11-12", 4))] });
  return log;
}

function twoChoicesLog() {
  const log = mesaLog("mesaT");
  const head = log.head();
  const mN = log.act({ ses: "sesMacOne01", par: [head], lbl: `Renamed ${q("Image quality check: mirror and camera")} to ${q("Image quality check: mirrors")}`, w: [own("n:t5", "Image quality check: mirrors")] });
  log.act({ ses: "sesMacOne01", par: [mN], lbl: "Changed the calendar", w: [own("ct:2026-12-31", { kind: "off" })] });
  const iN = log.act({ dev: "iphone", ses: "sesIphone01", par: [head], lbl: `Renamed ${q("Image quality check: mirror and camera")} to ${q("Image quality: mirror and camera")}`, w: [own("n:t5", "Image quality: mirror and camera")] });
  log.act({ dev: "iphone", ses: "sesIphone01", par: [iN], lbl: "Changed the calendar", w: [own("ct:2026-12-31", { kind: "add", name: "Year-end close" })] });
  return log;
}

const SPRINT = [
  T("S", "Sprint 4", { kind: "group" }),
  T("Review", "Review", { parent: "S", start: "2026-11-12", dur: 2 }),
  T("Ship", "Ship", { parent: "S", start: "2026-11-12", dur: 1 }),
  T("Build", "Build", { parent: "S", start: "2026-11-16", dur: 1, deps: [fs("Review")] }),
];

const PHONE_MOVE_LABEL = (days) => `Moved 2 items later by ${days} working days; 1 dependent item moved`;

function phoneChoiceLog() {
  const log = new Log("phone", START);
  log.act({ lbl: `Created the plan ${q("Sprint plan")}`, w: rootWrites("Sprint plan", null) });
  addItems(log, SPRINT, new Set(["Build"]));
  const head = log.head();
  const moved = (start, build) => [own("s:Review", sched(start, 2)), own("s:Ship", sched(start, 1)), { u: "s:Build", v: sched(build, 1), c: "push" }];
  log.act({ ses: "sesMacOne01", par: [head], lbl: PHONE_MOVE_LABEL(2), w: moved("2026-11-16", "2026-11-18") });
  log.act({ dev: "iphone", ses: "sesIphone01", par: [head], lbl: PHONE_MOVE_LABEL(5), w: moved("2026-11-19", "2026-11-23") });
  return log;
}

function unreadableLog() {
  const log = mesaLog("mesaU");
  const head = log.head();
  log.raw(UNREADABLE_ID, ["iphone", "sesIphone01", START + 9 * DAY_MS, [head], 7, ["n:u1", "Kids star parties (iPhone)", "o"]]);
  log.raw("kidIphone01", encodeTuple({ dev: "iphone", ses: "sesIphone01", at: START + 9 * DAY_MS + 60_000, par: [UNREADABLE_ID], lbl: `Moved ${q("Kids star parties")} to Now`, w: [own("s:u1", sched(null, 3, "todo", 0, "now"))] }));
  return log;
}

const EPOCH_WEEKDAY_OFFSET = 3;

const dayOf = (iso) => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const isoOf = (day) => new Date(day * DAY_MS).toISOString().slice(0, 10);
const isWeekend = (day) => ((day + EPOCH_WEEKDAY_OFFSET) % 7) + 1 > 5;

function addWorkdays(iso, n) {
  const step = (day, left) => (isWeekend(day) ? step(day + 1, left) : left === 0 ? day : step(day + 1, left - 1));
  return isoOf(step(dayOf(iso), n));
}

const HORIZONS = ["now", "next", "later"];

function scaleLog() {
  const log = new Log("scale", START);
  log.act({ lbl: `Created the plan ${q("Scale: 1,000 items")}`, w: rootWrites("Scale: 1,000 items", null) });
  const groups = Array.from({ length: 20 }, (_, g) => {
    const gid = `sg${String(g + 1).padStart(2, "0")}`;
    const kids = Array.from({ length: 49 }, (_, j) => {
      const milestone = j % 10 === 9;
      return {
        id: `${gid}k${String(j + 1).padStart(2, "0")}`,
        name: `WS${String(g + 1).padStart(2, "0")} ${milestone ? "gate" : "task"} ${String(j + 1).padStart(2, "0")}`,
        kind: milestone ? "milestone" : "task",
        parent: gid,
        start: addWorkdays("2026-11-02", 2 * j),
        dur: milestone ? 0 : 1,
        horizon: HORIZONS[j % 3],
      };
    });
    return { group: { id: gid, name: `Workstream ${String(g + 1).padStart(2, "0")}`, kind: "group" }, kids };
  });
  const order = orders(groups.flatMap((g) => [g.group, ...g.kids]));
  groups.forEach((g) =>
    log.act({
      lbl: `Added group ${q(g.group.name)}`,
      w: [g.group, ...g.kids].flatMap((item) => itemWrites(item, order.get(item.id))),
      notes: [g.group, ...g.kids].map((item) => [item.id, ""]),
    }),
  );
  const links = [1, 2, 3]
    .flatMap((k) => groups.flatMap((g) => g.kids.slice(k).map((kid, j) => linkWrite(g.kids[j].id, kid.id))))
    .slice(0, 2000);
  log.act({ lbl: "Linked the workstreams", w: links });
  return log;
}

const PHRASE =
  "On the first clear evening, the volunteers roll back the dome, slew the new telescope across the southern sky, read the seeing off the guide camera, note which eyepieces the children reach easily and pack the red torches before the final bus leaves the hill ";

function long(prefix) {
  const cut = `${prefix} ${PHRASE.repeat(3)}`.slice(0, 300);
  return cut.endsWith(" ") ? `${cut.slice(0, 299)}s` : cut;
}

const normalizeName = (raw) => raw.replace(/\s+/g, (run) => (/[\n\r\t]/.test(run) ? " " : run)).trim();

const LONG = {
  plan: long("Plan"),
  group: long("Group"),
  task: long("Task"),
  milestone: long("Milestone"),
  later: long("Later"),
  emoji: "🚀 Launch ✨ review 👩‍💻 with the whole team 🎉 and the 🇨🇭 partners 🔭🌌",
  emojiReversed: "🔭🌌 partners 🇨🇭 the and 🎉 team whole the with 👩‍💻 review ✨ Launch 🚀",
  arabic: "تركيب قبة المرصد وضبط التلسكوب قبل ليلة الافتتاح مع فريق النادي",
  hebrew: "הכנת מפת השמים לקראת ערב הפתיחה במצפה",
  multi: normalizeName("Kick-off notes\nfrom the vendor workshop\r\n\tsecond line kept"),
  rtlPlan: "خطة الافتتاح ١٫٠ 🔭 First night",
};

export const LONG_NAMES = Object.values(LONG);

const LONG_ITEMS = [
  T("lg1", LONG.group, { kind: "group" }),
  T("lt1", LONG.task, { parent: "lg1", start: "2026-11-10", dur: 5, status: "doing", progress: 40, horizon: "now" }),
  T("lt2", LONG.emoji, { parent: "lg1", start: "2026-11-12", dur: 4, horizon: "now", deps: [fs("lt1")] }),
  T("lt3", LONG.arabic, { parent: "lg1", start: "2026-11-18", dur: 3, horizon: "next", deps: [fs("lt2")] }),
  T("lt4", LONG.hebrew, { start: "2026-11-16", dur: 6, horizon: "next" }),
  T("lt5", LONG.multi, { start: "2026-11-11", dur: 2, horizon: "now" }),
  T("lm1", LONG.milestone, { kind: "milestone", parent: "lg1", start: "2026-11-25", deps: [fs("lt3")] }),
  T("lu1", LONG.later, { horizon: "later" }),
  T("lu2", LONG.emojiReversed, { horizon: "now" }),
];

function longLog() {
  const log = new Log("longN", START);
  log.act({ lbl: `Created the plan ${q(LONG.plan)}`, w: rootWrites(LONG.plan, ZH) });
  addItems(log, LONG_ITEMS, new Set());
  return log;
}

function rtlLog() {
  const log = new Log("longR", START);
  log.act({ lbl: `Created the plan ${q(LONG.rtlPlan)}`, w: rootWrites(LONG.rtlPlan, ZH) });
  return log;
}

const EMPTY_YEARS = [2028, 2029, 2030];

const STATUS_ITEMS = [
  T("A", "Design review", { start: "2026-11-16", dur: 3, horizon: "now" }),
  T("B", "Build", { start: "2026-11-17", dur: 2, horizon: "now", deps: [fs("A")] }),
  T("C", "Long-term support review", { start: "2031-03-04", dur: 2, horizon: "later" }),
];

function statusLog() {
  const log = new Log("statS", START);
  log.act({
    lbl: `Created the plan ${q(LONG.plan)}`,
    w: [...rootWrites(LONG.plan, ZH), ...EMPTY_YEARS.map((year) => own(`ch:${year}`, { region: ZH_KEY, year, days: [], fetchedAt: FETCHED_AT }))],
  });
  addItems(log, STATUS_ITEMS, new Set());
  return log;
}

function exampleLog() {
  const log = new Log("exmpl", START);
  log.act({ lbl: "Created the example plan", w: rootWrites("Example: Website relaunch", ZH) });
  return log;
}

function blankLog() {
  const log = new Log("blank", START);
  log.act({ lbl: `Created the plan ${q("Blank plan")}`, w: rootWrites("Blank plan", ZH) });
  return log;
}

const UNDATED = [
  { id: "n1", name: "Collect ideas for the open evening", start: null, dur: 3 },
  { id: "n2", name: "Ask the neighbours about parking", start: null, dur: 1 },
];

function undatedLog() {
  const log = new Log("undat", START);
  log.act({ lbl: `Created the plan ${q("Open evening")}`, w: rootWrites("Open evening", ZH) });
  addItems(log, UNDATED, new Set());
  return log;
}

export const TEMPLATE_NAMES = ["Small instrument", LONG.plan, "Open evening"];

export const TEMPLATES_UNREAD = "Templates could not be read: templates.json does not hold WebBoard templates: templates is not a list.";

const TEMPLATE_ITEMS = [
  T("ta", "Design", { kind: "group" }),
  T("tb", "Requirements", { parent: "ta", start: "2001-01-01", dur: 5, note: "Ask the volunteers what they need." }),
  T("tc", "Build the frame", { parent: "ta", start: "2001-01-08", dur: 10, deps: [fs("tb")] }),
  T("td", "First night", { kind: "milestone", start: "2001-01-22", deps: [fs("tc")] }),
];

function templateFile(names) {
  const at = orders(TEMPLATE_ITEMS);
  const writes = [
    ...TEMPLATE_ITEMS.flatMap((item) => itemWrites(item, at.get(item.id))),
    ...TEMPLATE_ITEMS.flatMap((item) => (item.deps ?? []).map((d) => linkWrite(d.from, item.id, d.type, d.lag))),
  ];
  const notes = Object.fromEntries(TEMPLATE_ITEMS.map((item) => [item.id, item.note ?? ""]));
  const templates = names.map((name, n) => ({
    id: `template${n + 1}`,
    name,
    savedAt: START + n * DAY_MS,
    writes: [own("pn", name), own("cr", { ...ZH }), own("cw", [1, 2, 3, 4, 5]), ...writes].map((w) => [w.u, w.v]),
    notes,
  }));
  return { v: 1, templates };
}

const withTemplates = (f) => ({ ...copyOf(f), ipc: { ...copyOf(f).ipc, templates_read: templateFile(TEMPLATE_NAMES), templates_write: null } });

const withBrokenTemplates = (f) => ({ ...copyOf(f), ipc: { ...copyOf(f).ipc, templates_read: { v: 1, templates: "none" }, templates_reset: null } });

function localIndex(plans, trashed) {
  const log = new Log("ixLoc", START);
  log.act({ lbl: "Name device", w: [own("dn:mac", "Mac"), own("dn:iphone", "iPhone")] });
  plans.forEach((id) => log.act({ lbl: "Add plan", w: [own(`ip:${id}`, { t: false })] }));
  const gone = trashed === true ? plans : trashed === false ? [] : trashed;
  gone.forEach((id) => log.act({ lbl: "Move plan to Trash", w: [own(`ip:${id}`, { t: true })] }));
  return log.doc();
}

const yearAnswer = (year) => ({ days: HOLIDAYS[year].map((d) => ({ ...d })), fetchedAt: FETCHED_AT, fromCache: true, coverage: [2020, 2030] });

const emptyYearAnswer = () => ({ days: [], fetchedAt: FETCHED_AT, fromCache: true, coverage: [2020, 2030] });

const withStatusYears = (f) => ({
  ...f,
  ipc: {
    ...f.ipc,
    holidays_year: {
      __byArg: "year",
      map: {
        2026: yearAnswer(2026),
        2027: yearAnswer(2027),
        ...Object.fromEntries(EMPTY_YEARS.map((y) => [y, emptyYearAnswer()])),
        2031: { __reject: { ...OUT_OF_RANGE } },
      },
    },
  },
});

const withFailedYear = (f) => ({ ...f, ipc: { ...f.ipc, holidays_year: { ...f.ipc.holidays_year, map: { ...f.ipc.holidays_year.map, 2028: { __reject: { ...HOLIDAYS_OFFLINE } } } } } });

const COUNTRIES = [
  { code: "AT", name: "Austria", src: "openholidays" },
  { code: "CH", name: "Switzerland", src: "openholidays" },
  { code: "DE", name: "Germany", src: "openholidays" },
  { code: "GB", name: "United Kingdom", src: "govuk" },
  { code: "US", name: "United States", src: "opm" },
];

const SUBDIVISIONS = {
  CH: [
    { code: "CH-BE", name: "Bern", children: [] },
    { code: "CH-LU", name: "Lucerne", children: [] },
    { code: "CH-ZH", name: "Zürich", children: [{ code: "CH-ZH-ZH-ZH", name: "Zürich", children: [] }] },
  ],
};

function fixtureOf(plans, o = { trashed: false }) {
  const docs = {
    local: frame(localIndex(plans.map((p) => p.id), o.trashed)),
    ...Object.fromEntries(plans.map((p) => [p.id, frame(p.log.doc())])),
  };
  return {
    docs,
    platform: { os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" },
    ipc: {
      device_info: { deviceId: "mac", platform: "macos" },
      ui_language: null,
      settings_read: { v: 1, lastRegion: { ...ZH }, names: Object.fromEntries(plans.map((p) => [p.id, p.name])), exampleOffered: true },
      settings_write: null,
      templates_read: null,
      store_list: Object.keys(docs),
      store_append: null,
      store_compact: null,
      holidays_year: { __byArg: "year", map: { 2026: yearAnswer(2026), 2027: yearAnswer(2027) } },
      holidays_countries: COUNTRIES,
      holidays_subdivisions: { __byArg: "country", map: SUBDIVISIONS },
      "plugin:event|listen": 1,
      "plugin:event|unlisten": null,
      "plugin:window|set_background_color": null,
      "plugin:webview|set_webview_background_color": null,
      "plugin:window|is_fullscreen": false,
    },
  };
}

function firstStart() {
  const f = fixtureOf([]);
  const settings = Object.fromEntries(Object.entries(f.ipc.settings_read).filter(([k]) => k !== "exampleOffered"));
  return { ...f, newDoc: encodeLoad({ lastSeq: 0 }), ipc: { ...f.ipc, settings_read: settings } };
}

const copyOf = (f) => ({ docs: Object.fromEntries(Object.entries(f.docs).map(([id, b]) => [id, b.slice()])), platform: { ...f.platform }, ipc: JSON.parse(JSON.stringify(f.ipc)) });

const mesa = (log) => ({ id: PLAN_IDS.mesa, name: "MESA 1.0", log });

const offMac = (ipc) => Object.fromEntries(Object.entries(ipc).filter(([cmd]) => cmd !== "plugin:window|is_fullscreen"));

const onMacStore = (f) => ({ ...copyOf(f), platform: { os: "macos", idiom: null, updates: "store", glass: "none", sync: "offered" } });
const onLinux = (f) => ({ ...f, platform: { os: "linux", idiom: null, updates: "self", glass: "none", sync: "offered" }, ipc: { ...offMac(f.ipc), device_info: { deviceId: "linux", platform: "linux" } } });
const onWindows = (f) => ({ ...f, platform: { os: "windows", idiom: null, updates: "self", glass: "none", sync: "offered" }, ipc: { ...offMac(f.ipc), device_info: { deviceId: "windows", platform: "windows" }, "plugin:window|set_theme": null, "plugin:updater|check": { __reject: UPDATE_NO_ENTRY } } });
const TOUCH_ANSWERS = {
  appearance_set: { __byArg: "scheme", map: { light: null, dark: null, system: null } },
  haptic: { __byArg: "kind", map: { selection: null, light: null, medium: null, success: null, warning: null, error: null } },
};
const UIKIT_ANSWERS = {
  ...TOUCH_ANSWERS,
  menu_show: null,
  menu_dismiss: null,
  alert_ask: "cancel",
  tabbar_install: { height: 83 },
  tabbar_set: null,
};
export const DEVICE_DAMAGED = { code: "device.corrupt", message: "device.json is not valid: EOF while parsing an object at line 1 column 1" };
export const SHARES_DAMAGED = { code: "share.corrupt", message: "shares.json is not valid: EOF while parsing an object at line 1 column 1" };

export const TABBAR_NO_IMAGE = { code: "tabbar.no_image", message: "The system image calendar.day.timeline.left does not exist." };
const onIosPhone = (f) => ({ ...f, platform: { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "offered" }, ipc: { ...offMac(f.ipc), device_info: { deviceId: "iphone", platform: "ios" }, ...UIKIT_ANSWERS } });
const onIosPad = (f) => ({ ...f, platform: { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" }, ipc: { ...offMac(f.ipc), device_info: { deviceId: "ipad", platform: "ios" }, ...UIKIT_ANSWERS } });
const onAndroid = (idiom) => (f) => ({ ...f, platform: { os: "android", idiom, updates: "website", glass: "none", sync: "absent" }, ipc: { ...offMac(f.ipc), device_info: { deviceId: "android", platform: "android" }, "plugin:app|register_listener": null, ...TOUCH_ANSWERS } });
const onAndroidPhone = onAndroid("phone");
const onAndroidPad = onAndroid("pad");

const PROBE_SPACE = { server: "https://probe.invalid", spaceId: "sp000000000", deviceId: "mac", deviceName: "Mac" };
const SPACE_INDEX = "ix-sp000000000";
const PROBE_ACCOUNT = { ...PROBE_SPACE, account: "sp000000000", linkId: "6f1c2b3a-0d4e-4f5a-9b8c-7d6e5f4a3b2c" };
const PAID_UNTIL = new Date(2027, 10, 9, 12, 0, 0, 0).getTime();
const storeProduct = (id, name, displayPrice, unit) => ({ id: `org.rokass.webboard.${id}`, name, displayPrice, period: { unit, value: 1 } });
const STORE_PRODUCTS = {
  products: [
    storeProduct("sync.month", "WebBoard Sync", "CHF 1.11", "month"),
    storeProduct("sync.year", "WebBoard Sync", "CHF 11.11", "year"),
    storeProduct("suite.month", "All apps", "CHF 2.22", "month"),
    storeProduct("suite.year", "All apps", "CHF 22.22", "year"),
  ],
  missing: [],
};
const NO_LICENCE = { products: [], unverified: 0, entitlement: null, claimable: false, failed: [] };
const LICENSED = {
  products: ["org.rokass.webboard.sync.year"],
  unverified: 0,
  entitlement: {
    products: { webboard: { state: "active", until: PAID_UNTIL, renews: true, via: "apple" } },
    sources: [{ provider: "apple", plan: "webboard.year", state: "active", until: PAID_UNTIL, renews: true }],
    devices: 2,
    deviceLimit: 10,
  },
  claimable: false,
  failed: [],
};
const SYNC_OFF = { space: null, revoked: false };
const PROBE_TICKET = { ticket: "tk_probe", expiresAt: new Date(2026, 10, 9, 10, 0, 0, 0).getTime() };

export const UPDATE_VERSION = "1.0.1";
export const UPDATE_NO_ENTRY = 'None of the fallback platforms `["windows-x86_64-nsis", "windows-x86_64"]` were found in the response `platforms` object';
export const UPDATE_CHECK_FAILED =
  "error sending request for url (https://webboard.rokass.org/releases/latest.json): client error (Connect): dns error: failed to lookup address information: nodename nor servname provided, or not known";
const UPDATE_SIZE = 24 * 1024 * 1024;
const UPDATE_FOUND = {
  rid: 1,
  currentVersion: "1.0.0",
  version: UPDATE_VERSION,
  date: "2026-11-09 08:00:00.0 +00:00:00",
  body: "",
  rawJson: {},
};

const withOffer = (f) => ({ ...copyOf(f), ipc: { ...copyOf(f).ipc, licence_status: { ...NO_LICENCE }, licence_products: JSON.parse(JSON.stringify(STORE_PRODUCTS)) } });
const withSubscription = (f) => {
  const joined = inSpace(copyOf(f), false);
  const seen = new Date(2026, 10, 9, 8, 0, 0, 0).getTime();
  const devices = [
    { id: "mac", name: "Mac", createdAt: seen, lastSeenAt: seen, current: true },
    { id: "iphone", name: "iPhone", createdAt: seen, lastSeenAt: seen, current: false },
  ];
  return { ...joined, ipc: { ...joined.ipc, sync_status: { space: { ...PROBE_ACCOUNT }, revoked: false }, sync_devices: devices, licence_status: JSON.parse(JSON.stringify(LICENSED)) } };
};

const withUpdate = (f, answers) => ({ ...copyOf(f), ipc: { ...copyOf(f).ipc, ...answers } });

function spaceIndex(plans, marks = {}) {
  const log = new Log("ixSpc", START);
  log.act({ lbl: "Name device", w: [own("dn:mac", "Mac"), own("dn:iphone", "iPhone")] });
  plans.forEach((id) => log.act({ lbl: "Add plan", w: [own(`ip:${id}`, { t: false })] }));
  const doc = log.doc();
  Object.entries(marks).forEach(([plan, id]) => doc.getMap("shares").set(plan, { id }));
  return doc;
}

export const CONVERTED_FILE = "Probe plan 20260901.gantt";

const ganttTask = (id, name, start, end, dur, extra = {}) => ({
  TaskID: id,
  TaskName: name,
  StartDate: `${start}T06:00:00.000Z`,
  EndDate: `${end}T15:00:00.000Z`,
  Duration: dur,
  DurationUnit: "day",
  Progress: 0,
  Predecessor: "",
  resources: [],
  color: "#3366ff",
  info: "",
  subtasks: [],
  ...extra,
});

const GANTT_SOURCE = {
  data: [
    ganttTask(1, "Phase", "2026-09-07", "2026-09-18", 10, {
      Predecessor: null,
      color: "#999999",
      subtasks: [
        ganttTask(2, "Survey", "2026-09-07", "2026-09-11", 5, { Progress: 100, info: "<p>Site &amp; access</p>" }),
        ganttTask(3, "Build", "2026-09-14", "2026-09-18", 5, { Progress: 40, Predecessor: "2FS" }),
        ganttTask(4, "Handover", "2026-09-18", "2026-09-18", 0, { Predecessor: "3FF" }),
      ],
    }),
  ],
  resources: [],
  projectStartDate: null,
  projectEndDate: null,
  advanced: {
    timezone: "Europe/Zurich",
    timezoneOffset: -60,
    dependencyConflict: "Add Offset to Dependency",
    workWeek: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday"],
    workTime: [
      { from: 8, to: 12 },
      { from: 13, to: 17 },
    ],
    holidays: [],
  },
};

const GANTT_PEOPLE_SOURCE = {
  ...GANTT_SOURCE,
  data: [
    ganttTask(1, "Phase", "2026-09-07", "2026-09-18", 10, {
      Predecessor: null,
      color: "#999999",
      subtasks: [
        ganttTask(2, "Survey", "2026-09-07", "2026-09-11", 5, {
          Progress: 100,
          info: "<p>Site &amp; access</p>",
          resources: [{ resourceId: "r1", resourceName: "Mira Okafor" }],
        }),
        ganttTask(3, "Build", "2026-09-14", "2026-09-18", 5, {
          Progress: 40,
          Predecessor: "2FS",
          resources: [
            { resourceId: "r2", resourceName: "Ole Berg" },
            { resourceId: "r1", resourceName: "Mira Okafor" },
          ],
        }),
        ganttTask(4, "Handover", "2026-09-18", "2026-09-18", 0, { Predecessor: "3FF" }),
      ],
    }),
  ],
  resources: [
    { resourceId: "r1", resourceName: "Mira Okafor" },
    { resourceId: "r2", resourceName: "Ole Berg" },
  ],
};

const GANTT_TRIMMED_SOURCE = {
  ...GANTT_SOURCE,
  data: GANTT_SOURCE.data.map((g) => ({ ...g, subtasks: g.subtasks.map((t) => (t.TaskName === "Build" ? { ...t, TaskName: "Build " } : t)) })),
};

export const UPDATE_FILE = "Probe plan 20260921.gantt";

const UPDATE_SOURCE = {
  ...GANTT_SOURCE,
  data: [
    ganttTask(1, "Phase", "2026-09-07", "2026-09-22", 12, {
      Predecessor: null,
      color: "#999999",
      subtasks: [
        ganttTask(2, "Survey", "2026-09-07", "2026-09-11", 5, { Progress: 100, info: "<p>Site &amp; access</p>" }),
        ganttTask(3, "Build the frame", "2026-09-15", "2026-09-21", 5, { Progress: 40, Predecessor: "2FS", info: "<p>Frame first, then the dome ring</p>" }),
        ganttTask(4, "Handover", "2026-09-21", "2026-09-21", 0, { Predecessor: "3FF" }),
        ganttTask(5, "Inspect", "2026-09-21", "2026-09-22", 2),
      ],
    }),
  ],
};

const derivedItem = (plan, source) => createHash("sha256").update(`${plan}:${source}`).digest("base64url").slice(0, 11);

function updateLog() {
  const item = (n) => derivedItem(PLAN_IDS.update, `t${n}`);
  const leafOf = (n, name, start, dur, status, progress, order, kind = "task") => [
    own(`e:${item(n)}`, { k: kind, t: false }),
    own(`n:${item(n)}`, name),
    own(`s:${item(n)}`, [start, dur, status, progress, "later"]),
    own(`p:${item(n)}`, [item(1), order]),
  ];
  const log = new Log("updt", START);
  log.act({
    lbl: `Imported from ${CONVERTED_FILE}`,
    w: [
      ...rootWrites("Probe plan", null),
      own(`e:${item(1)}`, { k: "group", t: false }),
      own(`n:${item(1)}`, "Phase"),
      own(`p:${item(1)}`, [null, "a0"]),
      ...leafOf(2, "Survey", "2026-09-07", 5, "done", 100, "a0"),
      ...leafOf(3, "Build", "2026-09-14", 5, "doing", 40, "a1"),
      ...leafOf(4, "Handover", "2026-09-18", 0, "todo", 0, "a2", "milestone"),
      linkWrite(item(2), item(3)),
      linkWrite(item(3), item(4), "FF"),
    ],
    notes: [
      [item(1), ""],
      [item(2), "Site & access"],
      [item(3), ""],
      [item(4), ""],
    ],
  });
  return log;
}

function trashedLog() {
  const survey = derivedItem(PLAN_IDS.update, "t2");
  const log = updateLog();
  log.act({ lbl: `Moved ${q("Survey")} to the Trash`, w: [own(`e:${survey}`, { k: "task", t: true })] });
  log.notes = log.notes.map(([item, text]) => [item, item === survey ? "Gate code at the office" : text]);
  return log;
}

function picked(name, file) {
  const encoded = Buffer.from(name, "utf8");
  const length = Buffer.alloc(4);
  length.writeUInt32LE(encoded.length, 0);
  return Buffer.concat([length, encoded, file]);
}

export const TABLE_FILE = "Observatory tasks.csv";

export const TABLE_TEXT = [
  "Task;Phase;Begin;Due;Assigned to;Status",
  "Polish the mirror;Telescope;03.05.2027;14.05.2027;Ilse;Open",
  `${LONG.task};Telescope;17.05.2027;21.05.2027;Ilse;Open`,
  "Install the drive;Telescope;24.05.2027;04.06.2027;Ada;In progress",
  "Test the shutter;Dome;31.05.2027;28.05.2027;Noor;Open",
  ";Dome;07.06.2027;08.06.2027;Noor;Open",
  "Weather station;Site;soon;;;Finished",
].join("\n");

const withTable = (f) => ({ ...copyOf(f), ipc: { ...copyOf(f).ipc, table_import: { __bytes: picked(TABLE_FILE, Buffer.from(TABLE_TEXT)).toString("base64") } } });

function converted(source) {
  const f = fixtureOf([]);
  return {
    ...f,
    ipc: {
      ...f.ipc,
      plan_import: { __bytes: picked(CONVERTED_FILE, Buffer.from(JSON.stringify(source))).toString("base64") },
    },
  };
}

function updating(log = updateLog()) {
  const f = fixtureOf([{ id: PLAN_IDS.update, name: "Probe plan", log }]);
  return { ...f, ipc: { ...f.ipc, plan_import: { __bytes: picked(UPDATE_FILE, Buffer.from(JSON.stringify(UPDATE_SOURCE))).toString("base64") } } };
}

function syncLocal() {
  const space = mesa(mesaLog("mesaS"));
  const f = fixtureOf([
    { id: PLAN_IDS.example, name: "Example: Website relaunch", log: exampleLog() },
    { id: PLAN_IDS.long, name: LONG.plan, log: longLog() },
    { id: PLAN_IDS.longRtl, name: LONG.rtlPlan, log: rtlLog() },
  ]);
  const names = { ...f.ipc.settings_read.names, [space.id]: space.name };
  const withSpacePlan = { docs: { ...f.docs, [space.id]: frame(space.log.doc()) }, platform: f.platform, ipc: { ...f.ipc, settings_read: { ...f.ipc.settings_read, names } } };
  return inSpace(withSpacePlan, false, [space.id]);
}

function inSpace(f, revoked, plans = [], marks = {}) {
  const docs = { ...f.docs, [SPACE_INDEX]: frame(spaceIndex(plans, marks)) };
  return {
    docs,
    platform: f.platform,
    ipc: { ...f.ipc, store_list: Object.keys(docs), sync_status: { space: { ...PROBE_SPACE }, revoked }, sync_ticket: { ...PROBE_TICKET } },
  };
}

function spaceWithNote() {
  const log = mesaLog("mesaM");
  const f = inSpace(fixtureOf([mesa(log)]), false, [PLAN_IDS.mesa]);
  const settings = {
    ...f.ipc.settings_read,
    syncedHeads: { [SPACE_INDEX]: [idOf("ixSpc", 0)], [PLAN_IDS.mesa]: [log.head()] },
    noteEdits: { [PLAN_IDS.mesa]: { at: 1, items: { t2: 1 } } },
  };
  return { ...f, ipc: { ...f.ipc, settings_read: settings } };
}

const SHARE_ID = "s-shareAAAAAA";
export const SHARE_OWNER = "Mira of the harbour office with a long family name";
export const SHARE_GUEST = "Dana from the workshop beside the old observatory tower";
export const SHARE_CODE = "ABCD-EFGH-JKLM";
export const SHARE_LAPSED = { code: "share.lapsed", message: "The owner's subscription has ended." };
export const SHARE_ADOPT_REFUSED = { code: "share.rejected", message: "The server refused to let this computer in again." };
export const SHARE_END_REFUSED = { code: "share.rejected", message: "The server refused to end the sharing for now." };
export const SHARE_KEY_KEPT = { code: "keychain.io", message: "The keychain is locked." };

export const SHARE_GONE = "Dana from the workshop beside the old observatory tower on the northern ridge";
export const SHARE_OLD_SERVER = { code: "share.old_server", message: "The sync server does not send names yet." };

const HISTORY_CHANGES = [
  { by: "memberDDDDD", dev: "dev-dana", lbl: `Renamed the plan to ${q("MESA 1.1")}`, name: "MESA 1.1" },
  { by: "memberCCCCC", dev: "dev-ilse", lbl: `Renamed the plan to ${q("MESA 1.2")}`, name: "MESA 1.2" },
  { by: null, dev: "dev-older", lbl: `Renamed the plan to ${q("MESA 1.3")}`, name: "MESA 1.3" },
  { by: "memberBBBBB", dev: "dev-noor", lbl: `Renamed the plan to ${q("MESA 1.4")}`, name: "MESA 1.4" },
  { by: "memberCCCCC", dev: "dev-ilse", lbl: `Renamed the plan to ${q("MESA 1.0")}`, name: "MESA 1.0" },
];

function historyDoc() {
  const log = mesaLog("mesaH");
  const by = Object.fromEntries(log.entries.map(([id]) => [id, "memberAAAAA"]));
  HISTORY_CHANGES.forEach((c) => {
    by[log.act({ dev: c.dev, ses: `ses-${c.dev}`, lbl: c.lbl, w: [own("pn", c.name)] })] = c.by;
  });
  const doc = log.doc();
  const actions = doc.getMap("actions");
  const spansOf = (member) =>
    Object.keys(by)
      .filter((id) => by[id] === member)
      .map((id) => {
        const { client, clock } = actions._map.get(id).id;
        return [client, clock, 1];
      });
  const members = [
    { id: "memberAAAAA", name: "Ada", removed: false },
    { id: "memberBBBBB", name: "Noor", removed: false },
    { id: "memberCCCCC", name: "Ilse", removed: false },
    { id: "memberDDDDD", name: SHARE_GONE, removed: true },
  ];
  return { doc, names: { members, authors: members.map((m) => ({ member: m.id, spans: spansOf(m.id) })) } };
}

const HISTORY_ROLES = { memberAAAAA: "owner", memberBBBBB: "editor", memberCCCCC: "editor", memberDDDDD: "editor" };

function historyPlan({ kind = "guest", state = "live", answers = () => ({}) } = {}) {
  const { doc, names } = historyDoc();
  const plan = { doc, name: "MESA 1.0", people: names.members.map((m) => ({ id: m.id, name: m.name, role: HISTORY_ROLES[m.id], devices: [], removed: m.removed })) };
  const said = { share_authors: names, ...answers(names) };
  return kind === "owner" ? ownedPlan({ ...plan, answers: said }) : sharedPlan({ ...plan, role: "editor", state, answers: said });
}

function sharedPlan({ role, state, own = false, doc = longLog().doc(), name = LONG.plan, people = null, answers = {} }) {
  const f = fixtureOf(own ? [mesa(mesaLog("mesaO"))] : []);
  const docs = { ...f.docs, [SHARE_ID]: frame(doc) };
  const seen = new Date(2026, 10, 8, 9, 0, 0, 0).getTime();
  const devices = [
    { id: "deviceAAAAA", name: "Mac", lastSeenAt: seen },
    { id: "deviceAAAAB", name: "The workshop computer next to the big telescope", lastSeenAt: seen },
    { id: "deviceAAAAC", name: "Linux desktop in the observatory basement", lastSeenAt: seen },
  ];
  const members = people ?? [
    { id: "memberAAAAA", name: SHARE_OWNER, role: "owner", devices, removed: false },
    { id: "memberBBBBB", name: "Ben", role, devices: [{ id: "deviceBBBBB", name: "Mac", lastSeenAt: seen }], removed: false },
    { id: "memberCCCCC", name: "Dana", role: "viewer", devices: [], removed: false },
  ];
  return {
    ...f,
    docs,
    ipc: {
      ...f.ipc,
      store_list: Object.keys(docs),
      settings_read: { ...f.ipc.settings_read, names: { ...f.ipc.settings_read.names, [SHARE_ID]: name } },
      share_list: [{ server: "https://probe.invalid", shareId: SHARE_ID, plan: "planShared1", memberId: "memberBBBBB", deviceId: "deviceBBBBB", kind: "guest", role, state }],
      share_ticket: { ...PROBE_TICKET },
      share_view: {
        plan: "planShared1",
        role,
        members,
      },
      share_authors: { members: members.map(({ id, name, removed }) => ({ id, name, removed })), authors: [] },
      share_authors_held: null,
      share_invite: { id: "inviteAAAAA", code: SHARE_CODE, expiresAt: new Date(2026, 10, 9, 10, 0, 0, 0).getTime() },
      ...answers,
    },
  };
}

function ownedPlan({ stage = "shared", answers = {}, ...shared } = {}) {
  const f = sharedPlan({ role: "editor", state: "live", ...shared });
  const plan = PLAN_IDS.long;
  const { [SHARE_ID]: doc, ...rest } = f.docs;
  const { [SHARE_ID]: name, ...names } = f.ipc.settings_read.names;
  const joined = inSpace({ ...f, docs: { ...rest, [plan]: doc }, ipc: { ...f.ipc, settings_read: { ...f.ipc.settings_read, names: { ...names, [plan]: name } } } }, false, [plan], { [plan]: SHARE_ID });
  const expiresAt = new Date(2026, 10, 16, 9, 0, 0, 0).getTime();
  return {
    ...joined,
    ipc: {
      ...joined.ipc,
      share_list: [{ server: "https://probe.invalid", shareId: SHARE_ID, plan, memberId: "memberAAAAA", deviceId: "deviceAAAAA", kind: "owner", space: PROBE_SPACE.spaceId, stage, state: "live" }],
      share_view: {
        ...f.ipc.share_view,
        plan,
        role: "owner",
        members: shared.people ?? f.ipc.share_view.members.map((m) => (m.id === "memberCCCCC" ? { ...m, name: SHARE_GUEST } : m)),
        invites: [
          { id: "inviteBBBBB", kind: "person", role: "viewer", name: SHARE_GUEST, member: null, expiresAt },
          { id: "inviteCCCCC", kind: "device", role: null, name: null, member: "memberBBBBB", expiresAt },
        ],
      },
      share_invite: { id: "inviteAAAAA", code: SHARE_CODE, expiresAt },
      ...answers,
    },
  };
}

const EARLIER_PLANS = ["planEarlier1", "planEarlier2"];

function withEarlierPlans(f) {
  const c = copyOf(f);
  const docs = { ...c.docs, [SPACE_INDEX]: frame(spaceIndex(EARLIER_PLANS)) };
  return { ...c, docs, ipc: { ...c.ipc, store_list: Object.keys(docs) } };
}

const withoutSync = (f) => ({ ...copyOf(f), platform: { ...f.platform, sync: "absent" } });

export function buildFixtures() {
  const convertedPlan = converted(GANTT_SOURCE);
  const mesaOnMac = fixtureOf([mesa(mesaLog("mesaM"))]);
  const unreadable = fixtureOf([mesa(unreadableLog())]);
  const scale = fixtureOf([{ id: PLAN_IDS.scale, name: "Scale: 1,000 items", log: scaleLog() }]);
  const choices = fixtureOf([mesa(choicesLog())]);
  const mesaSteps = fixtureOf([mesa(mesaStepsLog())]);
  const mesaPeople = fixtureOf([mesa(mesaPeopleLog())]);
  const mesaDefaults = fixtureOf([mesa(mesaDefaultsLog())]);
  const removed = inSpace(mesaOnMac, true);
  const phoneRemoved = inSpace(mesaOnMac, true, [PLAN_IDS.mesa]);
  const status = withStatusYears(fixtureOf([{ id: PLAN_IDS.status, name: LONG.plan, log: statusLog() }]));
  const empty = fixtureOf([]);
  const fixtures = {
    empty,
    "empty-ios-phone": onIosPhone(empty),
    "empty-android-phone": onAndroidPhone(empty),
    example: firstStart(),
    "all-trashed": fixtureOf([mesa(mesaLog("mesaT"))], { trashed: true }),
    "blank-plan": fixtureOf([{ id: PLAN_IDS.blank, name: "Blank plan", log: blankLog() }]),
    mesa: mesaOnMac,
    "mesa-linux": onLinux(mesaOnMac),
    "mesa-windows": onWindows(mesaOnMac),
    "mesa-store": onMacStore(mesaOnMac),
    "mesa-store-no-sync": withEarlierPlans(withoutSync(onMacStore(mesaOnMac))),
    "empty-store-no-sync": withoutSync(onMacStore(empty)),
    "mesa-ios-phone": onIosPhone(mesaOnMac),
    "mesa-no-sync-ios-phone": withEarlierPlans(withoutSync(onIosPhone(mesaOnMac))),
    "mesa-discard-ios-phone": withUpdate(onIosPhone(mesaOnMac), { alert_ask: "confirm" }),
    "mesa-tabbar-failed-ios-phone": withUpdate(onIosPhone(mesaOnMac), { tabbar_install: { __reject: { ...TABBAR_NO_IMAGE } } }),
    "mesa-ios-pad": onIosPad(mesaOnMac),
    "mesa-android-phone": onAndroidPhone(mesaOnMac),
    "mesa-android-pad": onAndroidPad(mesaOnMac),
    "mesa-fullscreen": withUpdate(mesaOnMac, { "plugin:window|is_fullscreen": true }),
    "mesa-holidays-failed": withFailedYear(mesaOnMac),
    "mesa-table": withTable(mesaOnMac),
    "mesa-table-ios-pad": withTable(onIosPad(mesaOnMac)),
    "mesa-table-ios-phone": withTable(onIosPhone(mesaOnMac)),
    "mesa-table-android-phone": withTable(onAndroidPhone(mesaOnMac)),
    "mesa-templates": withTemplates(mesaOnMac),
    "mesa-templates-ios-phone": withTemplates(onIosPhone(mesaOnMac)),
    "mesa-templates-ios-pad": withTemplates(onIosPad(mesaOnMac)),
    "mesa-templates-android-pad": withTemplates(onAndroidPad(mesaOnMac)),
    "mesa-templates-android-phone": withTemplates(onAndroidPhone(mesaOnMac)),
    "mesa-templates-failed": withBrokenTemplates(mesaOnMac),
    undated: fixtureOf([{ id: PLAN_IDS.undated, name: "Open evening", log: undatedLog() }]),
    "mesa-steps": mesaSteps,
    "mesa-steps-ios-pad": onIosPad(mesaSteps),
    "mesa-steps-ios-phone": onIosPhone(mesaSteps),
    "mesa-steps-android-phone": onAndroidPhone(mesaSteps),
    "mesa-steps-android-pad": onAndroidPad(mesaSteps),
    "mesa-people": mesaPeople,
    "mesa-people-ios-phone": onIosPhone(mesaPeople),
    "mesa-people-ios-pad": onIosPad(mesaPeople),
    "mesa-people-android-phone": onAndroidPhone(mesaPeople),
    "mesa-people-android-pad": onAndroidPad(mesaPeople),
    "mesa-defaults": mesaDefaults,
    "mesa-defaults-ios-phone": onIosPhone(mesaDefaults),
    "mesa-defaults-ios-pad": onIosPad(mesaDefaults),
    scale,
    "mesa-print": { ...mesaOnMac, ipc: { ...mesaOnMac.ipc, print_window: null } },
    "scale-print": { ...scale, ipc: { ...scale.ipc, print_window: null } },
    choices,
    "choices-ios-pad": onIosPad(choices),
    "long-names": fixtureOf([
      { id: PLAN_IDS.long, name: LONG.plan, log: longLog() },
      { id: PLAN_IDS.longRtl, name: LONG.rtlPlan, log: rtlLog() },
    ]),
    unreadable,
    "unreadable-ios-pad": onIosPad(unreadable),
    "unreadable-ios-phone": onIosPhone(unreadable),
    "two-choices": fixtureOf([mesa(twoChoicesLog())]),
    "phone-choice": fixtureOf([{ id: PLAN_IDS.phone, name: "Sprint plan", log: phoneChoiceLog() }]),
    "phone-status": status,
    "phone-status-ios": onIosPhone(status),
    "phone-plans": fixtureOf(
      [mesa(mesaLog("mesaP")), { id: PLAN_IDS.long, name: LONG.plan, log: longLog() }, { id: PLAN_IDS.blank, name: "Blank plan", log: blankLog() }],
      { trashed: [PLAN_IDS.blank] },
    ),
    "sync-dialog": copyOf(mesaOnMac),
    "sync-space": inSpace(mesaOnMac, false),
    "sync-space-note": spaceWithNote(),
    "sync-local": syncLocal(),
    "share-editor": sharedPlan({ role: "editor", state: "live" }),
    "share-beside-own": sharedPlan({ role: "editor", state: "live", own: true, answers: { share_clear_ended_tokens: { __reject: { ...SHARE_KEY_KEPT } } } }),
    "share-history": historyPlan(),
    "share-history-offline": historyPlan({ answers: (names) => ({ share_authors_held: names }) }),
    "share-history-old-server": historyPlan({ answers: () => ({ share_authors: { __reject: { ...SHARE_OLD_SERVER } } }) }),
    "share-history-owner": historyPlan({ kind: "owner" }),
    "share-history-removed": historyPlan({ state: "removed", answers: (names) => ({ share_authors_held: names }) }),
    "share-lapsed": sharedPlan({ role: "editor", state: "live", answers: { share_ticket: { __once: { ...PROBE_TICKET }, __then: { __reject: { ...SHARE_LAPSED } } } } }),
    "share-owner": ownedPlan(),
    "share-owner-store": onMacStore(ownedPlan()),
    "share-owner-lapsed": onMacStore(ownedPlan({ answers: { share_ticket: { __once: { ...PROBE_TICKET }, __then: { __reject: { ...SHARE_LAPSED } } } } })),
    "share-owner-refused": ownedPlan({ answers: { share_list: [], share_adopt: { __reject: { ...SHARE_ADOPT_REFUSED } } } }),
    "share-owner-stopping": ownedPlan({ stage: "ending", answers: { share_end: { __reject: { ...SHARE_END_REFUSED } } } }),
    "share-viewer": sharedPlan({ role: "viewer", state: "live" }),
    "share-removed": sharedPlan({ role: "editor", state: "removed" }),
    converted: convertedPlan,
    "converted-android-phone": onAndroidPhone(convertedPlan),
    "converted-people": converted(GANTT_PEOPLE_SOURCE),
    "converted-trimmed": converted(GANTT_TRIMMED_SOURCE),
    update: updating(),
    "update-ios-pad": onIosPad(updating()),
    "update-trash": updating(trashedLog()),
    "sync-receiving": inSpace(unreadable, false),
    "sync-removed": removed,
    "sync-removed-ios-pad": onIosPad(removed),
    "phone-sync-sheet": copyOf(mesaOnMac),
    "phone-removed-banner": phoneRemoved,
    "phone-removed-banner-ios": onIosPhone(phoneRemoved),
    "start-device-damaged": { ...copyOf(mesaOnMac), ipc: { ...copyOf(mesaOnMac).ipc, device_info: { __reject: { ...DEVICE_DAMAGED } }, device_reset: null } },
    "start-shares-damaged": { ...copyOf(mesaOnMac), ipc: { ...copyOf(mesaOnMac).ipc, share_list: { __reject: { ...SHARES_DAMAGED } }, share_set_aside: null } },
    "store-offer": withOffer(onMacStore(mesaOnMac)),
    "store-offer-ios-phone": withOffer(onIosPhone(mesaOnMac)),
    "store-subscribed": withSubscription(onMacStore(mesaOnMac)),
    "store-subscribed-ios-phone": withSubscription(onIosPhone(mesaOnMac)),
    "update-available": withUpdate(mesaOnMac, { "plugin:updater|check": { ...UPDATE_FOUND } }),
    "update-check-failed": withUpdate(mesaOnMac, { "plugin:updater|check": { __reject: UPDATE_CHECK_FAILED } }),
    "update-downloading": withUpdate(mesaOnMac, {
      "plugin:updater|check": { ...UPDATE_FOUND },
      "plugin:updater|download_and_install": {
        __channel: "onEvent",
        messages: [
          { event: "Started", data: { contentLength: UPDATE_SIZE } },
          { event: "Progress", data: { chunkLength: UPDATE_SIZE / 2 } },
        ],
      },
    }),
  };
  const answered = Object.fromEntries(
    Object.entries(fixtures).map(([name, f]) => [name, { ...f, ipc: { ...(f.platform.sync === "offered" ? { sync_status: { ...SYNC_OFF } } : {}), ...(f.platform.sync === "offered" && f.platform.updates === "store" ? { licence_status: { ...NO_LICENCE } } : {}), share_list: [], share_clear_ended_tokens: null, ui_language: null, "plugin:updater|check": null, "plugin:webview|set_webview_zoom": null, ...f.ipc } }]),
  );
  return Object.fromEntries(Object.entries(answered).map(([name, f]) => [name, f.platform.updates === "website" || WITHOUT_UPDATER.includes(name) ? withoutUpdater(f) : f]));
}

const WITHOUT_UPDATER = ["mesa-store", "mesa-store-no-sync", "empty-store-no-sync", "share-owner-store", "share-owner-lapsed", "store-offer", "store-subscribed"];

const withoutUpdater = (f) => ({
  ...f,
  ipc: Object.fromEntries(Object.entries(f.ipc).filter(([cmd]) => !cmd.startsWith("plugin:updater|") && !cmd.startsWith("plugin:process|"))),
});

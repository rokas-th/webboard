import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LOG_STYLE, type IsoDate, type WeekStart } from "../../domain/dates";
import type { ItemId, LinkType, PersonId, Status } from "../../domain/model";
import { peopleOf } from "../../domain/people";
import { stepsOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { fs, testSession, type SeedItem, type TestSession, type TestSessionOpts } from "../../test/session";
import { rowContext, type RowContext } from "../list/columns";
import type { Matcher } from "../search/match";
import { BLANK_FILTER, filterCount, filterMatcher, isBlank, MAX_VALUES, NEXT_DAYS, passes, sameFilter, toggleValue, type FilterValue, type Only, type PlanFilter, type When } from "./filter";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const MONDAY: WeekStart = 1;
const SUNDAY: WeekStart = 7;

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (seed: readonly SeedItem[], opts: TestSessionOpts = {}): Promise<TestSession> => {
  const t = await testSession(seed, opts);
  sessions.push(t.session);
  return t;
};

const contextOf = (session: PlanSession, me: PersonId | null = null): RowContext => rowContext(session.view(), (id) => session.note(id).toString(), me, LOG_STYLE);

const ctxOf = async (seed: readonly SeedItem[], opts: TestSessionOpts = {}): Promise<RowContext> => contextOf((await made(seed, opts)).session);

const filter = (over: Partial<PlanFilter>): PlanFilter => ({ ...BLANK_FILTER, ...over });

const tasksOf = (ctx: RowContext): ItemId[] => [...ctx.outline.keys()].filter((id) => ctx.view.derived.status.has(id));

const fitting = (ctx: RowContext, over: Partial<PlanFilter>, week: WeekStart = MONDAY): ItemId[] => tasksOf(ctx).filter((id) => passes(ctx, filter(over), week, id));

const matcherOf = (ctx: RowContext, over: Partial<PlanFilter>): Matcher => {
  const match = filterMatcher(ctx, filter(over), MONDAY);
  if (match === null) throw new Error("no matcher");
  return match;
};

const CREW_SEED: readonly SeedItem[] = [
  { id: "g", name: "Site", kind: "group" },
  { id: "a", name: "Pour", parent: "g", start: "2026-11-02", dur: 2 },
  { id: "b", name: "Bolt", parent: "g", start: "2026-11-10", dur: 3, deps: [fs("a")] },
  { id: "c", name: "Crane", start: "2026-11-11", dur: 1, status: "done", progress: 100 },
  { id: "m", name: "Dome set", kind: "milestone", start: "2026-11-16" },
  { id: "u", name: "Undated", horizon: "next" },
  { id: "x", name: "Orphan", horizon: "now" },
];

interface Crew {
  session: PlanSession;
  ctx: RowContext;
  ids: Readonly<Record<string, PersonId>>;
}

const crewOf = async (): Promise<Crew> => {
  const t = await made(CREW_SEED);
  const people = [
    ["Mira Okafor", "MO"],
    ["Ana Ruiz", "AR"],
    ["Dana Lee", "DL"],
  ];
  act(() => {
    people.forEach(([name, initials]) => {
      t.session.apply({ t: "person", op: "add", name, initials, colour: "sky", after: peopleOf(t.session.view().plan).map((p) => p.id).pop() ?? null });
    });
    t.session.apply({ t: "step", op: "add", name: "QA", colour: "lime", after: "later" });
  });
  const ids: Readonly<Record<string, PersonId>> = Object.fromEntries(peopleOf(t.session.view().plan).map((p) => [p.initials, p.id]));
  act(() => {
    t.session.apply({ t: "assign", items: ["a", "b"], person: ids.AR });
    t.session.apply({ t: "assign", items: ["b"], person: ids.MO });
  });
  const qa = stepsOf(t.session.view().plan).find((s) => s.name === "QA");
  if (qa === undefined) throw new Error("no QA step");
  const phone = await t.peer("iphone");
  sessions.push(phone.session);
  phone.session.apply({ t: "assign", items: ["m"], person: ids.DL });
  phone.session.apply({ t: "toStep", items: ["x"], step: qa.id });
  act(() => {
    t.session.apply({ t: "person", op: "remove", person: ids.DL, to: null });
    t.session.apply({ t: "step", op: "delete", step: qa.id, to: null });
    phone.sync();
  });
  return { session: t.session, ctx: contextOf(t.session), ids };
};

describe("dates", () => {
  const day = (id: string, start: IsoDate, over: Partial<SeedItem> = {}): SeedItem => ({ id, name: id, start, dur: 1, ...over });

  const EVERY_DAY: TestSessionOpts["calendar"] = { workdays: [1, 2, 3, 4, 5, 6, 7] };

  const WEEK: readonly SeedItem[] = [
    day("sat7", "2026-11-07"),
    day("sun8", "2026-11-08"),
    day("mon9", "2026-11-09"),
    day("sat14", "2026-11-14"),
    day("sun15", "2026-11-15"),
    day("mon16", "2026-11-16"),
    day("intoMon", "2026-11-07", { dur: 3 }),
    day("across", "2026-11-01", { dur: 40 }),
    day("ready", "2026-11-11", { status: "done", progress: 100 }),
    { id: "mark", name: "mark", kind: "milestone", start: "2026-11-15" },
    { id: "undated", name: "undated" },
  ];

  it("runs this week from Monday to Sunday, first and last day included, done tasks too", async () => {
    const ctx = await ctxOf(WEEK, { today: "2026-11-11", calendar: EVERY_DAY });
    expect(fitting(ctx, { when: "now" }, MONDAY)).toEqual(["mon9", "sat14", "sun15", "intoMon", "across", "ready", "mark"]);
  });

  it("runs this week from Sunday to Saturday when the week starts on Sunday", async () => {
    const ctx = await ctxOf(WEEK, { today: "2026-11-11", calendar: EVERY_DAY });
    expect(fitting(ctx, { when: "now" }, SUNDAY)).toEqual(["sun8", "mon9", "sat14", "intoMon", "across", "ready"]);
  });

  it("takes a Sunday as the last day of a Monday week and the first of a Sunday week", async () => {
    const ctx = await ctxOf(WEEK, { today: "2026-11-15", calendar: EVERY_DAY });
    expect(fitting(ctx, { when: "now" }, MONDAY)).toContain("mon9");
    expect(fitting(ctx, { when: "now" }, MONDAY)).not.toContain("mon16");
    expect(fitting(ctx, { when: "now" }, SUNDAY)).toContain("mon16");
    expect(fitting(ctx, { when: "now" }, SUNDAY)).not.toContain("sat14");
  });

  it("starts in the next 30 days from today up to and including today + 30", async () => {
    const ctx = await ctxOf(
      [
        day("yesterday", "2026-11-08", { dur: 5 }),
        day("today", "2026-11-09"),
        day("last", "2026-12-09"),
        day("after", "2026-12-10"),
        day("ready", "2026-11-20", { status: "done", progress: 100 }),
        { id: "mark", name: "mark", kind: "milestone", start: "2026-12-09" },
        { id: "undated", name: "undated" },
      ],
      { today: "2026-11-09", calendar: EVERY_DAY },
    );
    expect(NEXT_DAYS).toBe(30);
    expect(fitting(ctx, { when: "next" })).toEqual(["today", "last", "ready", "mark"]);
  });

  it("is late when the end lies before today and the task is not done", async () => {
    const ctx = await ctxOf(
      [
        day("late", "2026-11-06", { dur: 3 }),
        day("endsToday", "2026-11-07", { dur: 3 }),
        day("ready", "2026-11-02", { status: "done", progress: 100 }),
        { id: "mark", name: "mark", kind: "milestone", start: "2026-11-08" },
        { id: "undated", name: "undated" },
      ],
      { today: "2026-11-09", calendar: EVERY_DAY },
    );
    expect(fitting(ctx, { when: "late" })).toEqual(["late", "mark"]);
  });

  it("keeps an undated task under any dates only", async () => {
    const ctx = await ctxOf([{ id: "undated", name: "undated" }]);
    const whens: readonly When[] = ["any", "now", "next", "late"];
    expect(whens.map((when) => fitting(ctx, { when }).length)).toEqual([1, 0, 0, 0]);
  });
});

describe("only", () => {
  it("narrows to each state, Mine empty without a me", async () => {
    const { ctx } = await crewOf();
    const shown = (only: Only): ItemId[] => fitting(ctx, { only });
    expect({ any: shown("any"), open: shown("open"), soon: shown("soon"), blocked: shown("blocked"), unscheduled: shown("unscheduled"), done: shown("done"), mine: shown("mine") }).toEqual({
      any: ["a", "b", "c", "m", "u", "x"],
      open: ["a", "b", "m", "u", "x"],
      soon: ["b", "m"],
      blocked: ["b"],
      unscheduled: ["u", "x"],
      done: ["c"],
      mine: [],
    });
  });

  it.each<[LinkType, { todo: boolean; doing: boolean; done: boolean }]>([
    ["FS", { todo: true, doing: true, done: false }],
    ["FF", { todo: true, doing: true, done: false }],
    ["SS", { todo: true, doing: false, done: false }],
    ["SF", { todo: true, doing: false, done: false }],
  ])("holds a task under Blocked by the rule of its %s link", async (type, waits) => {
    const under = async (status: Status): Promise<boolean> => {
      const ctx = await ctxOf([
        { id: "p", name: "Pour", start: "2026-11-09", dur: 3, status, progress: status === "done" ? 100 : 0 },
        { id: "s", name: "Cure", start: "2026-11-09", dur: 3, deps: [{ from: "p", type, lag: 0 }] },
      ]);
      return fitting(ctx, { only: "blocked" }).includes("s");
    };
    expect({ todo: await under("todo"), doing: await under("doing"), done: await under("done") }).toEqual(waits);
  });

  it("ends Due soon seven working days on, across a weekend and a closure", async () => {
    const seed: readonly SeedItem[] = [
      { id: "past", name: "past", start: "2026-11-05", dur: 1 },
      { id: "today", name: "today", start: "2026-11-09", dur: 1 },
      { id: "wed", name: "wed", start: "2026-11-18", dur: 1 },
      { id: "thu", name: "thu", start: "2026-11-19", dur: 1 },
      { id: "fri", name: "fri", start: "2026-11-20", dur: 1 },
      { id: "mon", name: "mon", start: "2026-11-23", dur: 1 },
    ];
    expect(fitting(await ctxOf(seed), { only: "soon" })).toEqual(["today", "wed"]);
    const closed = await ctxOf(seed, { calendar: { closures: new Map([["c1", { id: "c1", from: "2026-11-12", to: "2026-11-13", name: "Offsite" }]]) } });
    expect(fitting(closed, { only: "soon" })).toEqual(["today", "wed", "thu", "fri"]);
  });

  it("holds the open tasks of a live me under Mine, and nothing for any other me", async () => {
    const { session, ids } = await crewOf();
    act(() => {
      session.apply({ t: "assign", items: ["c", "u"], person: ids.AR });
    });
    const mine = (me: PersonId | null): ItemId[] => fitting(contextOf(session, me), { only: "mine" });
    expect([mine(ids.AR), mine(ids.MO), mine(null), mine(ids.DL), mine("nobody")]).toEqual([["a", "b", "u"], ["b"], [], [], []]);
  });
});

describe("values", () => {
  it("joins values of one field with or, and fields with and", async () => {
    const { ctx, ids } = await crewOf();
    const shown = (...values: readonly FilterValue[]): ItemId[] => fitting(ctx, { values });
    expect(shown({ f: "assignee", v: ids.MO })).toEqual(["b"]);
    expect(shown({ f: "assignee", v: ids.MO }, { f: "assignee", v: null })).toEqual(["b", "c", "m", "u", "x"]);
    expect(shown({ f: "assignee", v: null }, { f: "kind", v: "task" })).toEqual(["c", "u", "x"]);
    expect(shown({ f: "group", v: null }, { f: "kind", v: "milestone" })).toEqual(["m"]);
    expect(shown({ f: "step", v: null })).toEqual(["x"]);
    expect(shown({ f: "step", v: "next" })).toEqual(["u"]);
  });

  it("matches nothing by a removed person or step", async () => {
    const { ctx, ids } = await crewOf();
    expect(ctx.view.people.assignees.get("m")?.map((a) => a.kind)).toEqual(["former"]);
    expect(fitting(ctx, { values: [{ f: "assignee", v: ids.DL }] })).toEqual([]);
    expect(fitting(ctx, { values: [{ f: "step", v: "gone1" }] })).toEqual([]);
  });

  it("joins values, dates and state with and", async () => {
    const { ctx, ids } = await crewOf();
    const values: readonly FilterValue[] = [{ f: "assignee", v: ids.AR }];
    expect(fitting(ctx, { values, when: "late" })).toEqual(["a"]);
    expect(fitting(ctx, { values, when: "now", only: "blocked" })).toEqual(["b"]);
    expect(fitting(ctx, { values, when: "late", only: "blocked" })).toEqual([]);
  });
});

const NESTED: readonly SeedItem[] = [
  { id: "site", name: "Site", kind: "group" },
  { id: "pier", name: "Pier", kind: "group", parent: "site" },
  { id: "rebar", name: "Rebar", kind: "group", parent: "pier" },
  { id: "fence", name: "Fence", parent: "site", start: "2026-11-10", dur: 1 },
  { id: "tie", name: "Tie", parent: "rebar" },
  { id: "debut", name: "Debut", kind: "group" },
  { id: "night", name: "Opening night", kind: "milestone", parent: "debut", start: "2026-11-30" },
  { id: "bare", name: "Nothing yet", kind: "group" },
  { id: "loose", name: "Loose end" },
];

describe("groups", () => {
  it("covers every subgroup, and Not in a group only the top level", async () => {
    const ctx = await ctxOf(NESTED);
    const shown = (v: string | null): ItemId[] => fitting(ctx, { values: [{ f: "group", v }] }).sort();
    expect([shown("site"), shown("pier"), shown("rebar"), shown(null), shown("gone1")]).toEqual([["fence", "tie"], ["tie"], ["tie"], ["loose"], []]);
  });

  it("refuses a group, which only the matcher answers for", async () => {
    const ctx = await ctxOf(NESTED);
    expect(() => passes(ctx, filter({ when: "now" }), MONDAY, "site")).toThrow("Filter: site is a group");
  });

  it("matches a group while a live task or milestone at any depth below it passes", async () => {
    const t = await made(NESTED);
    const groups = (over: Partial<PlanFilter>): ItemId[] => ["site", "pier", "rebar", "debut", "bare"].filter(matcherOf(contextOf(t.session), over));
    expect(groups({ only: "unscheduled" })).toEqual(["site", "pier", "rebar"]);
    expect(groups({ values: [{ f: "kind", v: "milestone" }] })).toEqual(["debut"]);
    expect(groups({ only: "open" })).toEqual(["site", "pier", "rebar", "debut"]);
    act(() => {
      t.session.apply({ t: "trash", items: ["tie"] });
    });
    expect(groups({ only: "unscheduled" })).toEqual([]);
  });

  it("does not match a trashed group", async () => {
    const t = await made(NESTED);
    act(() => {
      t.session.apply({ t: "trash", items: ["site"] });
    });
    expect(matcherOf(contextOf(t.session), { only: "open" })("site")).toBe(false);
  });
});

describe("matcher and count", () => {
  it("gives null for a blank filter and answers as passes does for a task", async () => {
    const { ctx } = await crewOf();
    expect(filterMatcher(ctx, BLANK_FILTER, MONDAY)).toBeNull();
    expect(tasksOf(ctx).filter(matcherOf(ctx, { when: "now", only: "open" }))).toEqual(fitting(ctx, { when: "now", only: "open" }));
  });

  it("counts the live tasks and milestones, never a group", async () => {
    const { ctx } = await crewOf();
    expect(filterCount(ctx, matcherOf(ctx, { only: "open" }))).toEqual({ shown: 5, total: 6 });
    expect(filterCount(ctx, matcherOf(ctx, { values: [{ f: "group", v: "g" }] }))).toEqual({ shown: 2, total: 6 });
  });

  it("throws on an unknown item", async () => {
    const { ctx } = await crewOf();
    expect(() => matcherOf(ctx, { only: "open" })("nowhere")).toThrow("Filter: no item nowhere");
  });
});

describe("open delete choices", () => {
  const conflicted = async (): Promise<{ session: PlanSession; mira: PersonId }> => {
    const t = await made([
      { id: "S", name: "Sprint 4", kind: "group" },
      { id: "r", name: "Review", parent: "S", start: "2026-11-10", dur: 3 },
      { id: "x", name: "Other", start: "2026-11-16", dur: 2, status: "done", progress: 100 },
    ]);
    t.session.apply({ t: "person", op: "add", name: "Mira Okafor", initials: "MO", colour: "sky", after: null });
    const mira = peopleOf(t.session.view().plan)[0].id;
    const p = await t.peer("iphone");
    sessions.push(p.session);
    t.session.apply({ t: "trash", items: ["S"] });
    p.session.apply({ t: "rename", item: "r", name: "Review 2" });
    p.sync();
    return { session: t.session, mira };
  };

  it("lets a ghost pass everything without being counted", async () => {
    const { session } = await conflicted();
    const ctx = contextOf(session);
    expect(ctx.ghosts.has("r")).toBe(true);
    const over: Partial<PlanFilter> = { values: [{ f: "kind", v: "milestone" }], when: "late", only: "done" };
    expect(passes(ctx, filter(over), MONDAY, "r")).toBe(true);
    const match = matcherOf(ctx, over);
    expect([match("r"), match("x")]).toEqual([true, false]);
    expect(filterCount(ctx, match)).toEqual({ shown: 0, total: 1 });
  });

  it("lets a ghost pass Mine only while a live me is set", async () => {
    const { session, mira } = await conflicted();
    const mine = (me: PersonId | null): boolean => matcherOf(contextOf(session, me), { only: "mine" })("r");
    expect([mine(mira), mine(null), mine("nobody")]).toEqual([true, false, false]);
  });
});

describe("comparing and changing a filter", () => {
  const ada: FilterValue = { f: "assignee", v: "ada" };
  const noor: FilterValue = { f: "assignee", v: "noor" };

  it("is blank only without values, dates and state", () => {
    expect([isBlank(BLANK_FILTER), isBlank(filter({ values: [ada] })), isBlank(filter({ when: "now" })), isBlank(filter({ only: "open" }))]).toEqual([true, false, false, false]);
  });

  it("compares values in any order, and everything else as it is", () => {
    const both = filter({ values: [ada, noor], when: "now" });
    expect(sameFilter(both, filter({ values: [noor, ada], when: "now" }))).toBe(true);
    expect(sameFilter(both, filter({ values: [ada], when: "now" }))).toBe(false);
    expect(sameFilter(filter({ values: [ada], when: "now" }), both)).toBe(false);
    expect(sameFilter(both, filter({ values: [ada, { f: "group", v: "noor" }], when: "now" }))).toBe(false);
    expect(sameFilter(both, filter({ values: [ada, { f: "assignee", v: null }], when: "now" }))).toBe(false);
    expect(sameFilter(both, filter({ values: [ada, noor], when: "late" }))).toBe(false);
    expect(sameFilter(both, filter({ values: [ada, noor], when: "now", only: "open" }))).toBe(false);
  });

  it("adds a value, takes it out again and leaves the rest alone", () => {
    const one = toggleValue(filter({ when: "now" }), ada);
    if (one === null) throw new Error("refused");
    const two = toggleValue(one, { f: "assignee", v: null });
    if (two === null) throw new Error("refused");
    expect([one, two, toggleValue(two, ada)]).toEqual([
      { values: [ada], when: "now", only: "any" },
      { values: [ada, { f: "assignee", v: null }], when: "now", only: "any" },
      { values: [{ f: "assignee", v: null }], when: "now", only: "any" },
    ]);
  });

  it("refuses a value past the limit and still takes one out, also from a carried filter with one more", () => {
    const groups = (n: number): FilterValue[] => Array.from({ length: n }, (_, i) => ({ f: "group", v: `g${i}` }));
    expect(MAX_VALUES).toBe(32);
    expect(toggleValue(filter({ values: groups(31) }), ada)?.values).toHaveLength(32);
    expect(toggleValue(filter({ values: groups(32) }), ada)).toBeNull();
    expect(toggleValue(filter({ values: groups(33) }), ada)).toBeNull();
    expect(toggleValue(filter({ values: groups(33) }), { f: "group", v: "g0" })?.values).toHaveLength(32);
  });
});

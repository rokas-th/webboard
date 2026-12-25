import fc from "fast-check";
import { describe, expect, it } from "vitest";
import * as Y from "yjs";
import { logLabel } from "../actions/logLabel";
import { Refused } from "../actions/intents";
import { workCalendar, type Calendar, type WorkCalendar } from "../domain/calendar";
import { toDay, toIso, type Day, type IsoDate } from "../domain/dates";
import { derive } from "../domain/derive";
import { linkKey, scheduleOf, type Item, type ItemId, type Link, type PlanState } from "../domain/model";
import { earliest, endOf, startOf, type Sched } from "../domain/schedule";
import { projectBoard, stepModeOf, stepsOf } from "../domain/steps";
import { LogState } from "../log/state";
import type { Action, Write } from "../log/types";
import { childrenOf, outlineOf, projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import { stateWrites, validateWrite } from "../plan/units";
import { act } from "../test/act";
import { arbCalendar, arbPlan } from "../test/fixtures/arbitraries";
import { CH_ZH } from "../test/fixtures/calendars";
import { buildPlanCopy, copyRefusal, copySpan, copyState, hasDates, type CopyOptions, type CopyStamp } from "./copyPlan";
import { PlanDoc } from "./doc";
import { remap, type ImportResult } from "./file";

const TODAY = "2026-11-09";
const WEEK: Calendar = { region: null, workdays: [1, 2, 3, 4, 5], closures: new Map(), tuning: new Map(), holidays: new Map() };
const ALL: CopyOptions = { name: "MESA 1.0 copy", start: "2027-03-01", people: true, notes: true, progress: true };
const STAMP: CopyStamp = { dev: "dev-A", ses: "ses-A", now: 1000, lbl: "Copied from “MESA 1.0”" };

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const HEAD: readonly Write[] = [own("pn", "MESA 1.0"), own("cw", [1, 2, 3, 4, 5]), own("cr", null)];

interface Row {
  kind?: "task" | "milestone" | "group";
  start?: IsoDate | null;
  dur?: number;
  status?: string;
  progress?: number;
  horizon?: string;
  parent?: string | null;
  order?: string;
  trashed?: boolean;
}

const row = (id: ItemId, name: string, o: Row = {}): Write[] => {
  const kind = o.kind ?? "task";
  return [
    own(`e:${id}`, { k: kind, t: o.trashed ?? false }),
    own(`n:${id}`, name),
    own(`p:${id}`, [o.parent ?? null, o.order ?? "a0"]),
    ...(kind === "group" ? [] : [own(`s:${id}`, [o.start ?? null, kind === "milestone" ? 0 : (o.dur ?? 1), o.status ?? "todo", o.progress ?? 0, o.horizon ?? "later"])]),
  ];
};

const logOf = (actions: readonly Action[]): LogState => {
  const log = new LogState(planRules);
  expect(log.add(actions).refused).toEqual([]);
  return log;
};

const planOf = (...writes: (Write | readonly Write[])[]): PlanState => projectPlan("source", logOf([act("a0", [], [...HEAD, ...writes.flat()])]));

const person = (n: string, i: string, o: string) => ({ n, i, c: "cyan", o });

const MESA = planOf(
  row("G1", "Mirror", { kind: "group", order: "a0" }),
  row("G2", "Optics", { kind: "group", parent: "G1", order: "a0" }),
  row("T1", "Grind the blank", { parent: "G2", order: "a0", start: "2026-11-09", dur: 3, status: "done", progress: 100, horizon: "now" }),
  row("T2", "Polish", { parent: "G2", order: "a1", start: "2026-11-17", dur: 2, status: "doing", progress: 40, horizon: "next" }),
  row("M1", "First light", { kind: "milestone", order: "a2", start: "2026-11-18" }),
  row("U1", "Write the manual", { order: "a3", dur: 4 }),
  row("S1", "Tune the drive", { order: "a4", start: "2026-11-14", dur: 2 }),
  row("X1", "Old mount", { order: "a5", start: "2026-10-05", dur: 5, trashed: true }),
  row("XG", "Old dome", { kind: "group", order: "a6", trashed: true }),
  row("XT", "Old door", { parent: "XG", order: "a0", start: "2026-10-01" }),
  own("r:T1", { "ticket:mesa#1": "abc" }),
  own("l:T1>T2", ["FS", 3]),
  own("l:T2>M1", ["FF", -1]),
  own("l:X1>T2", ["FS", 0]),
  own("l:T1>XT", ["SS", 0]),
  own("l:T1>ZZ", ["FS", 0]),
  own("b:B1", { name: "Kickoff", at: "2026-11-09", dates: { T1: { start: "2026-11-09", dur: 3 } } }),
  own("ws:next", { n: "Building", c: "amber", o: "a1", l: 3 }),
  own("ws:later", null),
  own("ws:check", { n: "Checking", c: "coral", o: "a2" }),
  own("wi:T1", "check"),
  own("wi:T2", "next"),
  own("wi:X1", "now"),
  own("wr:T1", 2),
  own("wr:T2", null),
  own("wr:X1", 1),
  own("pp:ada", person("Ada", "A", "a0")),
  own("pp:noor", person("Noor", "N", "a1")),
  own("pp:ilse", null),
  own("pa:T1", ["ada", "ilse"]),
  own("pa:T2", ["ilse"]),
  own("pa:X1", ["noor"]),
  own("pa:U1", null),
  own("pd", { dur: 5, dated: false, who: "ada", group: "G2", step: "check" }),
);

const NOTES: ReadonlyMap<ItemId, string> = new Map([
  ["G1", "ground in the shed"],
  ["G2", ""],
  ["T1", "check the grit"],
  ["T2", ""],
  ["M1", "wait for a clear night"],
  ["U1", ""],
  ["S1", ""],
  ["X1", "sold"],
  ["XG", ""],
  ["XT", ""],
]);

const LIVE = ["G1", "G2", "M1", "S1", "T1", "T2", "U1"];

const itemIn = (plan: PlanState, id: ItemId): Item => {
  const i = plan.items.get(id);
  if (i === undefined) throw new Error(`no item ${id}`);
  return i;
};

const startIn = (plan: PlanState, id: ItemId): IsoDate | null => scheduleOf(itemIn(plan, id)).start;

const copied = (o: Partial<CopyOptions> = {}, plan = MESA, target = WEEK): PlanState => copyState(plan, { ...ALL, ...o }, target);

const built = (o: Partial<CopyOptions> = {}, plan = MESA, target = WEEK): ImportResult => buildPlanCopy({ plan, notes: NOTES }, { ...ALL, ...o }, target, STAMP);

const columnsOf = (plan: PlanState) => projectBoard(plan, derive(plan, new Set(), TODAY)).columnOf;

const refusalOf = (f: () => unknown): string => {
  try {
    f();
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  throw new Error("nothing was refused");
};

const closed = (from: IsoDate, to: IsoDate): Calendar => ({ ...WEEK, closures: new Map([["C1", { id: "C1", from, to, name: "Site closed" }]]) });

describe("the dates of a copy", () => {
  const signed = (cal: WorkCalendar, a: Day, b: Day): number => (a <= b ? cal.workBetween(a, b) - 1 : 1 - cal.workBetween(b, a));

  const measures = (items: ReadonlyMap<ItemId, Sched>, links: readonly Link[], cal: WorkCalendar): number[] => {
    const at = (id: ItemId): Sched => {
      const s = items.get(id);
      if (s === undefined) throw new Error(`no item ${id}`);
      return s;
    };
    const first = Math.min(...[...items.values()].map((s) => startOf(s, cal)));
    return [
      ...[...items.values()].flatMap((s) => [signed(cal, first, startOf(s, cal)), signed(cal, first, endOf(s, cal))]),
      ...links.map((l) => signed(cal, cal.snapF(earliest(at(l.to), l, at(l.from), cal)), startOf(at(l.to), cal))),
    ];
  };

  const planFrom = (items: ReadonlyMap<ItemId, Sched>, links: readonly Link[], calendar: Calendar): PlanState => ({
    ...MESA,
    items: new Map(
      [...items.values()].map((s, n): [ItemId, Item] => [
        s.id,
        {
          id: s.id,
          kind: s.kind,
          name: s.id,
          trashed: false,
          schedule: { start: toIso(s.start), dur: s.dur, status: "todo", progress: 0, horizon: "later" },
          place: { parent: null, order: `a${String.fromCharCode(65 + n)}` },
          refs: {},
        },
      ]),
    ),
    links: new Map(links.map((l) => [linkKey(l.from, l.to), l])),
    calendar,
    workflow: { steps: new Map(), items: new Map(), ranks: new Map() },
    people: { persons: new Map(), assignees: new Map() },
    defaults: null,
  });

  it("keep every start, end and link slack in working days, for random plans and calendars", () => {
    const wrongByShift: number[] = [];
    fc.assert(
      fc.property(arbPlan, arbCalendar, arbCalendar, fc.integer({ min: toDay("2026-11-01"), max: toDay("2027-03-31") }), ({ view }, source, target, start) => {
        const links = view.links.filter((l) => view.items.has(l.from) && view.items.has(l.to));
        const plan = planFrom(view.items, links, source);
        const copy = copyState(plan, { ...ALL, start: toIso(start) }, target);
        const from = workCalendar(source);
        const to = workCalendar(target);
        const before = measures(view.items, links, from);
        const moved = new Map([...view.items.values()].map((s): [ItemId, Sched] => [s.id, { ...s, start: toDay(startIn(copy, s.id) ?? "") }]));
        expect(measures(moved, links, to)).toEqual(before);
        const first = Math.min(...[...view.items.values()].map((s) => startOf(s, from)));
        expect(Math.min(...[...moved.values()].map((s) => s.start))).toBe(to.snapF(start));
        const shifted = new Map([...view.items.values()].map((s): [ItemId, Sched] => [s.id, { ...s, start: s.start + to.snapF(start) - first }]));
        wrongByShift.push(measures(shifted, links, to).filter((x, n) => x !== before[n]).length);
      }),
      { numRuns: 300, seed: 20261225 },
    );
    expect(wrongByShift.filter((n) => n > 0).length).toBeGreaterThan(150);
  });

  it("step over a closure with a lag of 3 and of -2", () => {
    const plan = planOf(
      row("A", "Pour the pier", { order: "a0", start: "2026-11-09", dur: 3 }),
      row("B", "Mount the fork", { order: "a1", start: "2026-11-17", dur: 2 }),
      row("C", "Lay the cable", { order: "a2", start: "2026-11-17", dur: 2 }),
      own("l:A>B", ["FS", 3]),
      own("l:B>C", ["FS", -2]),
    );
    const target = closed("2027-03-03", "2027-03-05");
    const copy = copied({}, plan, target);
    expect(["A", "B", "C"].map((id) => startIn(copy, id))).toEqual(["2027-03-01", "2027-03-12", "2027-03-12"]);
    expect([...copy.links.values()].map((l) => [l.from, l.to, l.type, l.lag])).toEqual([
      ["A", "B", "FS", 3],
      ["B", "C", "FS", -2],
    ]);
    expect(derive(copy, new Set(), TODAY).conflicts).toEqual([]);
    expect(copySpan(plan, "2027-03-01", TODAY, target).range).toEqual({ from: "2027-03-01", to: "2027-03-15" });
  });

  it("move milestones and tasks on a day off, and leave undated tasks undated", () => {
    const copy = copied();
    expect(["T1", "T2", "M1", "U1", "S1"].map((id) => startIn(copy, id))).toEqual(["2027-03-01", "2027-03-09", "2027-03-10", null, "2027-03-08"]);
    expect(["T1", "T2", "M1", "U1", "S1"].map((id) => scheduleOf(itemIn(copy, id)).dur)).toEqual([3, 2, 0, 4, 2]);
  });

  it("begin on the next working day when the chosen start is a day off", () => {
    expect(startIn(copied({ start: "2027-02-27" }), "T1")).toBe("2027-03-01");
    expect(copySpan(MESA, "2027-02-27", TODAY, WEEK).range).toEqual({ from: "2027-03-01", to: "2027-03-10" });
  });

  it("refuse a start or an end past the last plan date", () => {
    expect(refusalOf(() => copied({ start: "2200-01-01" }))).toBe("Dates run from 1 Jan 1900 to 31 Dec 2199.");
    expect(refusalOf(() => copySpan(MESA, "1899-12-31", TODAY, WEEK))).toBe("Dates run from 1 Jan 1900 to 31 Dec 2199.");
    expect(refusalOf(() => copied({ start: "2199-12-26" }))).toBe("“First light” would move past 31 Dec 2199.");
    const long = planOf(row("A", "Survey the sky", { start: "2026-11-09", dur: 30 }));
    expect(refusalOf(() => copied({ start: "2199-12-02" }, long))).toBe("“Survey the sky” would move past 31 Dec 2199.");
    expect(refusalOf(() => copySpan(long, "2199-12-02", TODAY, WEEK))).toBe("“Survey the sky” would move past 31 Dec 2199.");
  });

  it("throw for a date that is none, and for a plan with dates and no start", () => {
    expect(() => copied({ start: "2027-02-30" })).toThrow(RangeError);
    expect(() => copied({ start: null })).toThrow("A copy of a plan with dates needs a start");
  });

  it("are none in a plan whose only dated item is in the Trash", () => {
    const plan = planOf(row("A", "Idea"), row("B", "Old mount", { order: "a1", start: "2026-11-09", trashed: true }));
    expect(hasDates(plan)).toBe(false);
    expect(hasDates(MESA)).toBe(true);
    expect(startIn(copied({ start: null }, plan), "A")).toBeNull();
    expect(copySpan(plan, null, TODAY, WEEK)).toEqual({ range: null, missing: [] });
  });

  it("name the years without holidays from today to the end, and always this year and the next", () => {
    const target: Calendar = { ...CH_ZH, holidays: new Map() };
    expect(copySpan(MESA, "2029-12-24", TODAY, target)).toEqual({ range: { from: "2029-12-24", to: "2030-01-02" }, missing: [2026, 2027, 2028, 2029, 2030] });
    expect(copySpan(MESA, "2025-02-03", TODAY, target).missing).toEqual([2025, 2026, 2027]);
    expect(copySpan(planOf(row("A", "Idea")), null, TODAY, target).missing).toEqual([2026, 2027]);
    expect(copySpan(MESA, "2027-03-01", TODAY, CH_ZH).missing).toEqual([]);
  });
});

describe("what a copy keeps", () => {
  it("groups, order, names and refs", () => {
    const copy = copied();
    expect(outlineOf(copy).map((o) => [...o.path, o.item.name])).toEqual(outlineOf(MESA).map((o) => [...o.path, o.item.name]));
    expect([...copy.items.values()].map((i) => i.place)).toEqual(LIVE.map((id) => itemIn(MESA, id).place));
    expect(itemIn(copy, "T1").refs).toEqual({ "ticket:mesa#1": "abc" });
    expect(copy.name).toBe("MESA 1.0 copy");
  });

  it("the row order of siblings that share an order key", () => {
    const names = ["Ash", "Birch", "Cedar", "Elm", "Fir", "Holly", "Larch", "Maple"];
    const plan = planOf(
      row("G", "Trees", { kind: "group" }),
      names.map((name, n) => row(`N${n}`, name, { parent: "G", order: "a1" })).flat(),
      row("Z", "Last", { parent: "G", order: "a2" }),
    );
    const r = buildPlanCopy({ plan, notes: new Map() }, { ...ALL, start: null, notes: false }, WEEK, STAMP);
    expect(outlineOf(projectPlan(r.planId, logOf([r.action]))).map((o) => o.item.name)).toEqual(["Trees", ...names, "Last"]);
  });

  it("nothing from the Trash, and no baselines", () => {
    const copy = copied();
    expect([...copy.items.keys()]).toEqual(LIVE);
    expect(copy.baselines.size).toBe(0);
    expect([...copy.workflow.items.keys(), ...copy.workflow.ranks.keys(), ...copy.people.assignees.keys()].filter((id) => !LIVE.includes(id))).toEqual([]);
  });

  it("only links with two live ends, type and lag unchanged", () => {
    expect([...copied().links.values()]).toEqual([
      { from: "T1", to: "T2", type: "FS", lag: 3 },
      { from: "T2", to: "M1", type: "FF", lag: -1 },
    ]);
  });

  it("the defaults, without a group in the Trash", () => {
    expect(copied().defaults).toEqual({ dur: 5, dated: false, who: "ada", group: "G2", step: "check" });
    const plan: PlanState = { ...MESA, defaults: { dur: 5, dated: false, who: null, group: "XG", step: null } };
    expect(copied({}, plan).defaults).toEqual({ dur: 5, dated: false, who: null, group: null, step: null });
    expect(copied({}, { ...MESA, defaults: null }).defaults).toBeNull();
  });

  it("steps with their colours, limits and the removed built-in step", () => {
    const copy = copied();
    expect(copy.workflow.steps).toEqual(MESA.workflow.steps);
    expect(copy.workflow.steps.get("later")).toBeNull();
    expect(stepsOf(copy)).toEqual(stepsOf(MESA));
  });

  it("the target calendar, as it is", () => {
    const target = closed("2027-03-03", "2027-03-05");
    expect(copied({}, MESA, target).calendar).toBe(target);
  });

  it("no empty name", () => {
    expect(refusalOf(() => copied({ name: "  " }))).toBe("The name is empty. Type at least one character.");
    expect(copied({ name: " MESA 1.1 " }).name).toBe("MESA 1.1");
  });
});

describe("people in a copy", () => {
  it("come along without those who were removed", () => {
    const copy = copied({ people: true });
    expect([...copy.people.persons.keys()]).toEqual(["ada", "noor"]);
    expect([...copy.people.assignees]).toEqual([["T1", ["ada"]]]);
    const removed: PlanState = { ...MESA, defaults: { dur: 5, dated: false, who: "ilse", group: null, step: null } };
    expect(copied({ people: true }, removed).defaults?.who).toBeNull();
  });

  it("stay behind when they are not taken", () => {
    const copy = copied({ people: false });
    expect(copy.people).toEqual({ persons: new Map(), assignees: new Map() });
    expect(copy.defaults).toEqual({ dur: 5, dated: false, who: null, group: "G2", step: "check" });
  });
});

describe("progress in a copy", () => {
  const stateIn = (plan: PlanState, id: ItemId) => {
    const s = scheduleOf(itemIn(plan, id));
    return [s.status, s.progress, s.horizon];
  };

  it("stays as it is when it is taken", () => {
    const copy = copied({ progress: true });
    expect(["T1", "T2", "U1"].map((id) => stateIn(copy, id))).toEqual([
      ["done", 100, "now"],
      ["doing", 40, "next"],
      ["todo", 0, "later"],
    ]);
    expect([...copy.workflow.ranks]).toEqual([
      ["T1", 2],
      ["T2", null],
    ]);
    expect([...copy.workflow.items]).toEqual([
      ["M1", "later"],
      ["S1", "later"],
      ["T1", "check"],
      ["T2", "next"],
      ["U1", "later"],
    ]);
    expect(columnsOf(copy)).toEqual(columnsOf(MESA));
  });

  it("starts again in the first open step when it is not", () => {
    const copy = copied({ progress: false });
    expect(["T1", "T2", "U1"].map((id) => stateIn(copy, id))).toEqual([
      ["todo", 0, "now"],
      ["todo", 0, "next"],
      ["todo", 0, "later"],
    ]);
    expect(copy.workflow.ranks.size).toBe(0);
    expect([...new Set(copy.workflow.items.values())]).toEqual(["now"]);
    expect([...copy.workflow.items.keys()]).toEqual(["M1", "S1", "T1", "T2", "U1"]);
  });

  it("skips a first step that completes items, and is refused without an open step", () => {
    const plan = planOf(row("A", "Survey"), own("ws:now", { n: "Finished", c: "lime", o: "a0", d: true }), own("ws:done", null));
    expect(copied({ start: null, progress: false }, plan).workflow.items.get("A")).toBe("next");
    const none = planOf(row("A", "Survey"), own("ws:now", null), own("ws:next", null), own("ws:later", null));
    expect(refusalOf(() => copied({ start: null, progress: false }, none))).toBe("This plan has no step for new items. Add a step first.");
    expect(copied({ start: null, progress: true }, none).workflow.items.get("A")).toBe("later");
  });

  it("writes no step in a plan that follows dates", () => {
    const plan = planOf(row("A", "Survey", { horizon: "next" }));
    [true, false].forEach((progress) => {
      const copy = copied({ start: null, progress }, plan);
      expect(stepModeOf(copy)).toBe("dates");
      expect(stateIn(copy, "A")).toEqual(["todo", 0, "next"]);
    });
  });

  it("keeps steps, and every card in its column, when only items in the Trash have one", () => {
    const plan = planOf(
      row("A", "Survey", { order: "a0", start: "2026-11-09", horizon: "later" }),
      row("B", "Build", { order: "a1", horizon: "next" }),
      row("X", "Old mount", { order: "a2", trashed: true }),
      own("wi:X", "now"),
    );
    expect(stepModeOf(plan)).toBe("steps");
    const on = copied({ progress: true }, plan);
    expect(stepModeOf(on)).toBe("steps");
    expect(columnsOf(on)).toEqual(columnsOf(plan));
    const off = copied({ progress: false }, plan);
    expect(stepModeOf(off)).toBe("steps");
    expect([...columnsOf(off).values()]).toEqual(["now", "now"]);
  });
});

describe("the action of a copy", () => {
  it("is one valid first action with the stamp and no meta", () => {
    const { planId, action } = built();
    expect(action).toMatchObject({ dev: "dev-A", ses: "ses-A", at: 1000, par: [], lbl: "Copied from “MESA 1.0”" });
    expect("meta" in action).toBe(false);
    expect(planId).not.toBe(MESA.id);
    action.w.forEach((w) => {
      expect(w.c).toBe("own");
      expect(() => validateWrite(w)).not.toThrow();
    });
  });

  it("reads back as the expected plan", () => {
    [ALL, { ...ALL, people: false, progress: false }].forEach((o) => {
      const { planId, action } = built(o);
      expect(projectPlan(planId, logOf([action]))).toEqual(remap(copied(o), planId).plan);
    });
  });

  it("gives every item a new id", () => {
    const { idMap, planId, action } = built();
    const made = projectPlan(planId, logOf([action]));
    expect([...made.items.keys()].filter((id) => MESA.items.has(id))).toEqual([]);
    expect(new Set(made.items.keys())).toEqual(new Set(LIVE.map((id) => idMap.get(id))));
    expect(childrenOf(made, null).map((i) => i.name)).toEqual(["Mirror", "First light", "Write the manual", "Tune the drive"]);
  });

  it("comes with a note for every item, empty when notes are not taken", () => {
    const withNotes = built({ notes: true });
    expect(LIVE.map((id) => withNotes.notes.get(withNotes.idMap.get(id) ?? ""))).toEqual(["ground in the shed", "", "wait for a clear night", "", "check the grit", "", ""]);
    expect([...withNotes.newNotes]).toEqual([...withNotes.notes.keys()]);
    expect(withNotes.notes.size).toBe(LIVE.length);
    const without = built({ notes: false });
    expect([...without.notes.values()]).toEqual(LIVE.map(() => ""));
    const doc = new PlanDoc(new Y.Doc());
    doc.append(without.action, without.newNotes);
    expect(without.newNotes.map((id) => doc.note(id).toString())).toEqual(LIVE.map(() => ""));
  });

  it("is not built when notes are taken and the source lacks one", () => {
    const notes = new Map([...NOTES].filter(([id]) => id !== "U1"));
    expect(() => buildPlanCopy({ plan: MESA, notes }, ALL, WEEK, STAMP)).toThrow("no note for item U1");
    expect([...buildPlanCopy({ plan: MESA, notes }, { ...ALL, notes: false }, WEEK, STAMP).notes.values()]).toEqual(LIVE.map(() => ""));
  });

  it("leaves the source as it was", () => {
    const encoded = () => JSON.stringify([stateWrites(MESA, "own", (id) => itemIn(MESA, id).trashed), [...NOTES]]);
    const before = encoded();
    built();
    built({ people: false, notes: false, progress: false });
    expect(encoded()).toBe(before);
  });

  it("has labels that name where the plan came from", () => {
    expect(logLabel.copied("MESA 1.0")).toBe("Copied from “MESA 1.0”");
    expect(logLabel.fromTemplate("Night run")).toBe("Created from the template “Night run”");
  });
});

describe("copyRefusal", () => {
  const FINE = { unreadable: [], newer: false, pending: 0 };
  const UNREADABLE = "This plan holds changes this version of WebBoard cannot read, so a copy would miss them. Update WebBoard, then try again.";
  const PENDING = "This plan is still waiting for changes from another device, so a copy would miss them. Try again when it has synced.";

  it("refuses a plan that is not complete here", () => {
    expect(copyRefusal(FINE)).toBeNull();
    expect(copyRefusal({ ...FINE, unreadable: [{ id: "a1", message: "?" }] })).toBe(UNREADABLE);
    expect(copyRefusal({ ...FINE, newer: true })).toBe(UNREADABLE);
    expect(copyRefusal({ ...FINE, pending: 1 })).toBe(PENDING);
    expect(copyRefusal({ ...FINE, newer: true, pending: 1 })).toBe(UNREADABLE);
  });
});

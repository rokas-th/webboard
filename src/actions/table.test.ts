import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { regionKey, type Calendar, type HolidayYear } from "../domain/calendar";
import { derive } from "../domain/derive";
import type { Item, Link, PlanState } from "../domain/model";
import { peopleOf, storedAssigneesOf } from "../domain/people";
import { wouldLoop } from "../domain/schedule";
import { stepModeOf, stepsOf } from "../domain/steps";
import { guessColumns } from "../import/table/columns";
import { readRows, type ReadTable } from "../import/table/read";
import { parseTable } from "../import/table/text";
import { applyWrites, outlineOf } from "../plan/project";
import { validateWrite } from "../plan/units";
import type { PlanSession } from "../store/session";
import { CH_ZH, CH_ZH_2027, holidayDay, holidayYear } from "../test/fixtures/calendars";
import { fs, testSession, type SeedItem, type TestSessionOpts } from "../test/session";
import { Refused } from "./intents";
import { MAX_GROUP_LEVELS, placeRows, type Placed, type PlacedRow } from "./table";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const opened = async (seed: readonly SeedItem[], opts?: TestSessionOpts): Promise<PlanSession> => {
  const t = await testSession(seed, opts);
  sessions.push(t.session);
  return t.session;
};

const read = (...lines: readonly string[]): ReadTable => {
  const t = parseTable(lines.join("\n"));
  if (t === null) throw new Error("the test has no table");
  return readRows(t, guessColumns(t.head), "dmy");
};

interface Outcome {
  placed: Placed;
  plan: PlanState;
  texts: readonly string[];
  outline: readonly string[];
  item(name: string): Item;
  who(name: string): readonly string[];
  step(name: string): string | undefined;
}

const outcome = (s: PlanSession, table: ReadTable, o: { into?: "new" | "this"; cached?: (region: string, year: number) => HolidayYear | null } = {}): Outcome => {
  const placed = placeRows({ view: s.view(), into: o.into ?? "this", cachedHolidays: o.cached ?? (() => null) }, table);
  placed.writes.forEach(validateWrite);
  const plan = applyWrites(s.view().plan, placed.writes);
  const item = (name: string): Item => {
    const hits = [...plan.items.values()].filter((i) => i.name === name && placed.newNotes.includes(i.id));
    if (hits.length !== 1) throw new Error(`${hits.length} new items are named ${name}`);
    return hits[0];
  };
  return {
    placed,
    plan,
    texts: placed.problems.map((p) => p.text),
    outline: outlineOf(plan).map(({ item: i, path }) => [...path, i.name].join(" › ")),
    item,
    who: (name) => {
      const ids = storedAssigneesOf(plan, item(name).id);
      return peopleOf(plan).filter((p) => ids.includes(p.id)).map((p) => p.name);
    },
    step: (name) => {
      const stored = plan.workflow.items.get(item(name).id);
      return stepsOf(plan).find((x) => x.id === stored)?.name;
    },
  };
};

const cellsOf = (rows: readonly PlacedRow[]): string[][] => rows.map(({ cells: c }) => [c.name, c.group, c.step, c.who, c.start, c.days]);

const SEED: readonly SeedItem[] = [
  { id: "site", name: "Site", kind: "group" },
  { id: "road", name: "Access road", parent: "site", start: "2026-11-09", dur: 5 },
  { id: "dome", name: "Dome", kind: "group" },
];

const person = (s: PlanSession, name: string): void => {
  const known = peopleOf(s.view().plan);
  s.apply({ t: "person", op: "add", name, initials: name.slice(0, 1), colour: "cyan", after: known.length === 0 ? null : known[known.length - 1].id });
};

const stepped = async (): Promise<PlanSession> => {
  const s = await opened(SEED);
  s.apply({ t: "step", op: "add", name: "Doing", colour: "sky", after: "now" });
  s.apply({ t: "step", op: "add", name: "Review", colour: "amber", after: "now" });
  return s;
};

describe("placeRows: groups and order", () => {
  it("reuses groups without case, creates missing levels, and keeps the order of the table after what is there", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Group", "Fence;site", "Slit;Dome › Shutter", "Gate;Site", "Motor;dome › SHUTTER", "Loose end;"));
    expect(o.outline).toEqual(["Site", "Site › Access road", "Site › Fence", "Site › Gate", "Dome", "Dome › Shutter", "Dome › Shutter › Slit", "Dome › Shutter › Motor", "Imported", "Imported › Loose end"]);
    expect(o.placed.newNotes).toHaveLength(7);
    expect(cellsOf(o.placed.rows)[3]).toEqual(["Motor", "Dome › Shutter", "Later", "", "", "1"]);
  });

  it("puts a row without a group at the top level of a new plan", async () => {
    const s = await opened([]);
    expect(outcome(s, read("Task;Group", "Loose end;", "Fence;Site"), { into: "new" }).outline).toEqual(["Loose end", "Site", "Site › Fence"]);
  });

  it("never uses a group in the Trash, and says when two have the same path", async () => {
    const s = await opened([...SEED, { id: "site2", name: "Site", kind: "group" }, { id: "pier", name: "Pier", kind: "group", parent: "site2" }]);
    s.apply({ t: "trash", items: ["dome"] });
    const o = outcome(s, read("Task;Group", "Slit;Dome", "Fence;Site", "Rebar;Site › Pier"));
    expect(o.item("Slit").place.parent).not.toBe("dome");
    expect([o.item("Fence").place.parent, o.item("Rebar").place.parent]).toEqual(["site", "pier"]);
    expect(o.texts).toEqual(['This plan has 2 groups called "Site". The tasks go into the first one.']);
  });
});

describe("placeRows: groups whose names hold the separator", () => {
  const JOINED: readonly SeedItem[] = [...SEED, { id: "slit", name: "Dome › Shutter", kind: "group" }];

  it("finds a group by the whole cell before it reads levels", async () => {
    const s = await opened(JOINED);
    const o = outcome(s, read("Task;Group", "Motor;dome › SHUTTER", "Rail;Dome › Shutter › Rails", "Rebar;Dome › Pier"));
    expect(o.item("Motor").place.parent).toBe("slit");
    expect(o.outline).toEqual([
      "Site",
      "Site › Access road",
      "Dome",
      "Dome › Pier",
      "Dome › Pier › Rebar",
      "Dome › Shutter",
      "Dome › Shutter › Motor",
      "Dome › Shutter › Rails",
      "Dome › Shutter › Rails › Rail",
    ]);
    expect(o.placed.newNotes).toHaveLength(5);
    expect(o.texts).toEqual([]);
  });

  it("finds a group whose name leaves empty levels or wide spaces", async () => {
    const s = await opened([...SEED, { id: "odd", name: "Dome ›  › Pier", kind: "group" }]);
    expect(outcome(s, read("Task;Group", "Rebar;Dome ›  › Pier")).item("Rebar").place.parent).toBe("odd");
  });

  it("says when a joined name and two levels read the same", async () => {
    const s = await opened([...JOINED, { id: "inner", name: "Shutter", kind: "group", parent: "dome" }]);
    const o = outcome(s, read("Task;Group", "Motor;Dome › Shutter"));
    expect(o.item("Motor").place.parent).toBe("inner");
    expect(o.texts).toEqual(['This plan has 2 groups called "Dome › Shutter". The tasks go into the first one.']);
  });
});

describe("placeRows: deep groups", () => {
  const levels = (n: number): string[] => Array.from({ length: n }, (_, i) => `L${i + 1}`);
  const table = (n: number): ReadTable => read("Task;Group", `a;${levels(n).join(" › ")}`);
  const tooDeep = (n: string): string => `Row 2, "a": the group has ${n} levels, but WebBoard imports up to ${MAX_GROUP_LEVELS}, so the group is left out.`;

  it("takes as many levels as the limit and refuses one more", async () => {
    const s = await opened(SEED);
    const most = outcome(s, table(MAX_GROUP_LEVELS));
    expect(most.placed.newNotes).toHaveLength(MAX_GROUP_LEVELS + 1);
    expect(most.texts).toEqual([]);
    const over = outcome(s, table(MAX_GROUP_LEVELS + 1));
    expect(over.outline).toContain("Imported › a");
    expect(over.placed.newNotes).toHaveLength(2);
    expect(over.placed.problems).toEqual([{ n: 2, text: tooDeep(String(MAX_GROUP_LEVELS + 1)) }]);
  });

  it("refuses thousands of levels with a sentence, in this plan and in a new one", async () => {
    const s = await opened(SEED);
    const deep = table(3000);
    expect(outcome(s, deep).texts).toEqual([tooDeep("3,000")]);
    const fresh = outcome(await opened([]), deep, { into: "new" });
    expect([fresh.outline, fresh.texts]).toEqual([["a"], [tooDeep("3,000")]]);
  });

  it("still finds a deeper group that the plan has", async () => {
    const names = levels(MAX_GROUP_LEVELS + 3);
    const s = await opened(names.map((name, i): SeedItem => ({ id: name, name, kind: "group", ...(i === 0 ? {} : { parent: names[i - 1] }) })));
    const o = outcome(s, table(names.length));
    expect(o.item("a").place.parent).toBe(names[names.length - 1]);
    expect(o.texts).toEqual([]);
  });
});

describe("placeRows: people", () => {
  const head = "Task;Person";
  const rows = (...cells: readonly string[]): ReadTable => read("Task\tPerson", ...cells.map((c, i) => `t${i + 1}\t${c}`));

  it("matches people without case and adds the others once, at the end, with their own colours", async () => {
    const s = await opened(SEED);
    person(s, "Ada");
    const o = outcome(s, rows("ada; Noor", "Noor;Ilse", "Ada; Ada"));
    expect([o.who("t1"), o.who("t2"), o.who("t3")]).toEqual([["Ada", "Noor"], ["Noor", "Ilse"], ["Ada"]]);
    expect(peopleOf(o.plan).map((p) => [p.name, p.initials, p.colour])).toEqual([["Ada", "A", "cyan"], ["Noor", "N", "violet"], ["Ilse", "I", "magenta"]]);
    expect(o.texts).toEqual(["New in this plan: Noor, Ilse. They are added as people."]);
    expect(outcome(s, rows("Noor"), { into: "new" }).texts).toEqual(["People added: Noor."]);
    expect(cellsOf(o.placed.rows)[0][3]).toBe("Ada, Noor");
  });

  it("splits at a comma only when a part is known, else reads one person and says so", async () => {
    const s = await opened(SEED);
    person(s, "Ada");
    person(s, "Hopper, Grace");
    const o = outcome(s, rows("Ada, Noor", "Ilse", "Ilse, Mira", "Lovelace, Ann", "Hopper, Grace"));
    expect(["t1", "t3", "t4", "t5"].map(o.who)).toEqual([["Ada", "Noor"], ["Ilse", "Mira"], ["Lovelace, Ann"], ["Hopper, Grace"]]);
    expect(o.texts[0]).toBe('Row 5, "t4": “Lovelace, Ann” is read as one person. Put a semicolon between several people.');
  });

  it("assigns eight people at most, and leaves out removed people and names that are too long", async () => {
    const s = await opened(SEED);
    const o = outcome(s, rows("a;b;c;d;e;f;g;h;i", `Former: Dana; Former person; Ada; ${"x".repeat(65)}`));
    expect(o.who("t1")).toEqual(["a", "b", "c", "d", "e", "f", "g", "h"]);
    expect(o.who("t2")).toEqual(["Ada"]);
    expect(peopleOf(o.plan).map((p) => p.name)).not.toContain("i");
    expect(o.texts.slice(0, 4)).toEqual([
      'Row 2, "t1": more than 8 people; only the first 8 are assigned.',
      'Row 3, "t2": "Dana" was removed from the exported plan and is not assigned.',
      'Row 3, "t2": "Former person" was removed from the exported plan and is not assigned.',
      `Row 3, "t2": the name "${"x".repeat(65)}" is longer than 64 characters and is left out.`,
    ]);
  });

  it("reads each line of a cell as people of their own", async () => {
    const s = await opened(SEED);
    person(s, "Ada");
    const o = outcome(s, read("Task;Person", 't1;"Ada\nNoor"', 't2;"Ilse,\r\nMira"', 't3;"Lovelace, Ann\nAda"', 't4;",\nAda;\n"'));
    expect(["t1", "t2", "t3", "t4"].map(o.who)).toEqual([["Ada", "Noor"], ["Ilse", "Mira"], ["Ada", "Lovelace, Ann"], ["Ada"]]);
    expect(o.texts).toEqual(["New in this plan: Noor, Ilse, Mira, Lovelace, Ann. They are added as people."]);
  });

  it("does not take a cell with several lines for a person who stands alone", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Person", 't1;"Ada\nNoor"', "t2;Ada Noor, Ilse"));
    expect(o.who("t2")).toEqual(["Ada Noor, Ilse"]);
  });

  it("does not take over a person who was removed from the plan", async () => {
    const s = await opened(SEED);
    person(s, "Ada");
    const [old] = peopleOf(s.view().plan);
    s.apply({ t: "person", op: "remove", person: old.id, to: null });
    const o = outcome(s, read(head, "t1;Ada"));
    expect(o.who("t1")).toEqual(["Ada"]);
    expect(storedAssigneesOf(o.plan, o.item("t1").id)).not.toEqual([old.id]);
  });
});

describe("placeRows: steps and status", () => {
  const sched = (o: Outcome, name: string) => {
    const x = o.item(name).schedule;
    return x === null ? null : [x.status, x.progress, x.horizon];
  };

  it("keeps a dates-mode plan in dates mode and reads Now, Next and Later as the column of an undated task", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Step;Status", "a;Now;in progress", "b;Als Nächstes;", "c;Done;", "d;Finished;", "e;not started;", "f;Unfinished;", "g;Review;"));
    expect(stepModeOf(o.plan)).toBe("dates");
    expect(["a", "b", "c", "d", "e", "f", "g"].map((n) => sched(o, n))).toEqual([
      ["doing", 0, "now"],
      ["todo", 0, "next"],
      ["done", 100, "later"],
      ["done", 100, "later"],
      ["todo", 0, "later"],
      ["todo", 0, "later"],
      ["todo", 0, "later"],
    ]);
    expect(o.placed.rows.map((r) => r.cells.step)).toEqual(["Now", "Next", "Done", "Done", "Later", "Later", "Later"]);
    expect(o.texts).toEqual(["The steps Unfinished, Review are not in this plan. Their tasks count as not started."]);
  });

  it("leaves the status to the other columns when the plan has no such step", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Step;Status;Progress", "a;Review;in progress;40", "b;Review;late;30"));
    expect([sched(o, "a"), sched(o, "b")]).toEqual([["doing", 40, "later"], ["doing", 30, "later"]]);
    expect(o.texts).toEqual(["The step Review is not in this plan. The status of its tasks comes from the other columns."]);
  });

  it("finds steps by name, a done and a doing step by their words, and names the missing ones", async () => {
    const s = await stepped();
    const o = outcome(s, read("Task;Step", "a;review", "b;Erledigt", "c;in Arbeit", "d;", "e;Packing", "f;Shipping", "g;Done", "h;late"));
    expect(["a", "b", "c", "d", "e", "f", "g", "h"].map(o.step)).toEqual(["Review", "Done", "Doing", "Now", "Now", "Now", "Done", "Now"]);
    expect(["a", "b", "c", "e", "g"].map((n) => sched(o, n)?.[0])).toEqual(["todo", "done", "doing", "todo", "done"]);
    expect(o.texts).toEqual(['The steps Packing, Shipping are not in this plan. Their tasks go to "Now".']);
    expect(stepsOf(o.plan)).toEqual(stepsOf(s.view().plan));
  });

  it("sends tasks without a step to the default step of the plan", async () => {
    const s = await stepped();
    s.apply({ t: "defaults", field: "step", value: "next" });
    const o = outcome(s, read("Task;Step", "a;Packing", "b;"));
    expect([o.step("a"), o.step("b")]).toEqual(["Next", "Next"]);
    expect(o.texts).toEqual(['The step Packing is not in this plan. Its tasks go to "Next".']);
  });

  it("lets the status column decide for a task in a step that does not complete", async () => {
    const s = await stepped();
    const o = outcome(s, read("Task;Step;Status;Progress", "a;Doing;not started;", "b;Review;done;", "c;Doing;;", "d;Done;late;20", "e;Review;;40"));
    expect(["a", "b", "c", "d", "e"].map((n) => [o.step(n), sched(o, n)?.[0], sched(o, n)?.[1]])).toEqual([
      ["Doing", "todo", 0],
      ["Review", "done", 100],
      ["Doing", "doing", 0],
      ["Done", "done", 100],
      ["Review", "doing", 40],
    ]);
  });

  it("takes no word out of a longer one or a sentence, and names what it does not know", async () => {
    const s = await opened(SEED);
    const cells = ["Fertigung", "In Fertigung", "Abandoned", "To be completed", "90 % complete", "Arbeitsvorbereitung", "To be started"];
    const o = outcome(s, read("Task;Status", ...cells.map((c, i) => `t${i};${c}`)));
    expect(cells.map((_, i) => sched(o, `t${i}`))).toEqual(cells.map(() => ["todo", 0, "later"]));
    expect(o.texts).toEqual([`The steps ${cells.join(", ")} are not in this plan. Their tasks count as not started.`]);
  });

  it.each([
    ["done", ["Finish", "finished", "DONE", "Complete", "Completed", "fertig", "Fertiggestellt", "fertig gestellt", "Erledigt", "abgeschlossen"]],
    ["doing", ["In progress", "in-progress", "in_progress", "Work in progress", "Doing", "Started", "Begonnen", "in Arbeit", "In Bearbeitung"]],
    ["todo", ["Open", "Offen", "To do", "To-Do", "todo", "Not started", "nicht begonnen", "Planned", "geplant"]],
  ])("reads the words for %s", async (status, cells) => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Status", ...cells.map((c, i) => `t${i};${c}`)));
    expect(cells.map((_, i) => sched(o, `t${i}`)?.[0])).toEqual(cells.map(() => status));
    expect(o.texts).toEqual([]);
  });

  it("never takes done from the name of a step that does not complete", async () => {
    const s = await stepped();
    s.apply({ t: "step", op: "add", name: "Fertig", colour: "lime", after: "now" });
    s.apply({ t: "step", op: "add", name: "Fertigung", colour: "amber", after: "now" });
    const o = outcome(s, read("Task;Step;Status;Progress", "a;Fertigung;late;20", "b;Fertigung;late;0", "c;Fertig;;", "d;Fertigung;done;"));
    expect(["a", "b", "c", "d"].map((n) => [o.step(n), sched(o, n)?.[0], sched(o, n)?.[1]])).toEqual([
      ["Fertigung", "doing", 20],
      ["Fertigung", "todo", 0],
      ["Fertig", "todo", 0],
      ["Fertigung", "done", 100],
    ]);
    expect(o.texts).toEqual([]);
  });

  it("names the words of the status column it does not know, where the status column would have decided", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Step;Status;Progress", "a;Now;90 % complete;90", "b;Now;Blocked;", "c;Now;blocked;", "d;Done;Blocked;", "e;Now;late;"));
    expect(["a", "b", "d"].map((n) => sched(o, n)?.[0])).toEqual(["doing", "todo", "done"]);
    expect(o.texts).toEqual(["The status words 90 % complete, Blocked are not known. The step and the progress of these tasks decide; without them they count as not started."]);
    expect(outcome(s, read("Task;Step;Status", "a;Now;Blocked")).texts).toEqual([
      "The status word Blocked is not known. The step and the progress of these tasks decide; without them they count as not started.",
    ]);
  });

  it("refuses when the plan has no open step", async () => {
    const s = await stepped();
    const view = s.view();
    const steps = new Map(stepsOf(view.plan).map((x) => [x.id, x.completes ? { n: x.name, c: x.colour, o: x.order, d: true as const } : null]));
    const shut = { ...view, plan: { ...view.plan, workflow: { ...view.plan.workflow, steps } } };
    expect(() => placeRows({ view: shut, into: "this", cachedHolidays: () => null }, read("Task", "a"))).toThrow(Refused);
  });
});

describe("placeRows: dates", () => {
  const dated = (o: Outcome, name: string) => [o.item(name).schedule?.start, o.item(name).schedule?.dur];

  it("counts working days, moves a start on a day off and gives a milestone no days", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Start;End;Days;Kind", "a;03.05.2027;14.05.2027;3;", "b;01.05.2027;;2;", "c;01.05.2027;02.05.2027;;", "m;;07.05.2027;;Milestone", "u;;;4;"));
    expect(["a", "b", "c", "m", "u"].map((n) => dated(o, n))).toEqual([["2027-05-03", 10], ["2027-05-03", 2], ["2027-05-03", 1], ["2027-05-07", 0], [null, 4]]);
    expect(o.texts).toEqual([
      'Row 3, "b": the start 2027-05-01 is a day off, so it moves to 2027-05-03.',
      'Row 4, "c": the start 2027-05-01 is a day off, so it moves to 2027-05-03.',
    ]);
    expect(cellsOf(o.placed.rows).map((c) => c.slice(4))).toEqual([["2027-05-03", "10"], ["2027-05-03", "2"], ["2027-05-03", "1"], ["2027-05-07", "Milestone"], ["", "4"]]);
  });

  it("gives a span of more than 3650 working days one day, and marks the cell", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Start;End", "a;04.01.2027;04.01.2057"));
    expect(dated(o, "a")).toEqual(["2027-01-04", 1]);
    expect(o.texts).toEqual(['Row 2, "a": from start to end is more than 3650 working days, so the task gets 1 day.']);
    expect([...o.placed.rows[0].bad]).toEqual(["days"]);
  });

  it("counts to a far end as fast as to a near one", async () => {
    const s = await opened(SEED, { calendar: CH_ZH });
    const view = s.view();
    const tableTo = (end: string): ReadTable => read("Task;Start;End", ...Array.from({ length: 2000 }, (_, i) => `t${i};04.01.2027;${end}`));
    const timed = (table: ReadTable): { took: number; days: ReadonlySet<string> } => {
      const from = performance.now();
      const { rows } = placeRows({ view, into: "this", cachedHolidays: () => null }, table);
      return { took: performance.now() - from, days: new Set(rows.map((r) => r.cells.days)) };
    };
    const [near, far] = [tableTo("08.01.2027"), tableTo("31.12.2199")];
    timed(near);
    const [quick, slow] = [timed(near), timed(far)];
    expect([quick.days, slow.days]).toEqual([new Set(["5"]), new Set(["1"])]);
    expect(slow.took).toBeLessThan(quick.took * 3 + 200);
  });

  it("leaves a task undated when no working day is left before 2200", async () => {
    const s = await opened(SEED, { calendar: { workdays: [1] } });
    const o = outcome(s, read("Task;Start", "a;31.12.2199"));
    expect(dated(o, "a")).toEqual([null, 1]);
    expect(o.texts).toEqual(['Row 2, "a": no working day follows the start 2199-12-31 before the year 2200, so the task has no dates.']);
  });

  const only2026: Partial<Calendar> = { ...CH_ZH, holidays: new Map([...CH_ZH.holidays].filter(([y]) => y === 2026)) };
  const cached = (region: string, year: number): HolidayYear | null => (region === "oh:CH:CH-ZH" && year === 2027 ? CH_ZH_2027 : null);
  const EASTER = read("Task;Start;End", "a;26.03.2027;30.03.2027");

  it("writes a cached holiday year the import needs, and counts with it", async () => {
    const s = await opened(SEED, { calendar: only2026 });
    const o = outcome(s, EASTER, { cached });
    expect(o.placed.writes.filter((w) => w.u.startsWith("ch:")).map((w) => w.u)).toEqual(["ch:2027"]);
    expect(dated(o, "a")).toEqual(["2027-03-30", 1]);
    expect(o.texts).toEqual(['Row 2, "a": the start 2027-03-26 is a day off, so it moves to 2027-03-30.']);
  });

  it("adds no year when it is not cached, and none the plan already lacked", async () => {
    const without = await opened(SEED, { calendar: only2026 });
    expect(dated(outcome(without, EASTER), "a")).toEqual(["2027-03-26", 3]);
    const lacking = await opened([...SEED, { id: "late", name: "Late task", start: "2027-03-25", dur: 3 }], { calendar: only2026 });
    const o = outcome(lacking, EASTER, { cached });
    expect(o.placed.writes.some((w) => w.u.startsWith("ch:"))).toBe(false);
    expect(dated(o, "a")).toEqual(["2027-03-26", 3]);
    const ends = (plan: PlanState) => derive(plan, new Set(), "2026-11-09").end.get("late");
    expect(ends(o.plan)).toBe(ends(lacking.view().plan));
  });

  it("names the years of the rows it counted without holidays, those between a start and an end too", async () => {
    const s = await opened(SEED, { calendar: only2026 });
    expect(outcome(s, EASTER, { cached }).placed.lacking).toEqual([]);
    expect(outcome(s, EASTER).placed.lacking).toEqual([2027]);
    expect(outcome(s, read("Task;Start;End", "a;01.12.2026;10.01.2029", "b;soon;")).placed.lacking).toEqual([2027, 2028, 2029]);
    const free = await opened(SEED);
    expect(outcome(free, EASTER).placed.lacking).toEqual([]);
  });

  it("uses a holiday year of another region for nothing", async () => {
    const s = await opened(SEED, { calendar: only2026 });
    const asked: string[] = [];
    outcome(s, EASTER, {
      cached: (region, year) => {
        asked.push(`${region} ${year}`);
        return year === 2027 ? holidayYear(regionKey({ src: "opm" }), 2027, [holidayDay("2027-03-30", "Other", "public")]) : null;
      },
    });
    expect(asked).toEqual(["oh:CH:CH-ZH 2027"]);
  });
});

describe("placeRows: dependencies", () => {
  const links = (o: Outcome): string[] =>
    [...o.plan.links.values()]
      .filter((l) => o.placed.newNotes.includes(l.to))
      .map((l) => `${o.plan.items.get(l.from)?.name} ${l.type}${l.lag} ${o.plan.items.get(l.to)?.name}`)
      .sort();

  it("links rows with each other and with tasks of the plan, and moves no date", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task\tStart\tDepends on", "a\t03.05.2027\tACCESS ROAD FS+2d, b SS", "b\t10.05.2027\t"));
    expect(links(o)).toEqual(["Access road FS2 a", "b SS0 a"]);
    expect(o.item("a").schedule?.start).toBe("2027-05-03");
    expect(o.texts).toEqual([]);
  });

  it("leaves out what is unknown, a group, itself, twice, too far or a loop, and says so", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Group;Depends on", 'a;Dome;"nobody; Site; a; b; b"', "b;Dome;c", "c;Dome;a", "d;Dome;a FS+1001d"));
    expect(links(o)).toEqual(["b FS0 a", "c FS0 b"]);
    expect(o.texts).toEqual([
      'Row 2, "a": no task is called "nobody", so that dependency is left out.',
      'Row 2, "a": the dependency on "Site" cannot be used and is left out.',
      'Row 2, "a": the dependency on "a" cannot be used and is left out.',
      'Row 2, "a": the dependency on "b" cannot be used and is left out.',
      'Row 4, "c": the dependency on "a" would make a loop and is left out.',
      'Row 5, "d": the dependency on "a" cannot be used and is left out.',
    ]);
  });

  it("takes the namesake of the same group, and none when that does not decide", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Group;Depends on", "Test;Site;", "Test;Dome;", "a;Dome;Test", "b;Imported;Test"));
    expect([...o.plan.links.values()].map((l) => o.plan.items.get(l.from)?.place.parent)).toEqual(["dome"]);
    expect(o.texts).toEqual(['Row 5, "b": 2 tasks are called "Test", so that dependency is left out.']);
  });

  it("keeps the links in the order of the table that make no loop, as one check after the other would", async () => {
    const s = await opened(SEED);
    const names = ["a", "b", "c", "d", "e", "f", "g"];
    fc.assert(
      fc.property(fc.array(fc.subarray(names), { minLength: names.length, maxLength: names.length }), (cells) => {
        const o = outcome(s, read("Task\tDepends on", ...names.map((n, i) => `${n}\t${["Access road", ...cells[i]].join("; ")}`)));
        const wanted = names.flatMap((to, i) => cells[i].filter((from) => from !== to).map((from): Link => ({ from, to, type: "FS", lag: 0 })));
        const kept = wanted.reduce<Link[]>((m, l) => (wouldLoop(m, l) === null ? [...m, l] : m), []);
        expect(links(o)).toEqual([...names.map((n) => `Access road FS0 ${n}`), ...kept.map((l) => `${l.from} FS0 ${l.to}`)].sort());
        expect(o.texts.filter((t) => t.includes("would make a loop"))).toHaveLength(wanted.length - kept.length);
      }),
      { numRuns: 100 },
    );
  });

  it("places a table with many dependencies in loops without a long wait", async () => {
    const s = await opened(SEED);
    const rows = 400;
    const each = 40;
    const table = read("Task\tDepends on", ...Array.from({ length: rows }, (_, i) => `r${i}\t${Array.from({ length: each }, (_x, k) => `r${(i + k + 1) % rows}`).join("; ")}`));
    const view = s.view();
    const from = performance.now();
    const placed = placeRows({ view, into: "this", cachedHolidays: () => null }, table);
    const took = performance.now() - from;
    expect(placed.writes.filter((w) => w.u.startsWith("l:")).length + placed.problems.filter((p) => p.text.includes("would make a loop")).length).toBe(rows * each);
    expect(took).toBeLessThan(2000);
  });

  it("writes a milestone that waits as open and says when its done is not taken over", async () => {
    const s = await stepped();
    const o = outcome(s, read("Task;Kind;Step;Depends on", "a;Task;Now;", "b;Task;Done;", "m;Milestone;Done;a", "n;Milestone;Done;b", "k;Milestone;Done;"));
    expect(["m", "n", "k"].map((n) => [o.item(n).schedule?.status, o.step(n)])).toEqual([["todo", "Now"], ["todo", "Now"], ["done", "Done"]]);
    expect(o.texts).toEqual(['Row 4, "m": a milestone that waits on tasks is done when they are, so "Done" is not taken over.']);
    expect(o.placed.rows.map((r) => r.cells.step)).toEqual(["Now", "Done", "Now", "Done", "Done"]);
  });
});

describe("placeRows: the whole", () => {
  it("sorts the lines by row, the general ones last, and keeps the notes", async () => {
    const s = await opened(SEED);
    const o = outcome(s, read("Task;Start;Person;Note;Late by", "a;01.05.2027;Noor;Keep dry;2", ";;;;", "b;soon;;;"));
    expect(o.placed.problems.map((p) => p.n)).toEqual([2, 4, null, null]);
    expect(o.placed.notes).toEqual([[o.item("a").id, "Keep dry"]]);
    expect(o.placed.newNotes).toContain(o.item("a").place.parent);
  });

  it("does not apply the plan's defaults for days, person and group", async () => {
    const s = await opened(SEED);
    person(s, "Ada");
    s.apply({ t: "defaults", field: "dur", value: 9 });
    s.apply({ t: "defaults", field: "group", value: "dome" });
    s.apply({ t: "defaults", field: "who", value: peopleOf(s.view().plan)[0].id });
    const o = outcome(s, read("Task", "a"));
    expect([o.item("a").schedule?.dur, o.who("a"), o.outline.includes("Imported › a")]).toEqual([1, [], true]);
  });

  it("places any table without a write the plan refuses", async () => {
    const plans = [await opened([...SEED, { id: "m", name: "Dome set", kind: "milestone", deps: [fs("road")] }]), await stepped()];
    const cell = fc.oneof(
      fc.string({ unit: "grapheme", maxLength: 80 }),
      fc.constantFrom("", "", "Site", "Dome", "Dome set", "Access road", "a", "b", "a; b; Site", "a FS+2d", "b SS-1001d", "Now", "Done", "Doing", "Review", "not done", "in progress", "Milestone", "0", "5 d", "40 %", "0.5"),
      fc.constantFrom("03.05.2027", "01.01.1900", "31.12.2199", "2199-12-30", "soon", "Ada; Noor", "Lovelace, Ada", "Former: Ada", "Site › Pier", " › "),
    );
    const heads = ["Name", "Group", "Start", "End", "Days", "Assignees", "Step", "Status", "Progress", "Depends on", "Kind", "Note"];
    const quoted = (c: string): string => `"${c.replace(/"/g, '""')}"`;
    fc.assert(
      fc.property(fc.constantFrom(...plans), fc.constantFrom("new" as const, "this" as const), fc.array(fc.array(cell, { minLength: 12, maxLength: 13 }), { minLength: 1, maxLength: 8 }), (s, into, rows) => {
        const o = outcome(s, read([heads, ...rows].map((r) => r.map(quoted).join(";")).join("\n")), { into });
        expect(o.placed.rows.length).toBeLessThanOrEqual(rows.length);
        expect(derive(o.plan, new Set(), "2026-11-09").conflicts.some((c) => c.kind === "loop")).toBe(false);
      }),
      { numRuns: 400 },
    );
  });

  it("has nothing to write for an empty table", async () => {
    const s = await opened([...SEED, { id: "m", name: "Dome set", kind: "milestone", deps: [fs("road")] }]);
    expect(outcome(s, { rows: [], problems: [] }).placed).toEqual({ writes: [], notes: [], newNotes: [], rows: [], problems: [], lacking: [] });
  });
});

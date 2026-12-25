import { afterEach, describe, expect, it, vi } from "vitest";
import { Refused } from "../actions/intents";
import type { RegionRef } from "../domain/calendar";
import { LOG_STYLE } from "../domain/dates";
import { peopleOf } from "../domain/people";
import { stepsOf } from "../domain/steps";
import { guessColumns } from "../import/table/columns";
import { readRows, type ReadTable } from "../import/table/read";
import { parseTable } from "../import/table/text";
import { applyWrites, outlineOf } from "../plan/project";
import { fixedClock } from "../services/clock";
import { CH_ZH_2026, CH_ZH_2027, FETCHED_AT } from "../test/fixtures/calendars";
import { memoryStore } from "../test/fixtures/store";
import { MAC, setPlatform } from "../test/platform";
import { testSession, type SeedItem } from "../test/session";
import { COLUMNS, rowContext } from "../ui/list/columns";
import { listCsv } from "../ui/list/csv";
import { DEFAULT_LIST_PREFS, type ColumnId } from "../ui/list/prefs";
import { offeredSettings, resetTauri, type Answer } from "../test/tauriMock";
import { Registry } from "./registry";
import type { PlanSession } from "./session";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const closing: (() => Promise<void>)[] = [];

afterEach(async () => {
  await Promise.all(closing.splice(0).map((close) => close()));
});

const read = (...lines: readonly string[]): ReadTable => {
  const t = parseTable(lines.join("\n"));
  if (t === null) throw new Error("the test has no table");
  return readRows(t, guessColumns(t.head), "dmy");
};

const SEED: readonly SeedItem[] = [
  { id: "site", name: "Site", kind: "group" },
  { id: "road", name: "Access road", parent: "site", start: "2026-11-09", dur: 5 },
];

const TABLE = read("Task;Group;Start;End;Person;Note", "Polish the mirror;Telescope;03.05.2027;14.05.2027;Ilse;Keep dry", "Fence;Site;10.05.2027;12.05.2027;;");

const names = (view: { plan: Parameters<typeof outlineOf>[0] }): string[] => outlineOf(view.plan).map(({ item, path }) => [...path, item.name].join(" › "));

describe("PlanSession.importTable", () => {
  it("writes what the preview shows as one action, with the notes, and undo takes it all back", async () => {
    const t = await testSession(SEED);
    closing.push(() => t.session.close());
    const before = names(t.session.view());
    const shown = t.session.placeTable(TABLE);
    const count = t.session.history().length;
    const built = t.session.importTable(TABLE);
    expect(t.session.history().length).toBe(count + 1);
    expect([built.action.lbl, built.toast]).toEqual(["Imported 2 tasks from a CSV table", "Imported 2 tasks."]);
    expect(names(t.session.view())).toEqual(["Site", "Site › Access road", "Site › Fence", "Telescope", "Telescope › Polish the mirror"]);
    expect(shown.rows.map((r) => r.cells)).toEqual(t.session.placeTable(TABLE).rows.map((r) => r.cells));
    const [mirror] = [...t.session.view().plan.items.values()].filter((i) => i.name === "Polish the mirror");
    expect(t.session.note(mirror.id).toString()).toBe("Keep dry");
    expect(peopleOf(t.session.view().plan).map((p) => p.name)).toEqual(["Ilse"]);
    t.session.undo();
    expect(names(t.session.view())).toEqual(before);
    expect(peopleOf(t.session.view().plan)).toEqual([]);
  });

  it("counts the conflicts the import brings", async () => {
    const t = await testSession(SEED);
    closing.push(() => t.session.close());
    const built = t.session.importTable(read("Task;Start;Depends on", "Fence;09.11.2026;Access road", "Gate;09.11.2026;"));
    expect(built.toast).toBe("Imported 2 tasks — 1 conflict to fix");
  });

  it("shows the preview but refuses to write in a plan that is read-only", async () => {
    const t = await testSession(SEED);
    closing.push(() => t.session.close());
    t.session.setReadOnly("This plan is read-only.");
    expect(t.session.placeTable(TABLE).rows).toHaveLength(2);
    expect(() => t.session.importTable(TABLE)).toThrow(new Refused("This plan is read-only."));
    expect(names(t.session.view())).toEqual(["Site", "Site › Access road"]);
  });

  it("refuses an empty table, and writes nothing", async () => {
    const t = await testSession(SEED);
    closing.push(() => t.session.close());
    const count = t.session.history().length;
    expect(() => t.session.importTable({ rows: [], problems: [] })).toThrow(Refused);
    expect(t.session.history().length).toBe(count);
  });
});

const TODAY = "2026-11-09";
const ZH: RegionRef = { src: "openholidays", country: "CH", subdivision: "CH-ZH" };

const serving: Answer = (args) => {
  const year = args !== undefined && "year" in args ? args.year : undefined;
  if (year !== 2026 && year !== 2027) throw { code: "holidays.offline", message: "No connection to the holiday source." };
  return { days: (year === 2026 ? CH_ZH_2026 : CH_ZH_2027).days, fetchedAt: FETCHED_AT, fromCache: false, coverage: [2020, 2030] };
};

const registry = async (region: RegionRef | null): Promise<Registry> => {
  setPlatform(MAC);
  const state = { settings: { ...offeredSettings(), lastRegion: region } as unknown };
  resetTauri({
    ...memoryStore().answers,
    settings_read: () => state.settings,
    settings_write: () => null,
    device_info: () => ({ deviceId: "dev-A", platform: MAC.os }),
    holidays_year: serving,
  });
  const r = await Registry.open({ clock: fixedClock(TODAY) });
  closing.push(() => r.close());
  return r;
};

describe("Registry: a new plan from a table", () => {
  it("asks for this year, the next and the near years of the rows, and names the years it could not load", async () => {
    const r = await registry(ZH);
    const { calendar, missing } = await r.tableCalendar([2024, 2025, 2027, 2031, 2032]);
    expect([...calendar.holidays.keys()]).toEqual([2026, 2027]);
    expect(missing).toEqual([2025, 2031]);
  });

  it("misses nothing when no region is set", async () => {
    const r = await registry(null);
    const { calendar, missing } = await r.tableCalendar([2027]);
    expect([calendar.region, calendar.holidays.size, missing]).toEqual([null, 0, []]);
  });

  it("creates the plan as one action with the calendar of the preview", async () => {
    const r = await registry(ZH);
    const { calendar } = await r.tableCalendar([2027]);
    const table = read("Task;Group;Start;End;Person;Note", "Polish the mirror;Telescope;26.03.2027;31.03.2027;Ilse;Keep dry", "Loose end;;;;;");
    const shown = r.placeNewTable(calendar, table);
    expect(shown.rows.map((x) => [x.cells.start, x.cells.days])).toEqual([["2027-03-30", "2"], ["", "1"]]);
    const id = await r.createPlanFromTable("Observatory", calendar, table);
    const s = await r.session(id);
    const view = s.view();
    expect([view.plan.name, s.history().length, names(view)]).toEqual(["Observatory", 1, ["Telescope", "Telescope › Polish the mirror", "Loose end"]]);
    expect(s.history().map((a) => a.label)).toEqual(["Imported 2 tasks from a CSV table"]);
    expect(view.plan.calendar).toEqual(calendar);
    const [mirror] = [...view.plan.items.values()].filter((i) => i.name === "Polish the mirror");
    expect([mirror.schedule?.start, mirror.schedule?.dur, s.note(mirror.id).toString()]).toEqual(["2027-03-30", 2, "Keep dry"]);
    expect(r.plans().some((p) => p.id === id && p.name === "Observatory")).toBe(true);
  });

  it("creates no plan from an empty table", async () => {
    const r = await registry(null);
    const { calendar } = await r.tableCalendar([]);
    const before = r.plans().length;
    await expect(r.createPlanFromTable("Observatory", calendar, { rows: [], problems: [] })).rejects.toThrow(Refused);
    expect(r.plans()).toHaveLength(before);
  });
});

describe("The own export, read back", () => {
  const exported = (s: PlanSession, cols: readonly ColumnId[]): string =>
    listCsv(
      rowContext(s.view(), (id) => s.note(id).toString(), null, LOG_STYLE),
      { ...DEFAULT_LIST_PREFS, cols: cols.map((id) => ({ id, w: null })), scope: "all", group: "outline" },
    ).text;

  const LISTS = ["Depends on", "Blocks"];

  const linesOf = (csv: string): readonly (readonly string[])[] => {
    const t = parseTable(csv);
    if (t === null) throw new Error("the export has no table");
    return t.lines.map((l) => l.cells.map((c, i) => (LISTS.includes(t.head[i]) ? c.split(", ").sort().join(", ") : c)));
  };

  const back = async (cols: readonly ColumnId[]): Promise<{ source: readonly (readonly string[])[]; result: readonly (readonly string[])[]; problems: readonly string[] }> => {
    const r = await registry(ZH);
    const source = await r.session(await r.createExample());
    const { calendar } = source.view().plan;
    const text = exported(source, cols);
    const t = parseTable(text);
    if (t === null) throw new Error("the export has no table");
    const table = readRows(t, guessColumns(t.head), "dmy");
    const placed = r.placeNewTable(calendar, table);
    const result = await r.session(await r.createPlanFromTable("Copy", calendar, table));
    return { source: linesOf(text), result: linesOf(exported(result, cols)), problems: placed.problems.map((p) => p.text) };
  };

  it("gives the same table again with every column", async () => {
    const { source, result, problems } = await back(COLUMNS.map((c) => c.id));
    expect(source.length).toBeGreaterThan(10);
    expect(result).toEqual(source);
    expect(problems).toEqual(["Not read: the column Blocks."]);
  });

  it("puts the tasks back into a group whose name holds the separator, and creates no group", async () => {
    const t = await testSession([
      { id: "dome", name: "Dome", kind: "group" },
      { id: "both", name: "Dome › Shutter", kind: "group", parent: "dome" },
      { id: "slit", name: "Slit", parent: "both", start: "2026-11-09", dur: 5 },
      { id: "top", name: "Pier › Base", kind: "group" },
      { id: "rebar", name: "Rebar", parent: "top", start: "2026-11-09", dur: 5 },
    ]);
    closing.push(() => t.session.close());
    t.session.importTable(read(exported(t.session, COLUMNS.map((c) => c.id))));
    expect(names(t.session.view())).toEqual([
      "Dome",
      "Dome › Dome › Shutter",
      "Dome › Dome › Shutter › Slit",
      "Dome › Dome › Shutter › Slit",
      "Pier › Base",
      "Pier › Base › Rebar",
      "Pier › Base › Rebar",
    ]);
  });

  it("keeps late tasks of an own step unfinished, whatever the name of the step holds", async () => {
    const t = await testSession([
      { id: "cast", name: "Casting", start: "2026-10-05", dur: 5, status: "doing", progress: 20 },
      { id: "frame", name: "Frame", start: "2026-10-05", dur: 5 },
    ]);
    closing.push(() => t.session.close());
    t.session.apply({ t: "step", op: "add", name: "Fertigung", colour: "amber", after: "now" });
    const own = stepsOf(t.session.view().plan).filter((x) => x.name === "Fertigung");
    t.session.apply({ t: "toStep", items: ["cast", "frame"], step: own[0].id });
    const imported = (cols: readonly ColumnId[]): unknown[] => {
      const csv = exported(t.session, cols);
      expect(linesOf(csv).map((c) => [c[0], c.includes("Fertigung"), c.includes("late")])).toEqual([["Casting", true, true], ["Frame", true, true]]);
      const placed = t.session.placeTable(read(csv));
      expect(placed.problems).toEqual([]);
      const plan = applyWrites(t.session.view().plan, placed.writes);
      return [...plan.items.values()].filter((i) => placed.newNotes.includes(i.id) && i.kind === "task").map((i) => [i.name, i.schedule?.status, i.schedule?.progress]).sort();
    };
    const cols = DEFAULT_LIST_PREFS.cols.map((c) => c.id);
    expect(imported(cols)).toEqual([["Casting", "todo", 0], ["Frame", "todo", 0]]);
    expect(imported([...cols, "progress"])).toEqual([["Casting", "doing", 20], ["Frame", "todo", 0]]);
  });

  it("gives the same rows with the columns of the start, where nothing says that a row is a milestone, so it ends on its day", async () => {
    const cols = DEFAULT_LIST_PREFS.cols.map((c) => c.id);
    const [start, end] = [cols.indexOf("start"), cols.indexOf("end")];
    const { source, result, problems } = await back(cols);
    const byName = (rows: readonly (readonly string[])[]): string[] => rows.map((c) => JSON.stringify(c.map((x, i) => (i === end && x === "" ? c[start] : x)))).sort();
    expect(source.filter((c) => c[end] === "")).toHaveLength(3);
    expect(byName(result)).toEqual(byName(source));
    expect(problems).toEqual([]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Calendar, HolidayDay } from "../domain/calendar";
import type { IsoDate } from "../domain/dates";
import { derive } from "../domain/derive";
import type { PlanState } from "../domain/model";
import { LogState } from "../log/state";
import type { Write } from "../log/types";
import { projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import { HolidayService } from "../services/holidays";
import { AppError } from "../services/ipc";
import { act } from "../test/act";
import { CH_ZH, CH_ZH_2026, FETCHED_AT, holidayDay } from "../test/fixtures/calendars";
import { resetTauri, tauri, type Answer } from "../test/tauriMock";
import { copyCalendar } from "./copyCalendar";
import { copyState } from "./copyPlan";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const TODAY = "2026-11-09";
const BASE: Calendar = { ...CH_ZH, holidays: new Map() };

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const planOf = (start: IsoDate | null, dur: number): PlanState => {
  const log = new LogState(planRules);
  log.add([
    act(
      "a0",
      [],
      [own("pn", "MESA 1.0"), own("cw", [1, 2, 3, 4, 5]), own("cr", null), own("e:T1", { k: "task", t: false }), own("n:T1", "Survey"), own("p:T1", [null, "a0"]), own("s:T1", [start, dur, "todo", 0, "later"])],
    ),
  ]);
  return projectPlan("source", log);
};

const WEEK_LONG = planOf("2026-11-09", 5);

const yearOfCall = (args: unknown): number => (args as { year: number }).year;

const serving =
  (days: Readonly<Record<number, readonly HolidayDay[]>> = {}, failing: readonly number[] = []): Answer =>
  (args) => {
    const year = yearOfCall(args);
    if (failing.includes(year)) throw { code: "holidays.offline", message: "No connection to the holiday source." };
    return { days: days[year] ?? [], fetchedAt: FETCHED_AT, fromCache: false, coverage: [2020, 2040] };
  };

const asked = (): number[] => tauri.calls.filter((c) => c.cmd === "holidays_year").map((c) => yearOfCall(c.args));

const missingAfter = (plan: PlanState, start: IsoDate | null, calendar: Calendar): readonly number[] =>
  derive(copyState(plan, { name: "Copy", start, people: true, notes: true, progress: true }, calendar), new Set(), TODAY).missingYears;

describe("copyCalendar", () => {
  beforeEach(() => resetTauri({ holidays_year: serving() }));

  it("loads the second year of a range over New Year", async () => {
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2027-12-29", TODAY);
    expect(asked()).toEqual([2026, 2027, 2028]);
    expect(got.span).toEqual({ range: { from: "2027-12-29", to: "2028-01-04" }, missing: [] });
    expect([...got.calendar.holidays.keys()]).toEqual([2026, 2027, 2028]);
    expect(got.failed).toEqual([]);
    expect(missingAfter(WEEK_LONG, "2027-12-29", got.calendar)).toEqual([]);
  });

  it("loads the year into which a loaded holiday pushes the end", async () => {
    resetTauri({ holidays_year: serving({ 2027: [holidayDay("2027-12-28", "Star day", "public")], 2028: [holidayDay("2028-01-03", "Moon day", "public")] }) });
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2027-12-27", TODAY);
    expect(asked()).toEqual([2026, 2027, 2028]);
    expect(got.span).toEqual({ range: { from: "2027-12-27", to: "2028-01-04" }, missing: [] });
  });

  it("reports a year that fails, asks for it once and uses the rest", async () => {
    resetTauri({ holidays_year: serving({ 2028: [holidayDay("2028-01-03", "Moon day", "public")] }, [2027]) });
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2027-12-29", TODAY);
    expect(asked()).toEqual([2026, 2027, 2028]);
    expect(got.failed.map((f) => [f.year, f.error instanceof AppError, f.error.code])).toEqual([[2027, true, "holidays.offline"]]);
    expect([...got.calendar.holidays.keys()]).toEqual([2026, 2028]);
    expect(got.span).toEqual({ range: { from: "2027-12-29", to: "2028-01-05" }, missing: [2027] });
  });

  it("passes on an answer of the wrong shape", async () => {
    resetTauri({ holidays_year: () => ({ days: null }) });
    await expect(copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2027-03-01", TODAY)).rejects.toMatchObject({ code: "ipc.shape" });
  });

  it("loads the years from today to a start years ahead", async () => {
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2030-03-04", TODAY);
    expect(asked()).toEqual([2026, 2027, 2028, 2029, 2030]);
    expect(missingAfter(WEEK_LONG, "2030-03-04", got.calendar)).toEqual([]);
  });

  it("loads this year and the next for a plan without dates", async () => {
    const plan = planOf(null, 1);
    const got = await copyCalendar(new HolidayService(), plan, BASE, null, TODAY);
    expect(asked()).toEqual([2026, 2027]);
    expect(got.span).toEqual({ range: null, missing: [] });
    expect(missingAfter(plan, null, got.calendar)).toEqual([]);
  });

  it("keeps the years it has and leaves the given calendar alone", async () => {
    const base: Calendar = { ...CH_ZH, holidays: new Map([[2026, CH_ZH_2026]]) };
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, base, "2027-03-01", TODAY);
    expect(asked()).toEqual([2027]);
    expect(got.calendar.holidays.get(2026)).toBe(CH_ZH_2026);
    expect([...base.holidays.keys()]).toEqual([2026]);
  });

  it("loads nothing without a region", async () => {
    const base: Calendar = { ...BASE, region: null };
    const got = await copyCalendar(new HolidayService(), WEEK_LONG, base, "2027-03-01", TODAY);
    expect(asked()).toEqual([]);
    expect(got).toEqual({ calendar: base, span: { range: { from: "2027-03-01", to: "2027-03-05" }, missing: [] }, failed: [] });
  });

  it("refuses dates past 2199 before it loads anything", async () => {
    await expect(copyCalendar(new HolidayService(), WEEK_LONG, BASE, "2199-12-30", TODAY)).rejects.toThrow("“Survey” would move past 31 Dec 2199.");
    expect(asked()).toEqual([]);
  });
});

import type { Calendar, HolidayYear, RegionRef } from "../domain/calendar";
import type { IsoDate } from "../domain/dates";
import type { PlanState } from "../domain/model";
import type { HolidayService } from "../services/holidays";
import { AppError } from "../services/ipc";
import { copySpan, type CopySpan } from "./copyPlan";

export interface FailedYear {
  year: number;
  error: AppError;
}

export interface CopyCalendar {
  calendar: Calendar;
  span: CopySpan;
  failed: readonly FailedYear[];
}

export async function copyCalendar(holidays: HolidayService, plan: PlanState, base: Calendar, start: IsoDate | null, today: IsoDate): Promise<CopyCalendar> {
  const spanOf = (calendar: Calendar): CopySpan => copySpan(plan, start, today, calendar);
  const { region } = base;
  if (region === null) return { calendar: base, span: spanOf(base), failed: [] };
  return complete(holidays, region, spanOf, base, []);
}

async function complete(holidays: HolidayService, region: RegionRef, spanOf: (c: Calendar) => CopySpan, calendar: Calendar, failed: readonly FailedYear[]): Promise<CopyCalendar> {
  const span = spanOf(calendar);
  const years = span.missing.filter((year) => failed.every((f) => f.year !== year));
  if (years.length === 0) return { calendar, span, failed };
  const answers = [...(await holidays.draftYears(region, years))];
  if (answers.length !== years.length) throw new Error(`Asked for the holidays of ${years.join(", ")} and got ${answers.map(([y]) => y).join(", ")}`);
  const loaded = answers.filter((a): a is [number, HolidayYear] => !(a[1] instanceof AppError));
  const refused = answers.flatMap(([year, a]): FailedYear[] => (a instanceof AppError ? [{ year, error: a }] : []));
  return complete(holidays, region, spanOf, { ...calendar, holidays: new Map([...calendar.holidays, ...loaded]) }, [...failed, ...refused]);
}

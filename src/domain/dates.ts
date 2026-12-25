export type IsoDate = string;
export type Day = number;
export type Weekday = 1 | 2 | 3 | 4 | 5 | 6 | 7;

const MS_PER_DAY = 86_400_000;
const ISO_SHAPE = /^\d{4}-\d{2}-\d{2}$/;
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;
const MONTHS_DE = ["Jan.", "Feb.", "März", "Apr.", "Mai", "Juni", "Juli", "Aug.", "Sept.", "Okt.", "Nov.", "Dez."] as const;

const checkDay = (d: Day): Day => {
  if (!Number.isInteger(d)) throw new RangeError(`not a day: ${d}`);
  return d;
};

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

export function toIso(d: Day): IsoDate {
  return new Date(checkDay(d) * MS_PER_DAY).toISOString().slice(0, 10);
}

const DAYS_FROM_YEAR_ZERO_TO_EPOCH = 719_468;
const DAYS_PER_ERA = 146_097;

const digit = (s: string, i: number): number => s.charCodeAt(i) - 48;

const isLeapYear = (y: number): boolean => y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);

const monthLength = (y: number, m: number): number => {
  if (m === 2) return isLeapYear(y) ? 29 : 28;
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31;
};

const parseDay = (d: string): Day | null => {
  if (!ISO_SHAPE.test(d)) return null;
  const y = digit(d, 0) * 1000 + digit(d, 1) * 100 + digit(d, 2) * 10 + digit(d, 3);
  const m = digit(d, 5) * 10 + digit(d, 6);
  const dd = digit(d, 8) * 10 + digit(d, 9);
  if (m < 1 || m > 12 || dd < 1 || dd > monthLength(y, m)) return null;
  const marchYear = m <= 2 ? y - 1 : y;
  const era = Math.floor(marchYear / 400);
  const yearOfEra = marchYear - era * 400;
  const dayOfYear = Math.floor((153 * ((m + 9) % 12) + 2) / 5) + dd - 1;
  const dayOfEra = yearOfEra * 365 + Math.floor(yearOfEra / 4) - Math.floor(yearOfEra / 100) + dayOfYear;
  return era * DAYS_PER_ERA + dayOfEra - DAYS_FROM_YEAR_ZERO_TO_EPOCH;
};

export function toDay(d: IsoDate): Day {
  const day = parseDay(d);
  if (day === null) throw new RangeError(`not a calendar date: ${JSON.stringify(d)}`);
  return day;
}

export const isCalendarDate = (d: string): boolean => parseDay(d) !== null;

export const FIRST_PLAN_DATE: IsoDate = "1900-01-01";
export const LAST_PLAN_DATE: IsoDate = "2199-12-31";

export const inPlanWindow = (d: string): boolean => isCalendarDate(d) && d >= FIRST_PLAN_DATE && d <= LAST_PLAN_DATE;

export const WEEKDAYS: readonly Weekday[] = [1, 2, 3, 4, 5, 6, 7];

export function weekday(d: Day): Weekday {
  return WEEKDAYS[(((checkDay(d) + 3) % 7) + 7) % 7];
}

export function yearOf(d: Day): number {
  return Number(toIso(d).slice(0, 4));
}

export function localToday(now: Date = new Date()): IsoDate {
  if (Number.isNaN(now.getTime())) throw new RangeError("not a date: Invalid Date");
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1, 2)}-${pad(now.getDate(), 2)}`;
}

export type DateFormat = "system" | "iso" | "dmy";
export type WeekStart = 1 | 7;
export type SystemOrder = "dm" | "md";
export type DayOrder = SystemOrder | "dm-de";

export interface DateStyle {
  format: DateFormat;
  order: DayOrder;
}

export const DATE_FORMATS: readonly DateFormat[] = ["system", "iso", "dmy"];
export const WEEK_STARTS: readonly WeekStart[] = [1, 7];

export const LOG_STYLE: DateStyle = Object.freeze({ format: "system", order: "dm" });

const ORDER_PROBE = new Date(Date.UTC(2027, 2, 15));

export function dayOrderOf(locale: string): SystemOrder {
  const parts = new Intl.DateTimeFormat(locale, { day: "numeric", month: "short", timeZone: "UTC" }).formatToParts(ORDER_PROBE);
  const day = parts.findIndex((x) => x.type === "day");
  const month = parts.findIndex((x) => x.type === "month");
  if (day < 0 || month < 0) throw new Error(`the ${locale} locale writes a date without a day or a month`);
  return day < month ? "dm" : "md";
}

const dayAndMonth = (day: number, month: number, order: DayOrder): string => {
  switch (order) {
    case "dm":
      return `${day} ${MONTHS[month - 1]}`;
    case "md":
      return `${MONTHS[month - 1]} ${day}`;
    case "dm-de":
      return `${day}. ${MONTHS_DE[month - 1]}`;
  }
};

export function fmtShort(d: IsoDate, style: DateStyle): string {
  toDay(d);
  const month = Number(d.slice(5, 7));
  const day = Number(d.slice(8, 10));
  switch (style.format) {
    case "iso":
      return d;
    case "dmy":
      return `${day}.${month}.${d.slice(0, 4)}`;
    case "system":
      return dayAndMonth(day, month, style.order);
  }
}

export const fmtFull = (d: IsoDate, style: DateStyle): string => (style.format === "system" ? `${fmtShort(d, style)} ${d.slice(0, 4)}` : fmtShort(d, style));

export function fmtNear(d: IsoDate, today: IsoDate, style: DateStyle): string {
  return d.slice(0, 4) === today.slice(0, 4) ? fmtShort(d, style) : fmtFull(d, style);
}

export function weekStartOf(day: Day, week: WeekStart): Day {
  return day - ((weekday(day) - week + 7) % 7);
}

export function weekdaysFrom(week: WeekStart): readonly Weekday[] {
  return WEEKDAYS.map((_, i) => WEEKDAYS[(week - 1 + i) % 7]);
}

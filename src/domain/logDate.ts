import { toDay, type IsoDate } from "./dates";

export interface LogDate {
  y: number | null;
  m: number;
  d: number;
}

export const LOG_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"] as const;

export function logDate(date: IsoDate, today: IsoDate): LogDate {
  toDay(date);
  const [y, m, d] = date.split("-").map(Number);
  return { y: date.slice(0, 4) === today.slice(0, 4) ? null : y, m, d };
}

export function logDateText(date: LogDate): string {
  const month = LOG_MONTHS.find((_, i) => i === date.m - 1);
  if (month === undefined) throw new RangeError(`not a month: ${date.m}`);
  return date.y === null ? `${date.d} ${month}` : `${date.d} ${month} ${String(date.y).padStart(4, "0")}`;
}

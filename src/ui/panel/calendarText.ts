import type { Calendar } from "../../domain/calendar";
import { weekdaysFrom, type WeekStart, type Weekday } from "../../domain/dates";
import { T } from "../../text";

const dayName = (d: Weekday): string => T.dates.weekdays[d - 1];

export const { name: regionText } = T.calendar.region;

export function weekdaysText(w: readonly Weekday[], week: WeekStart): string {
  const order = weekdaysFrom(week);
  const days = order.filter((d) => w.includes(d));
  const run = days.every((d, i) => i === 0 || order.indexOf(d) === order.indexOf(days[i - 1]) + 1);
  if (run && days.length > 2) return `${dayName(days[0])}–${dayName(days[days.length - 1])}`;
  return days.map(dayName).join(", ");
}

export const calendarSummary = (cal: Calendar, week: WeekStart): string => T.calendar.summary(cal.region, weekdaysText(cal.workdays, week), cal.closures.size);

import { MONTHS } from "../../domain/dates";
import type { Widen } from "../widen";

export const dates = {
  months: MONTHS,
  weekdays: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"],
  day: (weekday: string, date: string): string => `${weekday} ${date}`,
} as const;

export type DatesText = Widen<typeof dates>;

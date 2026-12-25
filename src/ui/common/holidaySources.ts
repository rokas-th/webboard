import type { RegionRef } from "../../domain/calendar";
import { T } from "../../text";

export type HolidaySource = Exclude<RegionRef["src"], "ics">;

export const HOLIDAY_LINES: Readonly<Record<HolidaySource, string>> = T.common.holidays;

export const holidayLine = (region: RegionRef | null): string | null => (region === null || region.src === "ics" ? null : HOLIDAY_LINES[region.src]);

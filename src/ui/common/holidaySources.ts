import type { RegionRef } from "../../domain/calendar";

export type HolidaySource = Exclude<RegionRef["src"], "ics">;

export const HOLIDAY_LINES: Readonly<Record<HolidaySource, string>> = {
  openholidays: "Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.",
  govuk: "UK bank holidays: GOV.UK, Open Government Licence v3.0.",
  opm: "US federal holidays: opm.gov.",
};

export const holidayLine = (region: RegionRef | null): string | null => (region === null || region.src === "ics" ? null : HOLIDAY_LINES[region.src]);

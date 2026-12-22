import { describe, expect, it } from "vitest";
import rust from "../../../crates/webboard-core/src/holidays/mod.rs?raw";
import { HOLIDAY_LINES, holidayLine } from "./holidaySources";

const sources = (): string[] => {
  const body = /pub struct Sources \{([^}]*)\}/.exec(rust);
  if (body === null) throw new Error("holidays/mod.rs has no Sources struct");
  return [...body[1].matchAll(/pub (\w+): String/g)].map((m) => m[1]);
};

describe("the holiday source lines", () => {
  it("credit every source the app fetches from", () => {
    expect(sources().length).toBeGreaterThan(0);
    expect(Object.keys(HOLIDAY_LINES).sort()).toEqual(sources().sort());
    expect(Object.values(HOLIDAY_LINES)).toEqual([
      "Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.",
      "UK bank holidays: GOV.UK, Open Government Licence v3.0.",
      "US federal holidays: opm.gov.",
    ]);
  });

  it("follow the region, and leave the user's own calendar link uncredited", () => {
    expect([
      holidayLine({ src: "openholidays", country: "CH", subdivision: null }),
      holidayLine({ src: "govuk", division: "scotland" }),
      holidayLine({ src: "opm" }),
      holidayLine({ src: "ics", url: "https://example.org/h.ics", name: "Team" }),
      holidayLine(null),
    ]).toEqual([HOLIDAY_LINES.openholidays, HOLIDAY_LINES.govuk, HOLIDAY_LINES.opm, null, null]);
  });
});

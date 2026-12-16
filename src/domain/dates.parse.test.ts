import { describe, expect, it } from "vitest";
import { isCalendarDate, toDay } from "./dates";

const MS_PER_DAY = 86_400_000;
const ISO_SHAPE = /^\d{4}-\d{2}-\d{2}$/;

const oracleIso = (day: number): string => new Date(day * MS_PER_DAY).toISOString().slice(0, 10);

const oracleParse = (d: string): number | null => {
  if (!ISO_SHAPE.test(d)) return null;
  const [y, m, dd] = d.split("-").map(Number);
  const t = new Date(0);
  t.setUTCFullYear(y, m - 1, dd);
  const day = t.getTime() / MS_PER_DAY;
  return oracleIso(day) === d ? day : null;
};

const parsedOrNull = (d: string): number | null => (isCalendarDate(d) ? toDay(d) : null);

const pad = (n: number, width: number): string => String(n).padStart(width, "0");

const YEARS = [0, 1, 4, 100, 400, 1582, 1600, 1700, 1800, 1899, 1900, 1970, 1999, 2000, 2023, 2024, 2100, 2199, 2200, 2400, 9996, 9999];

describe("parseDay against the Date-based oracle", () => {
  it("every calendar day from 0000-01-01 to 9999-12-31 parses to its day number", { timeout: 60_000 }, () => {
    const first = oracleParse("0000-01-01");
    const last = oracleParse("9999-12-31");
    expect(first).toBe(-719528);
    expect(last).toBe(2932896);
    if (first === null || last === null) return;
    let mismatch: string | null = null;
    for (let n = first; n <= last && mismatch === null; n++) {
      const iso = oracleIso(n);
      if (toDay(iso) !== n) mismatch = `${iso} gave ${toDay(iso)}, want ${n}`;
    }
    expect(mismatch).toBeNull();
  });

  it("every month 00 to 99 and day 00 to 99 of the edge years agrees with the oracle", { timeout: 60_000 }, () => {
    const mismatches = YEARS.flatMap((y) =>
      Array.from({ length: 100 }, (_, m) => Array.from({ length: 100 }, (_, d) => `${pad(y, 4)}-${pad(m, 2)}-${pad(d, 2)}`)).flat(),
    ).filter((s) => isCalendarDate(s) !== (oracleParse(s) !== null) || parsedOrNull(s) !== oracleParse(s));
    expect(mismatches).toEqual([]);
  });

  it("the 29th and 30th of February of every year agree with the oracle", () => {
    const mismatches = Array.from({ length: 10_000 }, (_, y) => [`${pad(y, 4)}-02-29`, `${pad(y, 4)}-02-30`])
      .flat()
      .filter((s) => parsedOrNull(s) !== oracleParse(s));
    expect(mismatches).toEqual([]);
  });

  it("malformed strings stay refused", () => {
    const malformed = ["2024-1-01", "2024-01-1", " 2024-01-01", "2024-01-01 ", "2024-01-01T00:00", "+2024-01-01", "-0001-01-01", "10000-01-01", "", "２０２４-０１-０１"];
    malformed.forEach((s) => {
      expect(oracleParse(s)).toBeNull();
      expect(isCalendarDate(s)).toBe(false);
      expect(() => toDay(s)).toThrow(RangeError);
    });
  });
});

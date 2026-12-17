import { describe, expect, it } from "vitest";
import { columnWidths, type ColumnSlot } from "./columnLayout";

const CAP = 4000;

const lay = (available: number, slots: readonly ColumnSlot[]): number[] => columnWidths(available, slots, CAP);

const auto = (min: number, weight: number): ColumnSlot => ({ min, weight, fixed: null });

const DEFAULT_SIX: readonly ColumnSlot[] = [auto(180, 300), auto(90, 140), auto(110, 170), auto(72, 88), auto(72, 88), auto(90, 110)];

const sum = (ws: readonly number[]): number => ws.reduce((a, b) => a + b, 0);

const minSum = sum(DEFAULT_SIX.map((s) => s.min));

const withFixed = (slots: readonly ColumnSlot[], i: number, fixed: number): ColumnSlot[] => slots.map((s, k) => (k === i ? { ...s, fixed } : s));

describe("columnWidths", () => {
  it("fills exactly the available width when every column is automatic and the minimums fit", () => {
    [minSum, minSum + 1, 700, 896, 1013, 1440, 2555].forEach((available) => {
      const ws = lay(available, DEFAULT_SIX);
      expect(sum(ws)).toBe(available);
      ws.forEach((w, i) => {
        expect(Number.isInteger(w)).toBe(true);
        expect(w).toBeGreaterThanOrEqual(DEFAULT_SIX[i].min);
      });
    });
  });

  it("sets every automatic column to its minimum below the sum of minimums", () => {
    [0, 1, 300, minSum - 1].forEach((available) => {
      expect(lay(available, DEFAULT_SIX)).toEqual(DEFAULT_SIX.map((s) => s.min));
    });
  });

  it("gives the six default columns their default widths at 896 px", () => {
    expect(lay(896, DEFAULT_SIX)).toEqual([300, 140, 170, 88, 88, 110]);
  });

  it("holds a column that would fall below its minimum and shares the rest, still filling the row", () => {
    const ws = lay(650, DEFAULT_SIX);
    expect(ws.slice(3)).toEqual([72, 72, 90]);
    expect(sum(ws)).toBe(650);
    expect(ws).toEqual([204, 95, 117, 72, 72, 90]);
  });

  it("keeps every width left of a set column whatever it is set to, and moves its right edge by exactly the change", () => {
    [700, 896, 1440].forEach((available) => {
      DEFAULT_SIX.forEach((slot, i) => {
        const runs = [slot.min, slot.min + 37, 300, 999].map((f) => ({ f, ws: lay(available, withFixed(DEFAULT_SIX, i, f)) }));
        const left = runs[0].ws.slice(0, i);
        const edge = (ws: readonly number[]): number => sum(ws.slice(0, i + 1));
        runs.forEach(({ f, ws }) => {
          expect(ws.slice(0, i)).toEqual(left);
          expect(ws[i]).toBe(f);
          expect(edge(ws) - edge(runs[0].ws)).toBe(f - runs[0].f);
        });
      });
    });
  });

  it("lets the columns right of a set column in the middle take up the difference", () => {
    const ws = lay(1440, withFixed(DEFAULT_SIX, 2, 200));
    expect(ws[2]).toBe(200);
    expect(sum(ws)).toBe(1440);
  });

  it("leaves a gap or an overflow equal to a trailing set column's difference from its share", () => {
    const share = lay(1440, DEFAULT_SIX)[5];
    expect(sum(lay(1440, withFixed(DEFAULT_SIX, 5, share - 50)))).toBe(1440 - 50);
    expect(sum(lay(1440, withFixed(DEFAULT_SIX, 5, share + 80)))).toBe(1440 + 80);
  });

  it("draws a set width below the minimum at the minimum", () => {
    expect(lay(896, withFixed(DEFAULT_SIX, 1, 10))[1]).toBe(90);
  });

  it("puts later automatic columns at their minimum when set columns use up the row", () => {
    const slots = [{ min: 180, weight: 300, fixed: 900 }, auto(90, 140), auto(110, 170)];
    expect(lay(800, slots)).toEqual([900, 90, 110]);
  });

  it("shares what the columns right of a set middle column leave, exactly as the walk derives it", () => {
    const name = Math.floor((1440 * 300) / 896);
    const step = Math.floor(((1440 - name) * 140) / 596);
    const start = ((1440 - name - step - 200) * 88) / 286;
    const end = ((1440 - name - step - 200 - start) * 88) / 198;
    expect([name, step, start, end]).toEqual([482, 225, 164, 164]);
    expect(lay(1440, withFixed(DEFAULT_SIX, 2, 200))).toEqual([name, step, 200, start, end, 1440 - name - step - 200 - start - end]);
  });

  it("walks past two set columns, sharing between them and after them", () => {
    const name = Math.floor((1440 * 300) / 896);
    const assignees = Math.floor(((1440 - name - 100) * 170) / 456);
    const start = Math.floor(((1440 - name - 100 - assignees) * 88) / 286);
    expect([name, assignees, start]).toEqual([482, 319, 165]);
    expect(lay(1440, withFixed(withFixed(DEFAULT_SIX, 1, 100), 4, 150))).toEqual([name, 100, assignees, start, 150, 1440 - name - 100 - assignees - start - 150]);
  });

  it("holds part of the tail after a set column at its minimums and shares the rest by weight", () => {
    const step = Math.floor(((1080 - 600 - 72 - 72 - 90) * 140) / (140 + 170));
    const assignees = 1080 - 600 - step - 72 - 72 - 90;
    expect([step, assignees]).toEqual([111, 135]);
    expect(lay(1080, withFixed(DEFAULT_SIX, 0, 600))).toEqual([600, step, assignees, 72, 72, 90]);
  });

  it("draws no automatic column wider than the cap, and leaves what a capped column cannot take to the columns after it", () => {
    expect(columnWidths(5000, [auto(180, 300)], 4000)).toEqual([4000]);
    expect(columnWidths(6000, [auto(10, 3), auto(10, 1)], 4000)).toEqual([4000, 2000]);
    expect(columnWidths(9000, [auto(10, 1), auto(10, 1)], 4000)).toEqual([4000, 4000]);
  });

  it("throws on a minimum above the cap", () => {
    expect(() => columnWidths(500, [auto(10, 1), auto(4001, 1)], 4000)).toThrow("List: column 1 has a minimum of 4001, above the cap of 4000");
  });

  it("throws on an available width or a set width that is not a whole number", () => {
    expect(() => lay(896.5, DEFAULT_SIX)).toThrow("List: 896.5 px is not an available width");
    expect(() => lay(896, withFixed(DEFAULT_SIX, 1, 140.5))).toThrow("List: column 1 has a set width of 140.5, not a whole number of at least 1");
    expect(() => lay(896, withFixed(DEFAULT_SIX, 2, 0))).toThrow("List: column 2 has a set width of 0, not a whole number of at least 1");
    expect(() => lay(896, withFixed(DEFAULT_SIX, 3, Number.NaN))).toThrow("List: column 3 has a set width of NaN, not a whole number of at least 1");
  });

  it("throws on an empty list, a bad available width, a minimum below 1 and a weight of 0 or less", () => {
    expect(() => lay(500, [])).toThrow("List: no columns to lay out");
    expect(() => lay(-1, DEFAULT_SIX)).toThrow("List: -1 px is not an available width");
    expect(() => lay(Number.NaN, DEFAULT_SIX)).toThrow("List: NaN px is not an available width");
    expect(() => lay(Number.POSITIVE_INFINITY, DEFAULT_SIX)).toThrow("List: Infinity px is not an available width");
    expect(() => lay(500, [auto(0, 100)])).toThrow("List: column 0 has a minimum of 0, below 1");
    expect(() => lay(500, [auto(10, 100), auto(10, 0)])).toThrow("List: column 1 has a weight of 0, not above 0");
    expect(() => lay(500, [auto(10, -5)])).toThrow("List: column 0 has a weight of -5, not above 0");
  });
});

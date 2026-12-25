import { describe, expect, it } from "vitest";
import { listSpans, listWindow, ROW_PX, rowPx, type Span } from "./window";

describe("listWindow", () => {
  it("rows are 34 px", () => {
    expect(ROW_PX).toBe(34);
  });

  it("rows are 34 px comfortable and 28 px compact", () => {
    expect([rowPx("comfortable"), rowPx("compact")]).toEqual([34, 28]);
  });

  it("windows compact rows at 28 px", () => {
    expect(listWindow(2800, 560, 1000, rowPx("compact"))).toEqual({ first: 90, last: 130, top: 90 * 28, bottom: (1000 - 130) * 28 });
  });

  it("mounts the visible rows plus ten on each side, padding the rest", () => {
    expect(listWindow(3400, 680, 1000)).toEqual({ first: 90, last: 130, top: 90 * 34, bottom: (1000 - 130) * 34 });
  });

  it("stops at the top and at the bottom", () => {
    expect(listWindow(0, 680, 1000)).toEqual({ first: 0, last: 30, top: 0, bottom: 970 * 34 });
    expect(listWindow(1000 * 34 - 680, 680, 1000)).toEqual({ first: 970, last: 1000, top: 970 * 34, bottom: 0 });
  });

  it("mounts every row of a short list", () => {
    expect(listWindow(0, 680, 7)).toEqual({ first: 0, last: 7, top: 0, bottom: 0 });
  });

  it("mounts only the overscan before a height is known, and nothing of an empty list", () => {
    expect(listWindow(0, 0, 1000)).toEqual({ first: 0, last: 10, top: 0, bottom: 990 * 34 });
    expect(listWindow(0, 680, 0)).toEqual({ first: 0, last: 0, top: 0, bottom: 0 });
  });

  it("clamps a scroll position past the end", () => {
    expect(listWindow(1e6, 680, 100)).toEqual({ first: 70, last: 100, top: 70 * 34, bottom: 0 });
  });

  it("takes another row height and overscan", () => {
    expect(listWindow(440, 220, 100, 44, 2)).toEqual({ first: 8, last: 17, top: 8 * 44, bottom: 83 * 44 });
  });

  it("refuses a negative or broken input", () => {
    expect(() => listWindow(-1, 680, 10)).toThrow("listWindow: scrollTop -1");
    expect(() => listWindow(0, Number.NaN, 10)).toThrow("listWindow: height NaN");
    expect(() => listWindow(0, 680, 1.5)).toThrow("listWindow: count 1.5");
  });
});

describe("listSpans", () => {
  const total = (spans: readonly Span[], row: number): number => spans.reduce((sum, s) => sum + (s.k === "pad" ? s.height : (s.last - s.first) * row), 0);

  it("is a pad, the rows and a pad when nothing is pinned, or the pinned row is in the window", () => {
    const win = listWindow(3400, 680, 1000);
    const plain: Span[] = [
      { k: "pad", key: "pad:top", height: 90 * 34 },
      { k: "rows", first: 90, last: 130 },
      { k: "pad", key: "pad:bottom", height: 870 * 34 },
    ];
    expect([listSpans(win, 1000, 34, null), listSpans(win, 1000, 34, 90), listSpans(win, 1000, 34, 129)]).toEqual([plain, plain, plain]);
  });

  it("has no pad of no height, and nothing for an empty list", () => {
    expect(listSpans(listWindow(0, 680, 7), 7, 34, 3)).toEqual([{ k: "rows", first: 0, last: 7 }]);
    expect(listSpans(listWindow(0, 680, 0), 0, 34, null)).toEqual([]);
  });

  it("splits the pad above or below around a pinned row", () => {
    const win = listWindow(3400, 680, 1000);
    expect(listSpans(win, 1000, 34, 20)).toEqual([
      { k: "pad", key: "pad:top", height: 20 * 34 },
      { k: "rows", first: 20, last: 21 },
      { k: "pad", key: "pad:above", height: 69 * 34 },
      { k: "rows", first: 90, last: 130 },
      { k: "pad", key: "pad:bottom", height: 870 * 34 },
    ]);
    expect(listSpans(win, 1000, 34, 999)).toEqual([
      { k: "pad", key: "pad:top", height: 90 * 34 },
      { k: "rows", first: 90, last: 130 },
      { k: "pad", key: "pad:below", height: 869 * 34 },
      { k: "rows", first: 999, last: 1000 },
    ]);
  });

  it("always adds up to the height of all rows", () => {
    [0, 5, 89, 90, 100, 129, 130, 131, 999].forEach((pinned) => expect(total(listSpans(listWindow(3400, 680, 1000), 1000, 34, pinned), 34)).toBe(1000 * 34));
  });

  it("refuses a pinned row outside the list", () => {
    expect(() => listSpans(listWindow(0, 680, 7), 7, 34, 7)).toThrow("listSpans: pinned 7");
  });
});

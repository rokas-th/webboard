import { describe, expect, it } from "vitest";
import { SLOP_PX } from "../timeline/touch";
import { PAGE_EDGE_PX, pageSide, SCROLL_EDGE_PX, scrollBy, scrollSpeed } from "./dragEdge";

describe("pageSide", () => {
  it("names the edge the finger reached, inside its zone only", () => {
    expect([390 - PAGE_EDGE_PX, 390 - PAGE_EDGE_PX - 1, PAGE_EDGE_PX, PAGE_EDGE_PX + 1].map((x) => pageSide(200, x, 0, 390))).toEqual([1, 0, -1, 0]);
  });

  it("asks for a move past the slop towards the edge", () => {
    expect([pageSide(370, 370 + SLOP_PX, 0, 390), pageSide(370, 371 + SLOP_PX, 0, 390), pageSide(20, 20 - SLOP_PX, 0, 390), pageSide(20, 19 - SLOP_PX, 0, 390)]).toEqual([0, 1, 0, -1]);
  });
});

describe("scrollSpeed", () => {
  it("is zero between the zones, signed by the edge, and grows to a limit", () => {
    const at = (y: number): number => scrollSpeed(y, 100, 700);
    expect([at(100 + SCROLL_EDGE_PX), at(400), at(700 - SCROLL_EDGE_PX)]).toEqual([0, 0, 0]);
    expect(at(690)).toBeGreaterThan(at(660));
    expect(at(660)).toBeGreaterThan(0);
    expect(at(110)).toBe(-at(690));
    expect(at(2000)).toBe(at(700));
  });
});

describe("scrollBy", () => {
  it("moves whole pixels, at least one, and caps a late frame", () => {
    expect([scrollBy(0.15, 1), scrollBy(-0.15, 1), scrollBy(0.5, 20), scrollBy(-0.5, 20)]).toEqual([1, -1, 10, -10]);
    expect(scrollBy(0.8, 5000)).toBe(scrollBy(0.8, 50));
  });
});

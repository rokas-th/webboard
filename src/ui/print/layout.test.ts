import { describe, expect, it } from "vitest";
import { widthsOf } from "./layout";

describe("widthsOf", () => {
  const sum = (m: ReadonlyMap<string, number>): number => [...m.values()].reduce((a, b) => a + b, 0);

  it("gives dates what they need, and shares the rest", () => {
    const w = widthsOf(
      [
        { id: "item", need: 500, least: 0 },
        { id: "start", need: 20, least: 0 },
        { id: "chart", need: Infinity, least: 0 },
      ],
      150,
    );
    expect([w.get("start"), w.get("item"), w.get("chart")]).toEqual([20, 60, 70]);
  });

  it("gives what a narrow column leaves over to the others", () => {
    const w = widthsOf(
      [
        { id: "item", need: 500, least: 0 },
        { id: "person", need: 15, least: 0 },
        { id: "waits", need: 10, least: 0 },
        { id: "chart", need: Infinity, least: 0 },
      ],
      155,
    );
    expect([w.get("person"), w.get("waits"), w.get("item"), w.get("chart"), sum(w)]).toEqual([15, 10, 60, 70, 155]);
  });

  it("never makes a column too narrow for its own heading", () => {
    const w = widthsOf(
      [
        { id: "item", need: 500, least: 10 },
        { id: "person", need: 500, least: 24 },
        { id: "chart", need: Infinity, least: 3 },
      ],
      89,
    );
    expect([w.get("person"), w.get("item"), w.get("chart")]).toEqual([24, 30, 35]);
  });

  it("is content with less than the page when every name is short", () => {
    expect([...widthsOf([{ id: "item", need: 30, least: 0 }], 273)]).toEqual([["item", 30]]);
  });
});

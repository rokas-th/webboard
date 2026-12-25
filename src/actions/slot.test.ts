import { describe, expect, it } from "vitest";
import { slotAfter, slotsAfter, type Keyed } from "./slot";

const keyed = (...xs: readonly (readonly [id: string, order: string])[]): Keyed[] => xs.map(([id, order]) => ({ id, order }));

const missing = (): Error => new Error("no such sibling");

const ROW = keyed(["A", "a0"], ["B", "a1"], ["C", "a2"]);

const TIED = keyed(["A", "a1"], ["M", "a2"], ["N", "a2"], ["P", "a2"], ["Z", "a3"]);

describe("slotAfter", () => {
  it("gives one key before the first, between two and after the last sibling", () => {
    expect(slotAfter(ROW, null, missing)).toEqual({ order: "Zz", rekeyed: [] });
    expect(slotAfter(ROW, "A", missing)).toEqual({ order: "a0V", rekeyed: [] });
    expect(slotAfter(ROW, "C", missing)).toEqual({ order: "a3", rekeyed: [] });
    expect(slotAfter([], null, missing)).toEqual({ order: "a0", rekeyed: [] });
  });

  it("rekeys a run of equal keys only when the slot is inside it", () => {
    expect(slotAfter(TIED, "A", missing).rekeyed).toEqual([]);
    expect(slotAfter(TIED, "P", missing).rekeyed).toEqual([]);
    const inside = slotAfter(TIED, "M", missing);
    expect(inside.rekeyed.map((r) => r.id)).toEqual(["M", "N", "P"]);
    const [m, n, p] = inside.rekeyed.map((r) => r.order);
    expect(["a1", m, inside.order, n, p, "a3"]).toEqual([...new Set(["a1", m, inside.order, n, p, "a3"])].sort());
  });

  it("throws the caller's error for an unknown sibling", () => {
    expect(() => slotAfter(ROW, "Q", missing)).toThrow("no such sibling");
  });
});

describe("slotsAfter", () => {
  const rising = (xs: readonly string[]): void => expect(xs).toEqual([...new Set(xs)].sort());

  it("gives n rising keys between the neighbours without touching them", () => {
    const { orders, rekeyed } = slotsAfter(ROW, "A", 3, missing);
    expect(orders).toHaveLength(3);
    expect(rekeyed).toEqual([]);
    rising(["a0", ...orders, "a1"]);
    rising(["a2", ...slotsAfter(ROW, "C", 4, missing).orders]);
    rising([...slotsAfter(ROW, null, 2, missing).orders, "a0"]);
    expect(slotsAfter([], null, 2, missing)).toEqual({ orders: ["a0", "a1"], rekeyed: [] });
  });

  it("opens a run of equal keys at the slot and keeps the order of the run", () => {
    const { orders, rekeyed } = slotsAfter(TIED, "N", 2, missing);
    expect(rekeyed.map((r) => r.id)).toEqual(["M", "N", "P"]);
    const [m, n, p] = rekeyed.map((r) => r.order);
    rising(["a1", m, n, ...orders, p, "a3"]);
  });

  it("makes room for a whole paste of 200, also inside a run of equal keys", () => {
    const plain = slotsAfter(ROW, "B", 200, missing);
    expect([plain.orders.length, plain.rekeyed]).toEqual([200, []]);
    rising(["a1", ...plain.orders, "a2"]);
    const tied = slotsAfter(TIED, "M", 200, missing);
    expect([tied.orders.length, tied.rekeyed.map((r) => r.id)]).toEqual([200, ["M", "N", "P"]]);
    const [m, n, p] = tied.rekeyed.map((r) => r.order);
    rising(["a1", m, ...tied.orders, n, p, "a3"]);
  });

  it("is slotAfter for one key", () => {
    [ROW, TIED].forEach((sibs) =>
      [null, ...sibs.map((s) => s.id)].forEach((after) => {
        const one = slotAfter(sibs, after, missing);
        expect(slotsAfter(sibs, after, 1, missing)).toEqual({ orders: [one.order], rekeyed: one.rekeyed });
      }),
    );
  });

  it("rekeys nothing for no keys, and throws for an unknown sibling", () => {
    expect(slotsAfter(TIED, "M", 0, missing)).toEqual({ orders: [], rekeyed: [] });
    expect(() => slotsAfter(ROW, "Q", 2, missing)).toThrow("no such sibling");
  });
});

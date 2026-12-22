import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { orderCards, ranksForDrop } from "./cardOrder";
import type { ItemId } from "./model";

type Stored = readonly (number | null)[];

const cardsOf = (stored: Stored): { id: ItemId }[] => stored.map((_, n) => ({ id: `c${n}` }));

const ranksOf = (stored: Stored): Map<ItemId, number | null> => new Map(stored.flatMap((rank, n): [ItemId, number | null][] => (rank === null && n % 2 === 0 ? [] : [[`c${n}`, rank]])));

const shown = (stored: Stored): ItemId[] => orderCards(cardsOf(stored), ranksOf(stored)).map((c) => c.id);

const reference = (stored: Stored): ItemId[] => {
  const ranked = stored.flatMap((rank, n) => (rank === null ? [] : [{ rank, n }]));
  const behind = (from: number, to: number): ItemId[] => stored.flatMap((_, n) => (n > from && n < to ? [`c${n}`] : []));
  const firstRanked = ranked.length === 0 ? stored.length : ranked[0].n;
  const runs = ranked.map((r, k) => ({ ...r, run: [`c${r.n}`, ...behind(r.n, k + 1 < ranked.length ? ranked[k + 1].n : stored.length)] }));
  return [...behind(-1, firstRanked), ...[...runs].sort((a, b) => (a.rank === b.rank ? a.n - b.n : a.rank < b.rank ? -1 : 1)).flatMap((r) => r.run)];
};

const arbRank = fc.oneof(
  { weight: 4, arbitrary: fc.constant(null) },
  { weight: 5, arbitrary: fc.integer({ min: -4, max: 4 }) },
  { weight: 2, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
  { weight: 1, arbitrary: fc.constantFrom(Number.MAX_VALUE, -Number.MAX_VALUE, Number.MIN_VALUE, 1, 1 + Number.EPSILON, 2 ** 53) },
);
const arbStored = fc.array(arbRank, { minLength: 1, maxLength: 9 });
const RUNS = { numRuns: 2000, seed: 20261222 };

describe("orderCards", () => {
  it("keeps the outline order while no card has a rank", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 12 }), (n) => {
        const none = Array.from({ length: n }, () => null);
        expect(shown(none)).toEqual(cardsOf(none).map((c) => c.id));
      }),
    );
  });

  it("puts ranked cards by rank and each unranked card behind the ranked card before it, as the reference does", () => {
    fc.assert(
      fc.property(arbStored, (stored) => {
        expect(shown(stored)).toEqual(reference(stored));
      }),
      RUNS,
    );
  });

  it("breaks ties by the outline and keeps the run behind each tied card together", () => {
    expect(shown([null, 2, null, 1, null, 2])).toEqual(["c0", "c3", "c4", "c1", "c2", "c5"]);
  });

  it("a new unranked card moves no other card, wherever it enters the outline", () => {
    fc.assert(
      fc.property(arbStored, fc.nat(), (stored, k) => {
        const at = k % (stored.length + 1);
        const cards = cardsOf(stored);
        const after = orderCards([...cards.slice(0, at), { id: "new" }, ...cards.slice(at)], ranksOf(stored)).map((c) => c.id);
        expect(after.filter((id) => id !== "new")).toEqual(shown(stored));
      }),
      RUNS,
    );
  });
});

const dropped = (stored: Stored, cardAt: number, slot: number) => {
  const cards = cardsOf(stored);
  const ranks = ranksOf(stored);
  const card = `c${cardAt % stored.length}`;
  const others = shown(stored).filter((id) => id !== card);
  const at = slot % (others.length + 1);
  const writes = ranksForDrop(others, ranks, card, at);
  const next = new Map([...ranks, ...writes]);
  return { card, others, at, writes, next, order: orderCards(cards, next).map((c) => c.id) };
};

describe("ranksForDrop", () => {
  it("lands the card exactly in the slot and moves no other card, for any stored ranks", () => {
    fc.assert(
      fc.property(arbStored, fc.nat(), fc.nat(), (stored, cardAt, slot) => {
        const d = dropped(stored, cardAt, slot);
        expect(d.order).toEqual([...d.others.slice(0, d.at), d.card, ...d.others.slice(d.at)]);
        expect([...d.writes.values()].every(Number.isFinite)).toBe(true);
        expect([...d.writes].filter(([id, rank]) => ranksOf(stored).get(id) === rank)).toEqual([]);
      }),
      RUNS,
    );
  });

  it("takes the middle, one less than the first and one more than the last, and writes only the card in a ranked column", () => {
    const ranks = new Map([
      ["a", 1],
      ["b", 2],
    ]);
    expect([0, 1, 2].map((at) => [...ranksForDrop(["a", "b"], ranks, "x", at)])).toEqual([[["x", 0]], [["x", 1.5]], [["x", 3]]]);
  });

  it("ranks the unranked cards of the column with the drop and needs no rank in an empty one", () => {
    expect([...ranksForDrop(["a", "b", "c"], new Map(), "x", 1)]).toEqual([
      ["a", 0],
      ["x", 0.5],
      ["b", 1],
      ["c", 2],
    ]);
    expect([...ranksForDrop(["p", "a", "q", "b", "r"], new Map([["a", 4], ["b", 5]]), "x", 5)]).toEqual([
      ["p", 3],
      ["q", 4.5],
      ["r", 6],
      ["x", 7],
    ]);
    expect(ranksForDrop([], new Map(), "x", 0)).toEqual(new Map());
  });

  it("renumbers the cards to whole numbers in shown order when no number is left between two neighbours", () => {
    const ranks = new Map([
      ["a", 1],
      ["b", 1 + Number.EPSILON],
      ["c", 9],
    ]);
    expect([...ranksForDrop(["a", "b", "c"], ranks, "x", 1)]).toEqual([
      ["a", 0],
      ["x", 1],
      ["b", 2],
      ["c", 3],
    ]);
  });

  it("throws on a slot outside the column and on the card among its own neighbours", () => {
    expect(() => ranksForDrop(["a"], new Map(), "x", 2)).toThrow("Card x cannot be placed at 2 of 1 cards");
    expect(() => ranksForDrop(["a", "x"], new Map(), "x", 0)).toThrow("Card x cannot be its own neighbour");
  });
});

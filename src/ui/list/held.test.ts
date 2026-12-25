import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { ItemId } from "../../domain/model";
import { holdSections } from "./held";
import type { ListSection } from "./model";

const section = (key: string, rows: readonly ItemId[], title = key): ListSection => ({ key, of: { k: "group", group: key }, title, swatch: null, group: key, rows });

const NONE: ReadonlyMap<string, readonly ItemId[]> = new Map();

const all = (): boolean => true;

const but =
  (...gone: readonly ItemId[]) =>
  (id: ItemId): boolean =>
    !gone.includes(id);

const shape = (sections: readonly ListSection[]): [string, readonly ItemId[]][] => sections.map((s) => [s.title, s.rows]);

describe("holdSections", () => {
  it("keeps a row in its place when its new value would sort it elsewhere, or into another section", () => {
    const held = [section("S", ["a", "b", "c"]), section("D", ["d"])];
    expect(shape(holdSections(held, [section("S", ["c", "a"]), section("D", ["b", "d"])], all, NONE))).toEqual([
      ["S", ["a", "b", "c"]],
      ["D", ["d"]],
    ]);
  });

  it("shows the live title, and keeps the old one for a section that is no longer live while it has rows", () => {
    const held = [section("S", ["a"], "Site"), section("D", ["d"], "Dome")];
    expect(shape(holdSections(held, [section("S", ["a", "d"], "Site works")], all, NONE))).toEqual([
      ["Site works", ["a"]],
      ["Dome", ["d"]],
    ]);
    expect(shape(holdSections(held, [section("S", ["a"], "Site works")], but("d"), NONE))).toEqual([["Site works", ["a"]]]);
  });

  it("drops a row that is gone, and keeps the section its field stands in", () => {
    const held = [section("S", ["a", "b"]), section("D", ["d"])];
    expect(shape(holdSections(held, [section("S", ["a"])], but("b", "d"), new Map([["D", []]])))).toEqual([
      ["S", ["a"]],
      ["D", []],
    ]);
  });

  it("puts a new row from another device at the end of its live section, and a new section where the live list has it", () => {
    const held = [section("S", ["a", "b"]), section("D", ["d"])];
    const live = [section("S", ["n", "a", "b"]), section("M", ["m"]), section("D", ["d"]), section("Z", [])];
    expect(shape(holdSections(held, live, all, NONE))).toEqual([
      ["S", ["a", "b", "n"]],
      ["M", ["m"]],
      ["D", ["d"]],
      ["Z", []],
    ]);
  });

  it("puts a new first section first, and leaves out one whose rows are all held elsewhere", () => {
    const held = [section("S", ["a", "b"])];
    expect(shape(holdSections(held, [section("A", ["n"]), section("S", ["a"]), section("B", ["b"])], all, NONE))).toEqual([
      ["A", ["n"]],
      ["S", ["a", "b"]],
    ]);
  });

  it("keeps own new tasks in the section they were typed into, in that order, also when the view hides them", () => {
    const held = [section("S", ["a"]), section("D", ["d"])];
    const live = [section("S", ["a", "y"]), section("D", ["x", "d"])];
    expect(shape(holdSections(held, live, all, new Map([["S", ["x", "y", "hidden"]]])))).toEqual([
      ["S", ["a", "x", "y", "hidden"]],
      ["D", ["d"]],
    ]);
    expect(shape(holdSections(held, [section("S", ["a", "y"]), section("D", ["d"])], but("x", "hidden"), new Map([["S", ["x", "y", "hidden"]]])))).toEqual([
      ["S", ["a", "y"]],
      ["D", ["d"]],
    ]);
  });

  it("loses no row and shows none twice", () => {
    const KEYS = ["S", "D", "M", "P"];
    const IDS = Array.from({ length: 12 }, (_, i) => `i${i}`);
    const arbSections = fc.tuple(fc.shuffledSubarray(KEYS, { minLength: 1 }), fc.shuffledSubarray(IDS), fc.array(fc.nat(3), { minLength: 12, maxLength: 12 })).map(([keys, ids, to]) => keys.map((k, n) => section(k, ids.filter((_, i) => to[i] % keys.length === n))));
    fc.assert(
      fc.property(arbSections, arbSections, fc.shuffledSubarray(IDS), fc.constantFrom(...KEYS), fc.shuffledSubarray(IDS), (held, live, gone, key, typed) => {
        const before = new Set(held.flatMap((s) => s.rows));
        const now = live.map((s) => ({ ...s, rows: s.rows.filter((id) => !gone.includes(id)) }));
        const own = typed.filter((id) => !before.has(id));
        const got = holdSections(held, now, but(...gone), new Map([[key, own]])).flatMap((s) => s.rows);
        const typedHere = held.some((s) => s.key === key) ? own : [];
        const want = new Set([...before, ...now.flatMap((s) => s.rows), ...typedHere].filter((id) => !gone.includes(id)));
        expect([...got].sort()).toEqual([...want].sort());
      }),
    );
  });
});

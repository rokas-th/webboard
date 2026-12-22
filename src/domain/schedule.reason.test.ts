import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { ln, ms, task, view } from "../test/fixtures/sched";
import { toIso, type Day } from "./dates";
import type { Link, LinkType } from "./model";
import { earliest, push, skipReason, startReason, type Sched, type StartReason } from "./schedule";

const iso = (d: Day | null): string | null => (d === null ? null : toIso(d));

const reasonOf = (items: readonly Sched[], links: readonly Link[], id = "S"): StartReason => startReason(view(items, links), id);

const brief = (r: StartReason) => ({
  kind: r.kind,
  start: iso(r.start),
  required: iso(r.required),
  holders: r.holders.map((b) => b.link.from),
  rooms: r.bounds.map((b) => [b.link.from, b.room]),
  skipped: r.skipped.map((s) => [s.link.from, s.why]),
});

const A = task("A", "2026-12-21", 4);

const HELD: readonly (readonly [LinkType, number, string, string, string])[] = [
  ["FS", 0, "2026-12-28", "2026-12-24", "2026-12-28"],
  ["FS", 2, "2026-12-30", "2026-12-24", "2026-12-28"],
  ["FS", -2, "2026-12-23", "2026-12-24", "2026-12-28"],
  ["SS", 0, "2026-12-21", "2026-12-21", "2026-12-21"],
  ["SS", 2, "2026-12-23", "2026-12-21", "2026-12-21"],
  ["FF", 0, "2026-12-22", "2026-12-24", "2026-12-22"],
  ["FF", 2, "2026-12-24", "2026-12-24", "2026-12-22"],
  ["SF", 0, "2026-12-17", "2026-12-21", "2026-12-17"],
  ["SF", 2, "2026-12-21", "2026-12-21", "2026-12-17"],
];

describe("startReason", () => {
  it.each(HELD)("%s with lag %i holds a start of %s", (type, lag, start, counted, unwaited) => {
    const r = reasonOf([A, task("S", start, 3)], [ln("A", "S", type, lag)]);
    expect(brief(r)).toEqual({ kind: "held", start, required: start, holders: ["A"], rooms: [["A", 0]], skipped: [] });
    expect([iso(r.bounds[0].counted), iso(r.bounds[0].unwaited)]).toEqual([counted, unwaited]);
  });

  it("has no reason without a predecessor, and reads no successor as one", () => {
    expect(brief(reasonOf([A, task("S", "2026-12-14", 3)], [ln("S", "A")]))).toEqual({ kind: "free", start: "2026-12-14", required: null, holders: [], rooms: [], skipped: [] });
  });

  it("names the latest link as the holder and gives the others their room in working days, days off left out", () => {
    const r = reasonOf([task("B", "2026-12-14", 5), A, task("S", "2026-12-28", 3)], [ln("B", "S"), ln("A", "S")]);
    expect(brief(r)).toEqual({ kind: "held", start: "2026-12-28", required: "2026-12-28", holders: ["A"], rooms: [["B", 4], ["A", 0]], skipped: [] });
  });

  it("keeps every link of a tie as a holder", () => {
    const r = reasonOf([A, ms("P", "2026-12-24"), task("B", "2026-12-14", 1), task("S", "2026-12-28", 3)], [ln("A", "S"), ln("P", "S"), ln("B", "S")]);
    expect([r.kind, r.holders.map((b) => b.link.from)]).toEqual(["held", ["A", "P"]]);
  });

  it("says a task was put later than its links require, and holds it by none", () => {
    expect(brief(reasonOf([A, task("S", "2027-01-04", 3)], [ln("A", "S")]))).toEqual({ kind: "later", start: "2027-01-04", required: "2026-12-28", holders: [], rooms: [["A", 4]], skipped: [] });
  });

  it("says a task starts earlier than its links require, with a negative room", () => {
    expect(brief(reasonOf([A, task("S", "2026-12-23", 3)], [ln("A", "S")]))).toEqual({ kind: "early", start: "2026-12-23", required: "2026-12-28", holders: [], rooms: [["A", -2]], skipped: [] });
  });

  it("counts a start on a day off from the working day it is shown on", () => {
    expect(brief(reasonOf([A, task("S", "2026-12-26", 3)], [ln("A", "S")]))).toMatchObject({ kind: "held", start: "2026-12-28" });
  });

  it("skips a link from an undated item and a link in a loop, and names why", () => {
    const r = reasonOf([A, task("S", "2026-12-28", 3), task("L", "2026-12-01", 1)], [ln("A", "S"), ln("U", "S"), ln("L", "S"), ln("S", "L")]);
    expect(brief(r)).toEqual({ kind: "held", start: "2026-12-28", required: "2026-12-28", holders: ["A"], rooms: [["A", 0]], skipped: [["U", "undated"], ["L", "loop"]] });
  });

  it("gives the reason of a skipped link and throws for any other", () => {
    const r = reasonOf([A, task("S", "2026-12-28", 3)], [ln("A", "S"), ln("U", "S")]);
    expect(skipReason(r, ln("U", "S"))).toBe("undated");
    expect(() => skipReason(r, ln("A", "S"))).toThrow("Link A>S is not one that S's start skipped");
    expect(() => skipReason(r, ln("X", "S"))).toThrow("Link X>S is not one that S's start skipped");
  });

  it("throws for an item with no schedule", () => {
    expect(() => reasonOf([A], [], "S")).toThrow();
  });

  it("agrees with push: a pushed item is held at its new start by the link that needs the latest day", () => {
    const types: readonly LinkType[] = ["FS", "SS", "FF", "SF"];
    const link = fc.record({ type: fc.constantFrom(...types), lag: fc.integer({ min: -4, max: 6 }), at: fc.integer({ min: 0, max: 30 }), dur: fc.integer({ min: 1, max: 6 }) });
    fc.assert(
      fc.property(fc.array(link, { minLength: 1, maxLength: 4 }), fc.integer({ min: 1, max: 5 }), (ls, dur) => {
        const preds = ls.map((l, i) => ({ ...task(`p${i}`, "2026-12-07", l.dur), start: task("x", "2026-12-07", 1).start + l.at }));
        const root = task("R", "2026-01-05", 1);
        const succ = task("S", "2026-06-01", dur);
        const links = ls.map((l, i) => ln(`p${i}`, "S", l.type, l.lag));
        const v = view([root, succ, ...preds], links);
        const moved = push(v, preds.map((x) => x.id)).moves.get("S");
        if (moved === undefined) throw new Error("the item was not pushed");
        const placed = { ...succ, start: moved };
        const r = startReason(view([placed, ...preds], links), "S");
        expect(r.kind).toBe("held");
        expect(r.holders.map((b) => b.link)).toEqual(links.filter((l, i) => earliest(placed, l, preds[i], v.cal) === moved));
      }),
    );
  });
});

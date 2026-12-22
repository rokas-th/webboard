import { describe, expect, it } from "vitest";
import { ln, ms, task, view } from "../../test/fixtures/sched";
import { toIso } from "../../domain/dates";
import type { Link } from "../../domain/model";
import { startReason, type Sched } from "../../domain/schedule";
import { KIND_BOX, kindPicture, startPicture, type StartPicture } from "./linkPictures";
import { LINK_TYPES } from "./linkText";

const picture = (items: readonly Sched[], links: readonly Link[]): StartPicture => {
  const v = view(items, links);
  const succ = v.items.get("S");
  if (succ === undefined) throw new Error("no S");
  return startPicture(succ, startReason(v, "S"), v.cal);
};

const tenths = (n: number): number => Math.round(n * 10) / 10;

const lines = (p: StartPicture): unknown[] => p.links.map((r) => [r.id, r.holds, r.lines.map((l) => [l.kind, tenths(l.x0), tenths(l.x1)])]);

describe("kindPicture", () => {
  it("ties the edges its kind names, with the head on the second bar", () => {
    const edges = LINK_TYPES.map((t) => {
      const p = kindPicture(t);
      const from = Number(/^M([\d.]+),/.exec(p.tie)?.[1]);
      const to = Number(/^M([\d.]+),/.exec(p.head)?.[1]);
      return [t, from === p.first.x1 ? "end" : from === p.first.x0 ? "start" : "none", to === p.second.x1 ? "end" : to === p.second.x0 ? "start" : "none"];
    });
    expect(edges).toEqual([
      ["FS", "end", "start"],
      ["SS", "start", "start"],
      ["FF", "end", "end"],
      ["SF", "start", "end"],
    ]);
  });

  it("places the second bar where its kind lets it be", () => {
    const [fs, ss, ff, sf] = LINK_TYPES.map(kindPicture);
    expect([fs.second.x0 > fs.first.x1, ss.second.x0 === ss.first.x0, ff.second.x1 === ff.first.x1, sf.second.x1 < sf.first.x0]).toEqual([true, true, true, true]);
  });

  it("draws four different pictures inside their box", () => {
    expect(new Set(LINK_TYPES.map((t) => JSON.stringify(kindPicture(t)))).size).toBe(4);
    LINK_TYPES.forEach((t) => {
      const p = kindPicture(t);
      [p.first, p.second].forEach((s) => expect([s.x0 >= 0, s.x0 < s.x1, s.x1 <= KIND_BOX.width]).toEqual([true, true, true]));
    });
  });
});

describe("startPicture", () => {
  it("puts every bar on one day scale", () => {
    const p = picture([task("A", "2026-11-02", 5), task("S", "2026-11-09", 5)], [ln("A", "S")]);
    expect([p.links[0].bar, p.own.bar].map((b) => [tenths(b.x0), tenths(b.x1)])).toEqual([
      [0, 41.7],
      [58.3, 100],
    ]);
    expect(p.ticks.map((t) => [toIso(t.day), tenths(t.x)])).toEqual([
      ["2026-11-02", 0],
      ["2026-11-05", 25],
      ["2026-11-08", 50],
      ["2026-11-11", 75],
    ]);
  });

  it("draws a tie for the holder and room for the other", () => {
    const p = picture([task("A", "2026-11-02", 5), task("B", "2026-11-02", 2), task("S", "2026-11-09", 5)], [ln("A", "S"), ln("B", "S")]);
    expect(lines(p)).toEqual([
      ["A", true, [["tie", 41.7, 58.3]]],
      ["B", false, [["room", 16.7, 58.3]]],
    ]);
  });

  it("draws the waiting days of a lag", () => {
    const p = picture([task("A", "2026-11-02", 5), task("S", "2026-11-11", 3)], [ln("A", "S", "FS", 2)]);
    expect(lines(p)).toEqual([["A", true, [["tie", 41.7, 58.3], ["wait", 58.3, 75]]]]);
  });

  it("runs under the bar for a link from a start, and ends at the finish of the kinds that hold it", () => {
    const ss = picture([task("A", "2026-11-02", 5), task("S", "2026-11-04", 3)], [ln("A", "S", "SS", 2)]).links[0];
    expect([ss.below, tenths(ss.anchor), tenths(ss.target)]).toEqual([true, 0, 40]);
    const ff = picture([task("A", "2026-11-02", 5), task("S", "2026-11-04", 3)], [ln("A", "S", "FF")]).links[0];
    expect([tenths(ff.anchor), tenths(ff.target), ff.lines]).toEqual([100, 100, []]);
  });

  it("marks a link the item starts too early for", () => {
    const p = picture([task("A", "2026-11-02", 5), task("S", "2026-11-04", 3)], [ln("A", "S")]);
    expect(p.links[0].lines.map((l) => l.kind)).toEqual(["short"]);
  });

  it("keeps two milestones on one day inside the picture", () => {
    const p = picture([ms("A", "2026-11-04"), ms("S", "2026-11-04")], [ln("A", "S", "SS")]);
    expect([p.own.milestone, p.own.bar.x0, p.links[0].bar.x0]).toEqual([true, 50, 50]);
  });
});

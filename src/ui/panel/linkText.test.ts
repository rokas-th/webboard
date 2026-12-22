import { describe, expect, it } from "vitest";
import { ln, ms, task, view } from "../../test/fixtures/sched";
import { toIso } from "../../domain/dates";
import type { Link, LinkType } from "../../domain/model";
import { startReason, type Sched } from "../../domain/schedule";
import { emptyText, linkSentence, LINK_TYPES, nothingCountsText, roomText, whyText } from "./linkText";

const each = (side: "waits" | "blocks", lag: number): string[] => LINK_TYPES.map((t) => linkSentence(side, t, lag));

const why = (items: readonly Sched[], links: readonly Link[], kind: "task" | "milestone" = "task"): string =>
  whyText(startReason(view(items, links), "S"), { kind, name: (id) => `Item ${id}`, day: toIso });

const A = task("A", "2026-11-02", 5);

const HELD: readonly (readonly [LinkType, number, string, string])[] = [
  ["FS", 0, "2026-11-09", "Starts 2026-11-09 because “Item A” finishes 2026-11-06."],
  ["FS", 2, "2026-11-11", "Starts 2026-11-11 because “Item A” finishes 2026-11-06 and this starts 2 working days after that."],
  ["FS", -1, "2026-11-06", "Starts 2026-11-06 because “Item A” finishes 2026-11-06 and this can start 1 working day before that."],
  ["SS", 0, "2026-11-02", "Starts 2026-11-02 because “Item A” starts 2026-11-02."],
  ["FF", 0, "2026-11-05", "Starts 2026-11-05 because “Item A” finishes 2026-11-06 and this finishes no earlier."],
  ["FF", 1, "2026-11-06", "Starts 2026-11-06 because “Item A” finishes 2026-11-06 and this finishes 1 working day after that."],
  ["SF", 0, "2026-10-30", "Starts 2026-10-30 because “Item A” starts 2026-11-02 and this finishes no earlier."],
];

describe("linkSentence", () => {
  it("says each kind from the side that waits", () => {
    expect(each("waits", 0)).toEqual(["This starts after it finishes.", "This starts after it starts.", "This finishes after it finishes.", "This finishes after it starts."]);
  });

  it("says the same links from the side that blocks", () => {
    expect(each("blocks", 0)).toEqual(["It starts after this finishes.", "It starts after this starts.", "It finishes after this finishes.", "It finishes after this starts."]);
  });

  it("says waiting days and an overlap", () => {
    expect([linkSentence("waits", "FS", 2), linkSentence("blocks", "FF", 1), linkSentence("waits", "SS", -1), linkSentence("blocks", "SF", -3)]).toEqual([
      "This starts 2 working days after it finishes.",
      "It finishes 1 working day after this finishes.",
      "This can start 1 working day before it starts.",
      "It can finish 3 working days before this starts.",
    ]);
  });
});

describe("whyText", () => {
  it.each(HELD)("%s with lag %i", (type, lag, start, text) => {
    expect(why([A, task("S", start, 2)], [ln("A", "S", type, lag)])).toBe(text);
  });

  it("names the others of a tie", () => {
    const S = task("S", "2026-11-09", 2);
    const B = task("B", "2026-11-05", 2);
    const C = ms("C", "2026-11-06");
    expect(why([A, B, S], [ln("A", "S"), ln("B", "S")])).toBe("Starts 2026-11-09 because “Item A” finishes 2026-11-06. “Item B” holds the same date.");
    expect(why([A, B, C, S], [ln("A", "S"), ln("B", "S"), ln("C", "S")])).toBe("Starts 2026-11-09 because “Item A” finishes 2026-11-06. “Item B” and 1 more hold the same date.");
  });

  it("says when the item was put later, or starts earlier, than its links ask", () => {
    expect(why([A, task("S", "2026-11-12", 2)], [ln("A", "S")])).toBe("Starts 2026-11-12, where it was put. Its links allow 2026-11-09, 3 working days earlier.");
    expect(why([A, task("S", "2026-11-04", 2)], [ln("A", "S")])).toBe("Starts 2026-11-04. Its links ask for 2026-11-09 or later.");
  });

  it("says nothing holds an item without links", () => {
    expect([why([task("S", "2026-11-04", 2)], []), why([ms("S", "2026-11-04")], [], "milestone")]).toEqual([
      "Nothing. This task starts when you put it.",
      "Nothing. This milestone starts when you put it.",
    ]);
  });
});

it("has the empty, uncounted and room texts", () => {
  expect([emptyText("waits", "task"), emptyText("blocks", "task"), nothingCountsText("undated", "Lens"), roomText(0), roomText(1), roomText(4)]).toEqual([
    "Nothing. This task starts when you put it.",
    "Nothing waits for this task.",
    "No link holds the date: “Lens” has no dates yet.",
    "leaves no room",
    "leaves 1 working day of room",
    "leaves 4 working days of room",
  ]);
});

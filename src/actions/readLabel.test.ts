import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { STEP_COLOURS } from "../domain/model";
import { SAMPLES } from "../test/textSamples";
import { label as german } from "../text/de/label";
import { labelOf, logLabel, sayLabel, writeLabel, type Label, type LabelArgs, type NamedStop, type Subject } from "./logLabel";
import { READ_AT_MOST, readingsOf, readLabel } from "./readLabel";

const MAC = { id: "ab12cd34ef5", name: "Mac", earlier: false } as const;
const SURVEY: Subject = { k: "item", name: "Survey" };

const say = (l: Label): string => sayLabel(l, german);

const readIn = (lbl: string): string | null => {
  const read = readLabel(lbl);
  return read === null ? null : say(read);
};

const PARTS: ReadonlySet<string> = new Set<keyof typeof logLabel>(["pushed", "calendarEffect", "undid", "redid", "reverted", "broughtBack", "recorded", "keptSo", "stays", "keptWhere"]);

const isKey = (k: string): k is keyof LabelArgs => k in logLabel;

const KEYS = Object.keys(logLabel).filter(isKey);

const LABEL_SAMPLES: { readonly [K in keyof LabelArgs]: readonly LabelArgs[K][] } = SAMPLES.actions.label;

const sampled = <K extends keyof LabelArgs>(k: K): Label[] => LABEL_SAMPLES[k].map((a) => [{ k, a }] as Label);

const WHOLE: readonly Label[] = [
  ...KEYS.filter((k) => !PARTS.has(k) && k !== "sideStarts").flatMap(sampled),
  ...sampled("pushed")
    .filter((l) => writeLabel(l) !== "")
    .map((l): Label => [...labelOf("moved", SURVEY, 3), ...l]),
  ...sampled("calendarEffect")
    .filter((l) => writeLabel(l) !== "")
    .flatMap((l): Label[] => [
      [...labelOf("calendar"), ...l],
      [...labelOf("keptOf", [MAC], { k: "calendar" }), ...l],
    ]),
  ...sampled("sideStarts").map((l): Label => [...labelOf("keptWhere"), ...l]),
];

const RENAMED = "Renamed “A” to “B”";

describe("a stored label", () => {
  it.each(WHOLE.map((l): [string, Label] => [writeLabel(l), l]))("%s is read back and said in German", (lbl, l) => {
    const read = readLabel(lbl);
    expect(read).not.toBeNull();
    expect(read === null ? null : [writeLabel(read), say(read)]).toEqual([lbl, say(l)]);
  });

  it("covers every label but the parts of one", () => {
    expect(WHOLE.flatMap((l) => l.map((p) => p.k)).filter((k, i, all) => all.indexOf(k) === i).sort()).toEqual(
      KEYS.filter((k) => !["undid", "redid", "reverted", "broughtBack", "recorded", "keptSo", "stays"].includes(k)).sort(),
    );
  });

  it.each([
    ["Undid: " + RENAMED, "Rückgängig gemacht: «A» in «B» umbenannt"],
    ["Redid: Moved “Survey” later by 3 working days; 2 dependent items moved", "Wiederholt: «Survey» um 3 Arbeitstage nach hinten verschoben; 2 abhängige Einträge verschoben"],
    ["Undid: Reverted: Brought back: Moved “A” to “Later”", "Rückgängig gemacht: Zurückgenommen: Wieder übernommen: «A» in den Schritt «Später» verschoben"],
    ["Kept the Mac version, so " + RENAMED + " stays", "Version von Mac behalten: «A» in «B» umbenannt – bleibt bestehen"],
    ["Kept the Device ab12 version, so Undid: " + RENAMED + " is undone", "Version von Gerät ab12 behalten: Rückgängig gemacht: «A» in «B» umbenannt – ist rückgängig gemacht"],
    ["Kept the Mac version, so Kept the iPhone version, so " + RENAMED + " stays is undone", "Version von Mac behalten: Version von iPhone behalten: «A» in «B» umbenannt – bleibt bestehen – ist rückgängig gemacht"],
    ["Kept the version where Moved “A” to the Trash", "Version behalten: «A» in den Papierkorb verschoben"],
    ["Kept the version where “A” starts 3 Nov, 1 item moves", "Version behalten: «A» ab 3. Nov. eingeplant, 1 Eintrag verschiebt sich"],
  ])("%s is read with the label inside it", (lbl, said) => {
    expect(readIn(lbl)).toBe(said);
  });

  it("keeps what stands inside when that has two readings", () => {
    expect(readIn("Undid: Renamed “a” to “b” to “c”")).toBe("Rückgängig gemacht: Renamed “a” to “b” to “c”");
  });

  it("says what it knows around a label from a newer WebBoard", () => {
    expect(["Undid: Folded “A”", "Kept the Mac version, so Folded “A” stays"].map(readIn)).toEqual(["Rückgängig gemacht: Folded “A”", "Version von Mac behalten: Folded “A” – bleibt bestehen"]);
  });

  it.each(["Renamed “a” to “b” to “c”", "Linked “a” → “b” → “c” (FS)", "Assigned “a” to “b” to “c”"])("%s has two readings and is not read", (lbl) => {
    expect([readingsOf(lbl).length, readLabel(lbl)]).toEqual([2, null]);
  });

  it.each([
    "",
    "Add plan",
    "Moved “A” later by 1 working days",
    "Moved “A” later by -3 working days",
    "Scheduled “A” from 31 Feb",
    "Scheduled “A” from 03 Nov",
    "Scheduled “A” from 3 Nov 27",
    "Marked “A” finished",
    "Linked “A” → “B” (XX)",
    "Coloured “A” mauve",
    "Renamed “A” to “B”; 2 dependent items moved",
    "Renamed “A” to “B”.",
    "Set the initials of “A” to M O",
    "Moved 99999999999999999999 items to the Trash",
    "Moved “A” later by 1 working day; 1 moved, stopped at held “B”, and 99999999 more",
    "Kept the  version of “A”",
    "Added 0 tasks to “A",
  ])("%j was not written by WebBoard and is not read", (lbl) => {
    expect(readingsOf(lbl)).toEqual([]);
  });

  it("is left alone when it is longer than any WebBoard writes for people", () => {
    const name = "”; ".repeat(READ_AT_MOST);
    expect(readLabel(`Moved “${name}” to the Trash`)).toBeNull();
  });

  it("is read quickly even when its names are full of the words between them", () => {
    const fits = (part: string, room: number): string => part.repeat(Math.floor(room / part.length));
    const hard = [
      `Linked “${fits("” → “", READ_AT_MOST - 20)}” (FS)`,
      `Shortened the lag of “${fits("” → “” to ", READ_AT_MOST - 60)}” to 3 working days`,
      `Moved “${fits("”; 1 moved, stopped at held “", READ_AT_MOST - 40)}” to the Trash`,
      `Kept the ${fits("version, so Kept the ", READ_AT_MOST - 60)}Mac version, so ${RENAMED} stays`,
      `Kept the Mac version of ${fits("the step “a” and ", READ_AT_MOST - 60)}the step “a”`,
      fits("Undid: ", READ_AT_MOST - 40) + RENAMED,
    ];
    const start = performance.now();
    hard.forEach((lbl) => expect(lbl.length).toBeLessThanOrEqual(READ_AT_MOST));
    hard.forEach((lbl) => german.recorded(lbl));
    expect(performance.now() - start).toBeLessThan(2_000);
  });
});

const arbName = fc
  .array(fc.constantFrom("“", "”", " to ", "” to “", "→", " → ", " from 3 Nov", " and ", "; 2 moved", "1", " item", "Survey", "Later", "ß", ",", " in people", " version of ", " stays", ": ", "Undid: "), { minLength: 1, maxLength: 5 })
  .map((parts) => parts.join(""));
const arbCount = fc.integer({ min: 0, max: 2000 });
const arbDate = fc.record({ y: fc.option(fc.integer({ min: 1900, max: 2199 })), m: fc.integer({ min: 1, max: 12 }), d: fc.integer({ min: 1, max: 28 }) });
const arbSubject: fc.Arbitrary<Subject> = fc.oneof(
  arbName.map((name): Subject => ({ k: "item", name })),
  arbCount.map((n): Subject => ({ k: "items", n })),
);
const arbKind = fc.constantFrom("task" as const, "group" as const, "milestone" as const);
const arbColour = fc.constantFrom(...STEP_COLOURS);
const arbStop: fc.Arbitrary<NamedStop> = fc.record({ reason: fc.constantFrom("held" as const, "done" as const, "doing" as const), name: arbName });

const arbPlain: fc.Arbitrary<Label> = fc.oneof(
  fc.tuple(arbSubject, fc.integer({ min: -400, max: 400 })).map(([s, n]) => labelOf("moved", s, n)),
  fc.tuple(arbKind, arbName).map((a) => labelOf("added", ...a)),
  fc.tuple(arbCount, fc.option(arbName)).map((a) => labelOf("addedMany", ...a)),
  fc.tuple(arbName, arbName).map((a) => labelOf("renamed", ...a)),
  fc.tuple(arbName, arbDate).map((a) => labelOf("scheduled", ...a)),
  fc.tuple(arbName, fc.constantFrom("todo" as const, "doing" as const, "done" as const)).map((a) => labelOf("marked", ...a)),
  fc.tuple(arbSubject, arbName).map((a) => labelOf("into", ...a)),
  arbSubject.map((s) => labelOf("trashed", s)),
  fc.tuple(arbName, arbName, fc.constantFrom("FS" as const, "SS" as const, "FF" as const, "SF" as const)).map((a) => labelOf("linked", ...a)),
  fc.tuple(arbName, arbName, fc.integer({ min: -9, max: 9 })).map((a) => labelOf("shortened", ...a)),
  fc.tuple(arbKind, arbName, arbName, arbCount, arbCount).map((a) => labelOf("duplicated", ...a)),
  fc.tuple(arbName, arbColour).map((a) => labelOf("stepColoured", ...a)),
  fc.tuple(arbName, fc.boolean()).map((a) => labelOf("stepCompletes", ...a)),
  fc.tuple(arbName, fc.integer({ min: 1, max: 40 }), arbName).map((a) => labelOf("stepDeleted", ...a)),
  fc.tuple(arbSubject, arbName).map((a) => labelOf("toStep", ...a)),
  fc.tuple(arbName, fc.integer({ min: 1, max: 40 }), fc.option(arbName)).map((a) => labelOf("personRemoved", ...a)),
  fc.tuple(arbName, arbSubject).map((a) => labelOf("assigned", ...a)),
  arbName.map((file) => labelOf("updated", file)),
);

const arbWhole: fc.Arbitrary<Label> = fc.oneof(
  arbPlain,
  fc.tuple(arbSubject, arbCount, fc.array(arbStop, { minLength: 1, maxLength: 3 })).map(([s, n, stops]): Label => [...labelOf("moved", s, 2), ...labelOf("pushed", n, stops)]),
  fc.tuple(fc.constantFrom("undid" as const, "redid" as const, "reverted" as const, "broughtBack" as const), arbPlain).map(([k, l]): Label => [...labelOf(k), ...labelOf("recorded", writeLabel(l))]),
  fc.tuple(arbPlain, fc.boolean()).map(([l, on]): Label => [...labelOf("keptSo", [MAC]), ...labelOf("recorded", writeLabel(l)), ...labelOf("stays", on)]),
  arbSubject.map((s) => labelOf("keptOf", [MAC], s)),
);

describe("a stored label with difficult names", () => {
  it("has at least one reading, and every reading writes the same label again", () => {
    fc.assert(
      fc.property(arbWhole, (l) => {
        const lbl = writeLabel(l);
        const all = readingsOf(lbl);
        expect(all.length).toBeGreaterThan(0);
        expect(new Set(all.map(writeLabel))).toEqual(new Set([lbl]));
      }),
      { numRuns: 2000 },
    );
  });

  it("is said as it was meant whenever it has exactly one reading", () => {
    fc.assert(
      fc.property(arbWhole, (l) => {
        const read = readLabel(writeLabel(l));
        if (read !== null) expect(say(read)).toBe(say(l));
      }),
      { numRuns: 2000 },
    );
  });
});

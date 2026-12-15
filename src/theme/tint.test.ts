import { describe, expect, it } from "vitest";
import { STEP_COLOURS, type StepColour } from "../domain/model";
import { contrast, mix, type Hex } from "./colour";
import { COLUMN_TINT, HEAD_TINT, type Tokens } from "./derive";
import { PRESETS, tokensOf } from "./presets";

const colourOf = (t: Tokens, c: StepColour): Hex => {
  switch (c) {
    case "cyan":
      return t.cyan;
    case "magenta":
      return t.magenta;
    case "amber":
      return t.amber;
    case "slate":
      return t.dim;
    case "violet":
      return t["s-violet"];
    case "lime":
      return t["s-lime"];
    case "coral":
      return t["s-coral"];
    case "sky":
      return t["s-sky"];
    case "orchid":
      return t["s-orchid"];
  }
};

const ratiosAt = (share: number): readonly { pair: string; ratio: number }[] =>
  PRESETS.flatMap((p) => {
    const t = tokensOf(p);
    return STEP_COLOURS.map((c) => ({ pair: `${p.id} ${c}`, ratio: contrast(colourOf(t, c), mix(t.panel, colourOf(t, c), share)) }));
  });

const dimAt = (share: number): readonly { pair: string; ratio: number }[] =>
  PRESETS.flatMap((p) => {
    const t = tokensOf(p);
    return STEP_COLOURS.map((c) => ({ pair: `${p.id} ${c}`, ratio: contrast(t.dim, mix(t.panel, colourOf(t, c), share)) }));
  });

const dimShortAt = (share: number, floor: number): readonly string[] => dimAt(share).filter(({ ratio }) => ratio < floor).map(({ pair, ratio }) => `${pair}: ${ratio.toFixed(2)}`);

const dimWorstAt = (share: number): number => Math.min(...dimAt(share).map(({ ratio }) => ratio));

const shortAt = (share: number): readonly string[] => ratiosAt(share).filter(({ ratio }) => ratio < 4.5).map(({ pair, ratio }) => `${pair}: ${ratio.toFixed(2)}`);

const worstAt = (share: number): number => Math.min(...ratiosAt(share).map(({ ratio }) => ratio));

describe("step tints", () => {
  it("tints the column ground 4 % and the head 7 % toward the step colour", () => {
    expect([COLUMN_TINT, HEAD_TINT]).toEqual([0.04, 0.07]);
  });

  it("keeps every step colour at 4.5 on its own tinted head, in all 15 presets and for all nine colours", () => {
    expect([PRESETS.length, STEP_COLOURS.length]).toEqual([15, 9]);
    expect(shortAt(HEAD_TINT)).toEqual([]);
    expect(shortAt(COLUMN_TINT)).toEqual([]);
    expect(worstAt(HEAD_TINT).toFixed(2)).toBe("4.59");
  });

  it("bites: the same check at 30 % fails for at least one preset and colour", () => {
    expect(shortAt(0.3).length).toBeGreaterThan(0);
  });

  it("keeps dim text at 4.5 on every tinted column ground and the head's dim icons at 3 on every tinted head", () => {
    expect(dimShortAt(COLUMN_TINT, 4.5)).toEqual([]);
    expect(dimShortAt(HEAD_TINT, 3)).toEqual([]);
    expect([dimWorstAt(COLUMN_TINT).toFixed(2), dimWorstAt(HEAD_TINT).toFixed(2)]).toEqual(["4.65", "4.33"]);
  });

  it("bites: dim text on a 30 % ground falls below 4.5 for at least one preset and colour", () => {
    expect(dimShortAt(0.3, 4.5).length).toBeGreaterThan(0);
  });
});

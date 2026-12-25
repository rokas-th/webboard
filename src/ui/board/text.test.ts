import { describe, expect, it } from "vitest";
import { STEP_COLOURS } from "../../domain/model";
import { colourName } from "./text";

describe("colourName", () => {
  it("names every colour a step can have", () => {
    expect(STEP_COLOURS.map(colourName)).toEqual(["Cyan", "Violet", "Magenta", "Lime", "Amber", "Coral", "Sky", "Slate", "Orchid"]);
  });
});

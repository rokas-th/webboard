import { describe, expect, it } from "vitest";
import { MAX_PASTE, pasted } from "./paste";

const lines = (n: number): string[] => Array.from({ length: n }, (_, i) => `Task ${i + 1}`);

describe("pasted", () => {
  it("leaves text without a line break to the field", () => {
    expect([pasted("Coat the mirror", "", 0, 0), pasted("- Coat", "", 0, 0), pasted("a\tb", "", 0, 0), pasted("", "x", 1, 1)]).toEqual(Array(4).fill({ k: "plain" }));
  });

  it("takes every kind of line break, trims, and drops empty lines", () => {
    expect(pasted("Coat\r\nBalance\rAlign\n\n   \n  Test  \n", "", 0, 0)).toEqual({ k: "many", names: ["Coat", "Balance", "Align", "Test"] });
  });

  it("drops one leading bullet and keeps numbers, and dashes inside a line", () => {
    expect(pasted("- Coat\n* Balance\n• Align\n•\tTest\n1. Pack\n-5 degrees\n- - Ship\nA - B", "", 0, 0)).toEqual({
      k: "many",
      names: ["Coat", "Balance", "Align", "Test", "1. Pack", "-5 degrees", "- Ship", "A - B"],
    });
  });

  it("drops a bullet without text", () => {
    expect(pasted("- Coat\n-\n- \nAlign", "", 0, 0)).toEqual({ k: "many", names: ["Coat", "Align"] });
  });

  it("puts a single line left over into the draft, and says where the caret goes", () => {
    expect(pasted("- Coat\n", "", 0, 0)).toEqual({ k: "one", text: "Coat", caret: 4 });
    expect(pasted("\nnorth \n", "The ridge", 4, 4)).toEqual({ k: "one", text: "The northridge", caret: 9 });
    expect(pasted("\n\n", "The ridge", 3, 9)).toEqual({ k: "one", text: "The", caret: 3 });
  });

  it("joins what stands before the caret to the first line, and what stands after it to the last", () => {
    expect(pasted("mirror\nBalance\nAlign", "Coat the  the arm", 9, 9)).toEqual({ k: "many", names: ["Coat the mirror", "Balance", "Align the arm"] });
    expect(pasted("Pack\nShip", "old text", 0, 8)).toEqual({ k: "many", names: ["Pack", "Ship"] });
  });

  it("keeps a tab inside a line for the name rule to turn into a space", () => {
    expect(pasted("Coat\tIlse\nAlign", "", 0, 0)).toEqual({ k: "many", names: ["Coat\tIlse", "Align"] });
  });

  it("takes 200 lines and refuses 201", () => {
    expect(MAX_PASTE).toBe(200);
    expect(pasted(lines(200).join("\n"), "", 0, 0)).toEqual({ k: "many", names: lines(200) });
    expect(pasted(lines(201).join("\n"), "Draft", 5, 5)).toEqual({ k: "tooMany", count: 201 });
  });
});

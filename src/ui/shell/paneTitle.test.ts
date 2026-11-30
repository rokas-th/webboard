import { describe, expect, it } from "vitest";
import { paneTitle } from "./paneTitle";

describe("paneTitle", () => {
  it.each([
    ["list", true, true, false, "Hide the plan list (⌘B)"],
    ["list", false, true, false, "Show the plan list (⌘B)"],
    ["list", true, false, false, "Hide the plan list (Ctrl B)"],
    ["list", false, false, false, "Show the plan list (Ctrl B)"],
    ["inspector", true, true, false, "Hide the inspector (⌥⌘I)"],
    ["inspector", false, true, false, "Show the inspector (⌥⌘I)"],
    ["inspector", true, false, false, "Hide the inspector (Ctrl Alt I)"],
    ["inspector", false, false, false, "Show the inspector (Ctrl Alt I)"],
    ["list", true, true, true, "Hide the plan list (⌘B) · needs attention"],
    ["list", false, true, true, "Show the plan list (⌘B) · needs attention"],
    ["list", true, false, true, "Hide the plan list (Ctrl B) · needs attention"],
    ["list", false, false, true, "Show the plan list (Ctrl B) · needs attention"],
  ] as const)("titles the %s open=%s command=%s attention=%s as %j", (side, open, command, attention, title) => {
    expect(paneTitle(side, open, command, attention)).toBe(title);
  });

  it("throws when the inspector is said to need attention", () => {
    expect(() => paneTitle("inspector", true, true, true)).toThrow("paneTitle: only the plan list can need attention, not the inspector");
    expect(() => paneTitle("inspector", false, false, true)).toThrow("paneTitle: only the plan list can need attention, not the inspector");
  });
});

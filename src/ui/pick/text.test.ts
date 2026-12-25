import { describe, expect, it } from "vitest";
import type { SkipReason } from "../../actions/bulk";
import { PICK_TEXT } from "./text";

const skips = (...reasons: SkipReason[]) => reasons.map((reason, i) => ({ name: `Task ${i + 1}`, reason }));

describe("what a bulk edit left out", () => {
  it("names one task with its reason", () => {
    const one = (reason: SkipReason, edit: "step" | "assignees" = "step"): string => PICK_TEXT.leftOut(skips(reason), edit);
    expect(one("noDates")).toBe(". “Task 1” was left out: it has no dates");
    expect(one("group")).toBe(". “Task 1” was left out: groups have no step");
    expect(one("group", "assignees")).toBe(". “Task 1” was left out: groups have no assignees");
    expect(one("milestoneStatus")).toBe(". “Task 1” was left out: it is done when its predecessors are done");
    expect(one("assigneesFull")).toBe(". “Task 1” was left out: it already has 8 assignees");
    expect(one("selfParent")).toBe(". “Task 1” was left out: a group cannot go inside itself");
  });

  it("counts several by reason, one or many of each", () => {
    expect(PICK_TEXT.leftOut(skips("noDates", "group", "noDates"), "step")).toBe(". 3 were left out: 2 have no dates, 1 is a group");
    expect(PICK_TEXT.leftOut(skips("milestoneStatus", "group", "group"), "step")).toBe(". 3 were left out: 1 is done when its predecessors are done, 2 are groups");
    expect(PICK_TEXT.leftOut(skips("milestoneStatus", "milestoneStatus"), "step")).toBe(". 2 were left out: 2 are done when their predecessors are done");
    expect(PICK_TEXT.leftOut(skips("assigneesFull", "assigneesFull", "noDates"), "assignees")).toBe(". 3 were left out: 2 already have 8 assignees, 1 has no dates");
    expect(PICK_TEXT.leftOut(skips("assigneesFull", "selfParent", "selfParent"), "assignees")).toBe(". 3 were left out: 1 already has 8 assignees, 2 are the group itself or contain it");
    expect(PICK_TEXT.leftOut([], "step")).toBe("");
  });
});

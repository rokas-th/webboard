import { describe, expect, it } from "vitest";
import * as dates from "../domain/dates";
import { deviceName, fmtShort, formerText, importedPlanToast, items, labelToast, toastOf, workingDays } from "./copy";
import { labelOf } from "./logLabel";

describe("copy", () => {
  it("re-exports fmtShort from domain/dates", () => {
    expect(fmtShort).toBe(dates.fmtShort);
  });

  it("counts items and working days for 0, 1 and 2", () => {
    expect([0, 1, 2].map(items)).toEqual(["0 items", "1 item", "2 items"]);
    expect([0, 1, 2].map(workingDays)).toEqual(["0 working days", "1 working day", "2 working days"]);
    expect([-1, -2].map(workingDays)).toEqual(["−1 working day", "−2 working days"]);
  });

  it("names an imported plan, its tasks and the conflicts to fix", () => {
    expect([importedPlanToast("Dome", 1, 0), importedPlanToast("Dome", 5, 1), importedPlanToast("Dome", 5, 2)]).toEqual([
      "Imported “Dome” with 1 task.",
      "Imported “Dome” with 5 tasks — 1 conflict to fix",
      "Imported “Dome” with 5 tasks — 2 conflicts to fix",
    ]);
  });

  it("names a device, or its id prefix when unknown", () => {
    const devices = new Map([["d1", "Mac"]]);
    expect(deviceName(devices, "d1")).toBe("Mac");
    expect(deviceName(devices, "ab12cd34ef5")).toBe("Device ab12");
  });

  it("makes a toast from the label and its sentences", () => {
    expect(toastOf("Moved “Sprint 4” to the Trash", [])).toBe("Moved “Sprint 4” to the Trash.");
    expect(toastOf("Moved “Sprint 4” to the Trash", ["Undo brings it back."])).toBe("Moved “Sprint 4” to the Trash. Undo brings it back.");
  });

  it("says a label and its suffix in the language of the app", () => {
    const l = [...labelOf("resized", "Survey", 4), ...labelOf("pushed", 2, [])];
    expect(labelToast(l, ["Undo brings it back."])).toBe("Resized “Survey” to 4 working days; 2 dependent items moved. Undo brings it back.");
  });

  it("names a former person by name, or without one", () => {
    expect(formerText("Mira Okafor")).toBe("Former: Mira Okafor");
    expect(formerText(null)).toBe("Former person");
  });
});

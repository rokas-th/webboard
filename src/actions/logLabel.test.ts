import { describe, expect, it } from "vitest";
import { fmtNear, LOG_STYLE } from "../domain/dates";
import { logDate, logDateText } from "../domain/logDate";
import { sideLabel, type SideDevice } from "../plan/side";
import { SAMPLES, spoken } from "../test/textSamples";
import { en } from "../text/en";
import { calendarEffect, itemsSubject, labelOf, logLabel, pushEffect, sayLabel, subjectText, writeLabel, type Label, type Subject } from "./logLabel";

const FROZEN: Readonly<Record<keyof typeof logLabel, readonly string[]>> = {
  moved: ["Moved “Survey” later by 3 working days", "Moved 4 items earlier by 1 working day"],
  resized: ["Resized “Survey” to 1 working day", "Resized “Survey” to 12 working days"],
  added: ["Added task “Survey”", "Added group “Dome”", "Added milestone “First light”"],
  addedMany: ["Added 3 tasks to “Dome”", "Added 1 task"],
  renamed: ["Renamed “Survey” to “Site survey”"],
  scheduled: ["Scheduled “Survey” from 3 Nov", "Scheduled “Survey” from 3 Nov 2027"],
  unscheduled: ["Unscheduled “Survey”"],
  marked: ["Marked “Survey” done", "Marked “Survey” in progress", "Marked “Survey” to do"],
  progress: ["Set “Survey” to 40 %"],
  horizon: ["Moved “Survey” to Now", "Moved “Survey” to Next", "Moved “Survey” to Later"],
  changed: ["Changed “Survey”"],
  into: ["Moved “Survey” into “Dome”", "Moved 2 items into “Dome”"],
  top: ["Moved “Survey” to the top level", "Moved 2 items to the top level"],
  reordered: ["Reordered “Survey”"],
  trashed: ["Moved “Survey” to the Trash", "Moved 2 items to the Trash"],
  restored: ["Restored “Survey” from the Trash", "Restored 2 items from the Trash"],
  linked: ["Linked “Survey” → “Dome” (FS)"],
  linkChanged: ["Changed the link “Survey” → “Dome”"],
  unlinked: ["Removed the link “Survey” → “Dome”"],
  calendar: ["Changed the calendar"],
  snapped: ["Moved “Survey” to its first working day, 1 Mar"],
  earliest: ["Moved “Survey” to its earliest allowed date, 1 Mar 2028"],
  shortened: ["Shortened the lag of “Survey” → “Dome” to 2 working days", "Shortened the lag of “Survey” → “Dome” to −1 working day"],
  baselineSaved: ["Saved baseline “Agreed”"],
  baselineRenamed: ["Renamed baseline “Agreed” to “Signed”"],
  baselineRemoved: ["Removed baseline “Agreed”"],
  planRenamed: ["Renamed the plan to “MESA 1.0”"],
  created: ["Created the plan “MESA 1.0”"],
  example: ["Created the example plan"],
  copied: ["Copied from “MESA 1.0”"],
  fromTemplate: ["Created from the template “Night run”"],
  importedTable: ["Imported 1 task from a CSV table", "Imported 5 tasks from a CSV table"],
  imported: ["Imported from mesa.wbx"],
  converted: ["Converted from mesa.gantt"],
  updated: ["Updated from mesa.gantt"],
  duplicated: [
    "Duplicated task “Survey” as “Survey copy”",
    "Duplicated group “Dome” as “Dome copy” with 1 item",
    "Duplicated task “Survey” as “Survey copy” with 1 link",
    "Duplicated group “Dome” as “Dome copy” with 3 items and 2 links",
  ],
  stepAdded: ["Added step “Review”"],
  stepRenamed: ["Renamed step “Review” to “Check”"],
  stepColoured: ["Coloured step “Review” amber"],
  stepReordered: ["Reordered step “Review”"],
  stepLimit: ["Set the limit of “Review” to 3", "Removed the limit of “Review”"],
  stepCompletes: ["“Review” now completes items", "“Review” no longer completes items"],
  noneCompletes: ["No step completes items: “Done” no longer does", "No step completes items: “Done”, “Shipped” no longer do"],
  stepDeleted: ["Deleted step “Review”", "Deleted step “Review”", "Deleted step “Review” and moved 1 item to “Now”"],
  toStep: ["Moved “Survey” to “Review”", "Moved 2 items to “Review”"],
  personAdded: ["Added “Mira” to people"],
  personRenamed: ["Renamed person “Mira” to “Noor”"],
  personInitials: ["Set the initials of “Mira” to MO"],
  personColoured: ["Coloured “Mira” violet"],
  personReordered: ["Moved “Mira” in people"],
  personRemoved: ["Removed “Mira” from people", "Removed “Mira” from people and from 1 item", "Removed “Mira” and gave 2 items to “Noor”"],
  assigned: ["Assigned “Mira” to “Survey”", "Assigned “Mira” to 2 items"],
  unassigned: ["Unassigned “Mira” from “Survey”", "Unassigned “Mira” from 2 items"],
  assigneesSet: ["Changed the assignees of “Survey”", "Changed the assignees of 2 items"],
  defaultDur: ["New tasks now last 1 working day", "New tasks now last 5 working days"],
  defaultDated: ["New items are now dated", "New items are now undated"],
  defaultWho: ["New items are now unassigned", "New items are now assigned to “Mira”"],
  defaultGroup: ["Board + now adds to the plan root", "Board + now adds to “Dome”"],
  defaultStep: ["New undated items now go to the first open step", "New undated items now go to “Review”"],
  pushed: ["", "; 1 dependent item moved", "; 4 dependent items moved", "; 2 moved, stopped at held “Dome”", "; 0 moved, stopped at done “Dome”, and 2 more", "; 1 moved, stopped at in progress “Dome”"],
  calendarEffect: ["", "; 1 end date changed", "; 1 item moved later", "; 3 end dates changed, 2 items moved later"],
  undid: ["Undid: "],
  redid: ["Redid: "],
  reverted: ["Reverted: "],
  broughtBack: ["Brought back: "],
  recorded: ["Renamed “A” to “B”"],
  keptOf: [
    "Kept the Mac version of “Survey”",
    "Kept the Mac version of 3 items",
    "Kept the Mac version of the calendar",
    "Kept the Mac version of the plan name",
    "Kept the Mac version of the plan’s defaults",
    "Kept the Mac version of the change",
    "Kept the Mac version of baseline “Agreed”",
    "Kept the Mac version of the step “Review”",
    "Kept the Mac version of the removed step “Review”",
    "Kept the Mac version of a removed step",
    "Kept the Mac version of the person “Mira”",
    "Kept the Mac version of the removed person “Mira”",
    "Kept the Mac version of a removed person",
    "Kept the Mac version of the calendar and the plan name",
    "Kept the Device ab12 version of “Survey”",
    "Kept the Mac + iPhone — earlier copy version of “Survey”",
  ],
  keptChanges: ["Kept the Mac version of 2 changes"],
  keptSo: ["Kept the Mac version, so "],
  stays: [" stays", " is undone"],
  keptWhere: ["Kept the version where "],
  sideStarts: ["“Survey” starts 3 Nov", "“Survey” starts 3 Nov, 1 item moves", "“Survey” has no start, 2 items move"],
};

const MAC: SideDevice = { id: "d1", name: "Mac", earlier: false };

describe("the log labels", () => {
  it("are the ones WebBoard has always written", () => {
    const said = Object.entries(spoken({ actions: en.actions })).filter(([path]) => path.startsWith("actions.label."));
    const byKey = Object.fromEntries(Object.keys(logLabel).map((k) => [k, said.filter(([path]) => path.startsWith(`actions.label.${k}(`)).map(([, text]) => text)]));
    expect(byKey).toEqual(FROZEN);
    expect(Object.keys(SAMPLES.actions.label).sort()).toEqual(Object.keys(logLabel).sort());
  });

  it("are the English texts on screen", () => {
    expect(en.actions.label).toBe(logLabel);
  });

  it("join their parts without a space of their own", () => {
    const l: Label = [...labelOf("moved", { k: "item", name: "Survey" }, 3), ...labelOf("pushed", 2, [])];
    expect(writeLabel(l)).toBe("Moved “Survey” later by 3 working days; 2 dependent items moved");
    expect(writeLabel([...labelOf("undid"), ...labelOf("recorded", writeLabel(l))])).toBe("Undid: Moved “Survey” later by 3 working days; 2 dependent items moved");
    expect(writeLabel([...labelOf("keptSo", [MAC]), ...labelOf("recorded", "Renamed “A” to “B”"), ...labelOf("stays", false)])).toBe("Kept the Mac version, so Renamed “A” to “B” is undone");
    expect(writeLabel([])).toBe("");
  });

  it("are said with another table and written in English all the same", () => {
    const other = { ...en.actions.label, trashed: (what: Subject): string => `${what.k === "item" ? `«${what.name}»` : "?"} in den Papierkorb verschoben` };
    const l = labelOf("trashed", { k: "item", name: "Survey" });
    expect([sayLabel(l, other), writeLabel(l)]).toEqual(["«Survey» in den Papierkorb verschoben", "Moved “Survey” to the Trash"]);
  });

  it("carry a suffix only when there is something to say", () => {
    expect([pushEffect(0, []), pushEffect(1, []), pushEffect(0, [{ reason: "held", name: "Dome" }])].map((l) => [l.length, writeLabel(l)])).toEqual([
      [0, ""],
      [1, "; 1 dependent item moved"],
      [1, "; 0 moved, stopped at held “Dome”"],
    ]);
    expect([calendarEffect(0, 0), calendarEffect(0, 1), calendarEffect(2, 0)].map((l) => [l.length, writeLabel(l)])).toEqual([
      [0, ""],
      [1, "; 1 item moved later"],
      [1, "; 2 end dates changed"],
    ]);
  });

  it("name one item and count several", () => {
    expect([["Survey"], ["Survey", "Dome"], []].map((names) => subjectText(itemsSubject(names)))).toEqual(["“Survey”", "2 items", "0 items"]);
  });
});

describe("a date in a label", () => {
  const DAYS = ["2027-01-01", "2027-02-28", "2027-03-01", "2027-04-09", "2027-05-10", "2027-06-30", "2027-07-31", "2027-08-02", "2027-09-15", "2027-10-05", "2027-11-03", "2027-12-31"];

  it("reads as the log has always written it, in every month", () => {
    ["2027-06-01", "2026-06-01"].forEach((today) => expect(DAYS.map((d) => logDateText(logDate(d, today)))).toEqual(DAYS.map((d) => fmtNear(d, today, LOG_STYLE))));
  });

  it("writes an early year with four digits, as before", () => {
    expect(logDateText(logDate("0026-11-16", "2026-11-10"))).toBe(fmtNear("0026-11-16", "2026-11-10", LOG_STYLE));
  });

  it("knows its year only outside the current one", () => {
    expect([logDate("2027-11-03", "2027-06-01"), logDate("2027-11-03", "2026-06-01")]).toEqual([
      { y: null, m: 11, d: 3 },
      { y: 2027, m: 11, d: 3 },
    ]);
    expect(() => logDate("2027-02-30", "2027-06-01")).toThrow(RangeError);
    expect(() => logDateText({ y: null, m: 13, d: 1 })).toThrow("month");
  });
});

describe("the label of a side", () => {
  it("names its devices, its action or its start", () => {
    expect(
      [
        { k: "devices" as const, of: [MAC] },
        { k: "devices" as const, of: [{ id: "ab12cd34ef5", name: null, earlier: false }] },
        { k: "devices" as const, of: [MAC, { id: "d2", name: "iPhone", earlier: true }] },
        { k: "action" as const, lbl: "Moved “Survey” to the Trash" },
        { k: "start" as const, item: "Survey", start: "2027-11-03", moves: 0 },
        { k: "start" as const, item: "Survey", start: "2027-11-03", moves: 1 },
        { k: "start" as const, item: "Survey", start: null, moves: 2 },
      ].map(sideLabel),
    ).toEqual([
      "Mac",
      "Device ab12",
      "Mac + iPhone — earlier copy",
      "Moved “Survey” to the Trash",
      "“Survey” starts 3 Nov",
      "“Survey” starts 3 Nov, 1 item moves",
      "“Survey” has no start, 2 items move",
    ]);
  });
});

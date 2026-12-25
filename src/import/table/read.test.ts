import { describe, expect, it } from "vitest";
import { guessColumns, type Picks } from "./columns";
import { dateCells, readRows, type ReadTable } from "./read";
import { parseTable, type Table } from "./text";
import type { DateOrder } from "./values";

const SAMPLE = [
  "Task;Phase;Begin;Due;Assigned to;Status",
  "Polish the mirror;Telescope;03.05.2027;14.05.2027;Ilse;Open",
  "Coat the mirror;Telescope;17.05.2027;21.05.2027;Ilse;Open",
  "Install the drive;Telescope;24.05.2027;04.06.2027;Marek;In progress",
  "Test the shutter;Dome;31.05.2027;28.05.2027;Noor;Open",
  ";Dome;07.06.2027;08.06.2027;Noor;Open",
  "Weather station;Site;soon;;;Finished",
].join("\n");

const tableOf = (text: string): Table => {
  const t = parseTable(text);
  if (t === null) throw new Error("the test has no table");
  return t;
};

const read = (text: string, order: DateOrder = "dmy", picks?: Picks): ReadTable => {
  const t = tableOf(text);
  return readRows(t, picks ?? guessColumns(t.head), order);
};

const texts = (r: ReadTable): string[] => r.problems.map((p) => p.text);

const one = (head: string, line: string): { row: ReadTable["rows"][number]; texts: string[] } => {
  const r = read(`${head}\n${line}`);
  expect(r.rows).toHaveLength(1);
  return { row: r.rows[0], texts: texts(r) };
};

describe("readRows", () => {
  it("reads five of the six rows of the sample and names what is wrong", () => {
    const r = read(SAMPLE);
    expect(r.rows.map((x) => [x.n, x.name, x.group, x.start, x.end, x.who, x.step])).toEqual([
      [2, "Polish the mirror", ["Telescope"], "2027-05-03", "2027-05-14", "Ilse", "Open"],
      [3, "Coat the mirror", ["Telescope"], "2027-05-17", "2027-05-21", "Ilse", "Open"],
      [4, "Install the drive", ["Telescope"], "2027-05-24", "2027-06-04", "Marek", "In progress"],
      [5, "Test the shutter", ["Dome"], "2027-05-31", null, "Noor", "Open"],
      [7, "Weather station", ["Site"], null, null, "", "Finished"],
    ]);
    expect(r.problems).toEqual([
      { n: 5, text: 'Row 5, "Test the shutter": the end is before the start, so the task gets 1 day.' },
      { n: 6, text: "Row 6 has no task name and is left out." },
      { n: 7, text: 'Row 7, "Weather station": the start "soon" is not a date, so the task has no dates.' },
    ]);
    expect([...r.rows[3].bad, ...r.rows[4].bad]).toEqual(["days", "start"]);
  });

  it("reads nothing until the column of the names is chosen", () => {
    expect(read("one;two\na;b")).toEqual({ rows: [], problems: [] });
  });

  it("says that the first row was taken as headings when none of them is a name", () => {
    expect(texts(read("one;two\na;b", "dmy", { name: 0, note: 1 }))).toEqual(["Row 1 is read as the headings and is not imported."]);
  });

  it("falls back to the days when the end is no date", () => {
    expect(one("Task;Start;End;Days", "a;03.05.2027;later;4")).toMatchObject({ row: { end: null, days: 4 }, texts: ['Row 2, "a": the end "later" is not a date, so the 4 days in the table count.'] });
    expect(one("Task;Start;End;Days", "a;03.05.2027;later;")).toMatchObject({ row: { days: null }, texts: ['Row 2, "a": the end "later" is not a date, so the task gets 1 day.'] });
  });

  it("keeps the end over the days, and is silent about days that do not count", () => {
    expect(one("Task;Start;End;Days", "a;03.05.2027;07.05.2027;many")).toMatchObject({ row: { end: "2027-05-07" }, texts: [] });
  });

  it("says when an end has no start, and when days are no number", () => {
    expect(one("Task;Start;End", "a;;07.05.2027").texts).toEqual(['Row 2, "a": there is an end but no start, so the task has no dates.']);
    const bad = one("Task;Days", "a;many");
    expect(bad.texts).toEqual(['Row 2, "a": the days "many" are not a whole number from 1 to 3650, so the task gets 1 day.']);
    expect([...bad.row.bad]).toEqual(["days"]);
  });

  it("makes milestones by kind or by zero days, dated by the start, else the end", () => {
    const h = "Task;Kind;Start;End;Days";
    expect(one(h, "a;Meilenstein;;07.05.2027;")).toMatchObject({ row: { kind: "milestone", start: "2027-05-07" }, texts: [] });
    expect(one(h, "a;Milestone;03.05.2027;07.05.2027;")).toMatchObject({ row: { kind: "milestone", start: "2027-05-03" }, texts: [] });
    expect(one(h, "a;Milestone;;soon;")).toMatchObject({ row: { start: null }, texts: ['Row 2, "a": the end "soon" is not a date, so the milestone has no date.'] });
    expect(one(h, "a;;03.05.2027;;0")).toMatchObject({ row: { kind: "milestone" }, texts: [] });
    expect(one(h, "a;Task;03.05.2027;;0")).toMatchObject({ row: { kind: "task" }, texts: ['Row 2, "a": the days "0" are not a whole number from 1 to 3650, so the task gets 1 day.'] });
    expect(one(h, "a;Epic;;;")).toMatchObject({ row: { kind: "task" }, texts: ['Row 2, "a": the kind "Epic" is not known, so it becomes a task.'] });
  });

  it("reads progress, a group path and a name with a line break", () => {
    expect(one("Task,Group,Progress,Note", '"a\nb",Site › Pier,40 %,"one\ntwo"')).toMatchObject({ row: { name: "a b", group: ["Site", "Pier"], progress: 40, note: "one\ntwo" }, texts: [] });
    expect(one("Task;Progress", "a;half").texts).toEqual(['Row 2, "a": the progress "half" is not a number from 0 to 100 and is left out.']);
  });

  it("names extra cells, columns nobody reads and dates that fit both orders", () => {
    const r = read("Task;Late by;;Empty;Start\na;2;x;;03/05/2027;more");
    expect(texts(r)).toEqual([
      'Row 2, "a": the row has more cells than there are headings; the extra ones are left out.',
      "Every date here fits both day.month and month/day. WebBoard reads them as day.month.year.",
      "Not read: the columns Late by, Column 3.",
    ]);
    expect(texts(read("Task;Start\na;03/05/2027", "mdy"))).toEqual(["Every date here fits both day.month and month/day. WebBoard reads them as month/day/year."]);
    expect(dateCells(tableOf("Task;Start;End\na;x;y\nb;z;"), { start: 1, end: 2 })).toEqual(["x", "z", "y", ""]);
  });
});

import { describe, expect, it } from "vitest";
import { fitsBothOrders, guessOrder, progressReader, readDate, readDays, splitLinks } from "./values";

describe("readDate", () => {
  it.each([
    ["2027-05-03", "2027-05-03", "2027-05-03"],
    ["2027/5/3", "2027-05-03", "2027-05-03"],
    ["03.05.2027", "2027-05-03", "2027-05-03"],
    ["3. 5. 2027", "2027-05-03", "2027-05-03"],
    ["03/05/2027", "2027-05-03", "2027-03-05"],
    ["3-5-2027", "2027-05-03", "2027-03-05"],
    ["03.05.27", "2027-05-03", "2027-05-03"],
    ["1/2/69", "2069-02-01", "2069-01-02"],
    ["1/2/70", "1970-02-01", "1970-01-02"],
    ["3 May 2027", "2027-05-03", "2027-05-03"],
    ["3. Mai 2027", "2027-05-03", "2027-05-03"],
    ["May 3, 2027", "2027-05-03", "2027-05-03"],
    ["03-Mai-27", "2027-05-03", "2027-05-03"],
    ["1. März 2027", "2027-03-01", "2027-03-01"],
    ["1. März 2027".normalize("NFD"), "2027-03-01", "2027-03-01"],
    ["1. Maerz 2027", "2027-03-01", "2027-03-01"],
    ["1. Mrz. 2027", "2027-03-01", "2027-03-01"],
    ["Dez 24 2027", "2027-12-24", "2027-12-24"],
    ["Mo 03.05.27", "2027-05-03", "2027-05-03"],
    ["Montag, 3. Mai 2027", "2027-05-03", "2027-05-03"],
    ["Mon May 3, 2027", "2027-05-03", "2027-05-03"],
    ["2027-05-03T08:00", "2027-05-03", "2027-05-03"],
    ["2027-05-03T08:00:00.000Z", "2027-05-03", "2027-05-03"],
    ["03.05.2027 08:00", "2027-05-03", "2027-05-03"],
    ["5/3/2027 8:00:15 AM", "2027-03-05", "2027-05-03"],
    ["1900-01-01", "1900-01-01", "1900-01-01"],
    ["2199-12-31", "2199-12-31", "2199-12-31"],
  ])("reads %s", (cell, dmy, mdy) => {
    expect([readDate(cell, "dmy"), readDate(cell, "mdy")]).toEqual([dmy, mdy]);
  });

  it.each(["", "soon", "31.02.2027", "31.12.1899", "01.01.2200", "46145", "2027", "3 Foo 2027", "2027-13-01", "3.5", "1/2-2027", "08:00", "Mai 2027"])("does not read %j", (cell) => {
    expect([readDate(cell, "dmy"), readDate(cell, "mdy")]).toEqual([null, null]);
  });

  it.each([
    ["spaces", `a${" ".repeat(100_000)}b`],
    ["a time and spaces", `a 1:00${" ".repeat(100_000)}b`],
  ])("reads a long cell of %s at once", (_, cell) => {
    const from = performance.now();
    expect([readDate(cell, "dmy"), guessOrder([cell], "dm"), fitsBothOrders([cell])]).toEqual([null, "dmy", false]);
    expect(performance.now() - from).toBeLessThan(500);
  });

  it("reads a date with wide gaps", () => {
    expect(readDate(`Mo,${" ".repeat(200)}3.${" ".repeat(200)}Mai 2027${" ".repeat(200)}08:00`, "dmy")).toBe("2027-05-03");
  });

  it("never turns a date round that does not fit the order", () => {
    expect([readDate("05/13/2027", "dmy"), readDate("13/05/2027", "mdy")]).toEqual([null, null]);
  });
});

describe("guessOrder", () => {
  it("follows the evidence, then the device", () => {
    expect(guessOrder(["01/02/2027", "13/05/2027"], "md")).toBe("dmy");
    expect(guessOrder(["01/02/2027", "05-13-2027"], "dm")).toBe("mdy");
    expect(guessOrder(["13/05/2027", "05/13/2027"], "md")).toBe("dmy");
    expect([guessOrder(["01/02/2027"], "dm"), guessOrder(["01/02/2027"], "md"), guessOrder([], "md")]).toEqual(["dmy", "mdy", "mdy"]);
  });

  it("takes nothing from dates with a dot, a year in front or a month name", () => {
    expect(guessOrder(["13.05.2027", "2027-13-05", "3 May 2027"], "md")).toBe("mdy");
  });

  it("knows when every date fits both orders", () => {
    expect(fitsBothOrders(["01/02/2027", "03.04.2027", "", "soon"])).toBe(true);
    expect(fitsBothOrders(["01/02/2027", "13/02/2027"])).toBe(false);
    expect(fitsBothOrders(["05/05/2027"])).toBe(false);
    expect(fitsBothOrders(["01.02.2027"])).toBe(false);
  });
});

describe("numbers", () => {
  it.each<[string, number | null]>([
    ["5", 5],
    ["5 d", 5],
    ["5 days", 5],
    ["1 day", 1],
    ["5 Tage", 5],
    ["1 Tag", 1],
    ["5 Tg", 5],
    ["5,0", 5],
    ["5.0 days", 5],
    ["0", 0],
    ["3650", 3650],
    ["3651", null],
    ["2.5", null],
    ["-1", null],
    ["2 wks", null],
    ["", null],
  ])("reads the days %j", (cell, days) => {
    expect(readDays(cell)).toBe(days);
  });

  it("reads percent, with a sign, a comma or as fractions of the whole column", () => {
    const read = (cells: readonly string[]) => cells.map(progressReader(cells));
    expect(read(["40", "40 %", "40,5 %", "100", "0", "101", "x"])).toEqual([40, 40, 41, 100, 0, null, null]);
    expect(read(["0.4", "1", "0", "", "0,25"])).toEqual([40, 100, 0, null, 25]);
    expect(read(["1", "0"])).toEqual([1, 0]);
    expect(read(["0.4", "50"])).toEqual([0, 50]);
    expect(read(["0.4 %", "1"])).toEqual([0, 1]);
  });
});

describe("splitLinks", () => {
  const none = (): boolean => false;
  const fs = (name: string) => ({ name, type: "FS", lag: 0 });

  it("reads the form of the export, with commas and link types inside names", () => {
    expect(splitLinks("Bolt, nuts FS+2d, Dome SS, The FS plan FF-1d", none)).toEqual([
      { name: "Bolt, nuts", type: "FS", lag: 2 },
      { name: "Dome", type: "SS", lag: 0 },
      { name: "The FS plan", type: "FF", lag: -1 },
    ]);
  });

  it("reads a known name whole, else splits at semicolons, else at commas", () => {
    expect(splitLinks("Bolt, nuts", (n) => n === "Bolt, nuts")).toEqual([fs("Bolt, nuts")]);
    expect(splitLinks("Bolt, nuts; Dome;", none)).toEqual([fs("Bolt, nuts"), fs("Dome")]);
    expect(splitLinks("Bolt, Dome", none)).toEqual([fs("Bolt"), fs("Dome")]);
    expect(splitLinks("3FS, 4", none)).toEqual([fs("3FS"), fs("4")]);
    expect(splitLinks("", none)).toEqual([]);
  });
});

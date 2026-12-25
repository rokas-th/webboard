import { describe, expect, it } from "vitest";
import { decodeTable, parseTable, TableError } from "./text";

const utf16 = (text: string, little: boolean, bom: boolean): Uint8Array => {
  const units = [...(bom ? "\uFEFF" : ""), ...text].flatMap((c) => [...Array(c.length).keys()].map((i) => c.charCodeAt(i)));
  return new Uint8Array(units.flatMap((u) => (little ? [u & 255, u >> 8] : [u >> 8, u & 255])));
};

const SAMPLE = "Task;Größe\nPrüfen;5\n";
const NOT_TABLE = "“plan.csv” is not a text table. In a spreadsheet, save it as CSV first.";

describe("decodeTable", () => {
  it.each([
    ["UTF-8 with a mark", new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(SAMPLE)]), "utf-8"],
    ["UTF-8", new TextEncoder().encode(SAMPLE), "utf-8"],
    ["UTF-16 LE with a mark", utf16(SAMPLE, true, true), "utf-16le"],
    ["UTF-16 BE with a mark", utf16(SAMPLE, false, true), "utf-16be"],
    ["UTF-16 LE", utf16(SAMPLE, true, false), "utf-16le"],
    ["UTF-16 BE", utf16(SAMPLE, false, false), "utf-16be"],
    ["Windows-1252", new Uint8Array([...SAMPLE].map((c) => c.charCodeAt(0))), "windows-1252"],
  ])("reads %s", (_, bytes, encoding) => {
    expect(decodeTable(bytes, "plan.csv")).toEqual({ text: SAMPLE, encoding });
  });

  it("reads the signs that only Windows-1252 has, and an empty file", () => {
    expect(decodeTable(new Uint8Array([0x80, 0x20, 0x96, 0xfc]), "plan.csv")).toEqual({ text: "€ –ü", encoding: "windows-1252" });
    expect(decodeTable(new Uint8Array(), "plan.csv")).toEqual({ text: "", encoding: "utf-8" });
  });

  it.each([
    ["a renamed spreadsheet", new Uint8Array([0x50, 0x4b, 3, 4, 20, 0, 6, 0, 8, 7, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9, 9])],
    ["a NUL far into the text", new Uint8Array([...new TextEncoder().encode("a,b\n".repeat(600)), 0, 65])],
    ["a NUL behind a mark", new Uint8Array([0xef, 0xbb, 0xbf, 65, 0, 66])],
    ["broken UTF-8 behind a mark", new Uint8Array([0xef, 0xbb, 0xbf, 65, 0xff, 66])],
    ["half a sign of UTF-16", new Uint8Array([...utf16("Task", true, true), 65])],
  ])("refuses %s", (_, bytes) => {
    expect(() => decodeTable(bytes, "plan.csv")).toThrow(new TableError(NOT_TABLE));
  });
});

const cellsOf = (text: string): (readonly string[])[] => {
  const t = parseTable(text);
  return t === null ? [] : [t.head, ...t.lines.map((l) => l.cells)];
};

describe("parseTable", () => {
  it.each([
    ["a tab", "Task\tDays, all\na\t1"],
    ["a semicolon", "Task;Days, all\na;1"],
    ["a comma", 'Task,"Days, all"\na,1'],
    ["a comma beside quoted semicolons", '"a;b;c;d",x\n1,2'],
    ["a comma before quoted semicolons", 'x,"a;b;c;d"\n1,2'],
  ])("finds %s as the separator", (_, text) => {
    expect(cellsOf(text).map((r) => r.length)).toEqual([2, 2]);
  });

  it("takes the separator from a sep line and drops the line", () => {
    expect(parseTable("sep=;\r\nTask,x;Days\r\na;1\r\n")).toEqual({ head: ["Task,x", "Days"], headRow: 1, lines: [{ n: 2, cells: ["a", "1"] }] });
  });

  it("reads quotes, doubled quotes, and separators and line breaks inside a cell", () => {
    expect(cellsOf('Task,Note\n"say ""hi""","one,\r\ntwo"\n5" pipe,""')).toEqual([["Task", "Note"], ['say "hi"', "one,\ntwo"], ['5" pipe', ""]]);
  });

  it("reads a quote after spaces as the start of a quoted cell, and one after other text as a sign", () => {
    expect(cellsOf('Task,Person,Days\nx, "Ada, Noor",5\n  "a, b" ,\u00a0"c ""d""",1')).toEqual([["Task", "Person", "Days"], ["x", "Ada, Noor", "5"], ["a, b", 'c "d"', "1"]]);
    expect(cellsOf('Task,Note\na, 5" pipe\nb,the "old" one\nc, x "y')).toEqual([["Task", "Note"], ["a", '5" pipe'], ["b", 'the "old" one'], ["c", 'x "y']]);
    expect(cellsOf('Task, "a;b;c;d"\nx,1').map((r) => r.length)).toEqual([2, 2]);
  });

  it.each(["\n", "\r\n", "\r"])("ends a row at %j", (eol) => {
    expect(cellsOf(["Task,Days", "a,1", "b,2"].join(eol))).toEqual([["Task", "Days"], ["a", "1"], ["b", "2"]]);
  });

  it("names the row whose quote is never closed", () => {
    expect(() => parseTable('Task,Days\n\na,1\n"b,2\nc,3')).toThrow(new TableError("The quote opened in row 4 is never closed, so the table cannot be read."));
  });

  it("drops blank rows and keeps the numbers a spreadsheet shows", () => {
    expect(parseTable("\uFEFF\n;;\nTask;Days\n ; \na;1\n\nb;2\n")).toEqual({
      head: ["Task", "Days"],
      headRow: 3,
      lines: [
        { n: 5, cells: ["a", "1"] },
        { n: 7, cells: ["b", "2"] },
      ],
    });
  });

  it("trims cells and removes the guard of the export, but no other apostrophe", () => {
    expect(cellsOf("Task,x\n'=1+1,'tis\n'-2 bolts, a \n'+1,'@b")).toEqual([["Task", "x"], ["=1+1", "'tis"], ["-2 bolts", "a"], ["+1", "@b"]]);
  });

  it.each(["", "  \n\n", "\uFEFF", ";;\n;;"])("has no table in %j", (text) => {
    expect(parseTable(text)).toBeNull();
  });

  it("takes 2,000 rows and refuses 2,001", () => {
    const rows = (n: number): string => `Task\n${"a\n".repeat(n)}`;
    expect(parseTable(rows(2000))?.lines).toHaveLength(2000);
    expect(() => parseTable(rows(2001))).toThrow(new TableError("This table has 2,001 rows. WebBoard imports up to 2,000 at once; split it into smaller tables."));
  });

  it("refuses more than 2 MB", () => {
    expect(() => parseTable(`Task\n${"ü".repeat(1 << 20)}`)).toThrow(new TableError("This table is larger than 2 MB. Split it into smaller tables."));
  });
});

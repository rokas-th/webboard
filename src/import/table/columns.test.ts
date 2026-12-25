import { describe, expect, it } from "vitest";
import { COLUMNS } from "../../ui/list/columns";
import { CSV_HEADINGS, guessColumns } from "./columns";

const named = (line: string): Record<string, string> => {
  const head = line.split(";");
  return Object.fromEntries(Object.entries(guessColumns(head)).map(([f, i]) => [f, head[i]]));
};

describe("guessColumns", () => {
  it("knows the headings WebBoard's own export writes", () => {
    const written = COLUMNS.map((c) => c.csvTitle);
    const known = Object.values(CSV_HEADINGS).map((h) => h[0]);
    expect(written.filter((h) => !known.includes(h))).toEqual(["Late by", "Blocks"]);
    expect(known.filter((h) => !written.includes(h))).toEqual([]);
    expect(named(written.join(";"))).toEqual({
      name: "Name",
      group: "Group",
      start: "Start",
      end: "End",
      days: "Days",
      who: "Assignees",
      step: "Step",
      status: "Status",
      progress: "Progress",
      links: "Depends on",
      kind: "Kind",
      note: "Note",
    });
  });

  it.each<[string, Record<string, string>]>([
    ["Task;Phase;Begin;Due;Assigned to;Status", { name: "Task", group: "Phase", start: "Begin", end: "Due", who: "Assigned to", step: "Status" }],
    [
      "Name;Schritt;Status;Zuständig;Start;Ende;Tage;Fortschritt;Verspätet um;Wartet auf;Blockiert;Gruppe;Art;Notiz",
      { name: "Name", step: "Schritt", status: "Status", who: "Zuständig", start: "Start", end: "Ende", days: "Tage", progress: "Fortschritt", links: "Wartet auf", group: "Gruppe", kind: "Art", note: "Notiz" },
    ],
    [
      "Task ID;Task Mode;Task Name;Duration;Start;Finish;Predecessors;Resource Names;% Complete",
      { name: "Task Name", days: "Duration", start: "Start", end: "Finish", links: "Predecessors", who: "Resource Names", progress: "% Complete" },
    ],
    [
      "Vorgangsnummer;Vorgangsname;Dauer;Anfang;Fertig stellen;Vorgänger;Ressourcennamen;% Abgeschlossen",
      { name: "Vorgangsname", days: "Dauer", start: "Anfang", end: "Fertig stellen", links: "Vorgänger", who: "Ressourcennamen", progress: "% Abgeschlossen" },
    ],
    ["Aufgabe Nr;Aufgabe;Bereich;Beginn;Fällig am;Verantwortlich;Bemerkung", { name: "Aufgabe", group: "Bereich", start: "Beginn", end: "Fällig am", who: "Verantwortlich", note: "Bemerkung" }],
    ["TITLE;OWNER;START DATE;DEADLINE;STATE;TYPE;DESCRIPTION", { name: "TITLE", who: "OWNER", start: "START DATE", end: "DEADLINE", step: "STATE", kind: "TYPE", note: "DESCRIPTION" }],
    ["Status;Step;Name", { step: "Step", status: "Status", name: "Name" }],
    ["Status;Name", { step: "Status", name: "Name" }],
    ["one;two", {}],
  ])("reads %s", (line, picks) => {
    expect(named(line)).toEqual(picks);
  });

  it("compares composed letters, whatever form the file uses", () => {
    expect(guessColumns(["Aufgabe", "Zuständig".normalize("NFD")])).toEqual({ name: 0, who: 1 });
  });

  it("uses a column once", () => {
    const picks = Object.values(guessColumns(["Start day", "Task", "Task", "End day", "Days"]));
    expect(new Set(picks).size).toBe(picks.length);
    expect(guessColumns(["Task", "Task"])).toEqual({ name: 0 });
  });
});

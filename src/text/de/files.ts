import type { FilesText, Unopened } from "../en/files";
import { list } from "../plural";
import { amount, conflicts, count, ended, quoted as q } from "./words";

const aPlan = (name: string | null): string => (name === null ? "Ein Plan" : q(name));

const plans = (n: number): string => count(n, "Plan", "Pläne");

const milestones = (n: number): string => count(n, "Meilenstein", "Meilensteine");

const unopenedLine = (plan: Unopened): string => `${aPlan(plan.name)}: ${plan.why}`;

const leftOut = (left: readonly Unopened[]): string =>
  left.length === 0 ? "" : [` ${plans(left.length)} ${left.length === 1 ? "liess" : "liessen"} sich nicht öffnen und ${left.length === 1 ? "fehlt" : "fehlen"} in der Sicherung:`, ...left.map(unopenedLine)].join("\n");

const unread = (n: number): string => {
  if (n === 0) return "";
  return n === 1
    ? " 1 Plan enthält Änderungen, die diese App noch nicht lesen kann. Der Import lehnt ihn ab, bis sie geklärt sind."
    : ` ${amount(n)} Pläne enthalten Änderungen, die diese App noch nicht lesen kann. Der Import lehnt sie ab, bis die Änderungen geklärt sind.`;
};

const undated = (n: number): string => {
  if (n === 0) return "";
  return `. ${milestones(n)} ohne Datum ${n === 1 ? "wurde" : "wurden"} ausgelassen.`;
};

const noPlans = "Es gibt keine Pläne zum Sichern.";

const nothingSaved = "deshalb wurde nichts gesichert.";

export const files: FilesText = {
  foreign: "Diese Datei ist kein Plan von WebBoard.",
  truncated: (n, all) => `Diese Datei ist unvollständig (${amount(n)} von ${amount(all)} Bytes). Exportieren Sie sie noch einmal.`,
  newer: (format) => `Diese Datei stammt aus einem neueren WebBoard (Format ${format}). Aktualisieren Sie WebBoard, um sie zu öffnen.`,
  damaged: (why) => `Diese Datei ist beschädigt: ${ended(why)}`,
  unknownUnits: (units, damage) =>
    `Dieser Plan enthält Daten, die dieses WebBoard nicht kennt (${units.join(", ")}). Aktualisieren Sie WebBoard, um ihn zu öffnen.${damage === null ? "" : ` Er ist ausserdem beschädigt: ${ended(damage)}`}`,
  damage: {
    headerUnreadable: (why) => `Der Dateikopf ist nicht lesbar: ${why}`,
    headerNoObject: "Der Dateikopf ist kein Objekt",
    headerLacks: (field) => `Im Dateikopf fehlt ${field}`,
    headerLength: "Der Dateikopf hat keinen gültigen Wert für updateLength",
    version: (version) => `Die Formatversion ist ${version}`,
    extraBytes: (n) => `Nach dem Plan ${n === 1 ? "folgt" : "folgen"} noch ${count(n, "Byte", "Bytes")}`,
    dataUnreadable: (why) => `Die Daten des Plans sind nicht lesbar: ${why}`,
    dataMissing: "Die Daten des Plans verweisen auf Teile, die fehlen",
    parentsMissing: (n) => `${count(n, "Aktion verweist", "Aktionen verweisen")} auf frühere Aktionen, die fehlen`,
    noteNoText: (item) => `Die Notiz von ${item} ist kein Text`,
    noteNoItem: (item) => `Eine Notiz gehört zu keinem Eintrag (${item})`,
  },
  listName: (plan) => `${plan} Liste`,
  milestonesName: (plan) => `${plan} Meilensteine`,
  backupName: (date) => `WebBoard-Sicherung ${date}`,
  unwritable: "Der Name des Plans enthält ein Zeichen, das in einem Dateinamen nicht möglich ist. Benennen Sie den Plan um und exportieren Sie ihn noch einmal.",
  exported: (file) => `In ${file} exportiert`,
  exportedUnread: (n) => `Exportiert. Diese Datei enthält ${count(n, "Aktion", "Aktionen")}, die diese App noch nicht lesen kann. Der Import lehnt die Datei deshalb ab, bis das geklärt ist.`,
  imported: (plan, broken) => `${q(plan)} importiert${broken === 0 ? "" : `, ${conflicts(broken)} zu beheben`}`,
  csv: {
    empty: "Die Liste zeigt keine Einträge, deshalb gibt es nichts zu exportieren.",
    prefsUnreadable: "Die gespeicherten Einstellungen der Liste für diesen Plan konnten nicht gelesen werden, deshalb wurde nichts exportiert. Öffnen Sie die Liste, um sie zurückzusetzen.",
    filterUnreadable: "Der gespeicherte Filter konnte nicht gelesen werden, deshalb wurde nichts exportiert.",
    noneFits: "Keine Aufgabe passt zum Filter, deshalb gibt es nichts zu exportieren.",
    exported: (rows, file) => `${count(rows, "Zeile", "Zeilen")} in ${file} exportiert`,
  },
  ics: {
    empty: "Dieser Plan hat keine Meilensteine mit Datum, deshalb gibt es nichts zu exportieren.",
    exported: (n, file, without) => `${milestones(n)} in ${file} exportiert${undated(without)}`,
  },
  backup: {
    empty: (earlier) => (earlier === null ? noPlans : `${noPlans} ${earlier}`),
    made: (n, file, unreadable, earlier, left) => {
      const done = `${plans(n)} in ${file} gesichert`;
      return unreadable === 0 && earlier === null && left.length === 0 ? done : `${done}.${unread(unreadable)}${earlier === null ? "" : ` ${earlier}`}${leftOut(left)}`;
    },
    unopened: (plan: Unopened) => `${aPlan(plan.name)} konnte nicht geöffnet werden, ${nothingSaved} ${ended(plan.why)}`,
    severalUnopened: (names) => `${list("de", names.map((name, i) => (name !== null ? q(name) : i === 0 ? "Ein Plan" : "ein Plan")))} konnten nicht geöffnet werden, ${nothingSaved}`,
    unopenedLine,
    unwritable: (plan) => `Der Name des Plans ${q(plan)} enthält ein Zeichen, das in einem Dateinamen nicht möglich ist. Benennen Sie den Plan um und sichern Sie noch einmal.`,
    nameless: (plan) => `Der Plan ${q(plan)} hat keinen Namen, unter dem er sich sichern lässt. Benennen Sie ihn um und sichern Sie noch einmal.`,
    date: (first, last, shown) => `Eine Sicherung kann kein Datum vor ${first} oder nach ${last} enthalten (${shown}).`,
    plans: (most, n) => `Eine Sicherung enthält höchstens ${amount(most)} Pläne; in dieser wären es ${amount(n)}.`,
    size: (bytes) => `Eine Sicherung ist höchstens 4 GiB gross; diese hätte ${amount(bytes)} Bytes.`,
  },
};

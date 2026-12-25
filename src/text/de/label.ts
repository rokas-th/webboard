import { sayLabel, type LabelTable, type NamedStop, type Subject } from "../../actions/logLabel";
import { readLabel } from "../../actions/readLabel";
import type { Horizon, ItemKind, Status } from "../../domain/model";
import type { Lock } from "../../domain/schedule";
import { list } from "../plural";
import { names } from "./names";
import { devices, starts } from "./side";
import { amount, colours, count, dayText, items, itemsDative, link, quoted as q, stepName, tasks, workingDays } from "./words";

export const status: Readonly<Record<Status, string>> = { done: "erledigt", doing: "in Arbeit", todo: "nicht begonnen" };

export const kind: Readonly<Record<ItemKind, string>> = { task: "Aufgabe", group: "Gruppe", milestone: "Meilenstein" };

export const stopReason: Readonly<Record<Lock, string>> = { held: "zurückgehalten", done: "erledigt", doing: "in Arbeit" };

const HORIZON: Readonly<Record<Horizon, string>> = { now: names.virtualStep.now, next: names.virtualStep.next, later: names.virtualStep.later };

interface Known {
  here: string;
  removed: string;
  nameless: string;
}

interface Nouns {
  calendar: string;
  planName: string;
  baseline: string;
  step: Known;
  person: Known;
}

const PERSON: Known = { here: "die Person", removed: "die entfernte Person", nameless: "eine entfernte Person" };

const NOMINATIVE: Nouns = {
  calendar: "der Arbeitskalender",
  planName: "der Name des Plans",
  baseline: "der Basisplan",
  step: { here: "der Schritt", removed: "der entfernte Schritt", nameless: "ein entfernter Schritt" },
  person: PERSON,
};

const ACCUSATIVE: Nouns = {
  calendar: "den Arbeitskalender",
  planName: "den Namen des Plans",
  baseline: "den Basisplan",
  step: { here: "den Schritt", removed: "den entfernten Schritt", nameless: "einen entfernten Schritt" },
  person: PERSON,
};

const known = (noun: Known, name: string | null, removed: boolean): string => (name === null ? noun.nameless : `${removed ? noun.removed : noun.here} ${q(name)}`);

function inCase(nouns: Nouns, s: Subject, step: (name: string) => string): string {
  switch (s.k) {
    case "item":
      return q(s.name);
    case "items":
      return items(s.n);
    case "calendar":
      return nouns.calendar;
    case "planName":
      return nouns.planName;
    case "defaults":
      return "die Standardwerte des Plans";
    case "change":
      return "die Änderung";
    case "baseline":
      return `${nouns.baseline} ${q(s.name)}`;
    case "step":
      return known(nouns.step, s.name === null ? null : step(s.name), s.removed);
    case "person":
      return known(nouns.person, s.name, s.removed);
    case "several":
      return list(
        "de",
        s.of.map((one) => inCase(nouns, one, step)),
      );
  }
}

const asShown = (name: string): string => name;

export const subject = (s: Subject): string => inCase(NOMINATIVE, s, asShown);

export const object = (s: Subject): string => inCase(ACCUSATIVE, s, asShown);

const stored = (s: Subject): string => inCase(NOMINATIVE, s, stepName);

const step = (name: string): string => q(stepName(name));

const halt = ([first, ...more]: readonly NamedStop[]): string => {
  const others = more.length === 0 ? "" : more.length === 1 ? " und einem weiteren" : ` und ${amount(more.length)} weiteren`;
  return `Halt bei ${q(first.name)} (${stopReason[first.reason]})${others}`;
};

export const label: LabelTable = {
  moved: (what, days) => `${stored(what)} um ${workingDays(Math.abs(days))} nach ${days < 0 ? "vorne" : "hinten"} verschoben`,
  resized: (name, dur) => `Dauer von ${q(name)} auf ${workingDays(dur)} geändert`,
  added: (what, name) => `${kind[what]} ${q(name)} hinzugefügt`,
  addedMany: (n, group) => (group === null ? `${tasks(n)} hinzugefügt` : `${tasks(n)} zu ${q(group)} hinzugefügt`),
  renamed: (from, to) => `${q(from)} in ${q(to)} umbenannt`,
  scheduled: (name, start) => `${q(name)} ab ${dayText(start)} eingeplant`,
  unscheduled: (name) => `Termine von ${q(name)} entfernt`,
  marked: (name, as) => `${q(name)} als ${status[as]} markiert`,
  progress: (name, progress) => `Fortschritt von ${q(name)} auf ${progress} % gesetzt`,
  horizon: (name, horizon) => `${q(name)} in den Schritt ${q(HORIZON[horizon])} verschoben`,
  changed: (name) => `${q(name)} geändert`,
  into: (what, group) => `${stored(what)} in die Gruppe ${q(group)} verschoben`,
  top: (what) => `${stored(what)} auf die oberste Ebene verschoben`,
  reordered: (name) => `${q(name)} an eine andere Stelle verschoben`,
  trashed: (what) => `${stored(what)} in den Papierkorb verschoben`,
  restored: (what) => `${stored(what)} aus dem Papierkorb wiederhergestellt`,
  linked: (from, to, type) => `${link(from, to)} verknüpft (${type})`,
  linkChanged: (from, to) => `Verknüpfung ${link(from, to)} geändert`,
  unlinked: (from, to) => `Verknüpfung ${link(from, to)} entfernt`,
  calendar: () => "Arbeitskalender geändert",
  snapped: (name, start) => `${q(name)} auf den ersten Arbeitstag (${dayText(start)}) verschoben`,
  earliest: (name, start) => `${q(name)} auf den frühesten möglichen Termin (${dayText(start)}) verschoben`,
  shortened: (from, to, lag) => `Abstand von ${link(from, to)} auf ${workingDays(lag)} verkürzt`,
  baselineSaved: (name) => `Basisplan ${q(name)} gespeichert`,
  baselineRenamed: (from, to) => `Basisplan ${q(from)} in ${q(to)} umbenannt`,
  baselineRemoved: (name) => `Basisplan ${q(name)} entfernt`,
  planRenamed: (name) => `Plan in ${q(name)} umbenannt`,
  created: (name) => `Plan ${q(name)} erstellt`,
  example: () => "Beispielplan erstellt",
  copied: (name) => `Kopie von ${q(name)} erstellt`,
  fromTemplate: (name) => `Aus der Vorlage ${q(name)} erstellt`,
  importedTable: (n) => `${tasks(n)} aus einer CSV-Tabelle importiert`,
  imported: (file) => `Aus ${file} importiert`,
  converted: (file) => `Aus ${file} umgewandelt`,
  updated: (file) => `Aus ${file} aktualisiert`,
  duplicated: (what, from, to, n, links) => {
    const parts = [...(n === 0 ? [] : [itemsDative(n)]), ...(links === 0 ? [] : [count(links, "Verknüpfung", "Verknüpfungen")])];
    return `${kind[what]} ${q(from)} als ${q(to)}${parts.length === 0 ? "" : ` mit ${list("de", parts)}`} dupliziert`;
  },
  stepAdded: (name) => `Schritt ${step(name)} hinzugefügt`,
  stepRenamed: (from, to) => `Schritt ${step(from)} in ${step(to)} umbenannt`,
  stepColoured: (name, colour) => `Farbe von ${step(name)} auf ${colours[colour]} geändert`,
  stepReordered: (name) => `Schritt ${step(name)} verschoben`,
  stepLimit: (name, limit) => (limit === null ? `Limit von ${step(name)} entfernt` : `Limit von ${step(name)} auf ${limit} gesetzt`),
  stepCompletes: (name, on) => (on ? `Der Schritt ${step(name)} schliesst jetzt Einträge ab` : `Der Schritt ${step(name)} schliesst keine Einträge mehr ab`),
  noneCompletes: (all) => `Kein Schritt schliesst Einträge ab: Bei ${list("de", all.map(step))} ist das jetzt ausgeschaltet`,
  stepDeleted: (name, moved, to) =>
    to === null || moved === 0 ? `Schritt ${step(name)} gelöscht` : `Schritt ${step(name)} gelöscht und ${items(moved)} in den Schritt ${step(to)} verschoben`,
  toStep: (what, to) => `${stored(what)} in den Schritt ${step(to)} verschoben`,
  personAdded: (name) => `Person ${q(name)} hinzugefügt`,
  personRenamed: (from, to) => `Person ${q(from)} in ${q(to)} umbenannt`,
  personInitials: (name, initials) => `Kürzel von ${q(name)} auf ${initials} geändert`,
  personColoured: (name, colour) => `Farbe von ${q(name)} auf ${colours[colour]} geändert`,
  personReordered: (name) => `Person ${q(name)} verschoben`,
  personRemoved: (name, n, to) => {
    if (n === 0) return `Person ${q(name)} entfernt`;
    return to === null ? `Person ${q(name)} entfernt, auch bei ${itemsDative(n)}` : `Person ${q(name)} entfernt und ${items(n)} an ${q(to)} übergeben`;
  },
  assigned: (name, what) => `${q(name)} zugewiesen: ${stored(what)}`,
  unassigned: (name, what) => `${q(name)} nicht mehr zugewiesen: ${stored(what)}`,
  assigneesSet: (what) => `Zuständige Personen geändert: ${stored(what)}`,
  defaultDur: (dur) => `Neue Aufgaben dauern jetzt ${workingDays(dur)}`,
  defaultDated: (dated) => (dated ? "Neue Einträge haben jetzt Termine" : "Neue Einträge haben jetzt keine Termine"),
  defaultWho: (name) => (name === null ? "Neue Einträge sind jetzt niemandem zugewiesen" : `Neue Einträge sind jetzt ${q(name)} zugewiesen`),
  defaultGroup: (name) => (name === null ? "«+» im Board fügt Einträge jetzt auf der obersten Ebene ein" : `«+» im Board fügt Einträge jetzt in die Gruppe ${q(name)} ein`),
  defaultStep: (name) => `Neue Einträge ohne Termine kommen jetzt in den ${name === null ? "ersten offenen Schritt" : `Schritt ${step(name)}`}`,
  pushed: (moved, stops) => {
    if (stops.length > 0) return `; ${moved === 0 ? "kein Eintrag" : items(moved)} verschoben, ${halt(stops)}`;
    return moved === 0 ? "" : `; ${count(moved, "abhängiger Eintrag", "abhängige Einträge")} verschoben`;
  },
  calendarEffect: (endsChanged, movedLater) => {
    const parts = [
      ...(endsChanged === 0 ? [] : [`${count(endsChanged, "Enddatum", "Enddaten")} geändert`]),
      ...(movedLater === 0 ? [] : [`${items(movedLater)} nach hinten verschoben`]),
    ];
    return parts.length === 0 ? "" : `; ${parts.join(", ")}`;
  },
  undid: () => "Rückgängig gemacht: ",
  redid: () => "Wiederholt: ",
  reverted: () => "Zurückgenommen: ",
  broughtBack: () => "Wieder übernommen: ",
  recorded: (lbl) => {
    const read = readLabel(lbl);
    return read === null ? lbl : sayLabel(read, label);
  },
  keptOf: (of, what) => `Version von ${devices(of)} behalten: ${stored(what)}`,
  keptChanges: (of, n) => `Version von ${devices(of)} behalten: ${count(n, "Änderung", "Änderungen")}`,
  keptSo: (of) => `Version von ${devices(of)} behalten: `,
  stays: (on) => (on ? " – bleibt bestehen" : " – ist rückgängig gemacht"),
  keptWhere: () => "Version behalten: ",
  sideStarts: starts,
};

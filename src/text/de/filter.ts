import type { FilterText } from "../en/filter";
import { amount, count, ended, quoted as q } from "./words";

const title = "Filter";

const tasks = (shown: number, total: number): string => `${amount(shown)} von ${count(total, "Aufgabe", "Aufgaben")}`;

const clear = "Zurücksetzen";

const more = "Mehr";

export const filter: FilterText = {
  title,
  unreadable: "Der gespeicherte Filter für diesen Plan konnte nicht gelesen werden; er wurde zurückgesetzt.",
  valueLimit: (most) => `Ein Filter enthält höchstens ${amount(most)} Werte.`,
  printNoneFits: "Keine Aufgabe passt zum Filter, deshalb gibt es nichts zu drucken.",
  printed: (parts, shown, total) => `Filter: ${[...parts.map(([part, labels]) => `${part} ${labels.join(" oder ")}`), tasks(shown, total)].join(" · ")}`,
  button: (parts) => (parts === 0 ? title : `${title} · ${parts}`),
  clear,
  person: "Person",
  step: "Schritt",
  dates: "Termine",
  more,
  show: "Anzeigen",
  kind: "Art",
  group: "Gruppe",
  all: "alle",
  personIs: (value) => `Person: ${value}`,
  stepIs: (value) => `Schritt: ${value}`,
  moreIs: (value) => `${more}: ${value}`,
  chosen: (n) => `${amount(n)} gewählt`,
  when: { any: "Alle Termine", now: "Läuft diese Woche", next: "Beginnt in den nächsten 30 Tagen", late: "Verspätet" },
  only: { any: "Alles", open: "Offen", soon: "Bald fällig", blocked: "Wartend", unscheduled: "Ohne Termine", done: "Erledigt", mine: "Meine" },
  hint: { open: "Nicht erledigt", soon: "Endet in den nächsten 7 Arbeitstagen", blocked: "Wartet auf einen Vorgänger, der nicht erledigt ist", unscheduled: "Kein Start festgelegt" },
  removedStep: "ein entfernter Schritt",
  removedGroup: "eine entfernte Gruppe",
  removedValue: "Dieser Filter nennt eine Person, einen Schritt oder eine Gruppe, die es nicht mehr gibt. Zu diesem Teil passt nichts.",
  tasks,
  noneFits: `Keine Aufgabe passt zu diesem Filter. Wählen Sie ${q(clear)}, um alle Aufgaben zu sehen.`,
  onlyUndatedFit: "Nur Aufgaben ohne Termine passen zu diesem Filter. Board und Liste zeigen sie.",
  others: {
    title: "Andere Aufgaben",
    label: "Andere Aufgaben in der Timeline",
    lead: "In der Timeline sind andere Aufgaben",
    ending: { hide: "ausgeblendet", dim: "blass" },
    choice: { hide: "Ausgeblendet", dim: "Blass" },
  },
  noMatch: (query) => `Hier passt nichts zur Suche ${q(query)}.`,
  noMatchInFilter: (query) => `Keine Aufgabe in diesem Filter passt zur Suche ${q(query)}.`,
  kept: (name) => `${q(name)} passt nicht zum Filter. Der Eintrag bleibt sichtbar, solange er ausgewählt ist.`,
  view: {
    changed: " (geändert)",
    menu: "Optionen der Ansicht",
    saveAs: "Als Ansicht speichern…",
    saveTitle: "Als Ansicht speichern",
    name: "Name",
    keeps: "Eine Ansicht merkt sich den Filter und ob Sie Timeline, Board oder Liste verwenden. Sie bleibt auf diesem Gerät.",
    save: "Speichern",
    saveChanges: "Änderungen speichern",
    undoChanges: "Änderungen verwerfen",
    delete: "Diese Ansicht löschen",
    saved: (name) => `Ansicht ${q(name)} gespeichert.`,
    deleted: (name) => `Ansicht ${q(name)} gelöscht. Es wurde keine Aufgabe geändert.`,
    gone: (name) => `Die Ansicht ${q(name)} wurde in einem anderen Fenster gelöscht. Es wurde nichts geändert.`,
    enterName: "Geben Sie einen Namen ein.",
    nameTooLong: (most) => `Ein Name hat höchstens ${amount(most)} Zeichen.`,
    nameReserved: (name) => `${q(name)} gibt es immer. Wählen Sie einen anderen Namen.`,
    nameTaken: (name) => `Es gibt schon eine Ansicht mit dem Namen ${q(name)}.`,
    limit: (most) => `Ein Plan hat auf diesem Gerät höchstens ${amount(most)} Ansichten. Löschen Sie eine, bevor Sie eine weitere speichern.`,
  },
  views: {
    unreadable: "Die gespeicherten Ansichten für diesen Plan konnten nicht gelesen werden. Sie wurden nicht geändert.",
    newer: "Die gespeicherten Ansichten für diesen Plan stammen aus einem neueren WebBoard. Aktualisieren Sie WebBoard, um sie zu verwenden.",
    startOver: "Neu beginnen…",
    startOverAsk: "Die unlesbaren Ansichten dieses Plans auf diesem Gerät löschen?",
    delete: "Löschen",
    copyFailed: (why) => `Die Einzelheiten konnten nicht kopiert werden: ${ended(why)} Es wurde nichts geändert.`,
  },
};

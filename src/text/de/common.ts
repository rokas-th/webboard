import type { CommonText } from "../en/common";
import { ended } from "./words";

export const common: CommonText = {
  cancel: "Abbrechen",
  undo: "Rückgängig",
  redo: "Wiederholen",
  close: "Schliessen",
  tryAgain: "Erneut versuchen",
  newItem: "Neuer Eintrag",
  views: "Ansichten",
  key: { ctrl: "Strg", shift: "Umschalt", alt: "Alt", space: "Leertaste", enter: "Eingabe", delete: "Entf", deleteMac: "Löschtaste", escape: "Esc", backspace: "Rücktaste", menu: "Menütaste" },
  view: { timeline: "Timeline", board: "Board", list: "Liste" },
  discard: { ask: "Nicht gespeicherte Änderungen verwerfen?", unsaved: "Es wurde noch nichts gespeichert.", keep: "Weiter bearbeiten", discard: "Verwerfen" },
  staleConfirm: "Nichts wurde geändert: Diese Bestätigung war nicht mehr aktuell.",
  hapticsOff: (why) => `${ended(why)} Die Vibration bleibt aus, bis WebBoard neu startet.`,
  back: {
    saving: "WebBoard speichert noch. Drücken Sie noch einmal «Zurück», um WebBoard zu verlassen.",
    saveFailed: (why) => `WebBoard konnte nicht alles speichern: ${ended(why)} Drücken Sie noch einmal «Zurück», um WebBoard zu verlassen.`,
  },
  legal: { privacy: "Datenschutzerklärung", terms: "Nutzungsbedingungen" },
  holidays: {
    openholidays: "Feiertage: OpenHolidays API (openholidaysapi.org), ODbL.",
    govuk: "Feiertage im Vereinigten Königreich: GOV.UK, Open Government Licence v3.0.",
    opm: "Feiertage in den USA: opm.gov.",
  },
  trashedElsewhere: (name, device) => `«${name}» wurde auf ${device} in den Papierkorb verschoben. Dort können Sie den Eintrag wiederherstellen.`,
  unreadable: {
    view: "Die gespeicherten Einstellungen der Ansicht konnten nicht gelesen werden; sie wurden zurückgesetzt.",
    device: "Die gespeicherten Geräteeinstellungen konnten nicht gelesen werden; sie wurden zurückgesetzt.",
  },
  entry: {
    emptyPlan: "Noch keine Einträge. Fügen Sie einen mit «+ Neu» hinzu.",
    durationNotWhole: "Die Dauer ist eine ganze Zahl von Arbeitstagen.",
    lagNotWhole: "Der Abstand muss eine ganze Zahl von Arbeitstagen sein.",
    dateIncomplete: "Das Datum ist nicht vollständig. Geben Sie Tag, Monat und Jahr ein.",
    endBeforeStart: (start) => `Das Ende darf nicht vor dem Start am ${start} liegen.`,
    endOnDayOff: (day) => `${day} ist kein Arbeitstag. Wählen Sie für das Ende einen Arbeitstag.`,
  },
  start: {
    resetSettings: "Einstellungen zurücksetzen",
    resetSettingsNote: "Plannamen und die letzte Region werden neu aufgebaut; die alte Datei bleibt erhalten.",
    rebuildList: "Planliste neu aufbauen",
    rebuildListNote: "Die Pläne auf diesem Gerät werden neu aufgelistet; Pläne im Papierkorb kommen zurück; die alte Liste bleibt erhalten.",
    newIdentity: "Neue Gerätekennung anlegen",
    newIdentityNote:
      "Dieses Gerät erhält eine neue Kennung: Seine früheren Änderungen gelten als die eines anderen Geräts, und ein Space, mit dem Sie es später verbinden, führt es als neues Gerät. Die Pläne, der Gerätename und eine laufende Synchronisierung bleiben; die beschädigte Datei bleibt erhalten.",
    newShareList: "Neue Liste der geteilten Pläne anlegen",
    newShareListNote:
      "Der Zugriff auf Pläne, die andere mit Ihnen teilen, geht verloren: Die Kopien bleiben schreibgeschützt auf diesem Gerät, bis Sie eine neue Einladung eingeben. Pläne, die Sie selbst teilen, bleiben geteilt. Die beschädigte Datei bleibt erhalten.",
    foreignFolder: (path) => `Im Datenordner von WebBoard liegt ein Ordner, den WebBoard nicht angelegt hat: ${path}. Verschieben Sie ihn an einen anderen Ort und starten Sie WebBoard neu.`,
    closeFailed: (why) => `WebBoard konnte vor dem Schliessen nicht alles speichern: ${ended(why)} Schliessen Sie das Fenster noch einmal, um WebBoard zu beenden.`,
    platform: (why) => `WebBoard konnte nicht starten: Die Plattform liess sich nicht feststellen (${why}).`,
    theme: (why) => `WebBoard konnte nicht starten: Das Farbschema konnte nicht geladen werden (${why}).`,
    glass: (why) => `WebBoard konnte nicht starten: Es liess sich nicht feststellen, welcher Glaseffekt am Fenster aktiv ist (${why}).`,
    device: (why) => `WebBoard konnte nicht starten: Die Geräteeinstellungen konnten nicht geladen werden (${why}).`,
  },
};

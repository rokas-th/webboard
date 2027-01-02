import type { ShellText } from "../en/shell";
import { amount, count, ended, quoted as q } from "./words";

const aPlan = (name: string | null): string => (name === null ? "Der Plan" : `Der Plan ${q(name)}`);

const restoreThere = "Dort können Sie ihn wiederherstellen.";

const noWayBack = "Das lässt sich nicht rückgängig machen.";

const today = "Heute";

const jumpToday = "Zu heute springen";

export const shell: ShellText = {
  toolbar: {
    settings: "Einstellungen",
    display: "Anzeige",
    displayOptions: "Optionen der Anzeige",
    expandDone: "Spalte «Erledigt» ausklappen",
    steps: "Schritte",
    planList: "Planliste",
    planListTitle: (open, keys, attention) => `Planliste ${open ? "ausblenden" : "einblenden"} (${keys})${attention ? " · braucht Aufmerksamkeit" : ""}`,
    inspector: "Inspektor",
    inspectorTitle: (open, keys) => `Inspektor ${open ? "ausblenden" : "einblenden"} (${keys})`,
    jumpToday,
    today,
    new: "+ Neu",
    more: "Mehr",
    goToday: jumpToday,
  },
  zoom: {
    title: "Zoom",
    level: { Y: "Jahr", Q: "Quartal", "2M": "2 Monate", M: "Monat", "2W": "2 Wochen", W: "Woche", D: "Tage", F: "Alles" },
    out: "Verkleinern",
    outKeys: (keys) => `Verkleinern (${keys})`,
    in: "Vergrössern",
    inKeys: (keys) => `Vergrössern (${keys})`,
    fitKeys: (keys) => `Den ganzen Plan zeigen (${keys})`,
  },
  menu: { label: "Optionen des Plans", update: "Aus Datei aktualisieren…" },
  tray: {
    title: (shown, total) => `Ohne Termine · ${shown === null ? amount(total) : `${amount(shown)} von ${amount(total)}`}`,
    drag: "Ziehen Sie einen Eintrag in die Timeline, um ihm Termine zu geben.",
    tap: "Tippen Sie auf einen Eintrag, um ihn zu öffnen und ihm Termine zu geben.",
    allDated: "Alle Einträge haben Termine.",
    noneFits: "Keine Aufgabe ohne Termine passt.",
    legend: { task: "Aufgabe", milestone: "Meilenstein", late: "verspätet", conflict: "Konflikt", held: "zurückgehalten" },
  },
  head: {
    choices: (n) => `${count(n, "offene Entscheidung", "offene Entscheidungen")} · `,
  },
  notice: { load: "Laden", review: "Prüfen" },
  resizeList: "Breite der Planliste ändern",
  resizeInspector: "Breite des Inspektors ändern",
  sharedPlan: "Geteilter Plan",
  example: "Beispielplan zeigen",
  trashed: (name) => `${aPlan(name)} wurde in den Papierkorb verschoben. ${restoreThere}`,
  trashedElsewhere: (name) => `${aPlan(name)} wurde auf einem anderen Gerät in den Papierkorb verschoben. ${restoreThere}`,
  restored: (name) => `${aPlan(name)} wurde aus dem Papierkorb wiederhergestellt.`,
  purge: {
    ask: (name) => `${name === null ? "Den Plan" : `Den Plan ${q(name)}`} endgültig löschen?`,
    here: (name) => `${aPlan(name)} wird von diesem Gerät gelöscht. ${noWayBack}`,
    everywhere: (name) => `${aPlan(name)} und sein ganzer Verlauf werden vom Server und von allen Geräten im Space gelöscht. ${noWayBack}`,
    refused: "OK",
    done: (name) => `${aPlan(name)} wurde endgültig gelöscht.`,
  },
  reload: {
    title: "Erneut vom Server laden",
    text: "Änderungen, die dieses Gerät noch nicht an den Server gesendet hat, werden nicht wieder geladen; die beschädigten Dateien bleiben auf diesem Gerät.",
    confirm: "Erneut laden",
    filesStay: "Die Dateien des Plans bleiben auf diesem Gerät.",
    needsConnection: "Dafür braucht es eine Verbindung zum Server.",
  },
  crash: { reload: "Neu laden", withoutPlan: "Ohne den letzten Plan öffnen" },
  fullscreen: {
    unread: (why) => `Es liess sich nicht feststellen, ob das Fenster im Vollbild ist: ${ended(why)}`,
    lost: (why) => `WebBoard erkennt das Vollbild erst nach einem Neustart wieder: ${ended(why)}`,
    stop: (why) => `WebBoard konnte nicht aufhören, das Vollbild des Fensters zu verfolgen: ${ended(why)}`,
  },
  earlier: (n) =>
    n === 1
      ? "1 Plan aus einer früheren Version ist auf diesem Gerät gespeichert, lässt sich in dieser Version aber nicht öffnen. Es wurde nichts gelöscht."
      : `${n === null ? "" : `${amount(n)} `}Pläne aus einer früheren Version sind auf diesem Gerät gespeichert, lassen sich in dieser Version aber nicht öffnen. Es wurde nichts gelöscht.`,
  local: {
    tag: "nur auf diesem Gerät",
    example: "Beispiel",
    line: (n) =>
      n === 1
        ? "1 Plan ist nur auf diesem Gerät. Verschieben Sie ihn in den Space, um ihn auf anderen Geräten zu sehen."
        : `${amount(n)} Pläne sind nur auf diesem Gerät. Verschieben Sie sie in den Space, um sie auf anderen Geräten zu sehen.`,
    moveAll: (n) => (n === 1 ? "Verschieben" : n === 2 ? "Beide verschieben" : `Alle ${amount(n)} verschieben`),
  },
  converted: {
    title: "Aus einer .gantt-Datei",
    open: "Plan öffnen",
    from: (plan, file) => `Plan ${q(plan)} aus ${file}`,
    trimmed: (where) => `Leerzeichen am Anfang oder Ende entfernt bei ${where}`,
    dropped: "Nicht übernommen:",
  },
  update: {
    title: "Aus Datei aktualisieren",
    apply: "Anwenden",
    matches: "Dieser Plan stimmt schon mit der Datei überein.",
    noMatch:
      "Kein Eintrag in dieser Datei gehört zu einem Eintrag dieses Plans, deshalb gibt es nichts zu aktualisieren. Der Plan wurde nicht aus dieser Datei importiert, oder er wurde importiert, bevor es Aktualisierungen gab.",
    notesKept: "«Rückgängig» bringt alles zurück ausser ersetzten Notizen.",
    stale: "Der Plan hat sich seit der letzten Vorschau geändert. Prüfen Sie die Änderungen noch einmal.",
    from: (file) => `Aus ${file}`,
    counts: (added, changed, notInFile) =>
      [
        `${amount(added)} hinzugefügt`,
        `${amount(changed)} geändert`,
        ...(notInFile === 0 ? [] : [`${amount(notInFile)} nicht in der Datei (${notInFile === 1 ? "bleibt" : "bleiben"} unverändert)`]),
      ].join(", "),
    people: (names) => `Hinzugefügte Personen: ${names.join(", ")}`,
    added: (name) => `Hinzugefügt: ${name}`,
    back: (name) => `Aus dem Papierkorb zurückgeholt: ${name}`,
    field: (item, field, plan, file) => `${item} – ${field}: ${plan} → ${file}`,
    notInFile: (names) => `Nicht in der Datei, unverändert: ${names.join(", ")}`,
    notUpdated: (names) => `Nicht aktualisiert: ${names.join(", ")}`,
  },
  version: {
    checking: "Aktualisierungen werden gesucht…",
    current: (time) => `Aktuell · geprüft um ${time}`,
    unpublished: "Für diese Plattform gibt es noch keine Aktualisierung",
    available: (version) => `WebBoard ${version} ist verfügbar`,
    install: "Installieren und neu starten",
    downloading: (version, percent) => `${version} wird geladen…${percent === null ? "" : ` ${percent} %`}`,
    installing: (version) => `WebBoard ${version} wird installiert…`,
    checkFailed: (why) => `Die Suche nach Aktualisierungen ist fehlgeschlagen: ${ended(why)}`,
    installFailed: (version, why) => `WebBoard ${version} konnte nicht installiert werden: ${ended(why)}`,
  },
  app: (version) => `WebBoard ${version}`,
  firstPlan: {
    title: "Noch kein Plan",
    what: "Ein Plan enthält Ihre Aufgaben, Gruppen und Meilensteine. Sie sehen ihn als Timeline, Board oder Liste.",
  },
};

import type { KeptSubject } from "../../actions/undo";
import type { Subject } from "../../actions/logLabel";
import type { ActionsText } from "../en/actions";
import { kind, label, object, status, subject } from "./label";
import { unnamedDevice } from "./side";
import { amount, capital, conflicts, count, items, link, quoted as q, tasks, workingDays } from "./words";

const settledLead = (s: Subject): string => `Die Entscheidung über ${object(s)} ist getroffen`;

const remaining = (n: number): string => (n === 0 ? "es ist nichts mehr offen." : `offen ${n === 1 ? "ist" : "sind"} noch ${items(n)}.`);

const toFix = (n: number): string => (n === 0 ? "." : `, ${conflicts(n)} zu beheben`);

const changedSince = (s: KeptSubject, device: string): string => {
  const what = s.k === "link" ? `Die Verknüpfung ${link(s.from, s.to)}` : capital(subject(s));
  return `${what} ${s.k === "defaults" ? "wurden" : "wurde"} seither auf ${device} geändert`;
};

const stepHolds = (name: string, n: number, hidden: number): string => {
  if (hidden === 0) return `${q(name)} enthält ${items(n)}.`;
  if (hidden === n) return `${q(name)} enthält ${items(n)}, ${n === 1 ? "der erledigt oder im Papierkorb ist" : "die erledigt oder im Papierkorb sind"}.`;
  return `${q(name)} enthält ${items(n)}, davon ${amount(hidden)} erledigt oder im Papierkorb.`;
};

export const actions: ActionsText = {
  label,
  quoted: q,
  items,
  workingDays,
  former: (name) => (name === null ? "Ehemalige Person" : `Ehemalig: ${name}`),
  unnamedDevice,
  copyName: (name) => `${name} Kopie`,
  imported: (n, broken) => `${tasks(n)} importiert${toFix(broken)}`,
  importedPlan: (name, n, broken) => `${q(name)} mit ${tasks(n)} importiert${toFix(broken)}`,
  sentence: {
    trashUndo: "Mit «Rückgängig» kommt der Eintrag zurück.",
    trashUndoMany: "Mit «Rückgängig» kommen die Einträge zurück.",
    calendarUndo: "Mit «Rückgängig» gilt wieder der alte Arbeitskalender.",
    switched: "Karten behalten jetzt ihren Schritt. Mit «Rückgängig» folgen sie wieder den Terminen.",
    moved: (n) => `${items(n)} verschoben.`,
    settled: (s) => `${settledLead(s)}.`,
    settledItems: (s, remain) => `${settledLead(s)}; ${remaining(remain)}`,
  },
  kept: {
    changed: (s, device) => `${changedSince(s, device)} und ${s.k === "defaults" ? "bleiben" : "bleibt"} so`,
    trashed: (s, device) => `${changedSince(s, device)} und ${s.k === "defaults" ? "kommen" : "kommt"} in den Papierkorb`,
    leftGroup: (name, device) => `${q(name)} wurde${device === null ? "" : ` auf ${device}`} in diese Gruppe verschoben und kommt auf die oberste Ebene`,
  },
  refusal: {
    emptyName: "Der Name ist leer. Geben Sie mindestens ein Zeichen ein.",
    nothing: "Es gibt nichts zu ändern.",
    loop: (names) => `Diese Verknüpfung würde einen Kreis schliessen: ${[...names, names[0]].map(q).join(" → ")}.`,
    self: "Ein Eintrag kann nicht von sich selbst abhängen.",
    groupLink: "Gruppen lassen sich nicht verknüpfen; verknüpfen Sie die Aufgaben darin.",
    noWorkdays: "Ein Arbeitskalender braucht mindestens einen Arbeitstag.",
    closure: "Betriebsferien brauchen einen Namen und einen ersten Tag.",
    closureOrder: "Der letzte Tag liegt vor dem ersten.",
    closureLength: (days) => `Betriebsferien dauern höchstens ${count(days, "Tag", "Tage")}.`,
    taskDur: "Eine Aufgabe dauert 1 bis 3650 Arbeitstage.",
    dateRange: "Termine liegen zwischen dem 1. Jan. 1900 und dem 31. Dez. 2199.",
    lagRange: "Ein Abstand beträgt in beide Richtungen höchstens 1000 Arbeitstage.",
    movedPast: (name) => `${q(name)} würde über den 31. Dez. 2199 hinaus verschoben.`,
    stretched: (name) => `${q(name)} würde mit diesem Arbeitskalender mehr als 3650 Arbeitstage dauern.`,
    milestoneDur: "Meilensteine haben keine Dauer.",
    progress: "Der Fortschritt ist eine ganze Zahl von 0 bis 100.",
    noDates: (name) => `${q(name)} hat noch keine Termine. Planen Sie den Eintrag zuerst ein.`,
    trashed: (name) => `${q(name)} ist im Papierkorb. Stellen Sie den Eintrag zuerst wieder her.`,
    inside: (name, group) => `${q(name)} liegt in ${q(group)}, und diese Gruppe ist im Papierkorb. Stellen Sie zuerst ${q(group)} wieder her.`,
    selfParent: "Eine Gruppe kann nicht in sich selbst liegen.",
    keptLoop: (group) => `Mit dieser Wahl läge ${q(group)} in sich selbst. Behalten Sie die andere Seite oder verschieben Sie zuerst eine der Gruppen.`,
    milestoneStatus: (name) => `${q(name)} ist erledigt, sobald die Vorgänger erledigt sind.`,
    lockedFix: (name, lock) =>
      `${q(name)} ist ${status[lock]}; erledigte Einträge und Einträge in Arbeit behalten ihre Termine. Verkürzen Sie den Abstand oder entfernen Sie die Verknüpfung.`,
    heldFix: (name) => `${q(name)} wird in einer offenen Entscheidung zurückgehalten. Wählen Sie zuerst eine Version.`,
    loopFix: "Ein Kreis verschwindet, wenn Sie eine seiner Verknüpfungen entfernen.",
    fixed: "Dieser Konflikt ist schon behoben.",
    doneProgress: "Ein erledigter Eintrag steht bei 100 %.",
    doneSetProgress: (name) => `${q(name)} ist erledigt. Setzen Sie den Status auf «In Arbeit», um den Fortschritt zu ändern.`,
    stepNameLong: "Der Name eines Schritts hat höchstens 32 Zeichen.",
    stepNameTaken: (name) => `Es gibt schon einen Schritt mit dem Namen ${q(name)}.`,
    lastStep: "Ein Plan behält mindestens einen Schritt.",
    stepNotEmpty: (name, n, hidden) => `${stepHolds(name, n, hidden)} Wählen Sie, in welchen Schritt ${n === 1 ? "er" : "sie"} verschoben ${n === 1 ? "wird" : "werden"}.`,
    lastOpenStep: "Ein Plan behält mindestens einen Schritt, der keine Einträge abschliesst.",
    stepHoldsOpen: (name, n) =>
      n === 1
        ? `${q(name)} enthält 1 Eintrag, der nicht erledigt ist. Verschieben Sie ihn zuerst in einen anderen Schritt.`
        : `${q(name)} enthält ${items(n)}, die nicht erledigt sind. Verschieben Sie sie zuerst in einen anderen Schritt.`,
    noOpenStep: "Dieser Plan hat keinen Schritt für neue Einträge. Fügen Sie zuerst einen Schritt hinzu.",
    stepLimit: "Ein Limit ist eine ganze Zahl von 1 bis 99.",
    horizonInSteps: "Dieser Plan verwendet Schritte. Verschieben Sie den Eintrag stattdessen in einen Schritt.",
    personNameLong: "Ein Name hat höchstens 64 Zeichen.",
    personNameTaken: (name) => `Es gibt schon eine Person mit dem Namen ${q(name)}.`,
    initials: "Ein Kürzel hat 1 bis 3 Zeichen ohne Leerzeichen.",
    assigneesFull: (name) => `${q(name)} sind schon 8 Personen zugewiesen.`,
    assigneesMax: "Einem Eintrag lassen sich höchstens 8 Personen zuweisen.",
    defaultDur: "Eine neue Aufgabe dauert 1 bis 3650 Arbeitstage.",
    defaultStepByDates: (later) => `Dieser Plan richtet sich nach Terminen, deshalb kommen neue Einträge ohne Termine in ${q(later)}. Verwenden Sie zuerst eigene Schritte.`,
    copyUnreadable: "Dieser Plan enthält Änderungen, die diese Version von WebBoard nicht lesen kann; in einer Kopie würden sie fehlen. Aktualisieren Sie WebBoard und versuchen Sie es erneut.",
    copyPending: "Dieser Plan wartet noch auf Änderungen von einem anderen Gerät; in einer Kopie würden sie fehlen. Versuchen Sie es erneut, wenn er synchronisiert ist.",
    openChoice: "Diese Änderung ist eine Seite einer offenen Entscheidung. Behalten Sie die andere Version, um sie rückgängig zu machen.",
    undoFirst: "Die Aktion, mit der dieser Plan erstellt wurde, lässt sich nicht rückgängig machen.",
    revertFirst: "Die Aktion, mit der dieser Plan erstellt wurde, lässt sich nicht zurücknehmen.",
    table: (why) => `WebBoard lehnt diesen Import ab: ${why.join("; ")}`,
  },
  update: {
    status,
    kind,
    field: {
      name: "Name",
      kind: "Art",
      start: "Start",
      duration: "Dauer",
      progress: "Fortschritt",
      status: "Status",
      group: "Gruppe",
      position: "Position",
      assignees: "Zuständig",
      note: "Notiz",
      linkFrom: (name) => `Verknüpfung von ${q(name)}`,
    },
    leftOut: {
      planName: "Name des Plans",
      steps: "Schritte",
      peopleLooks: "Kürzel und Farben der Personen",
      calendar: "Arbeitskalender",
      baselines: "Basispläne",
      defaults: "Standardwerte",
    },
    none: "nicht vorhanden",
    emptyNote: "leer",
    topLevel: "oberste Ebene",
    nobody: "niemand",
    removedPerson: "eine entfernte Person",
    days: (n) => count(n, "Tag", "Tage"),
    percent: (n) => `${n} %`,
    notesReplaced: (n) => (n === 1 ? "1 Notiz ersetzt; «Rückgängig» holt sie nicht zurück." : `${amount(n)} Notizen ersetzt; «Rückgängig» holt sie nicht zurück.`),
    kindClash: (name, inPlan, inFile, file) =>
      `${q(name)} hat in diesem Plan die Art «${kind[inPlan]}» und in ${file} die Art «${kind[inFile]}»; WebBoard kann Gruppen nicht in Aufgaben oder Meilensteine umwandeln und umgekehrt auch nicht.`,
    personGone: (name, file) => `${q(name)} ist einer Person zugewiesen, die in ${file} entfernt wurde; weisen Sie den Eintrag dort neu zu und exportieren Sie die Datei noch einmal.`,
    refused: (file, why) => `WebBoard lehnt die Aktualisierung aus ${file} ab: ${why.join("; ")}`,
    loop: (file, links) => `Mit der Aktualisierung aus ${file} würden Verknüpfungen einen Kreis schliessen: ${links.map((l) => link(l.from, l.to)).join("; ")}`,
  },
  example: {
    plan: "Beispiel: Website-Relaunch",
    closure: "Team-Klausur",
    baseline: "Vereinbarter Plan",
    group: { discovery: "Analyse", design: "Gestaltung", build: "Umsetzung", backend: "Backend", frontend: "Frontend", launch: "Einführung" },
    row: {
      kickoff: "Kick-off",
      interviews: "Gespräche mit Beteiligten",
      requirements: "Anforderungen",
      wireframes: "Wireframes",
      visual: "Visuelles Design",
      signOff: "Freigabe der Gestaltung",
      cms: "CMS einrichten",
      content: "Inhalte übertragen",
      search: "Suche",
      templates: "Seitenvorlagen",
      responsive: "Anpassung an kleine Bildschirme",
      qa: "Tests und Korrekturen",
      live: "Aufschaltung",
      retro: "Rückblick",
    },
    note: {
      kickoff: "Themen: Ziele, Umfang, Rollen. Die Folien liegen im gemeinsamen Laufwerk.",
      visual: "Zwei Richtungen vorgestellt; die Kundin bevorzugt B. Es fehlen noch die endgültigen Logodateien.",
      qa: "In Safari, Chrome und Firefox testen, am Computer und auf dem Telefon.",
    },
  },
};

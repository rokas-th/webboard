import type { DateOrder } from "../../import/table/values";
import type { ImportText } from "../en/import";
import { list, years as yearList } from "../plural";
import { amount, count, ended, itemsDative, quoted as q, tasks } from "./words";

const comma = (names: readonly string[]): string => names.join(", ");

const orders: Readonly<Record<DateOrder, string>> = { dmy: "Tag.Monat.Jahr", mdy: "Monat/Tag/Jahr" };

const row = (n: number, name: string, what: string): string => `Zeile ${n}, ${q(name)}: ${what}`;

const noDates = "deshalb hat die Aufgabe keine Termine.";

const oneDay = "deshalb dauert die Aufgabe 1 Tag.";

const noLink = "deshalb fehlt diese Verknüpfung.";

const days = (n: number): string => count(n, "Tag", "Tage");

const groups = (n: number): string => count(n, "Gruppe", "Gruppen");

const resources = (n: number): string => count(n, "Ressource", "Ressourcen");

const steps = (names: readonly string[]): string => (names.length === 1 ? `Den Schritt ${q(names[0])} gibt es in diesem Plan nicht.` : `Die Schritte ${list("de", names.map(q))} gibt es in diesem Plan nicht.`);

const trimNote = "wenn Leerzeichen am Anfang und am Ende wegfallen";

const spelled = (spellings: readonly string[] | null): string => (spellings === null ? "" : `, ${trimNote} (${comma(spellings)})`);

const linked = (from: string, to: string, link: string | null): string => `die Verknüpfung ${from} → ${to}${link === null ? "" : ` (${link})`}`;

export const importing: ImportText = {
  orders,
  milestone: "Meilenstein",
  column: (n) => `Spalte ${n}`,
  dialog: {
    menu: "CSV importieren…",
    title: "CSV-Tabelle importieren",
    choose: "Datei wählen…",
    paste: "oder Zeilen aus einer Tabellenkalkulation einfügen:",
    text: "Text der Tabelle",
    columns: "Welche Spalte enthält was? WebBoard hat die Spalten nach ihren Überschriften zugeordnet.",
    dates: "Ein Datum wie 03/05/2027 bedeutet",
    more: "Weitere Spalten",
    notThere: "(nicht in der Tabelle)",
    into: "Ziel des Imports",
    newPlan: "Ein neuer Plan",
    planName: "Name des Plans",
    check: "Bitte prüfen Sie:",
    chooseName: "Wählen Sie die Spalte mit den Namen der Aufgaben.",
    chooseInto: "Wählen Sie, wohin die Aufgaben kommen.",
    loading: "Feiertage werden geladen…",
    changed: "Der Plan hat sich geändert. Prüfen Sie die Liste noch einmal.",
    discardTitle: "Diesen Import verwerfen?",
    discardMessage: "Es wurde noch nichts importiert.",
    thisPlan: (name) => `Dieser Plan, ${q(name)}`,
    guessedEncoding: (file) => `${q(file)} ist kein Unicode-Text und wurde deshalb als Windows-1252 gelesen. Prüfen Sie Umlaute und Buchstaben mit Akzent.`,
    missing: (years) => `Die Feiertage für ${yearList("de", years)} konnten nicht geladen werden. Die Tage sind ohne sie gezählt.`,
    lacking: (years) => `Der Plan hat keine Feiertage für ${yearList("de", years)}. Die Tage sind ohne sie gezählt.`,
    closed: (name) => `${q(name)} ist nicht mehr geöffnet.`,
    others: (n) => `und ${count(n, "weitere", "weitere")}`,
    ready: (n, of) => `${amount(n)} von ${amount(of)} Zeilen können importiert werden.`,
    confirm: (n) => `${tasks(n)} importieren`,
    field: {
      name: "Name der Aufgabe",
      group: "Gruppe",
      start: "Start",
      end: "Ende",
      days: "Tage",
      who: "Person",
      step: "Schritt",
      progress: "Fortschritt",
      status: "Status",
      links: "Wartet auf",
      kind: "Art",
      note: "Notiz",
    },
    head: { name: "Aufgabe", group: "Gruppe", step: "Schritt", who: "Person", start: "Start", days: "Tage" },
  },
  file: {
    notText: (file) => `${q(file)} ist keine Texttabelle. Speichern Sie die Datei in der Tabellenkalkulation zuerst als CSV.`,
    tooLarge: "Diese Tabelle ist grösser als 2 MB. Teilen Sie sie in kleinere Tabellen auf.",
    tooManyRows: (n, most) => `Diese Tabelle hat ${amount(n)} Zeilen. WebBoard importiert höchstens ${amount(most)} auf einmal; teilen Sie sie in kleinere Tabellen auf.`,
    openQuote: (n) => `Das Anführungszeichen, das in Zeile ${n} beginnt, wird nirgends geschlossen. Die Tabelle lässt sich deshalb nicht lesen.`,
  },
  row: {
    noName: (n) => `Zeile ${n} hat keinen Namen für die Aufgabe und wird ausgelassen.`,
    start: (n, name, cell) => row(n, name, `Der Start ${q(cell)} ist kein Datum, ${noDates}`),
    end: (n, name, cell) => row(n, name, `Das Ende ${q(cell)} ist kein Datum, ${oneDay}`),
    milestoneEnd: (n, name, cell) => row(n, name, `Das Ende ${q(cell)} ist kein Datum, deshalb hat der Meilenstein kein Datum.`),
    endWithDays: (n, name, cell, dur) => row(n, name, `Das Ende ${q(cell)} ist kein Datum, deshalb gilt die Dauer aus der Tabelle (${days(dur)}).`),
    endFirst: (n, name) => row(n, name, `Das Ende liegt vor dem Start, ${oneDay}`),
    endAlone: (n, name) => row(n, name, `Es gibt ein Ende, aber keinen Start, ${noDates}`),
    dayOff: (n, name, from, to) => row(n, name, `Der Start am ${from} ist ein freier Tag und wird auf den ${to} verschoben.`),
    outOfRange: (n, name, start) => row(n, name, `Nach dem Start ${q(start)} folgt vor dem Jahr 2200 kein Arbeitstag, ${noDates}`),
    days: (n, name, cell) => row(n, name, `Die Tage ${q(cell)} sind keine ganze Zahl von 1 bis 3650, ${oneDay}`),
    tooLong: (n, name) => row(n, name, `Vom Start bis zum Ende sind es mehr als 3650 Arbeitstage, ${oneDay}`),
    progress: (n, name, cell) => row(n, name, `Der Fortschritt ${q(cell)} ist keine Zahl von 0 bis 100 und wird ausgelassen.`),
    kind: (n, name, cell) => row(n, name, `Die Art ${q(cell)} ist nicht bekannt, deshalb entsteht eine Aufgabe.`),
    extraCells: (n, name) => row(n, name, "Die Zeile hat mehr Zellen, als es Überschriften gibt; die überzähligen werden ausgelassen."),
    groupDeep: (n, name, levels, most) => row(n, name, `Die Gruppe hat ${amount(levels)} Ebenen, aber WebBoard importiert höchstens ${amount(most)}. Die Gruppe wird deshalb ausgelassen.`),
    linkUnknown: (n, name, to) => row(n, name, `Keine Aufgabe heisst ${q(to)}, ${noLink}`),
    linkSeveral: (n, name, to, same) => row(n, name, `${tasks(same)} heissen ${q(to)}, ${noLink}`),
    linkLoop: (n, name, to) => row(n, name, `Die Verknüpfung mit ${q(to)} würde einen Kreis schliessen und wird ausgelassen.`),
    linkUnusable: (n, name, to) => row(n, name, `Die Verknüpfung mit ${q(to)} ist nicht möglich und wird ausgelassen.`),
    tooManyPeople: (n, name) => row(n, name, "Es sind mehr als 8 Personen; nur die ersten 8 werden zugewiesen."),
    onePerson: (n, name, cell) => row(n, name, `${q(cell)} wird als eine Person gelesen. Trennen Sie mehrere Personen mit einem Strichpunkt.`),
    personLong: (n, name, person) => row(n, name, `Der Name ${q(person)} hat mehr als 64 Zeichen und wird ausgelassen.`),
    personRemoved: (n, name, person) => row(n, name, `${q(person)} wurde aus dem exportierten Plan entfernt und wird nicht zugewiesen.`),
    milestoneWaits: (n, name, cell) => row(n, name, `Ein Meilenstein mit Vorgängern ist erledigt, sobald sie erledigt sind. ${q(cell)} wird deshalb nicht übernommen.`),
  },
  table: {
    headings: (n) => `Zeile ${n} wird als Überschrift gelesen und nicht importiert.`,
    bothOrders: (order) => `Jedes Datum hier passt zu Tag.Monat und zu Monat/Tag. WebBoard liest es als ${orders[order]}.`,
    unread: (names) => (names.length === 1 ? `Nicht gelesen: die Spalte ${q(names[0])}.` : `Nicht gelesen: die Spalten ${list("de", names.map(q))}.`),
    missingSteps: (names, step) => `${steps(names)} ${names.length === 1 ? "Seine" : "Ihre"} Aufgaben kommen in den Schritt ${q(step)}.`,
    missingStepsOpen: (names) => `${steps(names)} ${names.length === 1 ? "Seine" : "Ihre"} Aufgaben gelten als nicht begonnen.`,
    missingStepsRead: (names) => `${steps(names)} Der Status ${names.length === 1 ? "seiner" : "ihrer"} Aufgaben ergibt sich aus den anderen Spalten.`,
    unknownStatus: (names) =>
      `${names.length === 1 ? `Der Status ${q(names[0])} ist` : `Die Statuswörter ${list("de", names.map(q))} sind`} nicht bekannt. Bei diesen Aufgaben entscheiden der Schritt und der Fortschritt; fehlen beide, gelten sie als nicht begonnen.`,
    sameGroups: (path, same) => `In diesem Plan gibt es ${groups(same)} mit dem Namen ${q(path)}. Die Aufgaben kommen in die erste.`,
    newPeopleHere: (names) => `Neu in diesem Plan: ${comma(names)}. ${names.length === 1 ? "Diese Person wird" : "Diese Personen werden"} hinzugefügt.`,
    newPeople: (names) => `Hinzugefügte Personen: ${comma(names)}.`,
  },
  gantt: {
    at: (where, why) => `${where}: ${why}`,
    file: "Die .gantt-Datei",
    fileName: "Dateiname",
    planName: "Der Name des Plans",
    planNameField: "Name des Plans",
    task: (id) => `Aufgabe ${id}`,
    namedTask: (id, name) => `Aufgabe ${id} ${name}`,
    subtask: (i, parent) => `subtasks[${i}] von Aufgabe ${parent}`,
    entry: (id) => `Eintrag ${id} in data`,
    info: (where) => `${where}, info`,
    inZone: (where, zone) => `${where} in ${zone}`,
    timeIn: (zone) => `Die Zeit in ${zone}`,
    nothing: "nichts",
    notUtf8: (why) => `Die .gantt-Datei ist kein UTF-8-Text: ${ended(why)}`,
    notJson: (why) => `Die .gantt-Datei ist kein JSON: ${ended(why)}`,
    topField: (field) => `Die .gantt-Datei enthält auf der obersten Ebene ein unbekanntes Feld ${field}`,
    advancedField: (field) => `Die .gantt-Datei enthält ein unbekanntes Feld advanced.${field}`,
    noTasks: "In der .gantt-Datei enthält data keine Aufgaben",
    noLeaves: "Die .gantt-Datei enthält keine Aufgabe und keinen Meilenstein",
    refused: (why) => `WebBoard lehnt den Plan ab: ${why.join("; ")}`,
    idTwice: (id) => `Die TaskID ${id} kommt zweimal vor`,
    lacks: (where, part) => `${where}: ${part} fehlt`,
    notInstant: (where, shown) => `${where} ist kein UTC-Zeitpunkt wie 2026-09-01T06:00:00.000Z: ${shown}`,
    notTime: (where, shown) => `${where} ist kein gültiges Datum mit Uhrzeit: ${shown}`,
    offset: (shown, zone, want) => `advanced.timezoneOffset ist ${shown}, aber die Normalzeit in ${zone} hat den Wert ${want}`,
    idRenamed: (id, names) => `Die .gantt-Datei gibt der resourceId ${id} mehrere Namen: ${list("de", names)}`,
    nameShared: (name, ids, trimmed) => `In der .gantt-Datei heissen zwei Ressourcen ${name}${trimmed ? `, ${trimNote}` : ""} (${comma(ids)})`,
    peopleClash: (one, other, spellings) => `Die .gantt-Datei nennt die Ressourcen ${one} und ${other}${spelled(spellings)}; WebBoard würde sie als eine Person zeigen`,
    why: {
      notObject: (shown) => `ist kein Objekt: ${shown}`,
      notList: (field, shown) => `${field} ist keine Liste: ${shown}`,
      notText: (field, shown) => `${field} ist kein Text: ${shown}`,
      notWhole: (field, min, max, shown) => `${field} ist keine ganze Zahl ${max === null ? `ab ${min}` : `von ${min} bis ${max}`}: ${shown}`,
      notName: (field, why) => `${field} ist als Name in WebBoard nicht möglich (${why})`,
      notPersonName: (field, why) => `${field} ist als Name einer Person in WebBoard nicht möglich (${why})`,
      notId: (field, shown) => `${field} ist weder Text noch eine Zahl: ${shown}`,
      blank: (field) => `${field} ist leer`,
      unknownField: (field) => `unbekanntes Feld ${field}`,
      notZone: (shown) => `ist keine IANA-Zeitzone: ${shown}`,
      noCharacter: (entity) => `enthält eine Entität, die kein Zeichen ist: ${entity}`,
      unknownEntity: (entity) => `enthält eine Entität, die WebBoard nicht lesen kann: ${entity}`,
      comment: "enthält einen Kommentar (<!--); versteckter Text wird nicht übernommen",
      strayBracket: (shown) => `enthält ein <, das keinen erlaubten Tag beginnt: ${shown}`,
      unknownTag: (tag, known) => `enthält den Tag ${tag}, den WebBoard nicht liest (es liest ${comma(known)})`,
      unknownAttribute: (attribute, tag, known) => `enthält das Attribut ${attribute} in ${tag}; erlaubt sind nur ${list("de", known)}`,
      stampNoDate: (stamp) => `der Datumsstempel ${stamp} ist kein Kalenderdatum`,
      stampOutside: (stamp, first, last) => `der Datumsstempel ${stamp} liegt nicht zwischen ${first} und ${last}`,
      startOutside: (start, first, last) => `StartDate ${start} liegt nicht zwischen ${first} und ${last}`,
      durationUnit: (shown) => `DurationUnit ist ${shown} statt «day»`,
      predecessor: (entry) => `Der Predecessor-Eintrag ${entry} hat nicht die Form <TaskID><type>[+|-<n> days]`,
      predecessorType: (entry, type, known) => `Der Predecessor-Eintrag ${entry} hat die Art ${type}; möglich sind ${list("de", known)}`,
      predecessorUnit: (entry, unit) => `Der Predecessor-Eintrag ${entry} hat für den Abstand die Einheit ${unit} statt day oder days`,
      predecessorLag: (entry, lag) => `Der Predecessor-Eintrag ${entry} hat den Abstand ${lag}, der keine ganze Zahl von Tagen ist`,
      predecessorFar: (entry, most) => `Der Predecessor-Eintrag ${entry} hat einen Abstand von mehr als ${amount(most)} Arbeitstagen`,
      predecessorUnknown: (id) => `Predecessor nennt die unbekannte TaskID ${id}`,
      predecessorSelf: "Predecessor nennt die Aufgabe selbst",
      predecessorGroup: (id) => `Predecessor nennt die TaskID ${id}, eine Gruppe (mit subtasks), und WebBoard kann Gruppen nicht verknüpfen`,
      predecessorTwice: (id) => `Predecessor nennt die TaskID ${id} zweimal`,
      groupLinked: "ist eine Gruppe (mit subtasks) und hat einen Predecessor, aber WebBoard kann Gruppen nicht verknüpfen",
      personTwice: (name, spellings) => `resources nennt ${name} zweimal${spelled(spellings)}`,
      peopleMost: (n, most) => `hat ${resources(n)}; WebBoard weist einem Eintrag höchstens ${amount(most)} Personen zu`,
      noDays: (shown) => `ist leer oder keine Liste mit Namen von Wochentagen: ${shown}`,
      unknownDay: (shown) => `nennt einen Tag, den WebBoard nicht lesen kann: ${shown}`,
      dayTwice: (shown) => `nennt ${shown} zweimal`,
      projectBound: (shown) => `ist gesetzt (${shown}); in WebBoard hat ein Plan keinen festen Anfang und kein festes Ende`,
      holidays: (shown) => `ist nicht leer (${shown}); Feiertage werden nicht übernommen`,
    },
    differs: {
      dates: "WebBoard würde andere Termine zeigen als die .gantt-Datei:",
      statuses: "WebBoard würde einen anderen Status zeigen als die .gantt-Datei:",
      states: "WebBoard würde den Plan mit Konflikten oder zurückgehaltenen Einträgen zeigen:",
      unscheduled: (task, start, end) => `${task}: in der Datei ${start} → ${end}, in WebBoard ohne Termine`,
      moved: (task, start, end, shownStart, shownEnd) => `${task}: in der Datei ${start} → ${end}, in WebBoard ${shownStart} → ${shownEnd}`,
      status: (task, given, shown) => `${task}: in der .gantt-Datei ${given}, in WebBoard ${shown ?? "kein Status"}`,
      held: (task) => `${task} wird in einer offenen Entscheidung zurückgehalten`,
      choices: (n, kinds) => `In WebBoard ${n === 1 ? "entsteht" : "entstehen"} ${count(n, "offene Entscheidung", "offene Entscheidungen")}: ${comma(kinds)}`,
      dayOff: (task, from) => `${task} beginnt an einem freien Tag und wird ab ${from} angezeigt`,
      loop: (from, to, link) => `${linked(from, to, link)} ist Teil eines Kreises`,
      early: (from, to, link, need) => `${linked(from, to, link)} verlangt, dass ${to} am ${need} oder später beginnt`,
    },
    dropped: {
      colour: (n) => `color bei ${itemsDative(n)}`,
      groupDates: (n) => `Termine, Dauer und Fortschritt bei ${groups(n)} (in WebBoard ergeben sie sich aus den Einträgen darin)`,
      groupPeople: (all) => `resources bei ${groups(all.length)} (WebBoard weist Personen nur Aufgaben und Meilensteinen zu): ${all.map((g) => `${g.name} hat ${comma(g.people)}`).join("; ")}`,
      ids: (n) => `resources[].resourceId bei ${resources(n)}`,
      units: (n) => `resources[].unit bei ${resources(n)}`,
      list: (n, idle) => `die Liste resources auf der obersten Ebene (${count(n, "Eintrag", "Einträge")}${idle.length === 0 ? "" : `; bei keiner Aufgabe und keinem Meilenstein: ${comma(idle)}`})`,
      display: (names) => `Einstellungen der Anzeige in advanced: ${comma(names)}`,
      conflictOption: (shown) => `dependencyConflict ${shown} (eine Einstellung der anderen App; in WebBoard gelten eigene Regeln für Verknüpfungen)`,
    },
    counts: (c) =>
      comma([
        groups(c.groups),
        tasks(c.tasks),
        count(c.milestones, "Meilenstein", "Meilensteine"),
        count(c.links, "Verknüpfung", "Verknüpfungen"),
        count(c.notes, "Notiz", "Notizen"),
        ...(c.people > 0 ? [count(c.people, "Person", "Personen"), count(c.assignments, "Zuweisung", "Zuweisungen")] : []),
      ]),
    trimmed: (t) =>
      list("de", [...(t.items === 0 ? [] : [`${amount(t.items)} Eintragsnamen`]), ...(t.people === 0 ? [] : [`${amount(t.people)} Personennamen`])]),
  },
};

import type { Erased, PlansText } from "../en/plans";
import { list, years as yearList } from "../plural";
import { amount, count, ended, quoted as q } from "./words";

const from = (device: string | null): string => (device === null ? "einem anderen Gerät" : device);

const deleted = (e: Erased): string => `${e.name === null ? "Ein Plan" : q(e.name)} wurde${e.elsewhere === null ? "" : ` auf ${from(e.elsewhere.device)}`} endgültig gelöscht`;

const lost = (e: Erased): string => (e.unsynced ? ", samt Änderungen, die noch nicht synchronisiert waren" : "");

const unread = (e: Erased): string => (e.unread === null ? "" : ` Ob noch nicht synchronisierte Änderungen darin waren, liess sich nicht prüfen. ${ended(e.unread)}`);

const again = "Starten Sie WebBoard neu, um es erneut zu versuchen.";

const several = (n: number, what: string, first: string): string => `${count(n, "Fehler", "Fehler")} ${what}; der erste: ${first}`;

export const plans: PlansText = {
  readOnly: "Dieses Gerät wurde aus dem Space entfernt; seine Pläne sind schreibgeschützt.",
  newer: "Dieser Plan enthält Änderungen aus einem neueren WebBoard. Aktualisieren Sie WebBoard, um ihn zu bearbeiten.",
  settled: "Diese Entscheidung ist inzwischen getroffen.",
  repaired: "WebBoard wurde beendet, während es die letzte Änderung speicherte. Diese Änderung ist verloren.",
  listRepaired: "Die letzte Änderung an der Planliste wurde nicht gespeichert, bevor WebBoard geschlossen wurde.",
  notTrashed: "Verschieben Sie den Plan zuerst in den Papierkorb.",
  notDamaged: "Es wurde nichts neu geladen: Der Plan ist auf diesem Gerät nicht mehr beschädigt.",
  alreadyGone: "Dieser Plan wurde schon endgültig gelöscht.",
  beingPurged: "Dieser Plan wird gerade gelöscht.",
  connect: "Verbinden Sie sich mit dem Space, um diesen Plan endgültig zu löschen.",
  moveReadOnly: "Dieses Gerät wurde aus dem Space entfernt. Verbinden Sie es erneut, um Pläne dorthin zu verschieben.",
  incomplete: "Dieser Plan ist noch nicht angekommen; er lässt sich öffnen, sobald er synchronisiert ist.",
  unreadSpace: "Die Planliste eines Space auf diesem Gerät konnte nicht gelesen werden. WebBoard weiss deshalb nicht, ob dieser Plan dazugehört.",
  unreadEarlier: "WebBoard weiss nicht, ob dieser Plan aus einer früheren Version stammt, deshalb löscht diese Version ihn nicht.",
  earlier: "Dieser Plan stammt aus einer früheren Version. Diese Version kann ihn deshalb nicht in den Papierkorb verschieben, wiederherstellen oder löschen.",
  unreadChange: (device, why) => `Eine Änderung von ${from(device)} konnte nicht gelesen werden: ${ended(why)} Aktualisieren Sie WebBoard auf diesem Gerät.`,
  unreadListChange: (device, why) => `Eine Änderung von ${from(device)} an der Planliste konnte nicht gelesen werden: ${ended(why)} Aktualisieren Sie WebBoard auf diesem Gerät.`,
  unreadSharing: (plan) => `Die Planliste enthält für den Plan ${plan} eine Angabe zum Teilen, die nicht gelesen werden konnte. Aktualisieren Sie WebBoard auf diesem Gerät.`,
  erased: (e, kept) => `${deleted(e)}. Der Plan ist auch auf diesem Gerät gelöscht${lost(e)}.${kept === null ? "" : ` ${kept}`}${unread(e)}`,
  notClosed: (e, why) => `${deleted(e)}${lost(e)}. Der Plan liess sich auf diesem Gerät aber nicht schliessen, deshalb sind seine Dateien noch da. ${ended(why)} ${again}${unread(e)}`,
  filesKept: (e, why) => `${deleted(e)}${lost(e)}. Seine Dateien auf diesem Gerät liessen sich aber nicht entfernen. ${ended(why)} ${again}${unread(e)}`,
  moveUnfinished: (name, why) => `${q(name)} konnte nicht vollständig in den Space verschoben werden: ${why}`,
  movedPart: (moved, all, name, why) => `${amount(moved)} von ${amount(all)} Plänen in den Space verschoben. ${q(name)}: ${why}`,
  list: {
    title: "Pläne",
    trash: "Papierkorb",
    loading: "Wird geladen…",
    name: "Name des Plans",
    toTrash: "In den Papierkorb verschieben",
    restore: "Wiederherstellen",
    deleteForever: "Endgültig löschen",
    toSpace: "In den Space verschieben",
    movedToSpace: (n) => (n === 1 ? "In den Space verschoben" : `${amount(n)} Pläne in den Space verschoben`),
  },
  file: { import: "Plan importieren…", importing: "Wird importiert…", export: "Plan exportieren…" },
  create: {
    button: "Neuer Plan…",
    creating: "Wird erstellt…",
    title: "Neuer Plan",
    empty: "Leerer Plan",
    fromTemplate: (name) => `Aus Vorlage: ${name}`,
    fromPlan: (name) => `Aus diesem Plan: ${name}`,
  },
  copy: {
    menu: "Plan duplizieren…",
    emptyPlan: "Dieser Plan ist leer",
    title: "Plan duplizieren",
    name: "Name",
    start: "Beginnt am",
    takeAlong: "Übernehmen",
    people: "Personen und Zuweisungen",
    notes: "Notizen",
    progress: "Fortschritt (Schritte bleiben, wie sie sind)",
    notCopied: "Verlauf, Basispläne, Papierkorb und Freigaben werden nicht kopiert.",
    confirm: "Duplizieren",
    noDates: "Dieser Plan hat keine Termine, deshalb gibt es keinen Start zu wählen.",
    openChoices: "In diesem Plan gibt es offene Entscheidungen. Die Kopie übernimmt die Version, die Sie jetzt sehen.",
    range: (start, end) => `Der neue Plan läuft vom ${start} bis ${end}; die Dauer der Aufgaben in Arbeitstagen bleibt gleich.`,
    loading: (all) => `Feiertage für ${list("de", all.map(String))} werden geladen…`,
    yearsFailed: (all, why) => `Die Feiertage für ${yearList("de", all)} konnten nicht geladen werden: ${why} Die Termine sind ohne sie berechnet.`,
    made: (name) => `Plan ${q(name)} erstellt.`,
    closed: (name) => `${q(name)} ist nicht mehr geöffnet, deshalb wurde nichts kopiert.`,
  },
  templates: {
    heading: "Vorlagen",
    menu: "Optionen der Vorlage",
    saveMenu: "Als Vorlage speichern…",
    saveTitle: "Als Vorlage speichern",
    saveConfirm: "Speichern",
    name: "Name",
    keeps:
      "Eine Vorlage behält Gruppen, Aufgaben, Dauer, Reihenfolge, Verknüpfungen und Notizen. Personen, Fortschritt und feste Termine lässt sie weg; den Start wählen Sie, wenn Sie die Vorlage verwenden. Sie bleibt auf diesem Gerät und ist nicht in «Sichern…» enthalten.",
    use: "Neuer Plan aus dieser Vorlage",
    useConfirm: "Erstellen",
    noDates: "Diese Vorlage hat keine Termine, deshalb gibt es keinen Start zu wählen.",
    gone: "Die Vorlage wurde gelöscht, deshalb wurde kein Plan erstellt.",
    rename: "Umbenennen…",
    renameTitle: "Vorlage umbenennen",
    renameConfirm: "Umbenennen",
    remove: "Vorlage löschen",
    startNew: "Neue Liste beginnen",
    fileKept: "Die alte Datei bleibt erhalten.",
    useTitle: (name) => `Neuer Plan aus ${q(name)}`,
    useCommand: (name) => `Neuer Plan aus ${q(name)}…`,
    menuOf: (name) => `Optionen der Vorlage ${q(name)}`,
    made: (plan) => `Plan ${q(plan)} aus der Vorlage erstellt.`,
    saved: (name) => `Vorlage ${q(name)} gespeichert.`,
    deleted: (name) => `Vorlage ${q(name)} gelöscht. Es wurde kein Plan geändert.`,
    planClosed: (name) => `${q(name)} ist nicht mehr geöffnet, deshalb wurde keine Vorlage gespeichert.`,
  },
  several: {
    loading: (n, plan, first) => several(n, `beim Laden von ${plan}`, first),
    purging: (n, plan, first) => several(n, `beim endgültigen Löschen von ${plan}`, first),
    retrying: (n, first) => several(n, "beim erneuten Speichern der Planlisten", first),
    saving: (n, first) => several(n, "beim Speichern der Dokumente", first),
    closing: (n, first) => several(n, "beim Schliessen der Dokumente", first),
  },
  template: {
    newer: "Diese Vorlagen wurden mit einem neueren WebBoard gespeichert. Aktualisieren Sie WebBoard, um sie zu verwenden.",
    unread: (why) => `Die Vorlagen konnten nicht gelesen werden: ${why}`,
    foreign: (why) => `templates.json enthält keine Vorlagen von WebBoard: ${ended(why)}`,
    unreadable: (name, why) => `${q(name)} kann nicht gelesen werden: ${why}`,
    gone: "Diese Vorlage wurde schon gelöscht.",
    listed: (name) => `${q(name)} ist schon in der Liste der Vorlagen.`,
  },
};

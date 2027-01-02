import type { LinkType } from "../../domain/model";
import type { SkipReason } from "../../domain/schedule";
import type { LinkedKind, LinkSide, PanelText } from "../en/panel";
import { amount, count, items, itemsDative, movedLater, quoted as q, workingDays } from "./words";

type End = "start" | "finish";

const HELD_END: Readonly<Record<LinkType, End>> = { FS: "start", SS: "start", FF: "finish", SF: "finish" };

const COUNTED_END: Readonly<Record<LinkType, End>> = { FS: "finish", SS: "start", FF: "finish", SF: "start" };

const DOES: Readonly<Record<End, string>> = { start: "beginnt", finish: "endet" };

const CAN: Readonly<Record<End, string>> = { start: "beginnen", finish: "enden" };

const END: Readonly<Record<End, string>> = { start: "Start", finish: "Ende" };

const HEADS: Readonly<Record<LinkSide, { later: string; earlier: string }>> = {
  waits: { later: "Dieser Eintrag", earlier: "des anderen" },
  blocks: { later: "Der andere Eintrag", earlier: "dieses Eintrags" },
};

const startsWherePut = (kind: LinkedKind): string => `Nichts. Den Start ${kind === "task" ? "dieser Aufgabe" : "dieses Meilensteins"} legen Sie selbst fest.`;

const sentence = (side: LinkSide, type: LinkType, lag: number): string => {
  const { later, earlier } = HEADS[side];
  const held = HELD_END[type];
  const counted = `dem ${END[COUNTED_END[type]]} ${earlier}`;
  if (lag === 0) return `${later} ${DOES[held]} nach ${counted}.`;
  return lag > 0 ? `${later} ${DOES[held]} ${workingDays(lag)} nach ${counted}.` : `${later} kann ${workingDays(-lag)} vor ${counted} ${CAN[held]}.`;
};

const datesTail = (type: LinkType, lag: number): string => {
  const held = HELD_END[type];
  if (lag > 0) return ` und dieser Eintrag ${workingDays(lag)} danach ${DOES[held]}`;
  if (lag < 0) return ` und dieser Eintrag ${workingDays(-lag)} davor ${CAN[held]} kann`;
  return held === "finish" ? " und dieser Eintrag nicht früher endet" : "";
};

const sameDate = (others: readonly string[]): string => {
  if (others.length === 0) return "";
  if (others.length === 1) return ` ${q(others[0])} bestimmt denselben Termin.`;
  return ` ${q(others[0])} und ${count(others.length - 1, "weiterer Eintrag", "weitere Einträge")} bestimmen denselben Termin.`;
};

const nothingCounts: Readonly<Record<SkipReason, (name: string) => string>> = {
  loop: (name) => `Die Verknüpfung von ${q(name)} ist Teil eines Kreises.`,
  undated: (name) => `${q(name)} hat noch keine Termine.`,
};

const impact = (itemsChanged: number, later: number): string => {
  if (itemsChanged === 0) return "Es ändern sich keine Termine.";
  const changes = `Ändert ${items(itemsChanged)}`;
  return later === 0 ? changes : `${changes}; ${movedLater(later)}`;
};

const openAsModal = "Als Fenster öffnen";

const backToInspector = "Zurück zum Inspektor";

const dayUnit = (n: number): string => (Math.abs(n) === 1 ? "Arbeitstag" : "Arbeitstage");

const statuses = { todo: "Nicht begonnen", doing: "In Arbeit", done: "Erledigt" };

export const panel: PanelText = {
  item: {
    name: "Name",
    status: "Status",
    statuses,
    reached: "erreicht",
    open: "offen",
    fromPredecessors: "· aus den Vorgängern",
    span: "Zeitraum",
    items: "Einträge",
    groupDates: "Die Termine einer Gruppe ergeben sich aus den Einträgen darin.",
    horizon: "Horizont",
    step: "Schritt",
    date: "Datum",
    start: "Start",
    end: "Ende",
    duration: "Dauer",
    days: workingDays,
    dayUnit,
    shorter: "Um einen Arbeitstag kürzen",
    longer: "Um einen Arbeitstag verlängern",
    progress: "Fortschritt",
    group: "Gruppe",
    topLevel: "Oberste Ebene",
    moveUp: "Nach oben",
    moveDown: "Nach unten",
    duplicate: "Duplizieren",
    unschedule: "Termine entfernen",
    notes: "Notizen",
    notesPlaceholder: "Was zu diesem Eintrag wichtig ist",
    delete: "Löschen",
  },
  detail: {
    openAsModal,
    openAsModalTitle: (command) => `${openAsModal} (Leertaste, ${command ? "⌘↓" : "Strg ↓"})`,
    back: backToInspector,
    backTitle: `${backToInspector} (Leertaste)`,
    expand: "Auf volle Höhe vergrössern",
    collapse: "Auf mittlere Höhe verkleinern",
    kind: { task: "AUFGABE", milestone: "MEILENSTEIN", group: "GRUPPE" },
    position: (at, of) => `Eintrag ${amount(at)} von ${amount(of)}`,
    noPosition: (of) => `Keine Position unter ${itemsDative(of)}`,
    previous: "Vorheriger Eintrag",
    previousTitle: "Vorheriger (↑ oder K)",
    next: "Nächster Eintrag",
    nextTitle: "Nächster (↓ oder J)",
  },
  links: {
    heading: { waits: "Wartet auf", blocks: "Blockiert" },
    add: { waits: "+ Wartet auf…", blocks: "+ Blockiert…" },
    pickerTitle: { waits: "Wartet auf…", blocks: "Blockiert…" },
    pickerField: "Name der Aufgabe",
    pickerPlaceholder: "Namen der Aufgabe eingeben",
    pickerNone: "Es gibt keine Aufgabe mit diesem Namen.",
    pickerMore: (n) => `${count(n, "weitere", "weitere")}, tippen Sie weiter`,
    alreadyLinked: "Schon verknüpft.",
    empty: (side, kind) => (side === "waits" ? startsWherePut(kind) : `Nichts wartet auf ${kind === "task" ? "diese Aufgabe" : "diesen Meilenstein"}.`),
    kindGroup: "Art der Verknüpfung",
    kind: { FS: "Nacheinander", SS: "Gemeinsam beginnen", FF: "Gemeinsam enden", SF: "Enden, wenn der andere beginnt" },
    sentence,
    thenWait: "Danach warten",
    waitUnit: dayUnit,
    waitField: "Arbeitstage Wartezeit",
    waitLess: "Einen Arbeitstag weniger",
    waitMore: "Einen Arbeitstag mehr",
    edit: (name) => `Verknüpfung mit ${q(name)} ändern`,
    remove: (name) => `Verknüpfung mit ${q(name)} entfernen`,
    holds: "bestimmt den Termin",
    leavesRoom: "lässt Spielraum",
    waitingDays: "Wartetage",
    room: (days) => (days === 0 ? "lässt keinen Spielraum" : `lässt ${workingDays(days)} Spielraum`),
    needs: (day) => `verlangt den ${day} oder später`,
    notCounted: { loop: "Teil eines Kreises, zählt nicht", undated: "hat noch keine Termine, zählt nicht" },
    why: {
      heading: "Warum der Eintrag dann beginnt",
      picture: "Balken für diesen Eintrag und für jeden, auf den er wartet, mit einer Linie pro Verknüpfung.",
      free: startsWherePut,
      nothingCounts: (why, name) => `Keine Verknüpfung bestimmt den Termin: ${nothingCounts[why](name)}`,
      held: (h) => `Beginnt am ${h.start}, weil ${q(h.from)} am ${h.counted} ${DOES[COUNTED_END[h.type]]}${datesTail(h.type, h.lag)}.${sameDate(h.others)}`,
      early: (start, required) => `Beginnt am ${start}, aber die Verknüpfungen verlangen den ${required} oder später.`,
      later: (start, required, room) => `Beginnt am ${start}, weil der Start so festgelegt ist. Die Verknüpfungen erlauben den ${required}, also ${workingDays(room)} früher.`,
    },
  },
  history: {
    title: "Verlauf",
    revert: "Aktion zurücknehmen",
    bringBack: "Wieder übernehmen",
    revertShort: "Zurücknehmen",
    bringBackShort: "Wieder übernehmen",
    older: "Ältere Änderungen anzeigen",
    impact,
    cancel: "Abbrechen",
    apply: "Anwenden",
  },
  trash: { title: "Papierkorb", restore: "Wiederherstellen" },
  baselines: {
    title: "Basispläne",
    name: "Name des Basisplans",
    hide: "Ausblenden",
    show: "Einblenden",
    remove: "Entfernen",
    save: "Basisplan speichern",
  },
  baselinesNone: {
    title: "Noch kein Basisplan",
    what: "Ein Basisplan hält die heutigen Daten fest. Später zeigt die Timeline, wie weit sich jede Aufgabe seither verschoben hat.",
  },
  plan: {
    title: "Plan",
    back: "‹ Plan",
    progress: (percent) => `Fortschritt ${percent} %`,
    stat: {
      items: "Einträge",
      done: statuses.done,
      unscheduled: "Ohne Termine",
      late: "Verspätet",
      held: "Zurückgehalten",
      conflicts: "Konflikte",
      todo: statuses.todo,
      doing: statuses.doing,
    },
    workingTime: "Arbeitszeit",
  },
};

import type { SkipReason } from "../../actions/bulk";
import type { LeftOut, Picked, PickText, SkippedBy } from "../en/pick";
import { amount, items, quoted as q, tasks, workingDays } from "./words";

interface ReasonText {
  alone: string;
  one: string;
  many: string;
}

const NO_FIELD: Readonly<Record<SkippedBy, string>> = { step: "Gruppen haben keinen Schritt", assignees: "Gruppen haben keine zuständigen Personen" };

const REASONS: Readonly<Record<Exclude<SkipReason, "group">, ReasonText>> = {
  noDates: { alone: "Der Eintrag hat keine Termine", one: "hat keine Termine", many: "haben keine Termine" },
  milestoneStatus: {
    alone: "Der Meilenstein ist erledigt, sobald seine Vorgänger erledigt sind",
    one: "ist erledigt, sobald seine Vorgänger erledigt sind",
    many: "sind erledigt, sobald ihre Vorgänger erledigt sind",
  },
  assigneesFull: { alone: "Dem Eintrag sind schon 8 Personen zugewiesen", one: "hat schon 8 zuständige Personen", many: "haben schon 8 zuständige Personen" },
  selfParent: { alone: "Eine Gruppe kann nicht in sich selbst liegen", one: "ist die Gruppe selbst oder enthält sie", many: "sind die Gruppe selbst oder enthalten sie" },
};

const reasonOf = (reason: SkipReason, by: SkippedBy): ReasonText => (reason === "group" ? { alone: NO_FIELD[by], one: "ist eine Gruppe", many: "sind Gruppen" } : REASONS[reason]);

function why(skipped: readonly LeftOut[], by: SkippedBy): string {
  if (skipped.length === 1) return reasonOf(skipped[0].reason, by).alone;
  return [...new Set(skipped.map((s) => s.reason))]
    .map((reason) => {
      const n = skipped.filter((s) => s.reason === reason).length;
      const text = reasonOf(reason, by);
      return `${amount(n)} ${n === 1 ? text.one : text.many}`;
    })
    .join("; ");
}

const direction = (days: number): string => `nach ${days > 0 ? "hinten" : "vorne"}`;

function shift(days: number, week: number): string {
  const n = Math.abs(days);
  if (n === 1) return `um 1 Tag ${direction(days)}`;
  if (n === week) return `um 1 Woche ${direction(days)}`;
  return `um ${n === 2 * week ? "2 Wochen" : workingDays(n)} ${direction(days)}`;
}

const what = ({ n, groups }: Picked): string => (groups ? items(n) : tasks(n));

export const pick: PickText = {
  trashedElsewhere: (n) =>
    n === 1
      ? "1 ausgewählte Aufgabe wurde auf einem anderen Gerät in den Papierkorb verschoben. Dort können Sie sie wiederherstellen."
      : `${amount(n)} ausgewählte Aufgaben wurden auf einem anderen Gerät in den Papierkorb verschoben. Dort können Sie sie wiederherstellen.`,
  box: (name) => `${q(name)} auswählen`,
  select: "Auswählen",
  doneSelecting: "Auswahl beenden",
  bar: "Ausgewählte Aufgaben",
  count: (n) => `${amount(n)} gewählt`,
  step: "Schritt",
  assign: "Zuweisen",
  dates: "Termine",
  group: "Gruppe",
  remove: "Löschen",
  clear: "Auswahl aufheben",
  stepMenu: "In einen Schritt verschieben",
  assignMenu: "Person zuweisen",
  datesMenu: "Um Arbeitstage verschieben",
  groupMenu: "In eine Gruppe verschieben",
  nobody: "Niemand",
  weekEarlier: "1 Woche nach vorne",
  dayEarlier: "1 Tag nach vorne",
  dayLater: "1 Tag nach hinten",
  weekLater: "1 Woche nach hinten",
  twoWeeksLater: "2 Wochen nach hinten",
  what,
  stepDone: (picked, step) => `${what(picked)} in den Schritt ${q(step)} verschoben`,
  assigned: (picked, person) => `${what(picked)} ${q(person)} zugewiesen`,
  noLongerAssigned: (picked, person) => `${what(picked)} nicht mehr ${q(person)} zugewiesen`,
  unassigned: (picked) => `${what(picked)} niemandem mehr zugewiesen`,
  moved: (picked, days, week) => `${what(picked)} ${shift(days, week)} verschoben`,
  grouped: (picked, group) => `${what(picked)} in die Gruppe ${q(group)} verschoben`,
  ungrouped: (picked) => `${what(picked)} nicht mehr in einer Gruppe`,
  trashed: (picked) => `${what(picked)} in den Papierkorb verschoben`,
  leftOut: (skipped, by) => {
    if (skipped.length === 0) return "";
    return skipped.length === 1 ? `. ${q(skipped[0].name)} wurde ausgelassen: ${why(skipped, by)}` : `. ${items(skipped.length)} wurden ausgelassen: ${why(skipped, by)}`;
  },
  gone: (n) => `${items(n)} ${n === 1 ? "wurde ausgelassen, weil er nicht mehr im Plan ist" : "wurden ausgelassen, weil sie nicht mehr im Plan sind"}`,
  nothingChanged: (skipped, by) => `Nichts wurde geändert: ${why(skipped, by)}.`,
  selectAll: "Alle angezeigten auswählen",
  selectSeveral: "Mehrere auswählen",
  clearCommand: "Auswahl aufheben",
  extendNext: "Nächste Aufgabe zur Auswahl hinzufügen",
  extendPrev: "Vorherige Aufgabe zur Auswahl hinzufügen",
  moveCommand: (picked, days) => `${what(picked)} um ${workingDays(Math.abs(days))} ${direction(days)} verschieben`,
  trashCommand: (picked) => `${what(picked)} in den Papierkorb verschieben`,
  stepCommand: (picked, step) => `${what(picked)} in den Schritt ${q(step)} verschieben`,
  assignCommand: (picked, person) => `${what(picked)} ${q(person)} zuweisen`,
  unassignCommand: (picked, person) => `${what(picked)} nicht mehr ${q(person)} zuweisen`,
};

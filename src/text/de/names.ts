import type { NamesText } from "../en/names";

export const names: NamesText = {
  virtualStep: { now: "Jetzt", next: "Als Nächstes", later: "Später", done: "Erledigt" },
  newPlan: "Neuer Plan",
  newItem: { task: "Neue Aufgabe", milestone: "Neuer Meilenstein", group: "Neue Gruppe" },
  newView: "Neue Ansicht",
  allTasks: "Alle Aufgaben",
  copyOf: (plan) => `${plan} Kopie`,
  templateOf: (plan) => `${plan} Vorlage`,
  importedTable: "Importierte Tabelle",
  newStep: "Neuer Schritt",
  newStepNumber: (n) => `Neuer Schritt ${n}`,
  importedBaseline: "Importierter Plan",
  importedGroup: "Importiert",
  baseline: (date) => `Basisplan ${date}`,
};

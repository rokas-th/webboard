import type { Widen } from "../widen";

const newStep = "New step";

export const names = {
  virtualStep: { now: "Now", next: "Next", later: "Later", done: "Done" },
  newPlan: "New plan",
  newItem: { task: "New task", milestone: "New milestone", group: "New group" },
  newView: "New view",
  allTasks: "All tasks",
  copyOf: (plan: string): string => `${plan} copy`,
  templateOf: (plan: string): string => `${plan} template`,
  importedTable: "Imported table",
  newStep,
  newStepNumber: (n: number): string => `${newStep} ${n}`,
  importedBaseline: "Imported plan",
  importedGroup: "Imported",
  baseline: (date: string): string => `Baseline ${date}`,
} as const;

export type NamesText = Widen<typeof names>;

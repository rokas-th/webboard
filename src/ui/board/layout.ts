import { toDay } from "../../domain/dates";
import type { Item, ItemId, StepId } from "../../domain/model";
import type { BoardProjection, Step, StepColumn, StepMode, StepProblem } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import { fitting, narrowMatcher, type Narrow } from "../filter/filter";
import type { BoardPrefs } from "./prefs";
import { completesTwiceText, hiddenDoneText, NO_OPEN_STEP, openInCompletingText, sameNameText } from "./text";
import { stepLabel } from "../../text/step";

export interface ColumnCards {
  items: readonly Item[];
  fits: readonly Item[];
  shown: readonly Item[];
  found: number;
}

export type BoardColumn = ColumnCards & ({ kind: "noStep" } | { kind: "step"; step: Step; completing: boolean } | { kind: "doneStrip" | "foldStrip" | "hiddenStrip"; step: Step });

export type BoardSurface = "desk" | "phone";

export interface BoardLayout {
  mode: StepMode;
  columns: readonly BoardColumn[];
  hiddenDone: number;
  offBoard: readonly ItemId[];
  problems: readonly string[];
  empty: string | null;
}

export type Nearness = { kind: "late" } | { kind: "soon"; days: number };

export const NO_STEP_KEY = "no-step";

const SOON_DAYS = 7;

export const statusOf = (view: PlanView, id: ItemId) => {
  const s = view.derived.status.get(id);
  if (s === undefined) throw new Error(`Board: item ${id} has no status`);
  return s;
};

const nameOf = (steps: readonly Step[], id: StepId): string => {
  const found = steps.find((s) => s.id === id);
  if (found === undefined) throw new Error(`Board: a problem names step ${id}, which is not live`);
  return stepLabel(found);
};

const problemText = (steps: readonly Step[], p: StepProblem): string => {
  if (p.kind === "completesTwice") return completesTwiceText(p.steps.map((id) => nameOf(steps, id)));
  const [first] = p.steps;
  if (first === undefined) throw new Error(`Board: a ${p.kind} problem names no step`);
  if (p.kind === "openInCompleting") return openInCompletingText(nameOf(steps, first), p.items.length);
  return sameNameText(nameOf(steps, first));
};

const allOf = (items: readonly Item[]): ColumnCards => ({ items, fits: items, shown: items, found: items.length });

export function boardLayout(view: PlanView, projection: BoardProjection, prefs: BoardPrefs): BoardLayout {
  const hidden = new Set(prefs.hidden);
  const folded = new Set(prefs.folded);
  const completingId = projection.completing === null ? null : projection.completing.id;
  const isOpen = (i: Item): boolean => statusOf(view, i.id) !== "done";
  const columnOf = (c: StepColumn): BoardColumn => {
    const step = c.step;
    if (step === null) return { kind: "noStep", ...allOf(c.items) };
    if (hidden.has(step.id)) return { kind: "hiddenStrip", step, ...allOf(c.items) };
    if (step.id !== completingId) return folded.has(step.id) ? { kind: "foldStrip", step, ...allOf(c.items) } : { kind: "step", step, completing: false, ...allOf(c.items) };
    const open = c.items.filter(isOpen);
    if (open.length === 0 && !prefs.doneOpen) return { kind: "doneStrip", step, ...allOf(c.items) };
    return { kind: "step", step, completing: true, ...allOf([...open, ...c.items.filter((i) => !isOpen(i))]) };
  };
  const columns = projection.columns.map(columnOf);
  const finished = columns.reduce((n, c) => n + (c.kind === "doneStrip" || (c.kind === "hiddenStrip" && c.step.id === completingId) ? c.items.length : 0), 0);
  const noOpenColumn = columns.every((c) => c.kind === "doneStrip" || c.kind === "hiddenStrip") && projection.steps.every((s) => s.completes);
  const doneCount = finished + projection.hiddenDone;
  return {
    mode: projection.mode,
    columns,
    hiddenDone: projection.hiddenDone,
    offBoard: [...view.derived.status.keys()].filter((id) => !projection.columnOf.has(id)),
    problems: projection.problems.map((p) => problemText(projection.steps, p)),
    empty: noOpenColumn ? (doneCount === 0 ? NO_OPEN_STEP : `${NO_OPEN_STEP} ${hiddenDoneText(doneCount)}`) : null,
  };
}

export function filterLayout(layout: BoardLayout, narrow: Narrow): BoardLayout {
  const match = narrowMatcher(narrow);
  if (match === null) return layout;
  const { filter } = narrow;
  const fits = (id: ItemId): boolean => filter === null || filter(id);
  return {
    ...layout,
    hiddenDone: filter === null ? layout.hiddenDone : layout.offBoard.filter(fits).length,
    columns: layout.columns.map((c) => ({
      ...c,
      fits: c.items.filter((i) => fits(i.id)),
      shown: c.items.filter((i) => match(i.id)),
      found: c.items.filter((i) => fitting(narrow, i.id)).length,
    })),
  };
}

export function cardOrder(layout: BoardLayout, surface: BoardSurface): readonly ItemId[] {
  return layout.columns.flatMap((c): readonly ItemId[] => {
    const ids = c.shown.map((i) => i.id);
    switch (c.kind) {
      case "noStep":
      case "step":
        return ids;
      case "hiddenStrip":
        return [];
      case "doneStrip":
        return surface === "desk" ? ids : [];
      case "foldStrip":
        if (surface === "phone") throw new Error(`Board: step ${c.step.id} is folded on the phone, which ignores folded`);
        return ids;
    }
  });
}

export const phonePrefs = (prefs: BoardPrefs): BoardPrefs => ({ ...prefs, folded: [] });

export function unfoldFor(layout: BoardLayout, prefs: BoardPrefs, item: ItemId): BoardPrefs | null {
  const holder = layout.columns.find((c) => (c.kind === "doneStrip" || c.kind === "foldStrip") && c.items.some((i) => i.id === item));
  if (holder === undefined) return null;
  if (holder.kind === "doneStrip") return { ...prefs, doneOpen: true };
  if (holder.kind === "foldStrip") return { ...prefs, folded: prefs.folded.filter((id) => id !== holder.step.id) };
  throw new Error(`Board: item ${item} sits in a ${holder.kind} column, which does not fold`);
}

export function nearnessOf(view: PlanView, mode: StepMode, item: Item): Nearness | null {
  if (mode !== "steps") return null;
  const status = statusOf(view, item.id);
  if (status === "done") return null;
  if (view.derived.late.has(item.id)) return { kind: "late" };
  if (status === "doing") return null;
  const start = view.derived.start.get(item.id);
  if (start === undefined) return null;
  const days = start - toDay(view.today);
  return days >= 1 && days <= SOON_DAYS ? { kind: "soon", days } : null;
}

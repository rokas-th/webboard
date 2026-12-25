import { toDay } from "../../domain/dates";
import type { Item, ItemId, StepId } from "../../domain/model";
import type { BoardProjection, Step, StepColumn, StepMode, StepProblem } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import type { Matcher } from "../search/match";
import type { BoardPrefs } from "./prefs";
import { completesTwiceText, hiddenDoneText, NO_OPEN_STEP, openInCompletingText, sameNameText } from "./text";

export type BoardColumn =
  | { kind: "noStep"; items: readonly Item[]; shown: readonly Item[] }
  | { kind: "step"; step: Step; items: readonly Item[]; shown: readonly Item[]; completing: boolean }
  | { kind: "doneStrip"; step: Step; count: number; items: readonly Item[] }
  | { kind: "foldStrip"; step: Step; count: number; items: readonly Item[] }
  | { kind: "hiddenStrip"; step: Step; count: number; items: readonly Item[] };

export type BoardSurface = "desk" | "phone";

export interface BoardLayout {
  mode: StepMode;
  columns: readonly BoardColumn[];
  hiddenDone: number;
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
  return found.name;
};

const problemText = (steps: readonly Step[], p: StepProblem): string => {
  if (p.kind === "completesTwice") return completesTwiceText(p.steps.map((id) => nameOf(steps, id)));
  const [first] = p.steps;
  if (first === undefined) throw new Error(`Board: a ${p.kind} problem names no step`);
  if (p.kind === "openInCompleting") return openInCompletingText(nameOf(steps, first), p.items.length);
  return sameNameText(nameOf(steps, first));
};

export function boardLayout(view: PlanView, projection: BoardProjection, prefs: BoardPrefs): BoardLayout {
  const hidden = new Set(prefs.hidden);
  const folded = new Set(prefs.folded);
  const completingId = projection.completing === null ? null : projection.completing.id;
  const isOpen = (i: Item): boolean => statusOf(view, i.id) !== "done";
  const columnOf = (c: StepColumn): BoardColumn => {
    const step = c.step;
    if (step === null) return { kind: "noStep", items: c.items, shown: c.items };
    if (hidden.has(step.id)) return { kind: "hiddenStrip", step, count: c.items.length, items: c.items };
    if (step.id !== completingId) return folded.has(step.id) ? { kind: "foldStrip", step, count: c.items.length, items: c.items } : { kind: "step", step, items: c.items, shown: c.items, completing: false };
    const open = c.items.filter(isOpen);
    if (open.length === 0 && !prefs.doneOpen) return { kind: "doneStrip", step, count: c.items.length, items: c.items };
    const items = [...open, ...c.items.filter((i) => !isOpen(i))];
    return { kind: "step", step, items, shown: items, completing: true };
  };
  const columns = projection.columns.map(columnOf);
  const finished = columns.reduce((n, c) => n + (c.kind === "doneStrip" || (c.kind === "hiddenStrip" && c.step.id === completingId) ? c.count : 0), 0);
  const noOpenColumn = columns.every((c) => c.kind === "doneStrip" || c.kind === "hiddenStrip") && projection.steps.every((s) => s.completes);
  const doneCount = finished + projection.hiddenDone;
  return {
    mode: projection.mode,
    columns,
    hiddenDone: projection.hiddenDone,
    problems: projection.problems.map((p) => problemText(projection.steps, p)),
    empty: noOpenColumn ? (doneCount === 0 ? NO_OPEN_STEP : `${NO_OPEN_STEP} ${hiddenDoneText(doneCount)}`) : null,
  };
}

export function filterLayout(layout: BoardLayout, match: Matcher | null): BoardLayout {
  if (match === null) return layout;
  const keep = (c: BoardColumn): BoardColumn => {
    const fits = c.items.filter((i) => match(i.id));
    return c.kind === "noStep" || c.kind === "step" ? { ...c, shown: fits } : { ...c, count: fits.length };
  };
  return { ...layout, columns: layout.columns.map(keep) };
}

export function cardOrder(layout: BoardLayout, match: Matcher | null, surface: BoardSurface): readonly ItemId[] {
  const kept = (items: readonly Item[]): ItemId[] => items.filter((i) => match === null || match(i.id)).map((i) => i.id);
  return layout.columns.flatMap((c): readonly ItemId[] => {
    switch (c.kind) {
      case "noStep":
      case "step":
        return c.shown.map((i) => i.id);
      case "hiddenStrip":
        return [];
      case "doneStrip":
        return surface === "desk" ? kept(c.items) : [];
      case "foldStrip":
        if (surface === "phone") throw new Error(`Board: step ${c.step.id} is folded on the phone, which ignores folded`);
        return kept(c.items);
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

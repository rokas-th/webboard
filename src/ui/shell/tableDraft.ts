import { useSyncExternalStore } from "react";
import type { PlanId } from "../../domain/model";
import type { Picks } from "../../import/table/columns";
import type { Encoding } from "../../import/table/text";
import type { DateOrder } from "../../import/table/values";
import type { PlanSession } from "../../store/session";

export type Into = "new" | "this";

export interface TableDraft {
  text: string;
  file: { name: string; encoding: Encoding } | null;
  fileError: string | null;
  picking: boolean;
  columns: { head: string; picks: Picks; order: DateOrder | null } | null;
  into: Into | null;
  name: string | null;
  more: boolean | null;
  busy: boolean;
  changed: boolean;
  error: string | null;
}

export interface TableAsk {
  key: symbol;
  plan: { id: PlanId; name: string } | null;
  draft: TableDraft;
}

export interface TablePlan {
  id: PlanId;
  before: PlanId | null;
  text: string;
}

const rowsIn = (text: string): string[] => text.split("\n").filter((line) => line.trim() !== "");

const sharedAtStart = (a: readonly string[], b: readonly string[]): number => {
  const at = a.findIndex((line, i) => line !== b[i]);
  return at === -1 ? a.length : at;
};

export function isOtherTable(before: string, after: string): boolean {
  const was = rowsIn(before);
  const now = rowsIn(after);
  const head = sharedAtStart(was, now);
  const tail = sharedAtStart(was.slice(head).reverse(), now.slice(head).reverse());
  const kept = new Set(now.slice(1));
  return Math.max(was.length, now.length) - head - tail > 1 && !was.slice(1).some((line) => kept.has(line));
}

const EMPTY: TableDraft = {
  text: "",
  file: null,
  fileError: null,
  picking: false,
  columns: null,
  into: null,
  name: null,
  more: null,
  busy: false,
  changed: false,
  error: null,
};

interface State {
  shown: TableAsk | null;
  made: TablePlan | null;
}

const listeners = new Set<() => void>();
let state: State = { shown: null, made: null };

const publish = (next: Partial<State>): void => {
  state = { ...state, ...next };
  [...listeners].forEach((cb) => cb());
};

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

export const shownTable = (): TableAsk | null => state.shown;

export function openTable(session: PlanSession | null): void {
  if (state.shown !== null) return;
  const plan = session === null ? null : session.view().plan;
  publish({ shown: { key: Symbol("table import"), plan: plan === null ? null : { id: plan.id, name: plan.name }, draft: EMPTY } });
}

export function closeTable(): void {
  if (state.shown === null) throw new Error("No table import is open");
  publish({ shown: null });
}

export const isTableShown = (key: symbol): boolean => state.shown !== null && state.shown.key === key;

export function patchTable(key: symbol, patch: Partial<TableDraft>): void {
  const { shown } = state;
  if (shown === null || shown.key !== key) return;
  publish({ shown: { ...shown, draft: { ...shown.draft, ...patch } } });
}

export function finishTable(key: symbol, made: TablePlan): void {
  publish({ made, ...(isTableShown(key) ? { shown: null } : {}) });
}

export function takeTablePlan(): TablePlan | null {
  const { made } = state;
  if (made !== null) publish({ made: null });
  return made;
}

export const useTableAsk = (): TableAsk | null => useSyncExternalStore(subscribe, shownTable);

const tablePlan = (): TablePlan | null => state.made;

export const useTablePlan = (): TablePlan | null => useSyncExternalStore(subscribe, tablePlan);

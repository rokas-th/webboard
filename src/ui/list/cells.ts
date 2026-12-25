import type { Intent } from "../../actions/intents";
import { refusal } from "../../actions/copy";
import { isCalendarDate, toIso, type DateStyle } from "../../domain/dates";
import type { Item, ItemId, Schedule } from "../../domain/model";
import { DATE_UNREADABLE, DUR_NOT_WHOLE } from "../copy";
import { endChange } from "../panel/endChange";
import { WHOLE } from "../panel/whole";
import type { RowContext } from "./columns";
import type { ColumnId } from "./prefs";

const EDIT_COLS = ["name", "start", "end", "days", "progress"] as const;

export type EditCol = (typeof EDIT_COLS)[number];

export interface CellAt {
  item: ItemId;
  col: EditCol;
}

export type CellMove = "down" | "up" | "next" | "prev";

export type CellRead = { k: "same" } | { k: "write"; intent: Intent } | { k: "refused"; message: string };

export const isEditCol = (col: ColumnId): col is EditCol => EDIT_COLS.some((c) => c === col);

const hasCell = (item: Item, sc: Schedule, col: EditCol): boolean => {
  switch (col) {
    case "name":
    case "start":
      return true;
    case "end":
      return item.kind !== "milestone" && sc.start !== null;
    case "days":
    case "progress":
      return item.kind !== "milestone";
  }
};

export function canEdit(ctx: RowContext, id: ItemId, col: ColumnId): col is EditCol {
  const item = ctx.view.plan.items.get(id);
  if (item === undefined || item.trashed || item.schedule === null || ctx.ghosts.has(id)) return false;
  return isEditCol(col) && hasCell(item, item.schedule, col);
}

const scheduledOf = (ctx: RowContext, id: ItemId): { item: Item; sc: Schedule } => {
  const item = ctx.view.plan.items.get(id);
  if (item === undefined || item.schedule === null) throw new Error(`List: no task ${id} to edit`);
  return { item, sc: item.schedule };
};

const endOf = (ctx: RowContext, id: ItemId): string => {
  const end = ctx.view.derived.end.get(id);
  if (end === undefined) throw new Error(`List: scheduled item ${id} has no end`);
  return toIso(end);
};

export function cellText(ctx: RowContext, at: CellAt): string {
  const { item, sc } = scheduledOf(ctx, at.item);
  switch (at.col) {
    case "name":
      return item.name;
    case "start":
      return sc.start ?? "";
    case "end":
      return endOf(ctx, at.item);
    case "days":
      return String(sc.dur);
    case "progress":
      return String(sc.progress);
  }
}

const SAME: CellRead = { k: "same" };

const write = (intent: Intent): CellRead => ({ k: "write", intent });

const refused = (message: string): CellRead => ({ k: "refused", message });

const wholeOf = (text: string): number | null => (WHOLE.test(text) ? Number(text) : null);

export function readCell(ctx: RowContext, at: CellAt, base: string, text: string, style: DateStyle): CellRead {
  const next = text.trim();
  if (next === base || next === cellText(ctx, at)) return SAME;
  const { item, col } = at;
  const { sc } = scheduledOf(ctx, item);
  switch (col) {
    case "name":
      return write({ t: "rename", item, name: next });
    case "start":
      if (next !== "" && !isCalendarDate(next)) return refused(DATE_UNREADABLE);
      return write({ t: "schedule", item, set: { start: next === "" ? null : next } });
    case "end":
      return isCalendarDate(next) ? endChange(ctx.view, ctx.cal, item, next, style) : refused(DATE_UNREADABLE);
    case "days": {
      const dur = wholeOf(next);
      if (dur === null) return refused(DUR_NOT_WHOLE);
      if (dur === sc.dur) return SAME;
      return write(sc.start === null ? { t: "schedule", item, set: { dur } } : { t: "resize", item, dur });
    }
    case "progress": {
      const progress = wholeOf(next);
      if (progress === null) return refused(refusal.progress);
      return progress === sc.progress ? SAME : write({ t: "schedule", item, set: { progress } });
    }
  }
}

export function nextCell(rows: readonly ItemId[], cols: readonly ColumnId[], at: CellAt, move: CellMove, can: (id: ItemId, col: ColumnId) => col is EditCol): CellAt | null {
  const across = move === "next" || move === "prev";
  const cells = rows.flatMap((item) => (across ? cols : [at.col]).map((col) => ({ item, col })));
  const from = cells.findIndex((c) => c.item === at.item && c.col === at.col);
  if (from < 0) return null;
  const ahead = move === "down" || move === "next" ? cells.slice(from + 1) : cells.slice(0, from).reverse();
  return ahead.flatMap(({ item, col }): CellAt[] => (can(item, col) ? [{ item, col }] : []))[0] ?? null;
}

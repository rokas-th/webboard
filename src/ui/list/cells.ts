import type { Intent } from "../../actions/intents";
import { refusal } from "../../actions/copy";
import { isCalendarDate, toIso, type DateStyle } from "../../domain/dates";
import type { Item, ItemId, PersonId, Schedule } from "../../domain/model";
import { peopleOf, storedAssigneesOf } from "../../domain/people";
import { stepLabel } from "../../text/step";
import { DATE_UNREADABLE, DUR_NOT_WHOLE } from "../copy";
import { endChange } from "../panel/endChange";
import { groupOptions, regroupIntent } from "../panel/regroup";
import { WHOLE } from "../panel/whole";
import type { RowContext } from "./columns";
import type { ColumnId } from "./prefs";
import { NO_STEP } from "./text";

const EDIT_COLS = ["name", "step", "assignees", "start", "end", "days", "progress", "group"] as const;

export type EditCol = (typeof EDIT_COLS)[number];

export type TextCol = Exclude<EditCol, "assignees">;

export type ChoiceCol = "step" | "group";

export type FieldCol = Exclude<TextCol, ChoiceCol>;

export interface CellAt {
  item: ItemId;
  col: EditCol;
}

export interface TextAt {
  item: ItemId;
  col: TextCol;
}

export interface ChoiceOption {
  value: string;
  label: string;
  disabled: boolean;
}

export type Ticks = ReadonlyMap<PersonId, boolean>;

export type CellMove = "down" | "up" | "next" | "prev";

export type CellRead = { k: "same" } | { k: "write"; intent: Intent } | { k: "refused"; message: string } | { k: "gone" };

export const isEditCol = (col: ColumnId): col is EditCol => EDIT_COLS.some((c) => c === col);

const hasCell = (item: Item, sc: Schedule, col: EditCol): boolean => {
  switch (col) {
    case "name":
    case "step":
    case "assignees":
    case "start":
    case "group":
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

const stepIn = (ctx: RowContext, id: ItemId): string => {
  const at = ctx.board.columnOf.get(id);
  return ctx.board.steps.find((s) => s.id === at)?.id ?? "";
};

export function choicesFor(ctx: RowContext, item: ItemId, col: ChoiceCol): readonly ChoiceOption[] {
  if (col === "group") return groupOptions(ctx.view.plan, item).map((o) => ({ value: o.id ?? "", label: o.label, disabled: false }));
  const steps = ctx.board.steps.map((s) => ({ value: s.id, label: stepLabel(s), disabled: false }));
  return stepIn(ctx, item) === "" ? [{ value: "", label: NO_STEP, disabled: true }, ...steps] : steps;
}

export const choiceGone = (ctx: RowContext, at: CellAt, value: string): boolean => (at.col === "step" || at.col === "group") && !choicesFor(ctx, at.item, at.col).some((o) => o.value === value);

export function cellText(ctx: RowContext, at: TextAt): string {
  const { item, sc } = scheduledOf(ctx, at.item);
  switch (at.col) {
    case "name":
      return item.name;
    case "step":
      return stepIn(ctx, at.item);
    case "group":
      return item.place.parent ?? "";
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

const GONE: CellRead = { k: "gone" };

const write = (intent: Intent): CellRead => ({ k: "write", intent });

const refused = (message: string): CellRead => ({ k: "refused", message });

const wholeOf = (text: string): number | null => (WHOLE.test(text) ? Number(text) : null);

export function readCell(ctx: RowContext, at: TextAt, base: string, text: string, style: DateStyle): CellRead {
  const next = text.trim();
  if (next === base || next === cellText(ctx, at)) return SAME;
  const { item, col } = at;
  const { sc } = scheduledOf(ctx, item);
  switch (col) {
    case "name":
      return write({ t: "rename", item, name: next });
    case "step":
      return choiceGone(ctx, at, next) ? GONE : write({ t: "toStep", items: [item], step: next });
    case "group":
      return choiceGone(ctx, at, next) ? GONE : write(regroupIntent(ctx.view.plan, item, next === "" ? null : next));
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

export const peopleWith = (stored: readonly PersonId[], ticks: Ticks): readonly PersonId[] => [
  ...stored.filter((id) => ticks.get(id) !== false),
  ...[...ticks].flatMap(([id, on]) => (on && !stored.includes(id) ? [id] : [])),
];

export function toggled(stored: readonly PersonId[], ticks: Ticks, person: PersonId): Ticks {
  const on = !peopleWith(stored, ticks).includes(person);
  const rest = [...ticks].filter(([id]) => id !== person);
  return new Map(stored.includes(person) === on ? rest : [...rest, [person, on]]);
}

export function personGone(ctx: RowContext, item: ItemId, ticks: Ticks): boolean {
  const { plan } = ctx.view;
  const stored = storedAssigneesOf(plan, item);
  const live = new Set(peopleOf(plan).map((p) => p.id));
  return [...ticks].some(([id, on]) => on && !stored.includes(id) && !live.has(id));
}

export function readPeople(ctx: RowContext, item: ItemId, ticks: Ticks): CellRead {
  if (personGone(ctx, item, ticks)) return GONE;
  const stored = storedAssigneesOf(ctx.view.plan, item);
  if ([...ticks].every(([id, on]) => stored.includes(id) === on)) return SAME;
  return write({ t: "assignees", item, people: peopleWith(stored, ticks) });
}

export function nextCell(rows: readonly ItemId[], cols: readonly ColumnId[], at: CellAt, move: CellMove, can: (id: ItemId, col: ColumnId) => col is EditCol): CellAt | null {
  const across = move === "next" || move === "prev";
  const cells = rows.flatMap((item) => (across ? cols : [at.col]).map((col) => ({ item, col })));
  const from = cells.findIndex((c) => c.item === at.item && c.col === at.col);
  if (from < 0) return null;
  const ahead = move === "down" || move === "next" ? cells.slice(from + 1) : cells.slice(0, from).reverse();
  return ahead.flatMap(({ item, col }): CellAt[] => (can(item, col) ? [{ item, col }] : []))[0] ?? null;
}

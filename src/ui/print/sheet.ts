import { fmtFull, fmtShort, toIso, weekday, type DateStyle, type Day, type WeekStart } from "../../domain/dates";
import { goneSet } from "../../domain/derive";
import type { ItemId, ItemKind } from "../../domain/model";
import { childrenOf } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import type { Matcher } from "../search/match";

export interface PrintRow {
  id: ItemId;
  depth: number;
  kind: ItemKind;
  span: { start: Day; end: Day } | null;
  folded: boolean;
}

export interface Tick {
  at: Day;
  label: string;
}

const WEEKS_UP_TO = 62;
const MONTHS_UP_TO = 550;
const TICK_CHAR_MM = 1.49;
const TICK_GAP_MM = 2;
const NO_FOLDS: ReadonlySet<ItemId> = new Set();

const spanOf = (view: PlanView, id: ItemId): PrintRow["span"] => {
  const start = view.derived.start.get(id);
  const end = view.derived.end.get(id);
  if (start === undefined && end === undefined) return null;
  if (start === undefined || end === undefined) throw new Error(`Print: item ${id} has a ${start === undefined ? "end" : "start"} but no ${start === undefined ? "start" : "end"}`);
  return { start, end };
};

export function printRows(view: PlanView, match: Matcher | null, collapsed: ReadonlySet<ItemId> = NO_FOLDS): PrintRow[] {
  const gone = goneSet(view.plan);
  const walk = (parent: ItemId | null, depth: number): PrintRow[] =>
    childrenOf(view.plan, parent)
      .filter((it) => !gone.has(it.id))
      .flatMap((it) => {
        const row: PrintRow = { id: it.id, depth, kind: it.kind, span: spanOf(view, it.id), folded: false };
        if (it.kind !== "group") return match === null || match(it.id) ? [row] : [];
        const inside = walk(it.id, depth + 1);
        if (match !== null && inside.length === 0) return [];
        return collapsed.has(it.id) && inside.length > 0 ? [{ ...row, folded: true }] : [row, ...inside];
      });
  return walk(null, 0);
}

export const pct = (d: Day, first: Day, days: number): number => ((d - first) / days) * 100;

const parts = (d: Day): { y: number; m: number; day: number } => {
  const iso = toIso(d);
  return { y: Number(iso.slice(0, 4)), m: Number(iso.slice(5, 7)), day: Number(iso.slice(8, 10)) };
};

interface Mark {
  at: Day;
  label: string;
  year: string;
}

const between = (first: Day, last: Day): Day[] => Array.from({ length: last - first + 1 }, (_, i) => first + i);

const yearLabelled = (at: Day, label: string): Mark => ({ at, label, year: T.print.withYear(label, parts(at).y) });

function marksOf(all: readonly Day[], week: WeekStart, style: DateStyle): Mark[] {
  if (all.length <= WEEKS_UP_TO) return all.filter((d) => weekday(d) === week).map((d) => ({ at: d, label: fmtShort(toIso(d), style), year: fmtFull(toIso(d), style) }));
  const starts = all.filter((d) => parts(d).day === 1);
  if (all.length <= MONTHS_UP_TO) return starts.map((d) => yearLabelled(d, T.dates.months[parts(d).m - 1]));
  return starts.filter((d) => (parts(d).m - 1) % 3 === 0).map((d) => yearLabelled(d, T.print.quarter((parts(d).m - 1) / 3 + 1)));
}

export function printScale(first: Day, last: Day, week: WeekStart, style: DateStyle, mm: number): Tick[] {
  if (last < first) throw new Error(`Print: the chart ends on ${toIso(last)}, before it starts on ${toIso(first)}`);
  const perDay = mm / (last - first + 1);
  return marksOf(between(first, last), week, style).reduce<{ ticks: Tick[]; free: number }>(
    (so, mark) => {
      const before = so.ticks.length === 0 ? undefined : so.ticks[so.ticks.length - 1];
      const label = before === undefined || parts(before.at).y !== parts(mark.at).y ? mark.year : mark.label;
      const at = (mark.at - first) * perDay;
      const end = at + label.length * TICK_CHAR_MM;
      return at < so.free || end > mm ? so : { ticks: [...so.ticks, { at: mark.at, label }], free: end + TICK_GAP_MM };
    },
    { ticks: [], free: 0 },
  ).ticks;
}

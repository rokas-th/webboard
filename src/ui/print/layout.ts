import { fmtNear, toDay, toIso, type DateStyle, type Day, type WeekStart } from "../../domain/dates";
import type { ItemId } from "../../domain/model";
import { liveLinks } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { conflictSuccessor, countedConflicts } from "../choices/HeadCounts";
import { printedFilter } from "../filter/text";
import type { Filtered } from "../filter/useFiltered";
import { saidParts } from "../filter/values";
import { depsOf, stepNameOf } from "../list/columns";
import { statusLabel } from "../list/groups";
import { STATUS_TEXT } from "../list/text";
import { HEADING } from "../panel/linkText";
import { assigneeName } from "../people/assign";
import { derivedStatus } from "../status";
import { fitSpan } from "../timeline/geometry";
import { printableOf, type PrintOptions } from "./options";
import { printRows, printScale, type PrintRow, type Tick } from "./sheet";

export type ColumnId = "item" | "person" | "start" | "end" | "days" | "status" | "step" | "waits" | "chart";

type TextColumn = Exclude<ColumnId, "chart">;

export interface PrintLine extends PrintRow {
  text: Readonly<Record<TextColumn, string>>;
  indent: number;
  done: boolean;
}

export interface PrintColumn {
  id: ColumnId;
  head: string;
  mm: number;
}

export interface PrintLayout {
  title: string;
  subtitles: readonly string[];
  columns: readonly PrintColumn[];
  lines: readonly PrintLine[];
  first: Day;
  days: number;
  today: Day | null;
  ticks: readonly Tick[];
}

const CHAR_MM = 1.694;
const PADDING_MM = 3;
const SLACK = 1.08;
const INDENT_MM = 4;
const SHARES: Readonly<Partial<Record<ColumnId, number>>> = { item: 3, person: 1.5, step: 1.2, waits: 2, chart: 3.5 };

const HEADS: Readonly<Record<ColumnId, string>> = {
  item: T.print.item,
  person: T.people.assignees,
  start: T.print.start,
  end: T.print.end,
  days: T.print.days,
  status: T.print.status,
  step: T.list.column.step,
  waits: HEADING.waits,
  chart: "",
};

const shownColumns = (o: PrintOptions): ColumnId[] => [
  "item",
  ...(o.person ? (["person"] as const) : []),
  ...(o.dates ? (["start", "end", "days"] as const) : []),
  ...(o.status ? (["status"] as const) : []),
  ...(o.step ? (["step"] as const) : []),
  ...(o.waits ? (["waits"] as const) : []),
  ...(o.chart ? (["chart"] as const) : []),
];

interface Wanted {
  id: ColumnId;
  need: number;
  least: number;
}

const shareOf = (id: ColumnId): number => SHARES[id] ?? 0;

export function widthsOf(columns: readonly Wanted[], total: number): ReadonlyMap<ColumnId, number> {
  const settled = new Map(columns.filter((c) => shareOf(c.id) === 0).map((c) => [c.id, c.need]));
  const settle = (open: readonly Wanted[]): void => {
    const rest = total - [...settled.values()].reduce((sum, mm) => sum + mm, 0);
    const unit = rest / open.reduce((sum, c) => sum + shareOf(c.id), 0);
    const tight = open.filter((c) => shareOf(c.id) * unit < c.least);
    const small = open.filter((c) => c.need <= shareOf(c.id) * unit);
    const [done, widthOf] = tight.length > 0 ? [tight, (c: Wanted): number => c.least] : small.length > 0 ? [small, (c: Wanted): number => c.need] : [open, (c: Wanted): number => shareOf(c.id) * unit];
    done.forEach((c) => settled.set(c.id, widthOf(c)));
    if (done.length < open.length) settle(open.filter((c) => !done.includes(c)));
  };
  settle(columns.filter((c) => shareOf(c.id) > 0));
  return settled;
}

function columnsOf(options: PrintOptions, lines: readonly PrintLine[]): PrintColumn[] {
  const roomFor = (mm: number): number => (mm + PADDING_MM) * SLACK;
  const leastOf = (id: ColumnId): number => roomFor(HEADS[id].length * CHAR_MM);
  const needOf = (id: ColumnId): number => (id === "chart" ? Infinity : lines.reduce((most, l) => Math.max(most, roomFor(l.text[id].length * CHAR_MM + (id === "item" ? l.indent : 0))), leastOf(id)));
  const ids = shownColumns(options);
  const widths = widthsOf(
    ids.map((id) => ({ id, need: needOf(id), least: leastOf(id) })),
    printableOf(options.orientation).width,
  );
  return ids.map((id) => {
    const mm = widths.get(id);
    if (mm === undefined) throw new Error(`Print: column ${id} got no width`);
    return { id, head: HEADS[id], mm };
  });
}

const conflictsOn = (view: PlanView, rows: readonly PrintRow[]): number => {
  const printed = new Set(rows.map((r) => r.id));
  return countedConflicts(view).filter((c) => printed.has(conflictSuccessor(view, c))).length;
};

function subtitle({ ctx, match }: Filtered, rows: readonly PrintRow[], style: DateStyle): string {
  const { view } = ctx;
  const conflicts = match === null ? countedConflicts(view).length : conflictsOn(view, rows);
  const spans = rows.flatMap((r) => (r.span === null || (match !== null && r.kind === "group") ? [] : [r.span]));
  const near = (d: Day): string => fmtNear(toIso(d), view.today, style);
  const ends = spans.reduce<{ from: Day; to: Day } | null>((so, s) => (so === null ? { from: s.start, to: s.end } : { from: Math.min(so.from, s.start), to: Math.max(so.to, s.end) }), null);
  return T.print.printed({ range: ends === null ? null : { from: near(ends.from), to: near(ends.to) }, on: fmtNear(view.today, view.today, style), conflicts });
}

export function layoutOf(filtered: Filtered, options: PrintOptions, collapsed: ReadonlySet<ItemId>, style: DateStyle, week: WeekStart): PrintLayout {
  const { ctx, record, match, count } = filtered;
  const { view } = ctx;
  const all = printRows(view, match);
  const rows = options.folded ? printRows(view, match, collapsed) : all;
  const links = liveLinks(view.plan);
  const near = (d: Day): string => fmtNear(toIso(d), view.today, style);
  const lineOf = (r: PrintRow): PrintLine => {
    const it = view.plan.items.get(r.id);
    if (it === undefined) throw new Error(`Print: no item ${r.id}`);
    const group = r.kind === "group";
    const milestone = r.kind === "milestone";
    const status = group ? null : statusLabel(view, r.id);
    return {
      ...r,
      indent: r.depth * INDENT_MM,
      done: !group && derivedStatus(view, r.id, "PrintSheet") === "done",
      text: {
        item: milestone ? `◆ ${it.name}` : it.name,
        person: group || !options.person ? "" : (view.people.assignees.get(r.id) ?? []).map(assigneeName).join(", "),
        start: r.span === null ? "" : near(r.span.start),
        end: r.span === null || milestone ? "" : near(r.span.end),
        days: group || milestone || it.schedule === null ? "" : String(it.schedule.dur),
        status: status === null ? "" : STATUS_TEXT[status],
        step: group || !options.step ? "" : (stepNameOf(ctx, r.id) ?? ""),
        waits: group || !options.waits ? "" : depsOf(view, links, r.id),
      },
    };
  };
  const lines = rows.map(lineOf);
  const columns = columnsOf(options, lines);
  const item = columns.find((c) => c.id === "item");
  const chart = columns.find((c) => c.id === "chart");
  if (item === undefined) throw new Error("Print: the sheet has no item column");
  const { first, last } = fitSpan(view);
  const today = toDay(view.today);
  const left = rows.filter((r) => r.folded).length;
  return {
    title: view.plan.name,
    subtitles: [
      subtitle(filtered, all, style),
      ...(match === null ? [] : [printedFilter(saidParts(ctx, record.filter), count.shown, count.total)]),
      ...(left === 0 ? [] : [T.print.foldedLeftOut(left)]),
    ],
    columns,
    lines: lines.map((l) => ({ ...l, indent: Math.min(l.indent, item.mm / 2) })),
    first,
    days: last - first + 1,
    today: today >= first && today <= last ? today : null,
    ticks: chart === undefined ? [] : printScale(first, last, week, style, chart.mm),
  };
}

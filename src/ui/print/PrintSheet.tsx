import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { fmtNear, toDay, toIso, type DateStyle, type Day } from "../../domain/dates";
import type { Item, ItemId } from "../../domain/model";
import { liveLinks } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { conflictSuccessor, countedConflicts } from "../choices/HeadCounts";
import { useDateStyle, useDevice } from "../DeviceProvider";
import { printedFilter } from "../filter/text";
import type { Filtered } from "../filter/useFiltered";
import { saidParts } from "../filter/values";
import { statusLabel } from "../list/groups";
import { STATUS_TEXT } from "../list/text";
import { derivedStatus } from "../status";
import { depsOf } from "../list/columns";
import { HEADING } from "../panel/linkText";
import { fitSpan } from "../timeline/geometry";
import { pct, printRows, printScale, type PrintRow } from "./sheet";

const HEADS: readonly (readonly [string, string])[] = [
  [T.print.item, "print-item"],
  [T.print.start, "print-date"],
  [T.print.end, "print-date"],
  [T.print.days, "print-days"],
  [T.print.status, "print-status"],
  [HEADING.waits, "print-deps"],
];

const INDENT_MM = 4;

const itemOf = (view: PlanView, id: ItemId): Item => {
  const it = view.plan.items.get(id);
  if (it === undefined) throw new Error(`Print: no item ${id}`);
  return it;
};

const conflictsOn = (view: PlanView, rows: readonly PrintRow[]): number => {
  const printed = new Set(rows.map((r) => r.id));
  return countedConflicts(view).filter((c) => printed.has(conflictSuccessor(view, c))).length;
};

function subtitle({ ctx, match }: Filtered, rows: readonly PrintRow[], style: DateStyle): string {
  const { view } = ctx;
  const conflicts = match === null ? countedConflicts(view).length : conflictsOn(view, rows);
  const spans = rows.flatMap((r) => (r.span === null || (match !== null && r.kind === "group") ? [] : [r.span]));
  const near = (d: Day): string => fmtNear(toIso(d), view.today, style);
  const range = spans.length === 0 ? null : { from: near(Math.min(...spans.map((s) => s.start))), to: near(Math.max(...spans.map((s) => s.end))) };
  return T.print.printed({ range, on: fmtNear(view.today, view.today, style), conflicts });
}

function Bar(p: { row: PrintRow; done: boolean; first: Day; days: number }) {
  const span = p.row.span;
  if (span === null) return null;
  const done = p.done ? " done" : "";
  if (p.row.kind === "milestone") {
    return (
      <span className={`print-ms${done}`} style={{ left: `${pct(span.start, p.first, p.days)}%` }}>
        ◆
      </span>
    );
  }
  return (
    <span
      className={`print-bar${p.row.kind === "group" ? " group" : done}`}
      style={{ left: `${pct(span.start, p.first, p.days)}%`, width: `${((span.end - span.start + 1) / p.days) * 100}%` }}
    />
  );
}

function SheetBody({ filtered }: { filtered: Filtered }) {
  const { ctx, record, match, count } = filtered;
  const { view } = ctx;
  const style = useDateStyle();
  const week = useDevice().prefs.week;
  const rows = printRows(view, match);
  const links = liveLinks(view.plan);
  const { first, last } = fitSpan(view);
  const days = last - first + 1;
  const today = toDay(view.today);
  const todayLine = today >= first && today <= last ? <span className="print-today" style={{ left: `${pct(today, first, days)}%` }} /> : null;
  const near = (d: Day): string => fmtNear(toIso(d), view.today, style);
  const line = (r: PrintRow) => {
    const it = itemOf(view, r.id);
    const group = r.kind === "group";
    const milestone = r.kind === "milestone";
    const status = group ? null : statusLabel(view, r.id);
    return (
      <tr key={r.id} data-prow={r.id} className={group ? "print-group" : undefined}>
        <td>
          <span className="print-name" style={{ paddingLeft: `${r.depth * INDENT_MM}mm` }}>
            {milestone ? `◆ ${it.name}` : it.name}
          </span>
        </td>
        <td>{r.span === null ? "" : near(r.span.start)}</td>
        <td>{r.span === null || milestone ? "" : near(r.span.end)}</td>
        <td>{group || milestone || it.schedule === null ? "" : it.schedule.dur}</td>
        <td>{status === null ? "" : STATUS_TEXT[status]}</td>
        <td>{group ? "" : depsOf(view, links, r.id)}</td>
        <td className="print-chart">
          <div className="print-track">
            {todayLine}
            <Bar row={r} done={!group && derivedStatus(view, r.id, "PrintSheet") === "done"} first={first} days={days} />
          </div>
        </td>
      </tr>
    );
  };
  return (
    <>
      <h1>{view.plan.name}</h1>
      <p className="print-sub">{subtitle(filtered, rows, style)}</p>
      {match !== null && <p className="print-sub">{printedFilter(saidParts(ctx, record.filter), count.shown, count.total)}</p>}
      <table className="print-table">
        <thead>
          <tr>
            {HEADS.map(([h, cls], n) => (
              <th key={n} className={cls}>
                {h}
              </th>
            ))}
            <th className="print-chart">
              <div className="print-scale">
                {printScale(first, last, week, style).map((t) => (
                  <span key={t.at} className="print-tick" style={{ left: `${pct(t.at, first, days)}%` }}>
                    {t.label}
                  </span>
                ))}
              </div>
            </th>
          </tr>
        </thead>
        <tbody>{rows.map(line)}</tbody>
      </table>
    </>
  );
}

export function PrintSheet(p: { filtered: Filtered; onDone(): void }) {
  const done = useRef(p.onDone);
  done.current = p.onDone;
  useEffect(() => {
    const after = (): void => done.current();
    window.addEventListener("afterprint", after);
    return () => window.removeEventListener("afterprint", after);
  }, []);
  return createPortal(
    <div className="print-sheet">
      <SheetBody filtered={p.filtered} />
    </div>,
    document.body,
  );
}

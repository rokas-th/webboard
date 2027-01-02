import { useEffect, useMemo, useRef } from "react";
import { createPortal } from "react-dom";
import type { ItemId } from "../../domain/model";
import { useDateStyle, useDevice } from "../DeviceProvider";
import type { Filtered } from "../filter/useFiltered";
import { layoutOf, type ColumnId, type PrintLayout, type PrintLine } from "./layout";
import { pageRule, type PrintOptions } from "./options";
import { pct } from "./sheet";

const WRAPS: ReadonlySet<ColumnId> = new Set(["item", "person", "step", "waits"]);

export function usePrintLayout(filtered: Filtered, options: PrintOptions, collapsed: ReadonlySet<ItemId>): PrintLayout {
  const style = useDateStyle();
  const week = useDevice().prefs.week;
  return useMemo(() => layoutOf(filtered, options, collapsed, style, week), [filtered, options, collapsed, style, week]);
}

function Bar({ line, first, days }: { line: PrintLine; first: number; days: number }) {
  const { span, kind } = line;
  if (span === null) return null;
  const done = line.done ? " done" : "";
  const left = `${pct(span.start, first, days)}%`;
  if (kind === "milestone") {
    return (
      <span className={`print-ms${done}`} style={{ left }}>
        ◆
      </span>
    );
  }
  return <span className={`print-bar${kind === "group" ? " group" : done}`} style={{ left, width: `${((span.end - span.start + 1) / days) * 100}%` }} />;
}

export function SheetBody({ layout, wrap, limit }: { layout: PrintLayout; wrap: boolean; limit?: number }) {
  const { columns, lines, first, days, today, ticks } = layout;
  const total = columns.reduce((sum, c) => sum + c.mm, 0);
  const cell = (line: PrintLine, id: ColumnId) => {
    if (id === "chart") {
      return (
        <td key={id} className="print-chart">
          {today !== null && <span className="print-today" style={{ left: `${pct(today, first, days)}%` }} />}
          <div className="print-track">
            <Bar line={line} first={first} days={days} />
          </div>
        </td>
      );
    }
    if (id === "item") {
      return (
        <td key={id} className="print-text">
          <span className="print-name" style={{ paddingLeft: `${line.indent}mm` }}>
            {line.text.item}
          </span>
        </td>
      );
    }
    return (
      <td key={id} className={WRAPS.has(id) ? "print-text" : undefined}>
        {line.text[id]}
      </td>
    );
  };
  return (
    <div className={wrap ? "print-body" : "print-body print-one-line"}>
      <h1>{layout.title}</h1>
      {layout.subtitles.map((text) => (
        <p key={text} className="print-sub">
          {text}
        </p>
      ))}
      <table className="print-table">
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c.id} className={c.id === "chart" ? "print-chart" : undefined} style={{ width: `${(c.mm / total) * 100}%` }}>
                {c.id === "chart" ? (
                  <div className="print-scale">
                    {ticks.map((t) => (
                      <span key={t.at} className="print-tick" style={{ left: `${pct(t.at, first, days)}%` }}>
                        {t.label}
                      </span>
                    ))}
                  </div>
                ) : (
                  c.head
                )}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lines.slice(0, limit ?? lines.length).map((line) => (
            <tr key={line.id} data-prow={line.id} className={line.kind === "group" ? "print-group" : undefined}>
              {columns.map((c) => cell(line, c.id))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function PrintSheet(p: { filtered: Filtered; options: PrintOptions; collapsed: ReadonlySet<ItemId>; onDone(): void }) {
  const done = useRef(p.onDone);
  const layout = usePrintLayout(p.filtered, p.options, p.collapsed);
  useEffect(() => {
    done.current = p.onDone;
  });
  useEffect(() => {
    const onAfter = (): void => done.current();
    window.addEventListener("afterprint", onAfter);
    return () => window.removeEventListener("afterprint", onAfter);
  }, []);
  return createPortal(
    <div className="print-sheet">
      <style>{pageRule(p.options.orientation)}</style>
      <SheetBody layout={layout} wrap={p.options.wrap} />
    </div>,
    document.body,
  );
}

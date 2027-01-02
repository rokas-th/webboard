import { useId, useLayoutEffect, useRef, useState } from "react";
import type { ItemId } from "../../domain/model";
import { CANCEL_LABEL } from "../../services/alert";
import { T } from "../../text";
import { Dialog } from "../common/Dialog";
import type { Filtered } from "../filter/useFiltered";
import { HEADING } from "../panel/linkText";
import type { PrintLayout } from "./layout";
import { MARGIN_MM, paperOf, printableOf, type Orientation, type PrintOptions } from "./options";
import { SheetBody, usePrintLayout } from "./PrintSheet";

const TEXT = T.print.dialog;

const LOWEST_ROW_MM = 5.8;

const ORIENTATIONS: readonly (readonly [Orientation, string])[] = [
  ["landscape", TEXT.landscape],
  ["portrait", TEXT.portrait],
];

type Tick = Exclude<keyof PrintOptions, "orientation">;

const COLUMNS: readonly (readonly [Tick, string])[] = [
  ["person", T.people.assignees],
  ["dates", TEXT.dates],
  ["status", T.print.status],
  ["step", T.list.column.step],
  ["waits", HEADING.waits],
];

const CONTENT: readonly (readonly [Tick, string])[] = [
  ["chart", TEXT.chart],
  ["wrap", TEXT.wrap],
  ["folded", TEXT.folded],
];

interface Cut {
  layout: PrintLayout;
  rows: number;
}

function rowsThatFit(page: HTMLElement): number {
  const body = page.querySelector(".print-body");
  if (!(body instanceof HTMLElement)) throw new Error("PrintDialog: the preview has no sheet");
  const top = body.getBoundingClientRect().top;
  if (page.offsetHeight === 0) throw new Error("PrintDialog: the page of the preview has no height");
  const scale = page.getBoundingClientRect().height / page.offsetHeight;
  const rows = [...body.querySelectorAll<HTMLElement>("tbody tr")];
  const over = rows.findIndex((el) => (el.getBoundingClientRect().bottom - top) / scale > page.clientHeight);
  if (over === -1) return rows.length;
  const fit = rows.slice(0, over).reduce((last, el, i) => (el.classList.contains("print-group") ? last : i + 1), 0);
  return Math.max(1, fit === 0 ? over : fit);
}

function Preview({ filtered, options, collapsed }: { filtered: Filtered; options: PrintOptions; collapsed: ReadonlySet<ItemId> }) {
  const layout = usePrintLayout(filtered, options, collapsed);
  const desk = useRef<HTMLDivElement>(null);
  const page = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const [cut, setCut] = useState<Cut | null>(null);
  const paper = paperOf(options.orientation);
  const room = printableOf(options.orientation);
  const shown = cut !== null && cut.layout === layout ? cut.rows : Math.ceil(room.height / LOWEST_ROW_MM);
  const total = layout.lines.length;
  useLayoutEffect(() => {
    const el = desk.current;
    const sheet = page.current?.parentElement;
    if (el === null || sheet === null || sheet === undefined) throw new Error("PrintDialog: the preview lost its page");
    const fit = (): void => setScale(Math.min(el.clientWidth / sheet.offsetWidth, el.clientHeight / sheet.offsetHeight));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => observer.disconnect();
  }, [options.orientation]);
  useLayoutEffect(() => {
    if (scale === 0 || (cut !== null && cut.layout === layout)) return;
    if (page.current === null) throw new Error("PrintDialog: the preview lost its page");
    setCut({ layout, rows: rowsThatFit(page.current) });
  }, [layout, scale, cut]);
  return (
    <div className="print-preview">
      <div ref={desk} className="print-desk">
        <div className="print-paper" role="img" aria-label={TEXT.preview} style={{ width: `${paper.width}mm`, height: `${paper.height}mm`, padding: `${MARGIN_MM}mm`, transform: `translate(-50%, -50%) scale(${scale})` }}>
          <div ref={page} className="print-page">
            <SheetBody layout={layout} wrap={options.wrap} limit={shown} />
          </div>
        </div>
      </div>
      <p className="note" role="status">
        {total > shown ? TEXT.firstPage(total) : TEXT.onePage}
      </p>
    </div>
  );
}

export function PrintDialog(p: { start: PrintOptions; filtered: Filtered; collapsed: ReadonlySet<ItemId>; onPrint(options: PrintOptions): void; onClose(): void }) {
  const [options, setOptions] = useState(p.start);
  const name = useId();
  const tick = ([key, text]: readonly [Tick, string]) => (
    <label key={key}>
      <input type="checkbox" checked={options[key]} onChange={(e) => setOptions({ ...options, [key]: e.target.checked })} />
      {text}
    </label>
  );
  return (
    <Dialog label={TEXT.title} size="print" onClose={p.onClose}>
      <div className="print-dialog">
        <div className="print-options">
          <fieldset className="copy-take">
            <legend>{TEXT.page}</legend>
            {ORIENTATIONS.map(([value, text]) => (
              <label key={value}>
                <input type="radio" name={name} checked={options.orientation === value} onChange={() => setOptions({ ...options, orientation: value })} />
                {text}
              </label>
            ))}
          </fieldset>
          <fieldset className="copy-take">
            <legend>{TEXT.columns}</legend>
            {COLUMNS.map(tick)}
          </fieldset>
          <fieldset className="copy-take">
            <legend>{TEXT.content}</legend>
            {CONTENT.map(tick)}
          </fieldset>
        </div>
        <Preview filtered={p.filtered} options={options} collapsed={p.collapsed} />
      </div>
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-primary" onClick={() => p.onPrint(options)}>
          {T.palette.print}
        </button>
      </div>
    </Dialog>
  );
}

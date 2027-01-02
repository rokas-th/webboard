import { useLayoutEffect, useRef, type KeyboardEvent, type MouseEvent } from "react";
import { useDetail } from "../detail/DetailContext";
import type { ItemId, LinkType } from "../../domain/model";
import { isTouchOs, readPlatform } from "../../platform";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { keysOf, OptionMark } from "../pick/PickBox";
import type { PickApi } from "../pick/usePicks";
import type { Matcher } from "../search/match";
import type { RowMenu } from "../itemMenu/useRowMenu";
import type { SetUi, UiState } from "../state";
import type { Geometry } from "./geometry";
import { ROW } from "./geometry";
import type { Row } from "./rows";

export interface Placed {
  row: Row;
  index: number;
}

export interface Marks {
  early: ReadonlyMap<ItemId, { pred: ItemId; type: LinkType; doneOrDoing: boolean }>;
  badLinks: ReadonlySet<string>;
  dayoff: ReadonlyMap<ItemId, number>;
}

const TEXT = T.timeline;

const PAD = 14;
export const PICK_PAD = { desk: 32, touch: 44 };

const dotOf = (view: PlanView, marks: Marks, id: ItemId): string => {
  if (marks.early.has(id)) return "dot dot-conflict";
  if (view.derived.late.has(id)) return "dot dot-late";
  const status = view.derived.status.get(id);
  return status === "done" ? "dot dot-done" : status === "doing" ? "dot dot-doing" : "dot";
};

function GridRow(p: { placed: Placed; view: PlanView; geo: Geometry; marks: Marks; ui: UiState; setUi: SetUi; picks: PickApi | null; pad: number; tabStop: boolean; dimmed: boolean; menu: RowMenu }) {
  const { row, index } = p.placed;
  const item = p.view.plan.items.get(row.id);
  if (item === undefined) throw new Error(`Timeline row ${row.id} is not in the plan`);
  const { os } = readPlatform(window);
  const pick = p.picks !== null && p.picks.can(row.id) ? p.picks : null;
  const selected = p.ui.selected === row.id || pick?.has(row.id) === true;
  const dim = row.aside ? " aside" : p.dimmed ? " dimmed" : "";
  const { press } = useDetail();
  const pad = p.pad + row.depth * 16;
  const place = {
    "data-index": index,
    role: "treeitem",
    "aria-level": row.depth + 1,
    "aria-selected": selected,
    style: { top: index * ROW, paddingLeft: row.kind === "group" ? pad - 4 : pad },
  };
  const common = {
    ...place,
    "data-row": row.id,
    tabIndex: p.tabStop ? 0 : -1,
    ...p.menu.handlers(row.id),
    onKeyDown: (e: KeyboardEvent<HTMLDivElement>) => {
      if (e.target === e.currentTarget) p.menu.onKey(e, row.id);
    },
    onMouseDown: (e: MouseEvent<HTMLDivElement>) => {
      if (pick === null || !e.shiftKey) return;
      e.preventDefault();
      e.currentTarget.focus({ preventScroll: true });
    },
    onClick: (e: MouseEvent<HTMLDivElement>) => {
      if (os === "macos" && e.ctrlKey) return;
      press({ item: row.id, x: e.clientX, y: e.clientY, at: performance.now() }, keysOf(e));
    },
  };
  if (row.kind === "ghost") {
    return (
      <div className={`${selected ? "tl-row ghost-row selected" : "tl-row ghost-row"}${dim}`} {...common}>
        <span className="name">{item.name}</span>
      </div>
    );
  }
  if (row.kind === "group") {
    const open = !p.ui.collapsed.has(row.id);
    const span = p.geo.span(row.id);
    const toggle = (): void => {
      const next = new Set(p.ui.collapsed);
      if (open) next.add(row.id);
      else next.delete(row.id);
      p.setUi({ collapsed: next });
    };
    return (
      <div className={`${selected ? "tl-row group selected" : "tl-row group"}${dim}`} aria-expanded={open} {...common}>
        <button
          type="button"
          className="caret"
          aria-expanded={open}
          aria-label={open ? TEXT.collapse(item.name) : TEXT.expand(item.name)}
          onClick={(e) => {
            e.stopPropagation();
            toggle();
          }}
        >
          {open ? "▾" : "▸"}
        </button>
        <span className="name">{item.name}</span>
        <span className="days">{span === null ? "" : TEXT.days(p.geo.cal.workBetween(span.start, span.end))}</span>
      </div>
    );
  }
  if (item.schedule === null) throw new Error(`Timeline row ${row.id} has no schedule`);
  const dur = item.schedule.dur;
  return (
    <div className={`tl-row ${row.kind}${selected ? " selected" : ""}${dim}`} {...(row.aside ? { ...place, "data-aside": row.id, "aria-disabled": true } : common)}>
      {pick !== null && <OptionMark id={row.id} pick={pick} />}
      <span className={dotOf(p.view, p.marks, row.id)} />
      <span className="name">{item.name}</span>
      <span className="days">{row.kind === "milestone" ? "◆" : TEXT.days(dur)}</span>
    </div>
  );
}

export function Grid(p: { id: string; mounted: readonly Placed[]; count: number; view: PlanView; geo: Geometry; marks: Marks; ui: UiState; setUi: SetUi; match: Matcher | null; phone: boolean; menu: RowMenu }) {
  const { pick } = useDetail();
  const pad = pick === null ? PAD : isTouchOs(readPlatform(window).os) && !p.phone ? PICK_PAD.touch : PICK_PAD.desk;
  const live = p.mounted.filter((m) => !m.row.aside);
  const last = p.ui.selected ?? p.ui.pickAnchor;
  const stop = live.some((m) => m.row.id === last) ? last : live.length === 0 ? null : live[0].row.id;
  const list = useRef<HTMLDivElement>(null);
  const selected = p.ui.selected;
  useLayoutEffect(() => {
    const el = list.current;
    if (el === null || selected === null || !el.contains(document.activeElement) || el.closest('[data-outline="open"]') === null) return;
    const row = [...el.querySelectorAll("[data-row]")].find((r): r is HTMLElement => r instanceof HTMLElement && r.dataset.row === selected);
    if (row !== undefined && row !== document.activeElement) row.focus({ preventScroll: true });
  }, [selected, p.mounted]);
  return (
    <div id={p.id} className="tl-grid">
      <div className="tl-rows" ref={list} role="tree" aria-label={TEXT.rows} aria-multiselectable={pick === null ? undefined : true} style={{ height: p.count * ROW }}>
        {p.mounted.map((placed) => (
          <GridRow key={placed.row.id} placed={placed} view={p.view} geo={p.geo} marks={p.marks} ui={p.ui} setUi={p.setUi} picks={pick} pad={pad} tabStop={placed.row.id === stop} dimmed={p.match !== null && !p.match(placed.row.id)} menu={p.menu} />
        ))}
      </div>
    </div>
  );
}

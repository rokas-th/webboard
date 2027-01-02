import {
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { flushSync } from "react-dom";
import type { ItemId } from "../../domain/model";
import { isTouchOs, readPlatform } from "../../platform";
import { haptic } from "../../services/haptics";
import { useNotes, usePlanView, type PlanSession } from "../../store/session";
import { HoldGesture, type HoldEvent } from "../board/hold";
import type { Point } from "../common/ContextMenu";
import { useBackLayer } from "../common/dismiss";
import { pointBelow, usePickMenu } from "../common/pickMenu";
import { useRoomAboveKeyboard } from "../common/keyboard";
import { clearBelow } from "../common/scrollClear";
import { EMPTY_PLAN } from "../copy";
import { useDetail } from "../detail/DetailContext";
import { useDateStyle, useLook, useMe } from "../DeviceProvider";
import { keysOf, PickBox } from "../pick/PickBox";
import { howOf, type PickHow, type PressKeys } from "../pick/picks";
import { useRowMenu } from "../itemMenu/useRowMenu";
import { useUiValue } from "../state";
import { isClick } from "../timeline/gesture";
import { dropIndex, fitWidth, minWidthOn, moveColumn, resizeColumn, TOUCH_BOX, TOUCH_EDGE_OVERHANG } from "./columnOps";
import type { CellAt } from "./cells";
import { rowClick } from "./click";
import { columnWidths } from "./columnLayout";
import { columnById, rowContext, type ColumnSpec, type RowContext } from "./columns";
import { ColumnsPopover } from "./ColumnsPopover";
import { headMenu, runHeadRow } from "./headMenu";
import { ListBar } from "./ListBar";
import { listModel, planOrder, sortClick, type ListSection } from "./model";
import { MAX_WIDTH, useListPrefs, writeListPrefs, type ColumnId, type ListPrefs } from "./prefs";
import { cellLabel, COLUMN_MENU, COLUMNS_TITLE, itemsText, notShownText, resizeLabel, SORT_DOWN, SORT_TITLE, SORT_UP, sortDirText, sortRankText } from "./text";
import type { RowSpot } from "./rowDrop";
import { nearBox } from "./useRowDrag";
import { useRowMoves } from "./useRowMoves";
import { addKey, focusAdd, useEditState, useListEdit, type EditState, type Landing } from "./useListEdit";
import { useRowFlash } from "./useRowFlash";
import { listSpans, listWindow, rowPx } from "./window";
import { searchMatcher } from "../search/match";
import { countText } from "../search/text";
import { NoneFits } from "../filter/NoneFits";
import { emptyListText, type Filtered } from "../filter/useFiltered";
import { toast } from "../../design/ui/Toast";

type Entry = { kind: "group"; section: ListSection; count: number } | { kind: "row"; id: ItemId } | { kind: "add"; section: ListSection };

interface Port {
  head: number;
  top: number;
  height: number;
  width: number;
}

interface Shown {
  spec: ColumnSpec;
  w: number;
  min: number;
}

interface HeadPress {
  id: ColumnId;
  pointer: number;
  x: number;
  y: number;
  mode: "press" | "drag" | "dead";
  to: number;
}

interface EdgePress {
  id: ColumnId;
  pointer: number;
  x: number;
  y: number;
  w0: number;
  w: number;
  min: number;
  moved: boolean;
}

interface Drop {
  id: ColumnId;
  left: number;
  top: number;
}

interface Live {
  id: ColumnId;
  w: number;
}

interface Holding {
  id: ColumnId;
  pointer: number;
}

interface HeadHandlers {
  onSort(id: ColumnId, shift: boolean): void;
  onDown(e: ReactPointerEvent<HTMLTableCellElement>, id: ColumnId): void;
  onMove(e: ReactPointerEvent<HTMLTableCellElement>): void;
  onUp(e: ReactPointerEvent<HTMLTableCellElement>): void;
  onCancel(e: ReactPointerEvent<HTMLTableCellElement>): void;
  onMenu(e: ReactMouseEvent<HTMLTableCellElement>, id: ColumnId): void;
  onSortKey(e: ReactKeyboardEvent<HTMLButtonElement>, id: ColumnId): void;
  onEdgeDown(e: ReactPointerEvent<HTMLSpanElement>, col: Shown): void;
  onEdgeMove(e: ReactPointerEvent<HTMLSpanElement>): void;
  onEdgeUp(e: ReactPointerEvent<HTMLSpanElement>): void;
  onEdgeCancel(e: ReactPointerEvent<HTMLSpanElement>): void;
  onEdgeKey(e: ReactKeyboardEvent<HTMLSpanElement>, col: Shown): void;
  onFit(id: ColumnId): void;
}

const RESIZING = "col-resizing";
const EDGE_STEP = 8;
const EDGE_STEP_BIG = 32;

const entriesOf = (sections: readonly ListSection[], ghosts: ReadonlySet<ItemId>, adds: ReadonlySet<string>): Entry[] =>
  sections.flatMap((s): Entry[] => {
    const heading: Entry[] = s.title === "" ? [] : [{ kind: "group", section: s, count: s.rows.filter((id) => !ghosts.has(id)).length }];
    const add: Entry[] = adds.has(s.key) ? [{ kind: "add", section: s }] : [];
    return [...heading, ...s.rows.map((id): Entry => ({ kind: "row", id })), ...add];
  });

const ariaSort = (prefs: ListPrefs, id: ColumnId): "ascending" | "descending" | undefined => {
  const primary = prefs.sort[0];
  if (primary === undefined || primary.id !== id) return undefined;
  return primary.dir === "asc" ? "ascending" : "descending";
};

const cellClass = (spec: ColumnSpec, empty: boolean): string | undefined => {
  const classes = [spec.id === "name" ? "item" : "", spec.align === "end" ? "end" : "", empty ? "nil" : ""].filter((c) => c !== "");
  return classes.length === 0 ? undefined : classes.join(" ");
};

const headClass = (spec: ColumnSpec, dragging: boolean, lifted: boolean): string | undefined => {
  const classes = [spec.align === "end" ? "end" : "", dragging ? "dragging" : "", lifted ? "lifted" : ""].filter((c) => c !== "");
  return classes.length === 0 ? undefined : classes.join(" ");
};

const px = (v: string, what: string): number => {
  const n = parseFloat(v);
  if (!Number.isFinite(n)) throw new Error(`List: ${what} is ${JSON.stringify(v)}, not a length`);
  return n;
};

const nameOf = (ctx: RowContext, id: ItemId): string => {
  const item = ctx.view.plan.items.get(id);
  if (item === undefined) throw new Error(`List: no item ${id}`);
  return item.name;
};

const leavesOf = (n: Node): Node[] => {
  if (n instanceof Element && n.matches(".row-grip, .pick-box, .cell-edit, .cell-open:empty")) return [];
  if (n.nodeType === Node.TEXT_NODE) return n.textContent === "" ? [] : [n];
  if (n instanceof Element && n.textContent === "") return [n];
  return [...n.childNodes].flatMap(leavesOf);
};

const rangeRect = (n: Node): DOMRect => {
  const r = document.createRange();
  if (n.nodeType === Node.TEXT_NODE) r.selectNodeContents(n);
  else r.selectNode(n);
  return r.getBoundingClientRect();
};

const contentWidth = (root: Element): number => {
  const boxes = [...root.childNodes].flatMap(leavesOf).map(rangeRect).filter((r) => r.width > 0 || r.height > 0);
  if (boxes.length === 0) return 0;
  return Math.max(...boxes.map((b) => b.right)) - Math.min(...boxes.map((b) => b.left));
};

const padX = (cell: Element): number => {
  const s = getComputedStyle(cell);
  return px(s.paddingLeft, "a List cell's padding-left") + px(s.paddingRight, "a List cell's padding-right");
};

const portOf = (el: HTMLElement): Port => {
  const thead = el.querySelector<HTMLElement>("table.list > thead");
  if (thead === null) throw new Error("List: no header");
  return { head: thead.offsetHeight, top: el.scrollTop, height: el.clientHeight, width: el.clientWidth };
};

const scrollToEntry = (el: HTMLElement, headH: number, at: number, rowH: number): boolean => {
  const top = at * rowH;
  const bottom = headH + (at + 1) * rowH + clearBelow(el);
  if (top < el.scrollTop) el.scrollTop = top;
  else if (bottom > el.scrollTop + el.clientHeight) el.scrollTop = bottom - el.clientHeight;
  else return false;
  return true;
};

const scrollToCell = (el: HTMLElement): void => {
  const td = el.querySelector(".cell-edit")?.closest("td");
  if (td === null || td === undefined || td.classList.contains("item")) return;
  const first = td.parentElement?.querySelector("td.item");
  if (first === null || first === undefined) throw new Error("List: a row without its name cell");
  const box = td.getBoundingClientRect();
  const from = first.getBoundingClientRect().right;
  const to = el.getBoundingClientRect().left + el.clientWidth;
  if (box.right > to) el.scrollLeft += Math.min(box.right - to, box.left - from);
  else if (box.left < from) el.scrollLeft -= from - box.left;
};

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));

function ColumnsGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.4">
      <rect x="2" y="3" width="12" height="10" rx="1.5" />
      <line x1="6" y1="3" x2="6" y2="13" />
      <line x1="10" y1="3" x2="10" y2="13" />
    </svg>
  );
}

function Head(p: { cols: readonly Shown[]; prefs: ListPrefs; dragging: ColumnId | null; lifted: ColumnId | null; headRef: RefObject<HTMLTableSectionElement | null>; on: HeadHandlers }) {
  const ranked = p.prefs.sort.length >= 2;
  const base = useId();
  const { on } = p;
  return (
    <thead ref={p.headRef}>
      <tr>
        {p.cols.map((col, i) => {
          const { spec, w } = col;
          const rank = p.prefs.sort.findIndex((s) => s.id === spec.id);
          const key = rank < 0 ? null : p.prefs.sort[rank];
          const described = `${base}-${spec.id}`;
          return (
            <th
              key={spec.id}
              data-col={spec.id}
              aria-sort={ariaSort(p.prefs, spec.id)}
              className={headClass(spec, p.dragging === spec.id, p.lifted === spec.id)}
              style={{ zIndex: 2 + p.cols.length - i }}
              onPointerDown={(e) => on.onDown(e, spec.id)}
              onPointerMove={(e) => on.onMove(e)}
              onPointerUp={(e) => on.onUp(e)}
              onPointerCancel={(e) => on.onCancel(e)}
              onContextMenu={(e) => on.onMenu(e, spec.id)}
            >
              <span className="th-in">
                <button
                  type="button"
                  className="th-sort"
                  title={SORT_TITLE}
                  aria-describedby={key === null ? undefined : described}
                  onClick={(e: ReactMouseEvent<HTMLButtonElement>) => {
                    if (e.detail === 0) on.onSort(spec.id, e.shiftKey);
                  }}
                  onKeyDown={(e) => on.onSortKey(e, spec.id)}
                >
                  {spec.title}
                </button>
                {key !== null && (
                  <span className="sort-chev" data-dir={key.dir} aria-hidden="true">
                    {key.dir === "asc" ? SORT_UP : SORT_DOWN}
                    {ranked && <span className="sort-rank">{rank + 1}</span>}
                  </span>
                )}
              </span>
              {key !== null && (
                <span id={described} className="sort-said">
                  {ranked ? sortRankText(rank + 1, p.prefs.sort.length, key.dir) : sortDirText(key.dir)}
                </span>
              )}
              <span
                className="th-edge"
                data-col={spec.id}
                role="separator"
                aria-orientation="vertical"
                aria-label={resizeLabel(spec.title)}
                aria-valuenow={w}
                aria-valuemin={col.min}
                aria-valuemax={MAX_WIDTH}
                tabIndex={0}
                onPointerDown={(e) => on.onEdgeDown(e, col)}
                onPointerMove={(e) => on.onEdgeMove(e)}
                onPointerUp={(e) => on.onEdgeUp(e)}
                onPointerCancel={(e) => on.onEdgeCancel(e)}
                onKeyDown={(e) => on.onEdgeKey(e, col)}
                onDoubleClick={(e) => {
                  e.stopPropagation();
                  on.onFit(spec.id);
                }}
              />
            </th>
          );
        })}
      </tr>
    </thead>
  );
}

interface ListProps {
  session: PlanSession;
  filtered: Filtered;
}

interface ListTableProps extends ListProps {
  state: EditState;
}

function ListTable(p: ListTableProps) {
  const view = usePlanView(p.session);
  const plan = view.plan.id;
  const prefs = useListPrefs(plan);
  const { ui, setUi } = useUiValue();
  const q = ui.query.trim();
  const notesSeen = useNotes(p.session, q !== "" || prefs.cols.some((c) => c.id === "note"));
  const detail = useDetail();
  const picks = detail.pick;
  const menu = usePickMenu(COLUMN_MENU);
  const down = useRef<{ id: ItemId; x: number; y: number } | null>(null);
  const headPress = useRef<HeadPress | null>(null);
  const edgePress = useRef<EdgePress | null>(null);
  const refocus = useRef<ColumnId | null>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const head = useRef<HTMLTableSectionElement>(null);
  const scrolledFor = useRef<ItemId | null>(null);
  const [port, setPort] = useState<Port>({ head: 0, top: 0, height: 0, width: 0 });
  const [drop, setDrop] = useState<Drop | null>(null);
  const [live, setLive] = useState<Live | null>(null);
  const [lifted, setLifted] = useState<ColumnId | null>(null);
  const [colsAt, setColsAt] = useState<HTMLElement | null>(null);
  const colsBtn = useRef<HTMLButtonElement>(null);
  const asked = useRef(ui.columnsAsk);
  const gesture = useRef<HoldGesture | null>(null);
  const holding = useRef<Holding | null>(null);
  const onHoldRef = useRef<(events: readonly HoldEvent[]) => void>(() => undefined);
  const lostRef = useRef<(e: PointerEvent) => void>(() => undefined);
  const stopScroll = useRef<(() => void) | null>(null);
  const os = readPlatform(window).os;
  const touchOs = isTouchOs(os);
  const session = p.session;
  const style = useDateStyle();
  const me = useMe(plan);
  const ctx: RowContext = useMemo(() => rowContext(view, (id) => session.note(id).toString(), me, style), [view, session, notesSeen, me, style]);
  const match = useMemo(() => searchMatcher(ctx, q), [ctx, q]);
  const { filtered } = p;
  const filter = filtered.match;
  const kept = ui.kept;
  const model = useMemo(() => listModel(ctx, prefs, { filter, kept, search: match }), [ctx, prefs, filter, kept, match]);
  const listed = useMemo(() => planOrder(ctx).length, [ctx]);
  const cols: Shown[] = useMemo(() => {
    const last = prefs.cols.length - 1;
    const slots = prefs.cols.map((c, i) => {
      const spec = columnById(c.id);
      const min = minWidthOn(c.id, touchOs, style.format) + (touchOs && i === last ? TOUCH_EDGE_OVERHANG : 0);
      return { spec, min, weight: spec.defaultWidth, fixed: live !== null && live.id === c.id ? live.w : c.w };
    });
    const [name] = slots;
    const others = slots.reduce((sum, s) => (s === name ? sum : sum + Math.max(s.min, s.fixed ?? 0)), 0);
    const boxed = touchOs && name.fixed === null ? { ...name, min: clamp(port.width - others, name.min, name.min + TOUCH_BOX) } : name;
    const ws = columnWidths(port.width, [boxed, ...slots.slice(1)], MAX_WIDTH);
    return slots.map((s, i) => ({ spec: s.spec, w: ws[i], min: s.min }));
  }, [prefs, live, touchOs, style.format, port.width]);
  const width = cols.reduce((sum, c) => sum + c.w, 0);
  const flash = useRowFlash();
  const cells = { cols: prefs.cols.map((c) => c.id), selected: ui.selected, select: detail.edit };
  const edit = useListEdit({ session, state: p.state, ctx, prefs, filtered, query: q, model, selecting: ui.selecting, flash, cells });
  const entries = useMemo(() => entriesOf(edit.sections, ctx.ghosts, edit.adds), [edit.sections, ctx, edit.adds]);
  const openAt = edit.cell;
  const pinnedAt = entries.findIndex((e) => (openAt === null ? e.kind === "add" && e.section.key === edit.focused : e.kind === "row" && e.id === openAt.item));
  const rowH = rowPx(useLook().density);
  const win = listWindow(port.top, port.height, entries.length, rowH);
  const lastPicked = ui.selected === null || ui.selected === ui.pickAnchor ? ui.pickAnchor : null;
  const selectedAt = lastPicked === null ? -1 : entries.findIndex((e) => e.kind === "row" && e.id === lastPicked);

  useLayoutEffect(() => {
    const el = wrap.current;
    if (el === null) throw new Error("List: no scroller");
    const measure = (): void => setPort(portOf(el));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (scrolledFor.current === lastPicked) return;
    scrolledFor.current = lastPicked;
    if (selectedAt < 0) return;
    const el = wrap.current;
    if (el === null) throw new Error("List: no scroller");
    const thead = head.current;
    if (thead === null) throw new Error("List: no header");
    if (scrollToEntry(el, thead.offsetHeight, selectedAt, rowH)) setPort(portOf(el));
  }, [lastPicked, selectedAt, rowH]);

  const { follow } = ui;
  const followAt = follow === null ? -1 : entries.findIndex((e) => e.kind === "row" && e.id === follow);

  useEffect(() => {
    if (follow === null) return;
    if (followAt < 0) throw new Error(`List: no row for ${follow} to keep in view`);
    const el = wrap.current;
    const thead = head.current;
    if (el === null || thead === null) throw new Error("List: nothing to scroll to a picked row");
    if (scrollToEntry(el, thead.offsetHeight, followAt, rowH)) setPort(portOf(el));
    setUi({ follow: null });
  }, [follow, followAt, rowH, setUi]);

  useLayoutEffect(() => {
    const id = refocus.current;
    if (id === null) return;
    refocus.current = null;
    const button = head.current?.querySelector<HTMLButtonElement>(`th[data-col="${id}"] .th-sort`);
    if (button === null || button === undefined) throw new Error(`List: no header ${id} to focus`);
    button.focus();
  }, [prefs]);

  const brought = useRef(edit.bring);
  const refocused = useRef(edit.refocus);

  const bringPinned = (): void => {
    if (pinnedAt < 0) return;
    const el = scroller();
    if (scrollToEntry(el, headHeight(), pinnedAt, rowH)) setPort(portOf(el));
    if (openAt !== null) scrollToCell(el);
  };

  useLayoutEffect(() => {
    if (brought.current === edit.bring) return;
    brought.current = edit.bring;
    bringPinned();
  }, [edit.bring, pinnedAt, openAt, rowH]);

  const slot = (): HTMLElement => {
    const el = scroller().closest<HTMLElement>(".slot");
    if (el === null) throw new Error("List: rendered outside the shell's slot");
    return el;
  };

  useRoomAboveKeyboard(openAt !== null || edit.focused !== null, slot, bringPinned);

  useLayoutEffect(() => {
    if (refocused.current === edit.refocus) return;
    refocused.current = edit.refocus;
    if (edit.focused !== null) focusAdd(scroller(), edit.focused);
  }, [edit.refocus, edit.focused]);

  const dropPress = (): boolean => {
    const h = headPress.current;
    const edge = edgePress.current;
    if ((h === null || h.mode !== "drag") && edge === null) return false;
    if (h !== null) h.mode = "dead";
    edgePress.current = null;
    document.documentElement.classList.remove(RESIZING);
    setDrop(null);
    setLive(null);
    return true;
  };

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== "Escape" || !dropPress()) return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      document.documentElement.classList.remove(RESIZING);
    };
  }, []);

  useEffect(() => {
    if (asked.current === ui.columnsAsk) return;
    asked.current = ui.columnsAsk;
    const b = colsBtn.current;
    if (b === null) throw new Error("List: asked for Columns without the Columns button");
    setColsAt(b);
  }, [ui.columnsAsk]);

  useEffect(() => {
    const lost = (e: PointerEvent): void => lostRef.current(e);
    window.addEventListener("pointerup", lost);
    window.addEventListener("pointercancel", lost);
    return () => {
      window.removeEventListener("pointerup", lost);
      window.removeEventListener("pointercancel", lost);
      const g = gesture.current;
      if (g !== null) g.cancelAll();
      holding.current = null;
      const unblock = stopScroll.current;
      stopScroll.current = null;
      if (unblock !== null) unblock();
    };
  }, []);

  const setPrefs = (next: ListPrefs): void => {
    writeListPrefs(window.localStorage, plan, next);
  };

  const onSort = (id: ColumnId, shift: boolean): void => {
    setPrefs(sortClick(prefs, id, shift));
  };

  const scroller = (): HTMLDivElement => {
    const el = wrap.current;
    if (el === null) throw new Error("List: no scroller");
    return el;
  };

  const headHeight = (): number => {
    const thead = head.current;
    if (thead === null) throw new Error("List: no header");
    return thead.offsetHeight;
  };

  const spotAt = (x: number, y: number): RowSpot | null => {
    const el = scroller();
    const r = el.getBoundingClientRect();
    if (entries.length === 0 || !nearBox(r, x, y)) return null;
    const top = r.top + headHeight();
    const rows = (clamp(y, top, r.bottom) - top + el.scrollTop) / rowH;
    const at = Math.min(Math.floor(rows), entries.length - 1);
    const e = entries[at];
    if (e.kind === "row") return { k: "row", item: e.id, after: rows - at >= 0.5 };
    const last = e.kind === "add" ? e.section.rows[e.section.rows.length - 1] : undefined;
    return last === undefined ? { k: "head", section: e.section.key } : { k: "row", item: last, after: true };
  };

  const settle = (item: ItemId, focus: boolean, scroll: boolean): boolean => {
    const at = entries.findIndex((e) => e.kind === "row" && e.id === item);
    if (at < 0) return true;
    const el = scroller();
    if (scroll && scrollToEntry(el, headHeight(), at, rowH)) {
      setPort(portOf(el));
      return false;
    }
    const tr = [...el.querySelectorAll<HTMLTableRowElement>("tr[data-lrow]")].find((n) => n.dataset.lrow === item);
    if (focus && tr !== undefined) tr.focus({ preventScroll: true });
    return true;
  };

  const moves = useRowMoves({
    session,
    ctx,
    prefs,
    model,
    pick: picks,
    flash,
    onGrip: edit.onGrip,
    onPrefs: setPrefs,
    scroller,
    bounds: () => {
      const r = scroller().getBoundingClientRect();
      return { top: r.top + headHeight(), bottom: r.bottom };
    },
    hit: spotAt,
    settle,
  });

  const rowMenu = useRowMenu(session, false, moves.menuMoves, (item) => {
    edit.leave();
    scrolledFor.current = item;
  });

  const landing = useRef<(Landing & { scroll: boolean }) | null>(null);
  const landed = useRef(edit.land);

  useLayoutEffect(() => {
    if (landed.current !== edit.land) {
      landed.current = edit.land;
      landing.current = edit.land === null ? null : { ...edit.land, scroll: true };
    }
    const now = landing.current;
    if (now !== null) landing.current = settle(now.item, now.focus, now.scroll) ? null : { ...now, scroll: false };
  });

  const lineTop = (): number | null => {
    const line = moves.aim === null ? null : moves.aim.line;
    if (line === null) return null;
    const at = entries.findIndex((e) => e.kind === "row" && e.id === line.row);
    if (at < 0) throw new Error(`List: the line stands at row ${line.row}, which is not shown`);
    return port.head + (at + (line.side === "after" ? 1 : 0)) * rowH - 1;
  };

  const headCells = (): HTMLTableCellElement[] => {
    const thead = head.current;
    if (thead === null) throw new Error("List: no header");
    return [...thead.querySelectorAll<HTMLTableCellElement>("th[data-col]")];
  };

  const headCell = (id: ColumnId): HTMLTableCellElement => {
    const th = headCells().find((c) => c.dataset.col === id);
    if (th === undefined) throw new Error(`List: no header ${id}`);
    return th;
  };

  const dropAt = (x: number): { to: number; left: number; top: number } => {
    const el = wrap.current;
    if (el === null) throw new Error("List: no scroller");
    const rects = headCells().map((c) => c.getBoundingClientRect());
    const to = dropIndex(
      rects.slice(1).map((r) => (r.left + r.right) / 2),
      x,
    );
    const at = to < rects.length ? rects[to].left : rects[rects.length - 1].right;
    return { to, left: at - el.getBoundingClientRect().left + el.scrollLeft - 1, top: el.scrollTop };
  };

  const fitOf = (id: ColumnId): number => {
    const el = wrap.current;
    if (el === null) throw new Error("List: no scroller");
    const at = cols.findIndex((c) => c.spec.id === id);
    if (at < 0) throw new Error(`List: ${id} is not a shown column`);
    const th = headCell(id);
    const inner = th.querySelector(".th-in");
    if (inner === null) throw new Error(`List: the header ${id} has no title`);
    const cells = [...el.querySelectorAll(`tbody tr[data-lrow] > td:nth-child(${at + 1})`)];
    return fitWidth(cols[at].min, [contentWidth(inner) + padX(th), ...cells.map((td) => contentWidth(td) + padX(td))]);
  };

  const onFit = (id: ColumnId): void => {
    setPrefs(resizeColumn(prefs, id, fitOf(id)));
  };

  const openMenu = (id: ColumnId, anchor: HTMLElement, at: Point): void => {
    menu.openOver(`head:${id}`, anchor, at, headMenu(prefs, id), (row) => {
      const r = runHeadRow(prefs, id, row);
      if ("prefs" in r) setPrefs(r.prefs);
      else if ("fit" in r) onFit(id);
      else setUi({ columnsAsk: ui.columnsAsk + 1 });
    });
  };

  const moveBy = (id: ColumnId, step: -1 | 1): void => {
    const at = prefs.cols.findIndex((c) => c.id === id);
    if (at < 0) throw new Error(`List: ${id} is not a shown column`);
    const to = step < 0 ? at - 1 : at + 2;
    if (id === "name" || to < 1 || to > prefs.cols.length) return;
    refocus.current = id;
    setPrefs(moveColumn(prefs, id, to));
  };

  const blockScroll = (): void => {
    if (stopScroll.current !== null) return;
    const stop = (e: Event): void => e.preventDefault();
    document.addEventListener("touchmove", stop, { passive: false });
    stopScroll.current = () => document.removeEventListener("touchmove", stop);
  };

  const endLift = (): void => {
    const unblock = stopScroll.current;
    stopScroll.current = null;
    if (unblock !== null) unblock();
    setLifted(null);
    setDrop(null);
  };

  const onHold = (events: readonly HoldEvent[], h: Holding | null): void => {
    if (h === null) {
      if (events.length > 0) throw new Error(`List: a hold emitted ${events.map((e) => e.k).join(", ")} without a held header`);
      return;
    }
    events.forEach((ev) => {
      switch (ev.k) {
        case "tap":
          onSort(h.id, false);
          return;
        case "held":
          blockScroll();
          setLifted(h.id);
          haptic("medium");
          return;
        case "drag": {
          if (h.id === "name") return;
          const d = dropAt(ev.x);
          setDrop({ id: h.id, left: d.left, top: d.top });
          return;
        }
        case "drop": {
          endLift();
          if (h.id === "name") return;
          setPrefs(moveColumn(prefs, h.id, dropAt(ev.x).to));
          return;
        }
        case "menu": {
          endLift();
          const th = headCell(h.id);
          openMenu(h.id, th, pointBelow(th));
          return;
        }
        case "cancel":
          endLift();
          return;
      }
    });
  };

  const gestureOf = (): HoldGesture => {
    const known = gesture.current;
    if (known !== null) return known;
    const made = new HoldGesture({
      schedule: (ms, fn) => {
        const t = window.setTimeout(fn, ms);
        return () => window.clearTimeout(t);
      },
      emit: (events) => onHoldRef.current(events),
    });
    gesture.current = made;
    return made;
  };

  const released = (events: readonly HoldEvent[]): void => {
    const h = holding.current;
    holding.current = null;
    onHold(events, h);
  };

  useBackLayer(wrap, lifted !== null || drop !== null || live !== null, () => {
    const h = holding.current;
    if (h === null) dropPress();
    else released(gestureOf().cancel(h.pointer));
  });

  useLayoutEffect(() => {
    onHoldRef.current = (events) => onHold(events, holding.current);
    lostRef.current = (e) => {
      const h = holding.current;
      if (h === null || h.pointer !== e.pointerId) return;
      released(gestureOf().cancel(e.pointerId));
    };
  });

  const sample = (e: ReactPointerEvent<HTMLElement>) => ({ pointer: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });

  const byTouch = (e: ReactPointerEvent<HTMLElement>): boolean => touchOs && e.pointerType !== "mouse";

  const notPrimary = (e: ReactMouseEvent<HTMLElement>): boolean => e.button !== 0 || (os === "macos" && e.ctrlKey);

  const handlers: HeadHandlers = {
    onSort,
    onDown: (e, id) => {
      if (byTouch(e)) {
        headPress.current = null;
        if (holding.current === null) holding.current = { id, pointer: e.pointerId };
        onHold(gestureOf().down(sample(e)), holding.current);
        return;
      }
      if (notPrimary(e)) {
        headPress.current = null;
        return;
      }
      e.currentTarget.setPointerCapture(e.pointerId);
      headPress.current = { id, pointer: e.pointerId, x: e.clientX, y: e.clientY, mode: "press", to: 0 };
    },
    onMove: (e) => {
      if (byTouch(e)) {
        onHold(gestureOf().move(sample(e)), holding.current);
        return;
      }
      const h = headPress.current;
      if (h === null || h.pointer !== e.pointerId || h.mode === "dead") return;
      if (h.mode === "press") {
        if (isClick(h, { x: e.clientX, y: e.clientY })) return;
        if (h.id === "name") {
          h.mode = "dead";
          return;
        }
        h.mode = "drag";
      }
      const d = dropAt(e.clientX);
      h.to = d.to;
      setDrop({ id: h.id, left: d.left, top: d.top });
    },
    onUp: (e) => {
      if (byTouch(e)) {
        released(gestureOf().up(sample(e)));
        return;
      }
      const h = headPress.current;
      headPress.current = null;
      if (h === null || h.pointer !== e.pointerId) return;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      if (h.mode === "drag") {
        setDrop(null);
        setPrefs(moveColumn(prefs, h.id, h.to));
        return;
      }
      if (h.mode === "press" && isClick(h, { x: e.clientX, y: e.clientY })) onSort(h.id, e.shiftKey);
    },
    onCancel: (e) => {
      if (byTouch(e)) {
        released(gestureOf().cancel(e.pointerId));
        return;
      }
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      headPress.current = null;
      setDrop(null);
    },
    onMenu: (e, id) => {
      e.preventDefault();
      if (touchOs && holding.current !== null) return;
      openMenu(id, e.currentTarget, { x: e.clientX, y: e.clientY });
    },
    onSortKey: (e, id) => {
      if (e.altKey && !e.metaKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) {
        e.preventDefault();
        moveBy(id, e.key === "ArrowLeft" ? -1 : 1);
        return;
      }
      if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
        e.preventDefault();
        const th = headCell(id);
        openMenu(id, th, pointBelow(th));
      }
    },
    onEdgeDown: (e, col) => {
      if (notPrimary(e)) return;
      edit.leave();
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.setPointerCapture(e.pointerId);
      edgePress.current = { id: col.spec.id, pointer: e.pointerId, x: e.clientX, y: e.clientY, w0: col.w, w: col.w, min: col.min, moved: false };
      document.documentElement.classList.add(RESIZING);
    },
    onEdgeMove: (e) => {
      const d = edgePress.current;
      if (d === null || d.pointer !== e.pointerId) return;
      if (!d.moved && isClick(d, { x: e.clientX, y: e.clientY })) return;
      d.moved = true;
      const dx = e.clientX - d.x;
      d.w = Math.min(MAX_WIDTH, Math.max(d.min, Math.round(d.w0 + dx)));
      setLive({ id: d.id, w: d.w });
    },
    onEdgeUp: (e) => {
      e.stopPropagation();
      const d = edgePress.current;
      if (d === null || d.pointer !== e.pointerId) return;
      edgePress.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      document.documentElement.classList.remove(RESIZING);
      setLive(null);
      if (d.moved) setPrefs(resizeColumn(prefs, d.id, d.w));
    },
    onEdgeCancel: (e) => {
      const d = edgePress.current;
      if (d === null || d.pointer !== e.pointerId) return;
      edgePress.current = null;
      document.documentElement.classList.remove(RESIZING);
      setLive(null);
    },
    onEdgeKey: (e, col) => {
      const id = col.spec.id;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Enter") {
        e.preventDefault();
        onFit(id);
        return;
      }
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      e.preventDefault();
      const step = e.shiftKey ? EDGE_STEP_BIG : EDGE_STEP;
      setPrefs(resizeColumn(prefs, id, Math.max(col.min, col.w + (e.key === "ArrowLeft" ? -step : step))));
    },
    onFit,
  };

  const colOf = (target: EventTarget): ColumnId | null => {
    const td = target instanceof Element ? target.closest<HTMLElement>("td[data-cell]") : null;
    return cols.find(({ spec }) => spec.id === td?.dataset.cell)?.spec.id ?? null;
  };

  const openCell = (at: CellAt): void => flushSync(() => edit.open(at));

  const howRow = (keys: PressKeys): PickHow => howOf(keys, ui.selecting, ui.pickAnchor !== null);

  const pressRow = (id: ItemId, col: ColumnId | null, keys: PressKeys, at: Point): void => {
    const click = rowClick(howRow(keys), col, (c) => edit.can(id, c));
    if (click.k === "edit") openCell({ item: id, col: click.col });
    else detail.press({ item: id, ...at, at: performance.now() }, keys);
  };

  const onDown = (e: ReactPointerEvent<HTMLTableRowElement>, id: ItemId): void => {
    down.current = notPrimary(e) ? null : { id, x: e.clientX, y: e.clientY };
  };

  const onUp = (e: ReactPointerEvent<HTMLTableRowElement>, id: ItemId): void => {
    const d = down.current;
    down.current = null;
    rowMenu.hold.up(e);
    if (rowMenu.hold.spent() || d === null || d.id !== id || !isClick(d, { x: e.clientX, y: e.clientY })) return;
    pressRow(id, colOf(e.target), keysOf(e), { x: e.clientX, y: e.clientY });
  };

  const onKey = (e: ReactKeyboardEvent<HTMLTableRowElement>, id: ItemId): void => {
    if (e.target !== e.currentTarget) return;
    if (rowMenu.onKey(e, id)) return;
    if (picks !== null && picks.picks.size > 0) {
      if (e.key === "Enter" || e.key === " ") e.preventDefault();
      return;
    }
    if (moves.onKey(e, id)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    if (ui.selecting) return;
    if (e.key === " ") detail.promote(id);
    else if (edit.can(id, "name")) edit.open({ item: id, col: "name" });
    else detail.rename(id);
  };

  const headOf = (group: ItemId) => ({
    ...rowMenu.handlers(group),
    tabIndex: 0,
    onKeyDown: (e: ReactKeyboardEvent<HTMLTableRowElement>) => {
      if (rowMenu.onKey(e, group) || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== "Enter" && e.key !== " ")) return;
      e.preventDefault();
      if (picks !== null && picks.picks.size > 0) return;
      detail.open(group);
    },
  });

  const groupRow = (s: ListSection, count: number) => (
    <tr key={`grp:${s.key}`} className={moves.aim !== null && moves.aim.lit === s.key ? "grp lit" : "grp"} data-group-row={s.key} {...(s.group === null ? {} : headOf(s.group))}>
      <td colSpan={cols.length}>
        {s.swatch !== null && <span className="swatch" style={{ "--step": `var(--s-${s.swatch})` }} />}
        <span className="grp-name">{s.title}</span>
        <span className="grp-count">{count}</span>
      </td>
    </tr>
  );

  const row = (id: ItemId) => {
    const ghost = ctx.ghosts.has(id);
    const pick = picks !== null && picks.can(id) ? picks : null;
    const classes = [ghost ? "ghost-row" : "", ui.selected === id || pick?.has(id) === true ? "selected" : "", moves.isLifted(id) ? "row-lifted" : ""].filter((c) => c !== "").join(" ");
    return (
      <tr
        key={id}
        className={classes === "" ? undefined : classes}
        data-lrow={id}
        aria-selected={ui.selected === id || pick?.has(id) === true}
        data-flash={flash.of(id)}
        tabIndex={0}
        {...rowMenu.handlers(id)}
        onPointerDown={(e) => {
          rowMenu.hold.down(e, id);
          onDown(e, id);
        }}
        onMouseDown={(e) => {
          if (pick === null || notPrimary(e) || (!e.shiftKey && howRow(keysOf(e)) === "only")) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
        }}
        onPointerUp={(e) => onUp(e, id)}
        onPointerCancel={(e) => {
          rowMenu.hold.cancel(e);
          down.current = null;
        }}
        onKeyDown={(e) => onKey(e, id)}
      >
        {cols.map(({ spec }) => {
          const value = spec.value(ctx, id);
          const shown = value === "" ? null : spec.render(ctx, id, q);
          const can = edit.can(id, spec.id);
          const editing = can && openAt !== null && openAt.item === id && openAt.col === spec.id;
          return (
            <td key={spec.id} className={cellClass(spec, value === "")} data-cell={can ? spec.id : undefined}>
              {spec.id === "name" && pick !== null && <PickBox id={id} name={nameOf(ctx, id)} pick={pick} />}
              {spec.id === "name" && moves.grip(id)}
              {editing && edit.editor()}
              {can && !editing && (
                <button
                  type="button"
                  className="cell-open"
                  tabIndex={-1}
                  aria-label={cellLabel(spec.title, nameOf(ctx, id), value)}
                  onClick={(e) => {
                    if (e.detail === 0) pressRow(id, spec.id, keysOf(e), { x: e.clientX, y: e.clientY });
                  }}
                >
                  {shown}
                </button>
              )}
              {!can && shown}
            </td>
          );
        })}
      </tr>
    );
  };

  const addRow = (s: ListSection) => (
    <tr key={addKey(plan, s)} className="add-row" data-add={s.key}>
      <td colSpan={cols.length}>
        <div className="add-cell" style={{ width: Math.min(width, port.width) }}>
          {edit.field(s)}
        </div>
      </td>
    </tr>
  );

  const pad = (key: string, height: number) => (
    <tr key={key} className="list-pad" aria-hidden="true" style={{ height }}>
      <td colSpan={cols.length} />
    </tr>
  );

  const entryRow = (e: Entry) => {
    if (e.kind === "group") return groupRow(e.section, e.count);
    return e.kind === "add" ? addRow(e.section) : row(e.id);
  };

  const tableStyle: CSSProperties = { width };
  const line = lineTop();
  const tableClass = ["list", moves.movable ? "rows-move" : "", picks === null ? "" : "rows-pick", picks?.active === true ? "picking" : "", ui.selecting ? "rows-tick" : ""].filter((c) => c !== "").join(" ");

  const empty = emptyListText(filtered, EMPTY_PLAN, listed, edit.rows, q);
  const count = filter !== null ? null : q === "" ? itemsText(model.fits) : countText(model.shown, model.fits);

  return (
    <>
      <ListBar prefs={prefs} count={count} tools onPrefs={setPrefs} />
      {moves.note}
      <div className="list-body">
        <div className="list-wrap" ref={wrap} onScroll={(e) => setPort(portOf(e.currentTarget))}>
          <table className={tableClass} style={tableStyle}>
            <colgroup>
              {cols.map(({ spec, w }) => (
                <col key={spec.id} style={{ width: w }} />
              ))}
            </colgroup>
            <Head cols={cols} prefs={prefs} dragging={drop === null ? null : drop.id} lifted={lifted} headRef={head} on={handlers} />
            <tbody>
              {listSpans(win, entries.length, rowH, pinnedAt < 0 ? null : pinnedAt).flatMap((s) => (s.k === "pad" ? [pad(s.key, s.height)] : entries.slice(s.first, s.last).map(entryRow)))}
            </tbody>
          </table>
          {drop !== null && <div className="th-drop" style={{ left: drop.left, top: drop.top }} />}
          {line !== null && <div className="row-line" style={{ top: line, width }} />}
          {empty !== null && <p className="note">{empty}</p>}
        </div>
        <div className="cols-gutter">
          <div className="cols-head">
            <button
              ref={colsBtn}
              type="button"
              className="icon-button cols-btn"
              aria-label={COLUMNS_TITLE}
              title={COLUMNS_TITLE}
              aria-haspopup="dialog"
              aria-expanded={colsAt !== null}
              onClick={(e) => {
                const b = e.currentTarget;
                setColsAt((at) => (at === null ? b : null));
              }}
            >
              <ColumnsGlyph />
            </button>
          </div>
        </div>
      </div>
      {edit.notice}
      {colsAt !== null && <ColumnsPopover prefs={prefs} anchor={colsAt} onPrefs={setPrefs} onClose={() => setColsAt(null)} />}
      {moves.label}
      {menu.node}
      {rowMenu.node}
    </>
  );
}

function ListNoneFits(p: ListProps) {
  const { ui } = useUiValue();
  const { plan } = p.filtered.ctx.view;
  const prefs = useListPrefs(plan.id);
  const text = useRef<HTMLParagraphElement>(null);
  const [colsAt, setColsAt] = useState<HTMLElement | null>(null);
  const columnsAsked = useRef(ui.columnsAsk);
  const rowAsked = useRef(ui.rowAsk);

  useEffect(() => {
    if (columnsAsked.current === ui.columnsAsk) return;
    columnsAsked.current = ui.columnsAsk;
    if (text.current === null) throw new Error("List: asked for Columns without a place to open them");
    setColsAt(text.current);
  }, [ui.columnsAsk]);

  useEffect(() => {
    const ask = ui.rowAsk;
    if (rowAsked.current === ask) return;
    rowAsked.current = ask;
    if (ask === null) return;
    const item = plan.items.get(ask.item);
    if (item === undefined) throw new Error(`List: no item ${ask.item} to move`);
    toast(notShownText(item.name), "bad");
  });

  return (
    <>
      <NoneFits textRef={text} />
      {colsAt !== null && <ColumnsPopover prefs={prefs} anchor={colsAt} onPrefs={(next) => writeListPrefs(window.localStorage, plan.id, next)} onClose={() => setColsAt(null)} />}
    </>
  );
}

export function List(p: ListProps) {
  const { ui } = useUiValue();
  const state = useEditState(p.session, usePlanView(p.session).plan.id);
  const { hold, notice } = state.edit;
  return p.filtered.empty && ui.kept === null && hold === null && notice === null ? <ListNoneFits {...p} /> : <ListTable {...p} state={state} />;
}

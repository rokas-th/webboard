import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { bulkMove } from "../../actions/bulk";
import { Refused, type Built, type Intent } from "../../actions/intents";
import { toDay, type Day } from "../../domain/dates";
import { haptic } from "../../services/haptics";
import type { ItemId, LinkType, PlanId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { useNotes, type PlanSession } from "../../store/session";
import { T } from "../../text";
import { EMPTY_PLAN } from "../copy";
import { NoneFits } from "../filter/NoneFits";
import { ONLY_UNDATED_FIT } from "../filter/text";
import type { Filtered } from "../filter/useFiltered";
import { toast } from "../../design/ui/Toast";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import type { ItemMoves } from "../itemMenu/itemMenu";
import { useRowMenu } from "../itemMenu/useRowMenu";
import { placeStep } from "../panel/placeStep";
import { useRun, WITH_UNDO } from "../run";
import { planMatcher } from "../search/match";
import { useUiValue, type Zoom } from "../state";
import { readPlatform } from "../../platform";
import { useDateStyle, useDevice } from "../DeviceProvider";
import { PaneDivider } from "../../design/ui/PaneDivider";
import { PHONE_OUTLINE } from "../../design/ui/paneLayout";
import type { PaneState } from "../../design/ui/panes";
import { Chart, itemOf, rowAt, type DropGhost, type Point, type TempLink, type TouchHost } from "./Chart";
import { EdgeScroll, type EdgeBox } from "./edgeScroll";
import { drawnDays, fitSpan, geometry, leadFor, pinched, PPD, ROW, scrollStep, type Geometry } from "./geometry";
import { clearBelow } from "../common/scrollClear";
import { gestureIntent, isClick, startIntent } from "./gesture";
import { useDetail } from "../detail/DetailContext";
import { runBulk } from "../pick/bulkRun";
import { keysOf } from "../pick/PickBox";
import { carriedWith } from "../pick/picks";
import { Grid, type Marks, type Placed } from "./Grid";
import { nothingFits, rowFilter, timelineRows, visibleRange } from "./rows";
import { Scale } from "./Scale";
import { pinchLevel, type Handle } from "./touch";

const TEXT = T.timeline;

type Mode = "move" | "resize" | "start" | "link" | "select" | "blank";

interface Drag {
  mode: Mode;
  item: ItemId | null;
  down: Point;
  at: Point;
  from: Point;
  scrolled: number;
}

const marksOf = (view: PlanView): Marks => {
  const early = new Map<ItemId, { pred: ItemId; type: LinkType; doneOrDoing: boolean }>();
  const badLinks = new Set<string>();
  const dayoff = new Map<ItemId, number>();
  view.derived.conflicts.forEach((c) => {
    if (c.kind === "dayoff") {
      dayoff.set(c.item, c.shownFrom);
      return;
    }
    badLinks.add(c.link);
    if (c.kind !== "early" || early.has(c.succ)) return;
    const link = view.plan.links.get(c.link);
    if (link === undefined) throw new Error(`Conflict link ${c.link} is not in the plan`);
    early.set(c.succ, { pred: c.pred, type: link.type, doneOrDoing: c.succLock === "done" || c.succLock === "doing" });
  });
  return { early, badLinks, dayoff };
};

export interface OutlineControl {
  open: boolean;
  width: number;
  stored: number | null;
  min: number;
  max: number;
  def: number;
  phone: boolean;
  onCommit(next: PaneState): void;
}

export const OUTLINE_ID = "timeline-outline";
export const OUTLINE_STRIP = 8;
const OUTLINE_DRAGGING = "outline-dragging";
const OUTLINE_SNAP = "data-pane-snap";

export function usePhoneOutline(): OutlineControl {
  const [open, setOpen] = useState(true);
  const onCommit = useCallback((next: PaneState) => setOpen(next.open), []);
  return useMemo(
    () => ({ open, width: PHONE_OUTLINE, stored: null, min: PHONE_OUTLINE, max: PHONE_OUTLINE, def: PHONE_OUTLINE, phone: true, onCommit }),
    [open, onCommit],
  );
}

const outlineGrid = (scroller: HTMLElement): HTMLElement => {
  const grid = scroller.querySelector(`#${OUTLINE_ID}`);
  if (!(grid instanceof HTMLElement)) throw new Error(`outline pane: the Timeline has no #${OUTLINE_ID} grid to observe`);
  return grid;
};

export const chartWidth = (scroller: HTMLElement): number => {
  const grid = scroller.querySelector(".tl-grid");
  if (!(grid instanceof HTMLElement)) throw new Error("Timeline: no task column to lead past");
  return scroller.clientWidth - grid.offsetWidth;
};

const edgeBox = (scroller: HTMLElement): EdgeBox => {
  const r = scroller.getBoundingClientRect();
  const right = r.left + scroller.clientWidth;
  return { left: right - chartWidth(scroller), right, top: r.top + headHeight(scroller), bottom: r.top + scroller.clientHeight - clearBelow(scroller) };
};

const leadIn = (scroller: HTMLElement): number => leadFor(chartWidth(scroller));

const headHeight = (scroller: HTMLElement): number => {
  const head = scroller.querySelector(".tl-head");
  if (!(head instanceof HTMLElement)) throw new Error("Timeline: no header to reveal under");
  return head.offsetHeight;
};

const openingDay = (view: PlanView, today: Day): Day => {
  const starts = [...view.derived.start.values()];
  const ends = [...view.derived.end.values()];
  if (starts.length === 0 || ends.length === 0) return today;
  const first = Math.min(...starts);
  return today < first || today > Math.max(...ends) ? first : today;
};

interface Place {
  plan: PlanId;
  zoom: Zoom;
  origin: Day;
  ppd: number;
  left: number;
}

const WHEEL_STEP = 40;
const PINCH_HOLD_MS = 200;

const wheelPx = (e: WheelEvent): number =>
  e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? Math.sign(e.deltaY) * WHEEL_STEP : e.deltaMode === WheelEvent.DOM_DELTA_LINE ? e.deltaY * WHEEL_STEP : e.deltaY;

const overChart = (target: EventTarget | null): boolean => target instanceof Element && target.closest(".tl-chart, .tl-scale") !== null;

const chartLeft = (scroller: HTMLElement): number => {
  const chart = scroller.querySelector(".tl-chart");
  if (chart === null) throw new Error("Timeline: no chart to zoom at");
  return chart.getBoundingClientRect().left;
};

const gestureField = (e: Event, field: "scale" | "clientX"): number => {
  const v: unknown = field in e ? Reflect.get(e, field) : undefined;
  if (typeof v !== "number") throw new Error(`Timeline: a ${e.type} without a numeric ${field}`);
  return v;
};

const isEmptyPlan = (view: PlanView, rows: number): boolean => rows === 0 && [...view.plan.items.values()].every((i) => i.trashed);

const MODE: Readonly<Record<Handle, Mode>> = { body: "move", end: "resize", start: "start", link: "link" };

function intentOf(geo: Geometry, mode: Mode, item: ItemId, dxPx: number): Intent | null {
  if (mode === "move" || mode === "resize") return gestureIntent(geo, { kind: mode, item, dxPx });
  if (mode === "start") return startIntent(geo, item, dxPx);
  return null;
}

function landing(geo: Geometry, view: PlanView, item: ItemId, intent: Intent): { start: Day; end: Day } {
  const span = geo.span(item);
  if (span === null) throw new Error(`Timeline row ${item} has no dates`);
  const cal = geo.cal;
  if (intent.t === "move") {
    const start = intent.days >= 0 ? cal.addWork(span.start, intent.days) : cal.subWork(span.start, -intent.days);
    const milestone = itemOf(view, item).kind === "milestone";
    return { start, end: milestone ? start : cal.addWork(start, cal.workBetween(span.start, span.end) - 1) };
  }
  if (intent.t === "resize") return { start: span.start, end: cal.addWork(span.start, intent.dur - 1) };
  if (intent.t === "schedule" && intent.set.start !== undefined && intent.set.start !== null) return { start: toDay(intent.set.start), end: span.end };
  throw new Error(`Timeline: a ${intent.t} drag has no landing`);
}

export function Timeline(p: { session: PlanSession; filtered: Filtered; outline: OutlineControl; readOnly?: boolean; noneFits?: ReactNode }) {
  const readOnly = p.readOnly ?? false;
  const outline = p.outline;
  const outlineW = outline.open ? outline.width : OUTLINE_STRIP;
  const frame = useRef<HTMLDivElement>(null);
  const [snapped, setSnapped] = useState(false);
  const shut = !outline.open || snapped;
  const { view } = p.filtered.ctx;
  const { ui, setUi } = useUiValue();
  const { press, pick } = useDetail();
  const ctrlOpensMenus = readPlatform(window).os === "macos";
  const { run } = useRun(p.session);
  const [width, setWidth] = useState(0);
  const fitWidth = ui.zoom === "F" ? width : undefined;
  const week = useDevice().prefs.week;
  const style = useDateStyle();
  const geo = useMemo(() => geometry(view, ui.zoom, week, fitWidth), [view, ui.zoom, week, fitWidth]);
  const { match: fits, record } = p.filtered;
  const { others } = record;
  const { kept, follow, reveal } = ui;
  const narrowed = useMemo(() => rowFilter(view, fits, others, [kept, follow, reveal === "today" ? null : reveal]), [view, fits, others, kept, follow, reveal]);
  const rows = useMemo(() => timelineRows(view, ui.collapsed, narrowed), [view, ui.collapsed, narrowed]);
  const aside = useMemo(() => new Set(rows.filter((r) => r.aside).map((r) => r.id)), [rows]);
  const noneFits = useMemo(() => narrowed !== null && nothingFits(view, rows, narrowed), [view, rows, narrowed]);
  const marks = useMemo(() => marksOf(view), [view]);
  const query = ui.query.trim();
  const notesSeen = useNotes(p.session, query !== "");
  const session = p.session;
  const match = useMemo(() => planMatcher(view, (id) => session.note(id).toString(), query), [view, session, query, notesSeen]);
  const scroller = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const onEdge = useRef<(dx: number) => void>(() => {
    throw new Error("Timeline: an edge scroll before the chart mounted");
  });
  const place = useRef<Place | null>(null);
  const anchor = useRef<number | null>(null);
  const ppdNow = useRef(geo.ppd);
  const previewed = useRef<{ key: string; view: PlanView; label: string } | null>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);
  const [step, setStep] = useState(0);
  const [ghost, setGhost] = useState<DropGhost | null>(null);
  const [temp, setTemp] = useState<TempLink | null>(null);
  const [dragging, setDragging] = useState<ItemId | null>(null);
  const emptyPlan = isEmptyPlan(view, rows.length);
  const onlyUndated = narrowed !== null && rows.length === 0 && !emptyPlan && !noneFits;
  const empty = emptyPlan || noneFits || (onlyUndated && readOnly);
  const wasEmpty = useRef(empty);

  useLayoutEffect(() => {
    const host = frame.current;
    if (host === null) throw new Error("Timeline: no frame to watch for the outline snapping shut");
    const watch = new MutationObserver(() => flushSync(() => setSnapped(host.getAttribute(OUTLINE_SNAP) === "outline")));
    watch.observe(host, { attributes: true, attributeFilter: [OUTLINE_SNAP] });
    return () => watch.disconnect();
  }, []);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    const measure = (): void => {
      setHeight(el.clientHeight);
      if (!empty) setWidth(chartWidth(el));
    };
    measure();
    const observer = new ResizeObserver(() => {
      if (document.documentElement.classList.contains(OUTLINE_DRAGGING)) return;
      measure();
    });
    observer.observe(el);
    if (!empty) observer.observe(outlineGrid(el));
    return () => observer.disconnect();
  }, [empty, outlineW]);

  const today = toDay(view.today);
  const planId = view.plan.id;
  const opening = useMemo(() => openingDay(view, today), [view, today]);
  const fitFirst = useMemo(() => fitSpan(view).first, [view]);
  const fit = ui.zoom === "F";

  const scrollTo = (el: HTMLElement, left: number): void => {
    el.scrollLeft = Math.max(0, left);
    const at = place.current;
    if (at !== null) place.current = { ...at, left: el.scrollLeft };
  };

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    const pinned = anchor.current;
    anchor.current = null;
    const back = wasEmpty.current;
    wasEmpty.current = empty;
    if (empty) return;
    const prev = place.current;
    if (prev === null || prev.plan !== planId) el.scrollLeft = Math.max(0, fit ? geo.x(fitFirst) : geo.x(opening) - leadIn(el));
    else if (fit && (prev.zoom !== "F" || prev.origin !== geo.origin || prev.ppd !== geo.ppd)) el.scrollLeft = Math.max(0, geo.x(fitFirst));
    else if (prev.origin !== geo.origin || prev.ppd !== geo.ppd) {
      const at = pinned ?? chartWidth(el) / 2;
      const day = prev.origin + (prev.left + at) / prev.ppd;
      el.scrollLeft = Math.max(0, Math.round((day - geo.origin) * geo.ppd - at));
    } else if (back) el.scrollLeft = prev.left;
    place.current = { plan: planId, zoom: ui.zoom, origin: geo.origin, ppd: geo.ppd, left: el.scrollLeft };
  }, [planId, empty, geo, opening, fit, fitFirst, ui.zoom]);

  useLayoutEffect(() => {
    anchor.current = null;
  });

  useLayoutEffect(() => {
    ppdNow.current = geo.ppd;
  }, [geo.ppd]);

  const fitNow = fit ? geo.ppd : null;
  useLayoutEffect(() => {
    if (ui.fitPpd !== fitNow) setUi({ fitPpd: fitNow });
  }, [fitNow, ui.fitPpd, setUi]);
  useEffect(() => () => setUi({ fitPpd: null }), [setUi]);

  const zoomAt = useCallback(
    (next: Zoom, x: number): void => {
      const el = scroller.current;
      if (el === null) throw new Error("Timeline: no scroller to zoom in");
      anchor.current = x - el.scrollLeft;
      setUi({ zoom: next });
    },
    [setUi],
  );

  useEffect(() => {
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    const mac = readPlatform(window).os === "macos";
    let sum = 0;
    let pinch: { over: boolean; level: number; at: number } | null = null;
    const step = (by: 1 | -1, clientX: number): void => {
      const next = pinched(ppdNow.current, by);
      if (next === null) return;
      ppdNow.current = PPD[next];
      zoomAt(next, clientX - chartLeft(el));
    };
    const steps = (n: number, clientX: number): void => {
      const by: 1 | -1 = n > 0 ? 1 : -1;
      Array.from({ length: Math.abs(n) }).forEach(() => step(by, clientX));
    };
    const onWheel = (e: WheelEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || !overChart(e.target)) return;
      e.preventDefault();
      if (pinch !== null && e.timeStamp - pinch.at < PINCH_HOLD_MS) return;
      const delta = wheelPx(e);
      sum = Math.sign(delta) !== 0 && Math.sign(delta) !== Math.sign(sum) ? delta : sum + delta;
      const n = Math.trunc(sum / WHEEL_STEP);
      sum -= n * WHEEL_STEP;
      steps(-n, e.clientX);
    };
    const onGestureStart = (e: Event): void => {
      pinch = { over: overChart(e.target), level: 0, at: e.timeStamp };
      if (pinch.over) e.preventDefault();
    };
    const onGestureChange = (e: Event): void => {
      if (pinch === null || !pinch.over) return;
      e.preventDefault();
      const level = pinchLevel(gestureField(e, "scale"));
      const change = level - pinch.level;
      pinch.level = level;
      pinch.at = e.timeStamp;
      steps(change, gestureField(e, "clientX"));
    };
    const onGestureEnd = (e: Event): void => {
      if (pinch !== null && pinch.over) e.preventDefault();
      pinch = null;
    };
    const onBlur = (): void => {
      pinch = null;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    if (mac) {
      el.addEventListener("gesturestart", onGestureStart);
      el.addEventListener("gesturechange", onGestureChange);
      el.addEventListener("gestureend", onGestureEnd);
      window.addEventListener("blur", onBlur);
    }
    return () => {
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("gesturestart", onGestureStart);
      el.removeEventListener("gesturechange", onGestureChange);
      el.removeEventListener("gestureend", onGestureEnd);
      window.removeEventListener("blur", onBlur);
    };
  }, [zoomAt]);

  const index = useMemo(() => new Map(rows.map((r, i) => [r.id, i] as const)), [rows]);

  const stepBy = (item: ItemId, by: 1 | -1): Intent | null => {
    const it = session.view().plan.items.get(item);
    return it === undefined || it.trashed ? null : placeStep(session.view().plan, it, by, (id) => index.has(id));
  };
  const stepNow = useRef(stepBy);
  useLayoutEffect(() => {
    stepNow.current = stepBy;
  });
  const movesOf = (item: ItemId): ItemMoves => {
    const step = (by: 1 | -1) =>
      stepBy(item, by) === null
        ? null
        : () => {
            const now = stepNow.current(item, by);
            if (now === null) toast(STALE_CONFIRM, "bad");
            else run(now, WITH_UNDO);
          };
    return { up: step(-1), down: step(1) };
  };
  const rowMenu = useRowMenu(session, true, movesOf);

  useLayoutEffect(() => {
    if (reveal === null) return;
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    if (reveal === "today") {
      if (!empty) scrollTo(el, geo.x(today) - leadIn(el));
      setUi({ reveal: null });
      return;
    }
    const at = index.get(reveal);
    if (at === undefined) throw new Error(`Timeline: no row for ${reveal} to reveal`);
    el.scrollTop = at * ROW;
    setScrollTop(el.scrollTop);
    const span = geo.span(reveal);
    if (span !== null) scrollTo(el, geo.x(span.start) - leadIn(el));
    setUi({ reveal: null });
  }, [reveal, index, geo, today, empty, setUi]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    setStep(scrollStep(el.scrollLeft));
  });

  useEffect(() => {
    if (follow === null) return;
    const el = scroller.current;
    if (el === null) throw new Error("Timeline: no scroller");
    const at = index.get(follow);
    if (at === undefined) throw new Error(`Timeline: no row for ${follow} to keep in view`);
    const top = at * ROW;
    const shown = el.clientHeight - headHeight(el) - clearBelow(el);
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + shown) el.scrollTop = Math.min(top, top + ROW - shown);
    setScrollTop(el.scrollTop);
    const span = geo.span(follow);
    if (span !== null) {
      const x0 = geo.x(span.start);
      const x1 = geo.x(span.end) + geo.ppd;
      if (x1 <= el.scrollLeft || x0 >= el.scrollLeft + chartWidth(el)) scrollTo(el, x0 - leadIn(el));
    }
    setUi({ follow: null });
  }, [follow, index, geo, setUi]);

  const [edge] = useState(() => {
    const el = (): HTMLElement => {
      if (scroller.current === null) throw new Error("Timeline: no scroller to scroll at its edge");
      return scroller.current;
    };
    return new EdgeScroll({ scroller: el, box: () => edgeBox(el()) });
  });
  useEffect(() => () => edge.stop(), [edge]);

  const cancel = (): void => {
    edge.stop();
    drag.current = null;
    previewed.current = null;
    setGhost(null);
    setTemp(null);
    setDragging(null);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || drag.current === null) return;
      e.preventDefault();
      cancel();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const [first, last] = visibleRange(Math.min(scrollTop, Math.max(0, rows.length * ROW - height)), height, rows.length);
  const days = drawnDays(geo, step, width);
  const mounted: Placed[] = rows.slice(first, last).map((row, i) => ({ row, index: first + i }));
  const source = temp === null ? undefined : index.get(temp.item);
  const linked: Placed[] = source === undefined || (source >= first && source < last) ? [] : [{ row: rows[source], index: source }];
  const drawn = source !== undefined && source < first ? [...linked, ...mounted] : [...mounted, ...linked];
  const indexOf = (id: ItemId): number => (aside.has(id) ? -1 : (index.get(id) ?? -1));

  const chartPoint = (at: Point): Point => {
    const chart = scroller.current?.querySelector(".tl-chart") ?? null;
    if (chart === null) throw new Error("Timeline: no chart");
    const r = chart.getBoundingClientRect();
    return { x: at.x - r.left, y: at.y - r.top };
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === "touch" || e.button !== 0 || (ctrlOpensMenus && e.ctrlKey) || !(e.target instanceof Element)) return;
    const down = { x: e.clientX, y: e.clientY };
    const nub = e.target.closest("[data-nub]");
    const bar = e.target.closest("[data-bar]");
    if (e.target.closest("[data-aside]") !== null) {
      drag.current = null;
      return;
    }
    const group = e.target.closest("[data-gbar]");
    if (group instanceof HTMLElement && group.dataset.gbar !== undefined) {
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      drag.current = { mode: "select", item: group.dataset.gbar, down, at: down, from: down, scrolled: 0 };
      return;
    }
    if (nub === null && bar === null) {
      drag.current = e.target.closest(".tl-chart") === null ? null : { mode: "blank", item: null, down, at: down, from: down, scrolled: 0 };
      return;
    }
    const id = nub instanceof HTMLElement ? nub.dataset.nub : bar instanceof HTMLElement ? bar.dataset.bar : undefined;
    if (id === undefined) throw new Error("Timeline: a bar or nub without an item id");
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const handle = e.target.closest("[data-h]");
    const side = handle instanceof HTMLElement ? handle.dataset.h : undefined;
    const mode: Mode = readOnly ? "select" : nub !== null ? "link" : side === "l" ? "start" : side === "r" ? "resize" : "move";
    drag.current = { mode, item: id, down, at: down, from: chartPoint(down), scrolled: 0 };
    if (mode !== "select") edge.start(down, mode === "link" ? ["x", "y"] : ["x"], (dx) => onEdge.current(dx));
  };

  const previewLabel = (intent: Intent): string => {
    const key = JSON.stringify(intent);
    if (previewed.current !== null && previewed.current.key === key && previewed.current.view === view) return previewed.current.label;
    const label = ((): string => {
      try {
        return TEXT.moves(p.session.preview(intent).itemsChanged);
      } catch (e) {
        if (e instanceof Refused) return e.message;
        throw e;
      }
    })();
    previewed.current = { key, view, label };
    return label;
  };

  const carriedBy = (item: ItemId, intent: Intent): { ids: readonly ItemId[]; days: number } | null => {
    const ids = intent.t === "move" && pick !== null ? carriedWith(pick.picks, item) : null;
    return ids === null || intent.t !== "move" ? null : { ids, days: intent.days };
  };

  const withPicks = (item: ItemId, intent: Intent): Intent => {
    const set = carriedBy(item, intent);
    if (set === null) return intent;
    const whole = bulkMove(view, set.ids, set.days).intent;
    if (whole === null) throw new Error(`Timeline: nothing picked with ${item} has dates`);
    return whole;
  };

  const land = (item: ItemId, intent: Intent): Built | null => {
    const set = carriedBy(item, intent);
    return set === null ? run(intent, WITH_UNDO) : runBulk(p.session, run, set.ids, { t: "move", days: set.days });
  };

  const show = (item: ItemId, mode: Mode, dx: number, from: Point, at: Point, lifted: boolean): void => {
    const index = indexOf(item);
    if (index < 0) {
      cancel();
      return;
    }
    if (mode === "link") {
      setTemp({ item, x0: from.x, y0: from.y, x1: at.x, y1: at.y });
      return;
    }
    setDragging(lifted || Math.abs(dx) >= 4 ? item : null);
    const intent = intentOf(geo, mode, item, dx);
    if (intent === null) {
      setGhost(null);
      return;
    }
    const span = landing(geo, view, item, intent);
    const milestone = itemOf(view, item).kind === "milestone";
    const left = milestone ? geo.x(span.start) + geo.ppd / 2 - 7 : geo.x(span.start);
    const width = milestone ? 14 : geo.x(span.end) - geo.x(span.start) + geo.ppd;
    setGhost({ item, left, width, top: index * ROW + 8, label: previewLabel(withPicks(item, intent)) });
  };

  const follows = (d: Drag): void => {
    if (d.item === null || d.mode === "select" || d.mode === "blank") return;
    show(d.item, d.mode, d.at.x - d.down.x + d.scrolled, d.from, chartPoint(d.at), false);
  };

  useLayoutEffect(() => {
    onEdge.current = (dx) => {
      const d = drag.current;
      if (d === null) throw new Error("Timeline: an edge scroll without a drag");
      d.scrolled += dx;
      follows(d);
    };
  });

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const d = drag.current;
    if (d === null) return;
    d.at = { x: e.clientX, y: e.clientY };
    follows(d);
    edge.move(d.at);
  };

  const touch: TouchHost = {
    has: (item) => indexOf(item) >= 0,
    pick: (item, handle) => {
      if (handle !== "link") setDragging(item);
    },
    drag: (item, handle, dx, from, at) => show(item, MODE[handle], dx, from, at, true),
    menu: (item, bar, at) => rowMenu.open(item, bar, at),
    drop: (item, handle, dx, target, rest) => {
      cancel();
      const intent =
        handle === "link" ? gestureIntent(geo, { kind: "link", item, dxPx: dx, target: target ?? undefined }) : intentOf(geo, MODE[handle], item, dx);
      if (intent === null && rest !== null && handle !== "link") {
        rowMenu.open(item, rest.bar, rest.at);
        return;
      }
      if (intent !== null && (handle === "link" ? run(intent) : land(item, intent)) !== null) haptic("light");
    },
    clear: cancel,
    edgeStart: (from, handle, moved) => edge.start(from, handle === "link" ? ["x", "y"] : ["x"], moved),
    edgeMove: (at) => edge.move(at),
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType === "touch") return;
    const d = drag.current;
    cancel();
    if (d === null) return;
    const up = { x: e.clientX, y: e.clientY };
    const click = d.scrolled === 0 && isClick(d.down, up);
    if (d.mode === "blank") {
      if (click && !ui.selecting) setUi({ selected: null });
      return;
    }
    if (d.item === null || indexOf(d.item) < 0) return;
    if (d.mode === "link") {
      const hit = document.elementFromPoint(up.x, up.y);
      const target = hit === null ? null : hit.closest("[data-bar],[data-row]");
      const under = hit === null || hit.closest(".tl-chart") === null ? null : rowAt(mounted, chartPoint(up).y);
      const to = target instanceof HTMLElement ? (target.dataset.bar ?? target.dataset.row) : under === null ? undefined : under.row.id;
      const intent = gestureIntent(geo, { kind: "link", item: d.item, dxPx: up.x - d.down.x, target: to });
      if (intent !== null) run(intent);
      else if (click) press({ item: d.item, x: up.x, y: up.y, at: performance.now() }, keysOf(e));
      return;
    }
    if (click) {
      press({ item: d.item, x: up.x, y: up.y, at: performance.now() }, keysOf(e));
      return;
    }
    const intent = intentOf(geo, d.mode, d.item, up.x - d.down.x + d.scrolled);
    if (intent !== null) land(d.item, intent);
  };

  const { open: outlineOpen, phone, stored: outlineStored, onCommit: commitOutline } = outline;
  const strip = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const button = strip.current;
    if (outlineOpen || button === null) return;
    const host = frame.current;
    if (host === null) throw new Error("Timeline: no frame");
    const grid = host.querySelector(`#${OUTLINE_ID}`);
    if (grid !== null && grid.contains(document.activeElement)) button.focus({ preventScroll: true });
  }, [outlineOpen, empty]);
  const hideOutline = useMemo(
    () => (phone && outlineOpen ? () => commitOutline({ open: false, w: outlineStored }) : null),
    [phone, outlineOpen, outlineStored, commitOutline],
  );

  return (
    <div className={["tl-frame", ...(pick === null ? [] : ["rows-pick"]), ...(pick?.active === true ? ["picking"] : [])].join(" ")} ref={frame} data-outline={outline.open ? "open" : "collapsed"} style={{ "--grid-w": `${outlineW}px` }}>
      <div
        className="tl-scroll"
        ref={scroller}
        style={shut && !empty ? { marginLeft: OUTLINE_STRIP } : undefined}
        onScroll={(e) => {
          const el = e.currentTarget;
          setScrollTop(el.scrollTop);
          setStep(scrollStep(el.scrollLeft));
          const at = place.current;
          if (at !== null && !empty) place.current = { ...at, left: el.scrollLeft };
        }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={(e) => {
          if (e.pointerType !== "touch") cancel();
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerType !== "touch" && drag.current !== null) cancel();
        }}
      >
        {emptyPlan ? (
          <p className="tl-empty">{EMPTY_PLAN}</p>
        ) : noneFits ? (
          (p.noneFits ?? <NoneFits />)
        ) : empty ? (
          <NoneFits text={ONLY_UNDATED_FIT} />
        ) : (
          <div className="tl-canvas" style={{ width: shut ? `${geo.width}px` : `calc(var(--grid-w) + ${geo.width}px)` }}>
            <Scale geo={geo} from={days.from} to={days.to} today={today} missing={view.derived.missingYears} onHide={hideOutline} />
            <div className="tl-body">
              <Grid id={OUTLINE_ID} mounted={mounted} count={rows.length} view={view} geo={geo} marks={marks} ui={ui} setUi={setUi} match={match} phone={outline.phone} menu={rowMenu} />
              <Chart
                view={view}
                geo={geo}
                days={days}
                zoom={ui.zoom}
                outlineOpen={outline.open}
                ui={ui}
                setUi={setUi}
                zoomAt={zoomAt}
                mounted={drawn}
                index={index}
                aside={aside}
                range={[first, last]}
                count={rows.length}
                marks={marks}
                readOnly={readOnly}
                dragging={dragging}
                ghost={ghost}
                temp={temp}
                touch={touch}
                match={match}
                style={style}
              />
            </div>
          </div>
        )}
      </div>
      {!empty && onlyUndated && (
        <div className="tl-over">
          <NoneFits text={ONLY_UNDATED_FIT} />
        </div>
      )}
      {!empty && outline.open && !outline.phone && (
        <PaneDivider
          pane="outline"
          side="start"
          label={TEXT.resizeOutline}
          controls={OUTLINE_ID}
          className="outline-resizer"
          draggingClass={OUTLINE_DRAGGING}
          cssVar="--grid-w"
          host={frame}
          width={outline.width}
          stored={outline.stored}
          min={outline.min}
          max={outline.max}
          def={outline.def}
          onCommit={outline.onCommit}
        />
      )}
      {!empty && !outline.open && (
        <button
          ref={strip}
          type="button"
          className="outline-strip"
          aria-label={TEXT.showOutline}
          aria-controls={OUTLINE_ID}
          title={TEXT.showOutline}
          onClick={() => outline.onCommit({ open: true, w: outline.stored })}
        >
          ›
        </button>
      )}
      {rowMenu.node}
    </div>
  );
}

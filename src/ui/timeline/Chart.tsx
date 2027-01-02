import { memo, useEffect, useLayoutEffect, useRef, useState, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from "react";
import { haptic } from "../../services/haptics";
import { fmtShort, toDay, toIso, type DateStyle, type Day } from "../../domain/dates";
import { linkKey, type Item, type ItemId } from "../../domain/model";
import { liveLinks } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { toast } from "../../design/ui/Toast";
import { useBackLayer } from "../common/dismiss";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import type { Matcher } from "../search/match";
import type { SetUi, UiState, Zoom } from "../state";
import { useDetail } from "../detail/DetailContext";
import { keysOf } from "../pick/PickBox";
import { NO_PICKS, type PressKeys } from "../pick/picks";
import { pinched, PPD, ROW, WEEK_TICKS_PPD, type DaySpan, type Geometry } from "./geometry";
import type { Marks, Placed } from "./Grid";
import { linkPath, type End } from "./linkPath";
import { dayLabel } from "./dayText";
import { HoldGesture, type HoldEvent } from "../board/hold";
import { SLOP_PX, TouchGesture, type GestureEvent, type Handle, type Sample } from "./touch";

export interface Point {
  x: number;
  y: number;
}

export interface TouchHost {
  has(item: ItemId): boolean;
  pick(item: ItemId, handle: Handle): void;
  drag(item: ItemId, handle: Handle, dx: number, from: Point, at: Point): void;
  drop(item: ItemId, handle: Handle, dx: number, target: ItemId | null, rest: { bar: HTMLElement; at: Point } | null): void;
  menu(item: ItemId, bar: HTMLElement, at: Point): void;
  clear(): void;
  edgeStart(from: Point, handle: Handle, moved: () => void): void;
  edgeMove(at: Point): void;
}

const TEXT = T.timeline;

const HIT_PX = 44;
const HANDLE_INSIDE_PX = 14;

export interface DropGhost {
  item: ItemId;
  left: number;
  width: number;
  top: number;
  label: string;
}

export interface TempLink {
  item: ItemId;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

const MS_HALF = 7;
const GROUP_LABEL_GAP = 10;

const fmt = (d: Day, style: DateStyle): string => fmtShort(toIso(d), style);

const classes = (...names: readonly (string | false)[]): string => names.filter((n): n is string => n !== false).join(" ");

export const itemOf = (view: PlanView, id: ItemId): Item => {
  const item = view.plan.items.get(id);
  if (item === undefined) throw new Error(`Timeline row ${id} is not in the plan`);
  return item;
};

const spanOf = (geo: Geometry, id: ItemId): { start: Day; end: Day } => {
  const span = geo.span(id);
  if (span === null) throw new Error(`Timeline row ${id} has no dates`);
  return span;
};

function endOf(geo: Geometry, item: Item, y: number): End {
  const span = spanOf(geo, item.id);
  if (item.kind === "milestone") {
    const c = geo.x(span.start) + geo.ppd / 2;
    return { x0: c - MS_HALF, x1: c + MS_HALF, y };
  }
  return { x0: geo.x(span.start), x1: geo.x(span.end) + geo.ppd, y };
}

interface ChartProps {
  view: PlanView;
  geo: Geometry;
  days: DaySpan;
  zoom: Zoom;
  outlineOpen: boolean;
  ui: UiState;
  setUi: SetUi;
  zoomAt(next: Zoom, x: number): void;
  mounted: readonly Placed[];
  index: ReadonlyMap<ItemId, number>;
  aside: ReadonlySet<ItemId>;
  range: readonly [number, number];
  count: number;
  marks: Marks;
  readOnly: boolean;
  dragging: ItemId | null;
  ghost: DropGhost | null;
  temp: TempLink | null;
  touch: TouchHost;
  match: Matcher | null;
  style: DateStyle;
}

const barRowAt = (mounted: readonly Placed[], y: number): Placed | null => {
  const index = Math.floor(y / ROW);
  const m = mounted.find((r) => r.index === index);
  return m === undefined || (m.row.kind !== "task" && m.row.kind !== "milestone") ? null : m;
};

export const rowAt = (mounted: readonly Placed[], y: number): Placed | null => {
  const m = barRowAt(mounted, y);
  return m === null || m.row.aside ? null : m;
};

function zoneOf(geo: Geometry, kind: "task" | "milestone", id: ItemId, x: number): Handle | null {
  const span = spanOf(geo, id);
  if (kind === "milestone") return Math.abs(x - (geo.x(span.start) + geo.ppd / 2)) < HIT_PX / 2 ? "body" : null;
  const x0 = geo.x(span.start);
  const x1 = geo.x(span.end) + geo.ppd;
  if (x1 - x0 < HIT_PX) {
    if (x >= x0 - HIT_PX / 2 && x < x0) return "start";
    if (x >= x0 && x < x1) return "body";
    if (x >= x1 && x < x1 + HIT_PX / 2) return "end";
    return null;
  }
  const inside = Math.min(HANDLE_INSIDE_PX, Math.floor((x1 - x0) / 4));
  const outside = HIT_PX - inside;
  if (x >= x0 - outside && x < x0 + inside) return "start";
  if (x >= x1 - inside && x < x1 + outside) return "end";
  if (x >= x0 + inside && x < x1 - inside) return "body";
  return null;
}

function touchHit(mounted: readonly Placed[], geo: Geometry, target: EventTarget, at: Point): { item: ItemId; handle: Handle } | null {
  if (!(target instanceof Element)) throw new Error("Timeline: a touch target that is not an element");
  const nub = target.closest("[data-nub]");
  if (nub instanceof HTMLElement && nub.dataset.nub !== undefined) return { item: nub.dataset.nub, handle: "link" };
  const row = rowAt(mounted, at.y);
  if (row !== null) {
    const kind = row.row.kind === "milestone" ? "milestone" : "task";
    const zone = zoneOf(geo, kind, row.row.id, at.x);
    if (zone !== null) return { item: row.row.id, handle: zone };
  }
  const bar = target.closest("[data-bar]");
  return bar instanceof HTMLElement && bar.dataset.bar !== undefined ? { item: bar.dataset.bar, handle: "body" } : null;
}

function onAside(mounted: readonly Placed[], geo: Geometry, target: EventTarget, at: Point): boolean {
  if (target instanceof Element && target.closest("[data-aside]") !== null) return true;
  const m = barRowAt(mounted, at.y);
  return m !== null && m.row.aside && zoneOf(geo, m.row.kind === "milestone" ? "milestone" : "task", m.row.id, at.x) !== null;
}

function groupAt(mounted: readonly Placed[], geo: Geometry, at: Point): ItemId | null {
  const index = Math.floor(at.y / ROW);
  const m = mounted.find((r) => r.index === index);
  if (m === undefined || m.row.kind !== "group") return null;
  const span = geo.span(m.row.id);
  return span !== null && at.x >= geo.x(span.start) && at.x < geo.x(span.end) + geo.ppd ? m.row.id : null;
}

const BARS = "[data-bar], [data-gbar]";

const barId = (bar: HTMLElement): ItemId => {
  const id = bar.dataset.bar ?? bar.dataset.gbar;
  if (id === undefined) throw new Error("Timeline: a bar without an item id");
  return id;
};

const timer = (ms: number, fn: () => void): (() => void) => {
  const id = setTimeout(fn, ms);
  return () => clearTimeout(id);
};

function useTouch(p: ChartProps): {
  root: RefObject<HTMLDivElement | null>;
  handlers: {
    onPointerDown(e: ReactPointerEvent<HTMLDivElement>): void;
    onPointerMove(e: ReactPointerEvent<HTMLDivElement>): void;
    onPointerUp(e: ReactPointerEvent<HTMLDivElement>): void;
    onPointerCancel(e: ReactPointerEvent<HTMLDivElement>): void;
    onLostPointerCapture(e: ReactPointerEvent<HTMLDivElement>): void;
    onContextMenu(e: ReactMouseEvent<HTMLDivElement>): void;
  };
} {
  const root = useRef<HTMLDivElement>(null);
  const picked = useRef<ItemId | null>(null);
  const downs = useRef(new Map<number, Point>());
  const last = useRef<{ from: Point; at: Point } | null>(null);
  const finger = useRef<{ pointer: number; at: Point; t: number } | null>(null);
  const gesture = useRef<TouchGesture | null>(null);
  const handle = useRef<(events: readonly GestureEvent[]) => void>(() => {
    throw new Error("Timeline: a touch gesture before the chart mounted");
  });
  const reset = useRef<(g: TouchGesture) => void>(() => {
    throw new Error("Timeline: a touch reset before the chart mounted");
  });
  const allowPickup = !p.readOnly;
  const { setUi, touch, zoomAt } = p;
  const { press } = useDetail();
  const strayed = useRef(false);
  const still = useRef<{ gesture: HoldGesture; item: ItemId } | null>(null);
  const resting = useRef(false);
  const swallowed = useRef(false);
  const group = useRef<ItemId | null>(null);
  const lifted = useRef<{ x: number; y: number; keys: PressKeys } | null>(null);
  const ppd = p.geo.ppd;
  const ppdNow = useRef(ppd);

  useLayoutEffect(() => {
    ppdNow.current = ppd;
  }, [ppd]);

  const live = (): TouchGesture => {
    const g = gesture.current;
    if (g === null) throw new Error("Timeline: no touch recogniser");
    return g;
  };

  const pointOf = (at: Point): Point => {
    const el = root.current;
    if (el === null) throw new Error("Timeline: no chart to place a touch on");
    const r = el.getBoundingClientRect();
    return { x: at.x - r.left, y: at.y - r.top };
  };
  const dragged = (pointer: number): void => {
    const f = finger.current;
    const from = downs.current.get(pointer);
    if (f === null || from === undefined) throw new Error(`Timeline: no finger ${pointer} on the chart`);
    const at = pointOf(f.at);
    last.current = { from, at };
    handle.current(live().move({ pointer, x: at.x, y: at.y, t: f.t }));
  };
  const follow = (pointer: number): void => {
    if (finger.current?.pointer !== pointer) throw new Error(`Timeline: an edge scroll without finger ${pointer}`);
    dragged(pointer);
  };

  const stray = (from: Point, at: Point): void => {
    if (Math.hypot(at.x - from.x, at.y - from.y) > SLOP_PX) strayed.current = true;
  };
  const barOf = (item: ItemId): HTMLElement => {
    const bar = [...(root.current?.querySelectorAll<HTMLElement>(BARS) ?? [])].find((b) => barId(b) === item);
    if (bar === undefined) throw new Error(`Timeline: no bar of ${item} to open a menu at`);
    return bar;
  };
  const onStill = (events: readonly HoldEvent[]): void =>
    events.forEach((ev) => {
      if (ev.k !== "held") return;
      resting.current = true;
      haptic("medium");
    });
  const holdStill = (item: ItemId | null, s: Sample): void => {
    if (downs.current.size === 1) {
      resting.current = false;
      still.current = item === null ? null : { gesture: new HoldGesture({ schedule: timer, emit: onStill }), item };
    }
    still.current?.gesture.down(s);
  };
  const letStill = (): void => {
    still.current?.gesture.cancelAll();
    still.current = null;
    resting.current = false;
  };

  useEffect(
    () => () => {
      still.current?.gesture.cancelAll();
      still.current = null;
    },
    [],
  );

  useLayoutEffect(() => {
    reset.current = (g) => {
      letStill();
      [...downs.current.keys()].forEach((id) => g.cancel(id));
      downs.current.clear();
      last.current = null;
      picked.current = null;
      touch.clear();
    };
    handle.current = (events) =>
      events.forEach((ev) => {
        if (ev.k === "zoom") {
          const next = pinched(ppdNow.current, ev.step);
          if (next === null) return;
          ppdNow.current = PPD[next];
          zoomAt(next, ev.x);
        } else if (ev.k === "cancel") {
          picked.current = null;
          touch.clear();
        } else if (ev.k === "tap") {
          const up = lifted.current;
          const item = ev.item ?? group.current;
          if (item === null) {
            if (!swallowed.current && !p.ui.selecting) setUi({ selected: null });
          } else if (!touch.has(item)) reset.current(live());
          else if (up === null) throw new Error(`Timeline: a tap on ${item} with no pointer-up point`);
          else press({ item, x: up.x, y: up.y, at: performance.now() }, up.keys);
        } else if (!touch.has(ev.item)) {
          reset.current(live());
        } else if (ev.k === "pickup") {
          haptic("medium");
          strayed.current = false;
          picked.current = ev.item;
          touch.pick(ev.item, ev.handle);
          const f = finger.current;
          if (f === null) throw new Error("Timeline: a pickup with no finger down");
          touch.edgeStart(f.at, ev.handle, () => follow(f.pointer));
        } else if (ev.k === "drag") {
          const l = last.current;
          if (l === null) throw new Error("Timeline: a touch drag with no position");
          stray(l.from, l.at);
          if (strayed.current || ev.handle === "link") touch.drag(ev.item, ev.handle, ev.dx, l.from, l.at);
        } else {
          picked.current = null;
          const up = lifted.current;
          touch.drop(ev.item, ev.handle, ev.dx, ev.target, strayed.current || up === null ? null : { bar: barOf(ev.item), at: { x: up.x, y: up.y } });
        }
      });
  });

  useLayoutEffect(() => {
    const g = new TouchGesture({ allowPickup, schedule: timer, emit: (events) => handle.current(events) });
    gesture.current = g;
    return () => {
      gesture.current = null;
      reset.current(g);
    };
  }, [allowPickup]);

  useLayoutEffect(() => {
    const item = picked.current;
    if (item !== null && !touch.has(item)) reset.current(live());
  });

  useBackLayer(root, p.dragging !== null || p.ghost !== null || p.temp !== null, () => reset.current(live()));

  useEffect(() => {
    const onEscape = (e: KeyboardEvent): void => {
      if (e.key !== "Escape" || picked.current === null) return;
      e.preventDefault();
      reset.current(live());
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, []);

  useEffect(() => {
    const el = root.current;
    if (el === null) throw new Error("Timeline: no chart");
    const onTouchMove = (e: TouchEvent): void => {
      if (picked.current !== null || resting.current) e.preventDefault();
    };
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => el.removeEventListener("touchmove", onTouchMove);
  }, []);

  const sample = (e: ReactPointerEvent<HTMLDivElement>, at: Point): Sample => ({ pointer: e.pointerId, x: at.x, y: at.y, t: e.timeStamp });
  const ended = (pointer: number): void => {
    downs.current.delete(pointer);
    if (downs.current.size === 0) last.current = null;
  };
  const lost = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (e.pointerType !== "touch") return;
    letStill();
    const events = live().cancel(e.pointerId);
    ended(e.pointerId);
    handle.current(events);
  };

  return {
    root,
    handlers: {
      onPointerDown: (e) => {
        if (e.pointerType !== "touch") return;
        const g = live();
        if (e.isPrimary && downs.current.size > 0) reset.current(g);
        const client = { x: e.clientX, y: e.clientY };
        const at = pointOf(client);
        finger.current = { pointer: e.pointerId, at: client, t: e.timeStamp };
        downs.current.set(e.pointerId, at);
        swallowed.current = onAside(p.mounted, p.geo, e.target, at);
        group.current = groupAt(p.mounted, p.geo, at);
        const hit = touchHit(p.mounted, p.geo, e.target, at);
        holdStill(hit === null ? group.current : allowPickup ? null : hit.item, sample(e, at));
        handle.current(g.down(sample(e, at), hit));
      },
      onPointerMove: (e) => {
        if (e.pointerType !== "touch" || !downs.current.has(e.pointerId)) return;
        const client = { x: e.clientX, y: e.clientY };
        finger.current = { pointer: e.pointerId, at: client, t: e.timeStamp };
        still.current?.gesture.move(sample(e, pointOf(client)));
        dragged(e.pointerId);
        if (picked.current !== null) touch.edgeMove(client);
      },
      onPointerUp: (e) => {
        if (e.pointerType !== "touch") return;
        const at = pointOf({ x: e.clientX, y: e.clientY });
        lifted.current = { x: e.clientX, y: e.clientY, keys: keysOf(e) };
        const rest = still.current;
        const rested = resting.current;
        const asked = rest !== null && rest.gesture.up(sample(e, at)).some((ev) => ev.k === "menu");
        letStill();
        if (rest !== null && rested) {
          live().cancel(e.pointerId);
          ended(e.pointerId);
          if (asked && !touch.has(rest.item)) toast(STALE_CONFIRM, "bad");
          else if (asked) touch.menu(rest.item, barOf(rest.item), { x: e.clientX, y: e.clientY });
          return;
        }
        const from = downs.current.get(e.pointerId);
        if (from !== undefined) stray(from, at);
        const events = live().up(sample(e, at), rowAt(p.mounted, at.y)?.row.id ?? null);
        ended(e.pointerId);
        handle.current(events);
      },
      onPointerCancel: lost,
      onLostPointerCapture: lost,
      onContextMenu: (e) => {
        const bar = e.target instanceof Element ? e.target.closest<HTMLElement>(BARS) : null;
        if (bar === null) return;
        e.preventDefault();
        if (downs.current.size === 0) touch.menu(barId(bar), bar, { x: e.clientX, y: e.clientY });
      },
    },
  };
}

const Shading = memo(function Shading(p: { geo: Geometry; from: Day; to: Day }) {
  const { geo, from, to } = p;
  return (
    <>
      {Array.from({ length: to - from }, (_, i) => from + i).flatMap((d) => {
        const off = geo.cal.off(d);
        if (off !== null) {
          return [<div key={d} className={off.origin === "closure" ? "tl-off closure" : "tl-off hol"} style={{ left: geo.x(d), width: geo.ppd }} title={off.name} />];
        }
        if (geo.cal.isWork(d) || geo.ppd < WEEK_TICKS_PPD) return [];
        return [<div key={d} className="tl-off" style={{ left: geo.x(d), width: geo.ppd }} />];
      })}
    </>
  );
});

function Links(p: ChartProps & { height: number }) {
  const { geo, view } = p;
  const [first, last] = p.range;
  const rowOf = (id: ItemId): number | null => {
    const index = p.index.get(id);
    return index === undefined || geo.span(id) === null ? null : index;
  };
  const endAt = (id: ItemId, index: number): End => endOf(geo, itemOf(view, id), index * ROW + ROW / 2);
  const paths = liveLinks(view.plan).flatMap((l) => {
    const from = rowOf(l.from);
    const to = rowOf(l.to);
    if (from === null || to === null || Math.max(from, to) < first || Math.min(from, to) >= last) return [];
    const pred = endAt(l.from, from);
    const succ = endAt(l.to, to);
    const key = linkKey(l.from, l.to);
    const bad = p.marks.badLinks.has(key);
    const hot = p.ui.selected === l.from || p.ui.selected === l.to;
    const names = classes(bad ? "bad" : hot && "hot", (p.aside.has(l.from) || p.aside.has(l.to)) && "aside");
    return [
      <path
        key={key}
        className={names === "" ? undefined : names}
        d={linkPath(l.type, pred, succ)}
        markerEnd={`url(#${bad ? "arrBad" : hot ? "arrHot" : "arr"})`}
      />,
    ];
  });
  const marker = (id: string, tone: "hot" | "bad" | undefined) => (
    <marker id={id} className={tone} viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
      <path d="M0,0 L8,4 L0,8 z" />
    </marker>
  );
  return (
    <svg className="tl-links" width={geo.width} height={p.height} aria-hidden="true">
      <defs>
        {marker("arr", undefined)}
        {marker("arrHot", "hot")}
        {marker("arrBad", "bad")}
      </defs>
      {paths}
      {p.temp !== null && <path className="temp" d={`M${p.temp.x0},${p.temp.y0} L${p.temp.x1},${p.temp.y1}`} />}
    </svg>
  );
}

function titleOf(p: ChartProps, item: Item, start: Day, end: Day): string {
  const shownFrom = p.marks.dayoff.get(item.id);
  if (shownFrom !== undefined) return T.choices.fix.dayOff(dayLabel(shownFrom, p.style));
  const early = p.marks.early.get(item.id);
  if (early !== undefined && early.doneOrDoing) {
    const pred = p.view.plan.items.get(early.pred);
    if (pred === undefined) throw new Error(`Conflict predecessor ${early.pred} is not in the plan`);
    return TEXT.early(early.type, pred.name);
  }
  if (item.kind === "milestone") return TEXT.milestone(item.name, dayLabel(start, p.style));
  return TEXT.bar(item.name, fmt(start, p.style), fmt(end, p.style), p.geo.cal.workBetween(start, end));
}

function BarLabel(p: { left: number; top: number; bar: number; fit: boolean; faint: "aside" | "dimmed" | false; children: ReactNode }) {
  const label = useRef<HTMLDivElement>(null);
  const [narrow, setNarrow] = useState(false);
  const { bar, fit } = p;
  useLayoutEffect(() => {
    const el = label.current;
    if (el === null) throw new Error("Timeline: no bar label to measure");
    setNarrow(fit && bar < el.offsetWidth);
  });
  return (
    <div ref={label} className={classes("bar-label", narrow && "hidden", p.faint)} style={{ left: p.left, top: p.top }}>
      {p.children}
    </div>
  );
}

function Bar(p: ChartProps & { placed: Placed; picks: ReadonlySet<ItemId>; slip: ReadonlyMap<ItemId, number> | null }) {
  const { geo, view } = p;
  const { row, index } = p.placed;
  const y = index * ROW;
  const item = itemOf(view, row.id);
  if (row.kind === "ghost") return null;
  if (row.kind === "group") {
    const group = geo.span(row.id);
    if (group === null) return null;
    const left = geo.x(group.start);
    const width = geo.x(group.end) - left + geo.ppd;
    return (
      <>
        <div className="gbar" data-gbar={row.id} style={{ left, width, top: y + 14 }} />
        {!p.outlineOpen && (
          <div className="bar-label group-label" data-group-label={row.id} style={{ left: left + width + GROUP_LABEL_GAP, top: y + 8 }}>
            {item.name}
          </div>
        )}
      </>
    );
  }
  const span = spanOf(geo, row.id);
  const status = view.derived.status.get(row.id);
  const done = status === "done";
  const late = view.derived.late.has(row.id);
  const conflict = p.marks.early.has(row.id);
  const faint = row.aside ? "aside" : p.match !== null && !p.match(row.id) && "dimmed";
  const id = row.aside ? { "data-aside": row.id } : { "data-bar": row.id };
  const still = p.readOnly || row.aside;
  const shared = [
    done && "done",
    conflict && "conflict",
    (p.ui.selected === row.id || p.picks.has(row.id)) && "selected",
    p.picks.has(row.id) && "picked",
    view.held.has(row.id) && "held",
    p.marks.dayoff.has(row.id) && "dayoff",
    p.dragging === row.id && "dragging",
    faint,
  ];
  const slip = p.slip === null ? undefined : p.slip.get(row.id);
  const extra: ReactNode[] = [
    conflict ? (
      <span key="c" className="bad">
        {TEXT.tooEarly}
      </span>
    ) : late ? (
      <span key="l" className="warn">
        {TEXT.late}
      </span>
    ) : null,
    slip !== undefined && slip !== 0 ? (
      <span key="s" className="meta">
        {TEXT.slip(slip)}
      </span>
    ) : null,
  ];
  const title = titleOf(p, item, span.start, span.end);
  const nub = still ? null : <span className="nub" data-nub={row.id} />;
  if (row.kind === "milestone") {
    const x = geo.x(span.start) + geo.ppd / 2;
    return (
      <>
        <div className={classes("ms", ...shared)} {...id} style={{ left: x, top: y + 10 }} title={title}>
          {nub}
        </div>
        <div className={classes("bar-label", faint)} style={{ left: x + 18, top: y + 8 }}>
          {item.name}
          <span className="meta">{fmt(span.start, p.style)}</span>
          {extra}
        </div>
      </>
    );
  }
  const x = geo.x(span.start);
  const w = geo.x(span.end) - x + geo.ppd;
  if (item.schedule === null) throw new Error(`Timeline row ${row.id} has no schedule`);
  const progress = item.schedule.progress;
  const meta = done ? TEXT.done : progress > 0 ? TEXT.progress(progress) : "";
  return (
    <>
      <div className={classes("bar", late && "late", ...shared)} {...id} style={{ left: x, width: w, top: y + 8 }} title={title}>
        <div className="fill" style={{ width: `${done ? 0 : progress}%` }} />
        {!still && <span className="h l" data-h="l" />}
        {!still && <span className="h r" data-h="r" />}
        {nub}
      </div>
      <BarLabel left={x + w + 22} top={y + 8} bar={w} fit={p.zoom === "F"} faint={faint}>
        {item.name}
        {meta !== "" && <span className="meta">{meta}</span>}
        {extra}
      </BarLabel>
    </>
  );
}

function Ghost(p: { geo: Geometry; placed: Placed; item: Item; dates: { start: string; dur: number } }) {
  const { geo } = p;
  const y = p.placed.index * ROW;
  const bs = geo.cal.snapF(toDay(p.dates.start));
  if (p.item.kind === "milestone") return <div className={classes("ghost", "ms-ghost", p.placed.row.aside && "aside")} style={{ left: geo.x(bs) + geo.ppd / 2, top: y + 22 }} />;
  const be = geo.cal.addWork(bs, p.dates.dur - 1);
  return <div className={classes("ghost", p.placed.row.aside && "aside")} style={{ left: geo.x(bs), width: geo.x(be) - geo.x(bs) + geo.ppd, top: y + 28 }} />;
}

export function Chart(p: ChartProps) {
  const { geo, view } = p;
  const height = Math.max(p.count * ROW, 200);
  const baseline = p.ui.baseline === null ? undefined : view.plan.baselines.get(p.ui.baseline);
  const lost = p.ui.baseline !== null && baseline === undefined;
  const { setUi } = p;
  useEffect(() => {
    if (lost) setUi({ baseline: null });
  }, [lost, setUi]);
  const slip = baseline === undefined ? null : view.derived.slip(baseline.id);
  const today = toDay(view.today);
  const live = p.mounted.filter((m) => m.row.kind === "task" || m.row.kind === "milestone");
  const { root, handlers } = useTouch(p);
  const picks = useDetail().pick?.picks ?? NO_PICKS;
  return (
    <div className="tl-chart" ref={root} style={{ width: geo.width, height }} {...handlers}>
      <Shading geo={geo} from={p.days.from} to={p.days.to} />
      {p.mounted.map((m) => (
        <div key={m.row.id} className={p.ui.selected === m.row.id || picks.has(m.row.id) ? "tl-rowline selected" : "tl-rowline"} style={{ top: m.index * ROW }} />
      ))}
      <div className="tl-today" style={{ left: geo.x(today) + geo.ppd / 2 }} />
      {baseline !== undefined &&
        live.flatMap((m) => {
          const dates = baseline.dates[m.row.id];
          const item = itemOf(view, m.row.id);
          return dates === undefined ? [] : [<Ghost key={m.row.id} geo={geo} placed={m} item={item} dates={dates} />];
        })}
      <Links {...p} height={height} />
      {p.mounted.map((m) => (
        <Bar key={m.row.id} {...p} placed={m} picks={picks} slip={slip} />
      ))}
      {p.ghost !== null && (
        <div className="drop-ghost" style={{ left: p.ghost.left, width: p.ghost.width, top: p.ghost.top }}>
          {p.ghost.label}
        </div>
      )}
    </div>
  );
}

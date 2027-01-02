import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type HTMLAttributes, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent } from "react";
import { newItemIntent } from "../../actions/newItem";
import type { Item, ItemId, StepId } from "../../domain/model";
import { projectBoard, type Step } from "../../domain/steps";
import { haptic } from "../../services/haptics";
import { useNotes, type PlanSession } from "../../store/session";
import { BoardLine } from "../board/BoardLine";
import { CardBody } from "../board/Card";
import { useCardMenu } from "../board/cardMenu";
import { liveStep } from "../itemMenu/itemMenu";
import { HoldGesture, type HoldEvent } from "../board/hold";
import { boardLayout, filterLayout, phonePrefs, statusOf } from "../board/layout";
import { MoveAll } from "../board/MoveAll";
import { movesOf, slotAt, type Mark, type Slot } from "../board/place";
import { useBoardPrefs, writeBoardPrefs, type BoardPrefs } from "../board/prefs";
import {
  addLabel,
  BY_DATES_PHONE,
  collapseLabel,
  countText,
  doneStripLabel,
  emptyColumnText,
  EXPAND,
  foldedText,
  hiddenPageText,
  hiddenStripLabel,
  leftHereText,
  NO_STEP,
  NO_STEP_LINE,
  NO_STEP_TAB,
  overLimit,
  overLimitInAll,
  SHOW,
  stepTabLabel,
  STEPS_BAR,
} from "../board/text";
import { useDetail } from "../detail/DetailContext";
import { useBackLayer } from "../common/dismiss";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { pointBelow } from "../common/pickMenu";
import { toast } from "../../design/ui/Toast";
import { createdItem, NEW_NAME } from "../palette/commands";
import { showItem } from "../filter/show";
import { noTaskFits, useViewer, type Filtered } from "../filter/useFiltered";
import { useRun } from "../run";
import { DrawnMark, keysOf } from "../pick/PickBox";
import { runBulk } from "../pick/bulkRun";
import { carriedWith, NO_KEYS, type PressKeys } from "../pick/picks";
import { planMatcher } from "../search/match";
import { useUiValue } from "../state";
import { isClick } from "../timeline/gesture";
import { boardPages, keptPage, pageAt, pageOfItem, type BoardPage } from "./boardPages";
import { PAGE_DWELL_MS, pageSide, scrollBy, scrollSpeed, type Side } from "../common/dragEdge";
import { useReadOnly } from "../common/readOnly";
import { PhoneNoneFits } from "./PhoneFilter";
import { stepLabel } from "../../text/step";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const NO_STEP_STYLE: CSSProperties = { "--step": "var(--amber)" };

const pageStyle = (pg: BoardPage): CSSProperties => (pg.step === null ? NO_STEP_STYLE : { "--step": `var(--s-${pg.step.colour})` });

const tabName = (pg: BoardPage): string => (pg.step === null ? NO_STEP_TAB : stepLabel(pg.step));

const pastLimit = (pg: BoardPage): boolean => pg.limit !== null && pg.count > pg.limit;

type Placed = { key: string; index: number };

type Aim = { key: string; left: number };

type Holding = { item: ItemId; anchor: HTMLElement; pointer: number; x: number; y: number };

type Drag = { item: ItemId; fromX: number; x: number; y: number };

type Dwell = { side: Side; stop: () => void };

const indexOf = (pages: readonly BoardPage[], key: string): number => {
  const at = pages.findIndex((pg) => pg.key === key);
  if (at < 0) throw new Error(`PhoneBoard: the step bar names page ${key}, which is not on the Board`);
  return at;
};

const startKey = (pages: readonly BoardPage[], selected: ItemId | null): string | null => {
  if (pages.length === 0) return null;
  return (selected === null ? null : pageOfItem(pages, selected)) ?? pages[0].key;
};

function AddGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M8 3v10M3 8h10" />
    </svg>
  );
}

function CollapseGlyph() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
      <path d="M10 3 5 8l5 5" />
    </svg>
  );
}

interface PhoneBoardProps {
  session: PlanSession;
  filtered: Filtered;
}

function BoardPages(p: PhoneBoardProps) {
  const { view } = p.filtered.ctx;
  const filter = p.filtered.match;
  const viewer = useViewer(view.plan.id);
  const readOnly = useReadOnly(p.session);
  const { ui, setUi } = useUiValue();
  const detail = useDetail();
  const { pick } = detail;
  const { run } = useRun(p.session);
  const prefs = useBoardPrefs(view.plan.id);
  const base = useId();
  const pager = useRef<HTMLDivElement>(null);
  const aiming = useRef<Aim | null>(null);
  const placed = useRef<Placed | null>(null);
  const down = useRef<{ id: ItemId; x: number; y: number } | null>(null);
  const holding = useRef<Holding | null>(null);
  const gesture = useRef<HoldGesture | null>(null);
  const onHoldRef = useRef<(events: readonly HoldEvent[]) => void>(() => undefined);
  const lostRef = useRef<(e: PointerEvent) => void>(() => undefined);
  const stopScroll = useRef<(() => void) | null>(null);
  const dragging = useRef<Drag | null>(null);
  const dwell = useRef<Dwell | null>(null);
  const stopFrames = useRef<(() => void) | null>(null);
  const onDwellRef = useRef<(side: Side) => void>(() => undefined);
  const onFrameRef = useRef<(elapsed: number) => boolean>(() => false);
  const leaveRef = useRef<() => void>(() => undefined);
  const [mark, setMark] = useState<Mark | null>(null);
  const [lifted, setLifted] = useState<ItemId | null>(null);
  const [lit, setLit] = useState<string | null>(null);
  const projection = projectBoard(view.plan, view.derived);
  const query = ui.query.trim();
  const notesSeen = useNotes(p.session, query !== "");
  const session = p.session;
  const match = useMemo(() => planMatcher(view, (id) => session.note(id).toString(), query), [view, session, query, notesSeen]);
  const layout = filterLayout(boardLayout(view, projection, phonePrefs(prefs)), { filter, kept: ui.kept, search: match });
  const cards = useCardMenu(p.session, readOnly, (id) => setUi({ selected: id }), (item) => movesOf(view, layout, item));
  const pages = boardPages(layout);
  const steps = projection.steps;
  const live: ReadonlySet<string> = new Set(steps.map((s) => s.id));
  const [current, setCurrent] = useState<string | null>(() => startKey(pages, ui.selected));
  const shownPage = pages.find((pg) => pg.key === current);
  const seenSelection = useRef<ItemId | null>(ui.selected);
  const replaceRef = useRef<() => void>(() => undefined);

  const tabId = (key: string): string => `${base}-tab-${key}`;
  const pageId = (key: string): string => `${base}-page-${key}`;

  const pagerEl = (): HTMLDivElement => {
    const el = pager.current;
    if (el === null) throw new Error("PhoneBoard: the pager is not rendered");
    return el;
  };

  const pageEl = (key: string): HTMLElement => {
    const el = document.getElementById(pageId(key));
    if (el === null) throw new Error(`PhoneBoard: page ${key} is not rendered`);
    return el;
  };

  const pageLeft = (el: HTMLDivElement, key: string): number => Math.round(pageEl(key).getBoundingClientRect().left - el.getBoundingClientRect().left + el.scrollLeft);

  const setPrefs = (next: BoardPrefs): boolean => writeBoardPrefs(window.localStorage, view.plan.id, next, live);

  const goTo = (key: string, behavior: ScrollBehavior): void => {
    const index = indexOf(pages, key);
    setCurrent(key);
    const el = pagerEl();
    if (el.clientWidth === 0) {
      placed.current = null;
      aiming.current = null;
      return;
    }
    const left = pageLeft(el, key);
    placed.current = { key, index };
    if (Math.abs(el.scrollLeft - left) <= 1) {
      aiming.current = null;
      return;
    }
    aiming.current = { key, left };
    el.scrollTo({ left, behavior });
  };

  const motion = (): ScrollBehavior => (window.matchMedia(REDUCED_MOTION).matches ? "auto" : "smooth");

  useLayoutEffect(() => {
    if (pages.length === 0) {
      placed.current = null;
      aiming.current = null;
      if (current !== null) setCurrent(null);
      return;
    }
    const was = placed.current;
    const at = current === null ? -1 : pages.findIndex((pg) => pg.key === current);
    if (current !== null && at >= 0 && (was === null ? at === 0 : was.key === current && was.index === at)) {
      if (was === null) placed.current = { key: current, index: at };
      return;
    }
    goTo(keptPage(pages, current, was === null ? 0 : was.index), "auto");
  });

  useLayoutEffect(() => {
    replaceRef.current = () => {
      if (current !== null) goTo(current, "auto");
    };
  });

  useLayoutEffect(() => {
    const observer = new ResizeObserver(() => replaceRef.current());
    observer.observe(pagerEl());
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (current === null) return;
    const t = document.getElementById(tabId(current));
    if (t === null) throw new Error(`PhoneBoard: page ${current} has no tab`);
    t.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [current]);

  useEffect(() => {
    const sel = ui.selected;
    if (sel === seenSelection.current) return;
    seenSelection.current = sel;
    if (sel === null) return;
    const key = pageOfItem(pages, sel);
    if (key === null || key === current) return;
    goTo(key, motion());
  });

  const settled = (): void => {
    const el = pagerEl();
    if (el.clientWidth === 0) return;
    const index = pageAt(el.scrollLeft, el.clientWidth, pages);
    const key = pages[index].key;
    placed.current = { key, index };
    setCurrent(key);
  };

  const onScrollEnd = (): void => {
    aiming.current = null;
    settled();
  };

  const onScroll = (): void => {
    const aim = aiming.current;
    if (aim !== null && Math.abs(pagerEl().scrollLeft - aim.left) > 1) return;
    aiming.current = null;
    settled();
  };

  const onTabKey = (e: ReactKeyboardEvent<HTMLButtonElement>, key: string): void => {
    const at = indexOf(pages, key);
    const last = pages.length - 1;
    const to = e.key === "ArrowRight" ? (at === last ? 0 : at + 1) : e.key === "ArrowLeft" ? (at === 0 ? last : at - 1) : e.key === "Home" ? 0 : e.key === "End" ? last : null;
    if (to === null) return;
    e.preventDefault();
    const next = pages[to].key;
    goTo(next, motion());
    const t = document.getElementById(tabId(next));
    if (t === null) throw new Error(`PhoneBoard: page ${next} has no tab`);
    t.focus();
  };

  const add = (step: Step): void => {
    if (liveStep(p.session, step.id) === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    const now = p.session.view();
    const built = run(newItemIntent(now, now.today, "task", NEW_NAME.task, { column: step.id }));
    if (built === null) return;
    const id = createdItem(built);
    seenSelection.current = id;
    setUi({ ...showItem(p.session.view(), "board", viewer, id), naming: id });
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>, id: ItemId): void => {
    if (e.button !== 0) {
      down.current = null;
      return;
    }
    down.current = { id, x: e.clientX, y: e.clientY };
  };

  const press = (id: ItemId, x: number, y: number, keys: PressKeys): void => detail.press({ item: id, x, y, at: performance.now() }, keys);

  const onUp = (e: ReactPointerEvent<HTMLDivElement>, id: ItemId): void => {
    const d = down.current;
    down.current = null;
    if (d === null || d.id !== id || !isClick(d, { x: e.clientX, y: e.clientY })) return;
    press(id, e.clientX, e.clientY, keysOf(e));
  };

  const blockScroll = (): void => {
    if (stopScroll.current !== null) return;
    const stop = (e: Event): void => e.preventDefault();
    document.addEventListener("touchmove", stop, { passive: false });
    stopScroll.current = () => document.removeEventListener("touchmove", stop);
  };

  const slotOf = (item: ItemId, y: number): { to: StepId; slot: Slot } | null => {
    if (shownPage === undefined || shownPage.step === null) return null;
    const to = shownPage.step.id;
    return { to, slot: slotAt(view, projection, layout, pageEl(shownPage.key), item, to, y) };
  };

  const carriedBy = (item: ItemId | null): readonly ItemId[] | null => (item === null || pick === null ? null : carriedWith(pick.picks, item));

  const stepForSet = (item: ItemId): Step | null => {
    const step = shownPage === undefined ? null : shownPage.step;
    return step === null || projection.columnOf.get(item) === step.id ? null : step;
  };

  const aimLine = (d: Drag): void => {
    const several = carriedBy(d.item) !== null;
    const page = several && stepForSet(d.item) !== null ? current : null;
    if (lit !== page) setLit(page);
    const found = several ? null : slotOf(d.item, d.y);
    const next = found !== null && found.slot.k === "spot" ? found.slot.mark : null;
    if (mark?.card !== next?.card || mark?.side !== next?.side) setMark(next);
  };

  const dropCard = (item: ItemId, y: number): void => {
    const set = carriedBy(item);
    if (set !== null) {
      const step = stepForSet(item);
      if (step !== null) runBulk(p.session, run, set, { t: "step", step: step.id });
      return;
    }
    const found = slotOf(item, y);
    if (found === null) return;
    if (found.slot.k === "column") cards.moveTo(item, found.to);
    else if (found.slot.k === "spot") cards.place(item, found.slot.spot);
  };

  const stopDwell = (): void => {
    const d = dwell.current;
    dwell.current = null;
    if (d !== null) d.stop();
  };

  const watchSides = (d: Drag): void => {
    const r = pagerEl().getBoundingClientRect();
    const side = pageSide(d.fromX, d.x, r.left, r.right);
    if (dwell.current !== null && dwell.current.side === side) return;
    stopDwell();
    if (side === 0) return;
    const t = window.setTimeout(() => onDwellRef.current(side), PAGE_DWELL_MS);
    dwell.current = { side, stop: () => window.clearTimeout(t) };
  };

  const speedAt = (d: Drag): number => {
    if (shownPage === undefined) return 0;
    const r = pageEl(shownPage.key).getBoundingClientRect();
    return scrollSpeed(d.y, r.top, r.bottom);
  };

  const watchEnds = (d: Drag): void => {
    if (stopFrames.current !== null || speedAt(d) === 0) return;
    let last: number | null = null;
    const frame = (now: number): void => {
      const elapsed = last === null ? 0 : now - last;
      last = now;
      if (onFrameRef.current(elapsed)) ask();
      else stopFrames.current = null;
    };
    const ask = (): void => {
      const id = window.requestAnimationFrame(frame);
      stopFrames.current = () => window.cancelAnimationFrame(id);
    };
    ask();
  };

  const endDrag = (): void => {
    dragging.current = null;
    stopDwell();
    const stop = stopFrames.current;
    stopFrames.current = null;
    if (stop !== null) stop();
  };

  const endLift = (): void => {
    endDrag();
    setMark(null);
    setLit(null);
    const unblock = stopScroll.current;
    stopScroll.current = null;
    if (unblock !== null) unblock();
    setLifted(null);
  };

  useEffect(() => {
    const lost = (e: PointerEvent): void => lostRef.current(e);
    window.addEventListener("pointerup", lost);
    window.addEventListener("pointercancel", lost);
    const second = (e: PointerEvent): void => {
      const h = holding.current;
      if (h !== null && h.pointer !== e.pointerId) leaveRef.current();
    };
    const hidden = (): void => {
      if (document.visibilityState === "hidden") leaveRef.current();
    };
    window.addEventListener("pointerdown", second);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("pointerdown", second);
      document.removeEventListener("visibilitychange", hidden);
      window.removeEventListener("pointerup", lost);
      window.removeEventListener("pointercancel", lost);
      const g = gesture.current;
      if (g !== null) g.cancelAll();
      holding.current = null;
      endDrag();
      const unblock = stopScroll.current;
      stopScroll.current = null;
      if (unblock !== null) unblock();
    };
  }, []);

  useBackLayer(pager, lifted !== null, () => leaveRef.current());

  const onHold = (events: readonly HoldEvent[], h: Holding | null): void => {
    if (h === null) {
      if (events.length > 0) throw new Error(`PhoneBoard: a hold emitted ${events.map((e) => e.k).join(", ")} without a held card`);
      return;
    }
    events.forEach((ev) => {
      switch (ev.k) {
        case "held":
          blockScroll();
          setLifted(h.item);
          haptic("medium");
          return;
        case "drag": {
          if (readOnly) {
            endLift();
            return;
          }
          const d: Drag = { item: h.item, fromX: h.x, x: ev.x, y: ev.y };
          dragging.current = d;
          aimLine(d);
          watchSides(d);
          watchEnds(d);
          return;
        }
        case "drop":
          endLift();
          if (!readOnly) dropCard(h.item, ev.y);
          return;
        case "cancel":
          endLift();
          return;
        case "menu":
          endLift();
          cards.open(h.item, h.anchor, pointBelow(h.anchor));
          return;
        case "tap":
          press(h.item, h.x, h.y, NO_KEYS);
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

  const sample = (e: ReactPointerEvent<HTMLDivElement>) => ({ pointer: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });

  const released = (events: readonly HoldEvent[]): void => {
    const h = holding.current;
    holding.current = null;
    onHold(events, h);
  };

  useLayoutEffect(() => {
    onHoldRef.current = (events) => onHold(events, holding.current);
    lostRef.current = (e) => {
      const h = holding.current;
      if (h === null || h.pointer !== e.pointerId) return;
      released(gestureOf().cancel(e.pointerId));
    };
    leaveRef.current = () => {
      const h = holding.current;
      if (h !== null) released(gestureOf().cancel(h.pointer));
    };
    onDwellRef.current = (side) => {
      dwell.current = null;
      const d = dragging.current;
      if (d === null || current === null) return;
      const at = indexOf(pages, current) + side;
      if (at < 0 || at >= pages.length) return;
      goTo(pages[at].key, motion());
      watchSides(d);
    };
    onFrameRef.current = (elapsed) => {
      const d = dragging.current;
      if (d === null || shownPage === undefined) return false;
      const speed = speedAt(d);
      if (speed === 0) return false;
      if (elapsed === 0) return true;
      const el = pageEl(shownPage.key);
      const was = el.scrollTop;
      el.scrollTop = was + scrollBy(speed, elapsed);
      if (el.scrollTop === was) return false;
      aimLine(d);
      return true;
    };
    const h = holding.current;
    if (h !== null && !h.anchor.isConnected) {
      released(gestureOf().cancel(h.pointer));
      return;
    }
    const d = dragging.current;
    if (d === null) return;
    aimLine(d);
    watchEnds(d);
  });

  const holdDown = (e: ReactPointerEvent<HTMLDivElement>, id: ItemId): void => {
    if (holding.current === null) holding.current = { item: id, anchor: e.currentTarget, pointer: e.pointerId, x: e.clientX, y: e.clientY };
    onHold(gestureOf().down(sample(e)), holding.current);
  };

  const holdMove = (e: ReactPointerEvent<HTMLDivElement>): void => onHold(gestureOf().move(sample(e)), holding.current);

  const holdUp = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const s = sample(e);
    const g = gestureOf();
    released([...g.move(s), ...g.up(s)]);
  };

  const holdCancel = (e: ReactPointerEvent<HTMLDivElement>): void => released(gestureOf().cancel(e.pointerId));

  const touched = (e: ReactPointerEvent<HTMLDivElement>): boolean => e.pointerType !== "mouse";

  const onCardKey = (e: ReactKeyboardEvent<HTMLDivElement>, id: ItemId): void => {
    if (e.target !== e.currentTarget || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || (e.key !== "Enter" && e.key !== " ")) return;
    e.preventDefault();
    if (pick !== null && pick.can(id)) pick.box(id, NO_KEYS);
    else if (pick === null) setUi({ selected: id });
  };

  const roleOf = (id: ItemId): HTMLAttributes<HTMLDivElement> => {
    if (pick === null) return { role: "button", "aria-haspopup": "menu", "aria-expanded": cards.openFor === id };
    return pick.can(id) ? { role: "checkbox", "aria-checked": pick.has(id) } : { role: "button", "aria-disabled": true };
  };

  const inHand: ReadonlySet<ItemId> = new Set(lifted === null ? [] : (carriedBy(lifted) ?? [lifted]));

  const card = (item: Item) => (
    <div
      key={item.id}
      className={["card", ...(ui.selected === item.id || pick?.has(item.id) === true ? ["selected"] : []), ...(inHand.has(item.id) ? ["lifted"] : [])].join(" ")}
      data-card={item.id}
      data-insert={mark !== null && mark.card === item.id ? mark.side : undefined}
      {...roleOf(item.id)}
      tabIndex={0}
      onPointerDown={(e) => {
        if (touched(e)) holdDown(e, item.id);
        else onDown(e, item.id);
      }}
      onPointerMove={(e) => {
        if (touched(e)) holdMove(e);
      }}
      onPointerUp={(e) => {
        if (touched(e)) holdUp(e);
        else onUp(e, item.id);
      }}
      onPointerCancel={(e) => {
        if (touched(e)) holdCancel(e);
        else down.current = null;
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        if (holding.current !== null) return;
        cards.open(item.id, e.currentTarget, { x: e.clientX, y: e.clientY });
      }}
      onKeyDown={(e) => onCardKey(e, item.id)}
    >
      {pick?.can(item.id) === true && <DrawnMark on={pick.has(item.id)} />}
      <CardBody view={view} layout={layout} item={item} />
    </div>
  );

  const badge = (pg: BoardPage): string => (filter === null ? countText(pg.count, pg.limit) : countText(pg.fits, null));

  const cardsOf = (pg: BoardPage) => (pg.shown.length === 0 ? <p className="note">{emptyColumnText(pg.count, pg.fits, pg.completing, query)}</p> : pg.shown.map(card));

  const head = (pg: BoardPage) => {
    const step = pg.step;
    if (step === null) {
      return (
        <div className="page-head">
          <span className="swatch warn" />
          <h2>{NO_STEP}</h2>
          <span className="col-badge">{pg.fits}</span>
        </div>
      );
    }
    const past = pastLimit(pg);
    return (
      <div className={lit === pg.key ? "page-head lit" : "page-head"}>
        <span className="swatch" />
        <h2>{stepLabel(step).toLocaleUpperCase()}</h2>
        <span className={past ? "col-count over" : "col-count"} title={past && pg.limit !== null ? (filter === null ? overLimit(pg.limit) : overLimitInAll(pg.count, pg.limit)) : undefined}>
          {badge(pg)}
        </span>
        {pg.kind === "step" && !readOnly && (
          <button type="button" className="col-btn col-add" aria-label={addLabel(stepLabel(step))} title={addLabel(stepLabel(step))} onClick={() => add(step)}>
            <AddGlyph />
          </button>
        )}
        {pg.kind === "step" && pg.completing && prefs.doneOpen && pg.items.every((i) => statusOf(view, i.id) === "done") && (
          <button type="button" className="col-btn col-collapse" aria-label={collapseLabel(stepLabel(step))} title={collapseLabel(stepLabel(step))} onClick={() => setPrefs({ ...prefs, doneOpen: false })}>
            <CollapseGlyph />
          </button>
        )}
      </div>
    );
  };

  const left = (pg: BoardPage) => ((filter === null && match === null) || pg.count === 0 ? null : <p className="page-left">{leftHereText(pg.found, filter !== null, query)}</p>);

  const body = (pg: BoardPage) => {
    const step = pg.step;
    switch (pg.kind) {
      case "noStep":
        return (
          <>
            <div className="col-note">
              <span>{NO_STEP_LINE}</span>
              {!readOnly && pg.shown.length > 0 && <MoveAll steps={steps} onPick={(to) => run({ t: "toStep", items: pg.shown.map((i) => i.id), step: to })} />}
            </div>
            {cardsOf(pg)}
          </>
        );
      case "step":
        return cardsOf(pg);
      case "folded":
        if (step === null) throw new Error("PhoneBoard: a folded page has no step");
        return (
          <>
            <p className="page-folded">{foldedText(pg.count)}</p>
            {left(pg)}
            <button type="button" className="page-show" aria-label={doneStripLabel(stepLabel(step), pg.count)} onClick={() => setPrefs({ ...prefs, doneOpen: true })}>
              {EXPAND}
            </button>
          </>
        );
      case "hidden":
        if (step === null) throw new Error("PhoneBoard: a hidden page has no step");
        return (
          <>
            <p className="page-hidden">{hiddenPageText(pg.count)}</p>
            {left(pg)}
            <button
              type="button"
              className="page-show"
              aria-label={hiddenStripLabel(stepLabel(step), pg.count)}
              onClick={() => setPrefs({ ...prefs, hidden: prefs.hidden.filter((h) => h !== step.id) })}
            >
              {SHOW}
            </button>
          </>
        );
    }
  };

  const stepTab = (pg: BoardPage) => {
    const on = pg.key === current;
    return (
      <button
        key={pg.key}
        id={tabId(pg.key)}
        type="button"
        role="tab"
        className="step-tab"
        data-page={pg.key}
        aria-selected={on}
        aria-controls={pageId(pg.key)}
        aria-label={stepTabLabel(tabName(pg), pg.count, filter === null ? null : pg.fits, pg.kind, pg.limit)}
        tabIndex={on ? 0 : -1}
        style={pageStyle(pg)}
        data-hidden={pg.kind === "hidden" ? "" : undefined}
        data-folded={pg.kind === "folded" ? "" : undefined}
        onClick={() => goTo(pg.key, motion())}
        onKeyDown={(e) => onTabKey(e, pg.key)}
      >
        <span className="swatch" />
        <span className="step-tab-name">{tabName(pg)}</span>
        <span className={pastLimit(pg) ? "step-tab-count over" : "step-tab-count"}>{badge(pg)}</span>
      </button>
    );
  };

  const boardPage = (pg: BoardPage) => (
    <section key={pg.key} id={pageId(pg.key)} className="board-page" role="tabpanel" data-page={pg.key} aria-labelledby={tabId(pg.key)} style={pageStyle(pg)}>
      {head(pg)}
      <div className="page-body">{body(pg)}</div>
    </section>
  );

  return (
    <div className={pick === null ? "phone-board" : "phone-board cards-pick picking"}>
      <BoardLine layout={layout} completing={projection.completing !== null} query={query} byDates={BY_DATES_PHONE} onClear={() => setUi({ query: "" })} />
      {layout.empty !== null && (
        <p className="note" data-empty-board="">
          {layout.empty}
        </p>
      )}
      <div className="step-bar" role="tablist" aria-label={STEPS_BAR}>
        {pages.map(stepTab)}
      </div>
      <div
        ref={pager}
        className="board-pages"
        onScroll={onScroll}
        onScrollEnd={onScrollEnd}
        onPointerDown={() => {
          aiming.current = null;
        }}
      >
        {pages.map(boardPage)}
      </div>
      {cards.node}
    </div>
  );
}

export function PhoneBoard(p: PhoneBoardProps) {
  const { ui } = useUiValue();
  return noTaskFits(p.filtered) && ui.kept === null ? <PhoneNoneFits filtered={p.filtered} /> : <BoardPages {...p} />;
}

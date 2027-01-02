import { flushSync } from "react-dom";
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import { newItemIntent } from "../../actions/newItem";
import { STEP_COLOURS, type Item, type ItemId, type StepColour, type StepId } from "../../domain/model";
import { projectBoard, stepsOf, type Step } from "../../domain/steps";
import { isTouchOs, readPlatform } from "../../platform";
import { haptic } from "../../services/haptics";
import { useNotes, type PlanSession } from "../../store/session";
import type { PickSection, Point } from "../common/ContextMenu";
import { useBackFromEdit, useBackLayer } from "../common/dismiss";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { pointBelow, usePickMenu, type OpenMenu } from "../common/pickMenu";
import { toast } from "../../design/ui/Toast";
import { createdItem } from "../palette/commands";
import { useRun } from "../run";
import { useUiValue } from "../state";
import { useDetail } from "../detail/DetailContext";
import { keysOf, PickBox } from "../pick/PickBox";
import { runBulk } from "../pick/bulkRun";
import { carriedWith, type PressKeys } from "../pick/picks";
import { NoneFits } from "../filter/NoneFits";
import { showItem } from "../filter/show";
import { noTaskFits, useViewer, type Filtered } from "../filter/useFiltered";
import { planMatcher } from "../search/match";
import { isClick } from "../timeline/gesture";
import { BoardLine } from "./BoardLine";
import { CardBody } from "./Card";
import { actionRow, liveStep } from "../itemMenu/itemMenu";
import { useMarkTouch } from "../itemMenu/useMarkTouch";
import { menuByKey } from "../itemMenu/useRowMenu";
import { useCardMenu } from "./cardMenu";
import { useDeleteStep } from "./DeleteStep";
import { dragPicture } from "./dragPicture";
import { HoldGesture, type HoldEvent } from "./hold";
import { boardLayout, filterLayout, NO_STEP_KEY, statusOf, type BoardColumn, type ColumnCards } from "./layout";
import { MoveAll } from "./MoveAll";
import { movesOf, slotAt, type Mark } from "./place";
import { useBoardPrefs, writeBoardPrefs, type BoardPrefs } from "./prefs";
import { ColourPop, LimitPop, limitOfText } from "./StepPopovers";
import {
  addLabel,
  BY_DATES,
  COLLAPSE_ROW,
  collapseLabel,
  COLOUR_ROW,
  COMPLETES_ROW,
  countText,
  DELETE_ROW,
  doneStripLabel,
  DRAFT_PLACEHOLDER,
  draftLabel,
  emptyColumnText,
  HIDE_ROW,
  hiddenStripLabel,
  INSERT_LEFT,
  INSERT_RIGHT,
  LIMIT_ROW,
  moreLabel,
  newStepName,
  NO_STEP,
  NO_STEP_LINE,
  overLimit,
  overLimitInAll,
  RENAME,
  renameLabel,
  STEP_MENU,
} from "./text";
import { stepLabel } from "../../text/step";

export const STEP_DRAG = "application/x-webboard-step";

type HeadRow = "rename" | "colour" | "limit" | "completes" | "insert-left" | "insert-right" | "collapse" | "hide" | "delete";

const HEAD_ROWS: readonly HeadRow[] = ["rename", "colour", "limit", "completes", "insert-left", "insert-right", "collapse", "hide", "delete"];

const headRowOf = (id: string): HeadRow => {
  const found = HEAD_ROWS.find((r) => r === id);
  if (found === undefined) throw new Error(`Board: the step menu chose ${JSON.stringify(id)}, which is no row of it`);
  return found;
};

type Pop = { kind: "colour" | "limit"; step: StepId; at: Point; back: HTMLElement };

type StripKind = "done" | "folded" | "hidden";

const STRIPS: Readonly<Record<"doneStrip" | "foldStrip" | "hiddenStrip", StripKind>> = { doneStrip: "done", foldStrip: "folded", hiddenStrip: "hidden" };

type HoldTarget = { k: "step"; step: StepId } | { k: "card"; item: ItemId; x: number; y: number; keys: PressKeys };

type Holding = { target: HoldTarget; anchor: HTMLElement; pointer: number; held: boolean };

const stepStyle = (c: StepColour): CSSProperties => ({ "--step": `var(--s-${c})` });

function RenameInput(p: { step: Step; onCommit(name: string): void; onCancel(): void }) {
  const [text, setText] = useState(stepLabel(p.step));
  const input = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  useEffect(() => {
    const el = input.current;
    if (el === null) throw new Error("Board: the rename field rendered without its element");
    el.focus();
    el.select();
  }, []);
  const cancel = (): void => {
    ended.current = true;
    p.onCancel();
  };
  useBackFromEdit(input, cancel);
  return (
    <input
      ref={input}
      type="text"
      className="col-rename"
      aria-label={renameLabel(stepLabel(p.step))}
      value={text}
      onChange={(e) => setText(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          p.onCommit(text);
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
      onBlur={() => {
        if (!ended.current) p.onCommit(text);
      }}
    />
  );
}

function DraftCard(p: { step: Step; onCommit(name: string): boolean; onDiscard(): void }) {
  const [text, setText] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const ended = useRef(false);
  const discard = (): void => {
    ended.current = true;
    p.onDiscard();
  };
  const end = (): void => {
    if (ended.current) return;
    if (text.trim() === "") {
      discard();
      return;
    }
    ended.current = p.onCommit(text.trim());
  };
  useBackFromEdit(input, discard);
  return (
    <div className="card card-draft">
      <input
        ref={input}
        type="text"
        className="card-draft-name"
        aria-label={draftLabel(stepLabel(p.step))}
        placeholder={DRAFT_PLACEHOLDER}
        value={text}
        autoFocus
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            end();
          } else if (e.key === "Escape") {
            e.preventDefault();
            e.stopPropagation();
            discard();
          }
        }}
        onBlur={end}
      />
    </div>
  );
}

const headSections = (step: Step, hidden: boolean, readOnly: boolean, collapse: boolean): readonly PickSection[] => {
  const deviceRows = [...(collapse ? [actionRow("collapse", COLLAPSE_ROW)] : []), { id: "hide", title: HIDE_ROW, checked: hidden, checkable: true }];
  if (readOnly) return [{ title: null, rows: deviceRows }];
  return [
    {
      title: null,
      rows: [actionRow("rename", RENAME), actionRow("colour", COLOUR_ROW), actionRow("limit", LIMIT_ROW), { id: "completes", title: COMPLETES_ROW, checked: step.completes, checkable: true }],
    },
    { title: null, rows: [actionRow("insert-left", INSERT_LEFT), actionRow("insert-right", INSERT_RIGHT), ...deviceRows] },
    { title: null, rows: [actionRow("delete", DELETE_ROW)] },
  ];
};

const returnFocusOf = (anchor: HTMLElement): HTMLElement => {
  if (anchor.matches(".col-more, .col-strip")) return anchor;
  const more = anchor.querySelector<HTMLElement>(".col-more");
  if (more === null) throw new Error("Board: a step menu opened from an element with no options button");
  return more;
};

export function Board(p: { session: PlanSession; readOnly: boolean; filtered: Filtered }) {
  const { view } = p.filtered.ctx;
  const filter = p.filtered.match;
  const viewer = useViewer(view.plan.id);
  const { ui, setUi } = useUiValue();
  const detail = useDetail();
  const picks = detail.pick;
  const { run } = useRun(p.session);
  const ids = useId();
  const prefs = useBoardPrefs(view.plan.id);
  const menu = usePickMenu(STEP_MENU);
  const deleting = useDeleteStep(p.session);
  const down = useRef<{ id: ItemId; x: number; y: number } | null>(null);
  const dragged = useRef<ItemId | null>(null);
  const draggedStep = useRef<StepId | null>(null);
  const dragSource = useRef<HTMLElement | null>(null);
  const holding = useRef<Holding | null>(null);
  const gesture = useRef<HoldGesture | null>(null);
  const onHoldRef = useRef<(events: readonly HoldEvent[]) => void>(() => undefined);
  const suppressClick = useRef<StepId | null>(null);
  const stopScroll = useRef<(() => void) | null>(null);
  const lostRef = useRef<(e: PointerEvent) => void>(() => undefined);
  const letGoRef = useRef<() => void>(() => undefined);
  const lane = useRef<HTMLDivElement>(null);
  const [liftedStep, setLiftedStep] = useState<StepId | null>(null);
  const [liftedCard, setLiftedCard] = useState<ItemId | null>(null);
  const [carrying, setCarrying] = useState<ItemId | null>(null);
  const [over, setOver] = useState<StepId | null>(null);
  const [mark, setMark] = useState<Mark | null>(null);
  const [draft, setDraft] = useState<StepId | null>(null);
  const [renaming, setRenaming] = useState<StepId | null>(null);
  const [pop, setPop] = useState<Pop | null>(null);
  const projection = projectBoard(view.plan, view.derived);
  const query = ui.query.trim();
  const notesSeen = useNotes(p.session, query !== "");
  const session = p.session;
  const match = useMemo(() => planMatcher(view, (id) => session.note(id).toString(), query), [view, session, query, notesSeen]);
  const layout = filterLayout(boardLayout(view, projection, prefs), { filter, kept: ui.kept, search: match });
  const steps = projection.steps;
  const live: ReadonlySet<StepId> = new Set(steps.map((s) => s.id));
  const os = readPlatform(window).os;

  const onMark = useMarkTouch();
  const cards = useCardMenu(p.session, p.readOnly, detail.promote, (item) => movesOf(view, layout, item));
  const touchOs = isTouchOs(os);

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

  const { follow } = ui;
  useEffect(() => {
    if (follow === null) return;
    const root = lane.current;
    if (root === null) throw new Error("Board: no lane to scroll");
    const at = [...root.querySelectorAll<HTMLElement>("[data-card]")].find((c) => c.dataset.card === follow);
    if (at === undefined) throw new Error(`Board: no card for ${follow} to keep in view`);
    at.scrollIntoView({ block: "nearest", inline: "nearest" });
    setUi({ follow: null });
  }, [follow, setUi]);

  const setPrefs = (next: BoardPrefs): boolean => writeBoardPrefs(window.localStorage, view.plan.id, next, live);

  const columnEl = (id: StepId): HTMLElement => {
    const root = lane.current;
    if (root === null) throw new Error("Board: the columns are not rendered");
    const found = [...root.children].find((e): e is HTMLElement => e instanceof HTMLElement && e.dataset.col === id);
    if (found === undefined) throw new Error(`Board: step ${id} has no column on screen`);
    return found;
  };

  const foldTo = (next: BoardPrefs, id: StepId, to: "strip" | "head"): void => {
    if (!flushSync(() => setPrefs(next))) return;
    const el = columnEl(id);
    const target = to === "strip" ? (el.matches(".col-strip") ? el : null) : el.querySelector<HTMLElement>(touchOs ? ".col-head > .col-more" : ".col-head > .col-collapse");
    if (target === null) throw new Error(`Board: step ${id} has no ${to === "strip" ? "strip" : touchOs ? "options button" : "collapse button"} to take the focus`);
    target.focus();
  };

  const foldOf = (id: StepId, items: readonly Item[], completing: boolean): BoardPrefs | null => {
    if (!completing) return { ...prefs, folded: [...prefs.folded, id] };
    return prefs.doneOpen && items.every((i) => statusOf(view, i.id) === "done") ? { ...prefs, doneOpen: false } : null;
  };

  const menuFoldOf = (id: StepId): BoardPrefs | null => {
    if (!touchOs) return null;
    const c = layout.columns.find((x) => x.kind === "step" && x.step.id === id);
    return c === undefined || c.kind !== "step" ? null : foldOf(id, c.items, c.completing);
  };

  const reorderTo = (source: StepId, target: StepId): void => {
    const all = stepsOf(p.session.view().plan);
    const from = all.findIndex((s) => s.id === source);
    const to = all.findIndex((s) => s.id === target);
    if (from < 0 || to < 0) throw new Error(`Board: reorder from ${source} to ${target} names a step that is not live`);
    if (from === to) return;
    const after = to > from ? target : to === 0 ? null : all[to - 1].id;
    run({ t: "step", op: "reorder", step: source, after });
  };

  const reveal = (id: StepId): void => {
    const c = layout.columns.find((x) => x.kind !== "noStep" && x.step.id === id);
    if (c === undefined) throw new Error(`Board: step ${id} has no column`);
    if (c.kind === "hiddenStrip") setPrefs({ ...prefs, hidden: prefs.hidden.filter((h) => h !== id) });
    if (c.kind === "doneStrip") setPrefs({ ...prefs, doneOpen: true });
    if (c.kind === "foldStrip") setPrefs({ ...prefs, folded: prefs.folded.filter((f) => f !== id) });
  };

  const insert = (id: StepId, side: "left" | "right"): void => {
    const all = stepsOf(p.session.view().plan);
    const at = all.findIndex((s) => s.id === id);
    if (at < 0) throw new Error(`Board: insert next to ${id}, which is not live`);
    const after = side === "right" ? id : at === 0 ? null : all[at - 1].id;
    const used = new Set(all.map((s) => s.colour));
    const colour = STEP_COLOURS.find((c) => !used.has(c)) ?? "slate";
    const name = newStepName(all.flatMap((s) => [s.name, stepLabel(s)]));
    const built = run({ t: "step", op: "add", name, colour, after });
    if (built === null) return;
    const made = stepsOf(p.session.view().plan).find((s) => s.name === name);
    if (made === undefined) throw new Error(`Board: the new step ${name} is not in the plan`);
    setRenaming(made.id);
  };

  const onHeadChosen = (id: StepId, row: HeadRow, below: Point, back: HTMLElement, fold: BoardPrefs | null): void => {
    const step = liveStep(p.session, id);
    if (step === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    switch (row) {
      case "rename":
        reveal(step.id);
        setRenaming(step.id);
        return;
      case "colour":
        setPop({ kind: "colour", step: step.id, at: below, back });
        return;
      case "limit":
        setPop({ kind: "limit", step: step.id, at: below, back });
        return;
      case "completes":
        run({ t: "step", op: "completes", step: step.id, completes: !step.completes });
        return;
      case "insert-left":
        insert(step.id, "left");
        return;
      case "insert-right":
        insert(step.id, "right");
        return;
      case "collapse":
        if (fold === null) throw new Error(`Board: Collapse was chosen for step ${step.id}, whose menu did not offer it`);
        foldTo(fold, step.id, "strip");
        return;
      case "hide":
        setPrefs({ ...prefs, hidden: prefs.hidden.includes(step.id) ? prefs.hidden.filter((h) => h !== step.id) : [...prefs.hidden, step.id] });
        return;
      case "delete":
        deleting.ask(step.id);
        return;
    }
  };

  const openHead = (step: Step, anchor: HTMLElement, at: Point, open: OpenMenu): void => {
    const below = pointBelow(anchor);
    const back = returnFocusOf(anchor);
    const fold = menuFoldOf(step.id);
    open(step.id, anchor, at, headSections(step, prefs.hidden.includes(step.id), p.readOnly, fold !== null), (row) => onHeadChosen(step.id, headRowOf(row), below, back, fold));
  };

  const onHeadContext = (e: ReactMouseEvent<HTMLElement>, step: Step): void => {
    e.preventDefault();
    if (touchOs && holding.current !== null) return;
    openHead(step, e.currentTarget, { x: e.clientX, y: e.clientY }, menu.openOver);
  };

  const onCardContext = (e: ReactMouseEvent<HTMLElement>, item: ItemId): void => {
    e.preventDefault();
    if ((touchOs && holding.current !== null) || onMark(e.target)) return;
    cards.open(item, e.currentTarget, { x: e.clientX, y: e.clientY });
  };

  const dropTargetAt = (x: number, y: number): StepId | null => {
    const el = document.elementFromPoint(x, y);
    const target = el === null ? null : el.closest<HTMLElement>("[data-drop]");
    const id = target === null ? undefined : target.dataset.drop;
    return id !== undefined && live.has(id) ? id : null;
  };

  const carriedBy = (item: ItemId | null): readonly ItemId[] | null => (item === null || picks === null ? null : carriedWith(picks.picks, item));

  const aim = (item: ItemId | null, to: StepId | null, y: number): void => {
    const set = carriedBy(item);
    const target = set !== null && item !== null && projection.columnOf.get(item) === to ? null : to;
    if (over !== target) setOver(target);
    const slot = item === null || to === null || set !== null ? null : slotAt(view, projection, layout, columnEl(to), item, to, y);
    const next = slot !== null && slot.k === "spot" ? slot.mark : null;
    if (mark?.card !== next?.card || mark?.side !== next?.side) setMark(next);
  };

  const clearAim = (): void => {
    setOver(null);
    setMark(null);
  };

  const dropCard = (item: ItemId, to: StepId, y: number): void => {
    const set = carriedBy(item);
    if (set !== null) {
      if (projection.columnOf.get(item) !== to) runBulk(p.session, run, set, { t: "step", step: to });
      return;
    }
    const slot = slotAt(view, projection, layout, columnEl(to), item, to, y);
    if (slot.k === "column") cards.moveTo(item, to);
    else if (slot.k === "spot") cards.place(item, slot.spot);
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
    setLiftedStep(null);
    setLiftedCard(null);
    clearAim();
  };

  const onMenuHold = (target: HoldTarget, anchor: HTMLElement): void => {
    if (target.k === "card") {
      cards.open(target.item, anchor, pointBelow(anchor));
      return;
    }
    const step = liveStep(p.session, target.step);
    if (step === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    openHead(step, anchor, pointBelow(anchor), menu.openOver);
  };

  const onHold = (events: readonly HoldEvent[], h: Holding | null): void => {
    if (h === null) {
      if (events.length > 0) throw new Error(`Board: a hold emitted ${events.map((e) => e.k).join(", ")} without a held header or card`);
      return;
    }
    const target = h.target;
    events.forEach((ev) => {
      switch (ev.k) {
        case "held":
          h.held = true;
          blockScroll();
          if (target.k === "step") setLiftedStep(target.step);
          else setLiftedCard(target.item);
          haptic("medium");
          return;
        case "drag":
          aim(target.k === "card" ? target.item : null, dropTargetAt(ev.x, ev.y), ev.y);
          return;
        case "drop": {
          const to = dropTargetAt(ev.x, ev.y);
          endLift();
          if (to === null) return;
          if (target.k === "step") reorderTo(target.step, to);
          else dropCard(target.item, to, ev.y);
          return;
        }
        case "menu":
          endLift();
          onMenuHold(target, h.anchor);
          return;
        case "cancel":
          endLift();
          return;
        case "tap":
          if (target.k === "card") detail.press({ item: target.item, x: target.x, y: target.y, at: performance.now() }, target.keys);
          return;
      }
    });
  };

  const sample = (e: ReactPointerEvent<HTMLElement>) => ({ pointer: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });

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
    if (h !== null && h.held && h.target.k === "step") suppressClick.current = h.target.step;
    onHold(events, h);
  };

  const letGo = (): void => {
    const h = holding.current;
    if (h !== null) released(gestureOf().cancel(h.pointer));
  };

  useBackLayer(lane, liftedStep !== null || liftedCard !== null, letGo);

  useEffect(() => {
    const onEscape = (e: KeyboardEvent): void => {
      const h = holding.current;
      if (e.key !== "Escape" || h === null || !h.held) return;
      e.preventDefault();
      letGoRef.current();
    };
    window.addEventListener("keydown", onEscape, true);
    return () => window.removeEventListener("keydown", onEscape, true);
  }, []);

  useLayoutEffect(() => {
    onHoldRef.current = (events) => onHold(events, holding.current);
    letGoRef.current = letGo;
    lostRef.current = (e) => {
      const h = holding.current;
      if (h === null || h.pointer !== e.pointerId) return;
      released(gestureOf().cancel(e.pointerId));
    };
  });

  const holdDown = (e: ReactPointerEvent<HTMLElement>, target: HoldTarget): void => {
    if (holding.current === null) holding.current = { target, anchor: e.currentTarget, pointer: e.pointerId, held: false };
    onHold(gestureOf().down(sample(e)), holding.current);
  };

  const holdMove = (e: ReactPointerEvent<HTMLElement>): void => onHold(gestureOf().move(sample(e)), holding.current);

  const holdUp = (e: ReactPointerEvent<HTMLElement>): void => released(gestureOf().up(sample(e)));

  const holdCancel = (e: ReactPointerEvent<HTMLElement>): void => released(gestureOf().cancel(e.pointerId));

  const byTouch = (e: ReactPointerEvent<HTMLElement>): boolean => touchOs && e.pointerType !== "mouse";

  const headTouch = (step: Step) =>
    !touchOs
      ? {}
      : {
          onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
            if (!byTouch(e)) return;
            suppressClick.current = null;
            const inner = e.target instanceof Element ? e.target.closest("button, input") : null;
            if (inner !== null && inner !== e.currentTarget) return;
            holdDown(e, { k: "step", step: step.id });
          },
          onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
            if (byTouch(e)) holdMove(e);
          },
          onPointerUp: (e: ReactPointerEvent<HTMLElement>) => {
            if (byTouch(e)) holdUp(e);
          },
          onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => {
            if (byTouch(e)) holdCancel(e);
          },
        };

  const consumedHold = (step: Step): boolean => {
    if (suppressClick.current !== step.id) return false;
    suppressClick.current = null;
    return true;
  };

  const onDown = (e: ReactPointerEvent<HTMLDivElement>, id: ItemId): void => {
    if (e.button !== 0 || (os === "macos" && e.ctrlKey)) {
      down.current = null;
      return;
    }
    down.current = { id, x: e.clientX, y: e.clientY };
  };

  const onUp = (e: ReactPointerEvent<HTMLDivElement>, id: ItemId): void => {
    const d = down.current;
    down.current = null;
    if (d === null || d.id !== id || !isClick(d, { x: e.clientX, y: e.clientY })) return;
    detail.press({ item: id, x: e.clientX, y: e.clientY, at: performance.now() }, keysOf(e));
  };

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>, id: ItemId): void => {
    if (e.target !== e.currentTarget || menuByKey(e, (anchor, at) => cards.open(id, anchor, at)) || (e.key !== "Enter" && e.key !== " ")) return;
    const several = picks !== null && picks.picks.size > 0;
    if (!several && (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey)) return;
    e.preventDefault();
    if (several) return;
    if (e.key === "Enter") detail.rename(id);
    else detail.promote(id);
  };

  const onDragStart = (e: ReactDragEvent<HTMLDivElement>, id: ItemId): void => {
    down.current = null;
    dragged.current = id;
    dragSource.current = e.currentTarget;
    e.dataTransfer.setData("text/plain", id);
    e.dataTransfer.effectAllowed = "move";
    const set = carriedBy(id);
    if (set === null) return;
    setCarrying(id);
    dragPicture(e, set.length);
  };

  const onHeadDragStart = (e: ReactDragEvent<HTMLElement>, id: StepId): void => {
    draggedStep.current = id;
    dragSource.current = e.currentTarget;
    e.dataTransfer.setData(STEP_DRAG, id);
    e.dataTransfer.effectAllowed = "move";
  };

  const onDragEnd = (): void => {
    setCarrying(null);
    dragged.current = null;
    draggedStep.current = null;
    dragSource.current = null;
    clearAim();
  };

  useLayoutEffect(() => {
    if (dragSource.current === null || dragSource.current.isConnected) return;
    const id = dragged.current;
    onDragEnd();
    if (id !== null && !view.plan.items.has(id)) dragged.current = id;
  });

  const onDragOver = (e: ReactDragEvent<HTMLElement>, to: StepId): void => {
    if (dragged.current === null && draggedStep.current === null) return;
    e.preventDefault();
    aim(dragged.current, to, e.clientY);
  };

  const onDragLeave = (e: ReactDragEvent<HTMLElement>): void => {
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    clearAim();
  };

  const onDrop = (e: ReactDragEvent<HTMLElement>, to: StepId): void => {
    e.preventDefault();
    const id = dragged.current;
    const step = draggedStep.current;
    onDragEnd();
    if (step !== null) reorderTo(step, to);
    else if (id !== null) dropCard(id, to, e.clientY);
  };

  const dropProps = (to: StepId) =>
    p.readOnly
      ? {}
      : {
          "data-drop": to,
          onDragOver: (e: ReactDragEvent<HTMLElement>) => onDragOver(e, to),
          onDragLeave,
          onDrop: (e: ReactDragEvent<HTMLElement>) => onDrop(e, to),
        };

  const commitRename = (step: Step, name: string): void => {
    if (liveStep(p.session, step.id) === null) return;
    if (name.trim() === stepLabel(step)) {
      setRenaming(null);
      return;
    }
    if (run({ t: "step", op: "rename", step: step.id, name }) !== null) setRenaming(null);
  };

  const commitDraft = (step: Step, name: string): boolean => {
    if (liveStep(p.session, step.id) === null) return true;
    const now = p.session.view();
    const built = run(newItemIntent(now, now.today, "task", name, { column: step.id }));
    if (built === null) return false;
    setDraft(null);
    setUi(showItem(p.session.view(), "board", viewer, createdItem(built)));
    return true;
  };

  const pickColour = (id: StepId, c: StepColour): void => {
    const step = liveStep(p.session, id);
    setPop(null);
    if (step === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    if (c !== step.colour) run({ t: "step", op: "colour", step: id, colour: c });
  };

  const applyLimit = (id: StepId, text: string): void => {
    const step = liveStep(p.session, id);
    if (step === null) {
      setPop(null);
      toast(STALE_CONFIRM, "bad");
      return;
    }
    const limit = limitOfText(text);
    if (limit === step.limit) {
      setPop(null);
      return;
    }
    if (run({ t: "step", op: "limit", step: id, limit }) !== null) setPop(null);
  };

  const inHand = liftedCard ?? carrying;
  const lifted: ReadonlySet<ItemId> = new Set(inHand === null ? [] : (carriedBy(inHand) ?? (liftedCard === null ? [] : [liftedCard])));

  const card = (item: Item) => {
    const drags = !p.readOnly && !touchOs;
    const pick = picks !== null && picks.can(item.id) ? picks : null;
    const chosen = ui.selected === item.id || pick?.has(item.id) === true;
    return (
      <div
        key={item.id}
        className={["card", ...(chosen ? ["selected"] : []), ...(lifted.has(item.id) ? ["lifted"] : [])].join(" ")}
        data-card={item.id}
        data-insert={mark !== null && mark.card === item.id ? mark.side : undefined}
        role="group"
        aria-labelledby={`${ids}-${item.id}-name`}
        aria-describedby={`${ids}-${item.id}-meta`}
        aria-current={ui.selected === item.id ? "true" : undefined}
        tabIndex={0}
        draggable={drags}
        onPointerDown={(e) => {
          if (byTouch(e)) holdDown(e, { k: "card", item: item.id, x: e.clientX, y: e.clientY, keys: keysOf(e) });
          else onDown(e, item.id);
        }}
        onMouseDown={(e) => {
          if (pick === null || !e.shiftKey) return;
          e.preventDefault();
          e.currentTarget.focus({ preventScroll: true });
        }}
        onPointerMove={(e) => {
          if (byTouch(e)) holdMove(e);
        }}
        onPointerUp={(e) => {
          if (byTouch(e)) holdUp(e);
          else onUp(e, item.id);
        }}
        onPointerCancel={(e) => {
          if (byTouch(e)) holdCancel(e);
          else down.current = null;
        }}
        onContextMenu={(e) => onCardContext(e, item.id)}
        onKeyDown={(e) => onKey(e, item.id)}
        onDragStart={drags ? (e) => onDragStart(e, item.id) : undefined}
        onDragEnd={drags ? onDragEnd : undefined}
      >
        {pick !== null && <PickBox id={item.id} name={item.name} pick={pick} />}
        <CardBody view={view} layout={layout} item={item} id={`${ids}-${item.id}`} />
      </div>
    );
  };

  const unstrip = (step: Step, kind: StripKind): void => {
    if (kind === "hidden") setPrefs({ ...prefs, hidden: prefs.hidden.filter((id) => id !== step.id) });
    else if (kind === "done") foldTo({ ...prefs, doneOpen: true }, step.id, "head");
    else foldTo({ ...prefs, folded: prefs.folded.filter((id) => id !== step.id) }, step.id, "head");
  };

  const strip = (step: Step, count: number, kind: StripKind) => (
    <button
      key={step.id}
      type="button"
      className={["col-strip", `strip-${kind}`, ...(over === step.id ? ["over"] : []), ...(liftedStep === step.id ? ["lifted"] : [])].join(" ")}
      style={stepStyle(step.colour)}
      data-col={step.id}
      data-strip={kind}
      aria-label={kind === "hidden" ? hiddenStripLabel(stepLabel(step), count) : doneStripLabel(stepLabel(step), count)}
      draggable={!p.readOnly && !touchOs}
      onDragStart={p.readOnly || touchOs ? undefined : (e) => onHeadDragStart(e, step.id)}
      onDragEnd={p.readOnly || touchOs ? undefined : onDragEnd}
      onClick={() => {
        if (consumedHold(step)) return;
        unstrip(step, kind);
      }}
      onContextMenu={(e) => onHeadContext(e, step)}
      {...headTouch(step)}
      {...dropProps(step.id)}
    >
      <span className="swatch" />
      <span className="strip-count">{count}</span>
      <span className="strip-name">{stepLabel(step)}</span>
    </button>
  );

  const badge = ({ items, fits }: ColumnCards, limit: number | null): string => (filter === null ? countText(items.length, limit) : countText(fits.length, null));

  const stepColumn = (c: Extract<BoardColumn, { kind: "step" }>) => {
    const { step, items, fits, shown, completing } = c;
    const past = step.limit !== null && items.length > step.limit;
    const naming = renaming === step.id;
    const fold = touchOs ? null : foldOf(step.id, items, completing);
    return (
      <section
        key={step.id}
        className={["col", ...(over === step.id ? ["over"] : []), ...(liftedStep === step.id ? ["lifted"] : [])].join(" ")}
        style={stepStyle(step.colour)}
        data-col={step.id}
        {...dropProps(step.id)}
      >
        <div
          className="col-head"
          draggable={!p.readOnly && !touchOs && !naming}
          onDragStart={p.readOnly || touchOs || naming ? undefined : (e) => onHeadDragStart(e, step.id)}
          onDragEnd={p.readOnly || touchOs || naming ? undefined : onDragEnd}
          onContextMenu={(e) => onHeadContext(e, step)}
          {...headTouch(step)}
        >
          <span className="swatch" />
          {naming ? <RenameInput step={step} onCommit={(name) => commitRename(step, name)} onCancel={() => setRenaming(null)} /> : <h2>{stepLabel(step).toLocaleUpperCase()}</h2>}
          <span className={past ? "col-count over" : "col-count"} title={past && step.limit !== null ? (filter === null ? overLimit(step.limit) : overLimitInAll(items.length, step.limit)) : undefined}>
            {badge(c, step.limit)}
          </span>
          {!p.readOnly && (
            <button type="button" className="col-btn col-add" aria-label={addLabel(stepLabel(step))} title={addLabel(stepLabel(step))} onClick={() => setDraft(step.id)}>
              <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M8 3v10M3 8h10" />
              </svg>
            </button>
          )}
          <button
            type="button"
            className="col-btn col-more"
            aria-label={moreLabel(stepLabel(step))}
            title={moreLabel(stepLabel(step))}
            aria-haspopup="menu"
            aria-expanded={menu.openFor === step.id}
            onClick={(e) => openHead(step, e.currentTarget, pointBelow(e.currentTarget), menu.open)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
              <circle cx="3.5" cy="8" r="1.3" />
              <circle cx="8" cy="8" r="1.3" />
              <circle cx="12.5" cy="8" r="1.3" />
            </svg>
          </button>
          {fold !== null && (
            <button
              type="button"
              className="col-btn col-collapse"
              aria-label={collapseLabel(stepLabel(step))}
              title={collapseLabel(stepLabel(step))}
              onClick={() => foldTo(fold, step.id, "strip")}
            >
              <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6">
                <path d="M10 3 5 8l5 5" />
              </svg>
            </button>
          )}
        </div>
        <div className="col-body">
          {draft === step.id && !p.readOnly && <DraftCard key={`draft-${step.id}`} step={step} onCommit={(name) => commitDraft(step, name)} onDiscard={() => setDraft(null)} />}
          {shown.length === 0 ? draft === step.id ? null : <p className="note">{emptyColumnText(items.length, fits.length, completing, query)}</p> : shown.map(card)}
        </div>
      </section>
    );
  };

  const noStepColumn = ({ items, fits, shown }: ColumnCards) => (
    <section key={NO_STEP_KEY} className="col col-nostep" data-col={NO_STEP_KEY}>
      <div className="col-head">
        <span className="swatch warn" />
        <h2>{NO_STEP}</h2>
        <span className="col-badge">{fits.length}</span>
      </div>
      <div className="col-note">
        <span>{NO_STEP_LINE}</span>
        {!p.readOnly && shown.length > 0 && <MoveAll steps={steps} onPick={(step) => run({ t: "toStep", items: shown.map((i) => i.id), step })} />}
      </div>
      <div className="col-body">{shown.length === 0 ? <p className="note">{emptyColumnText(items.length, fits.length, false, query)}</p> : shown.map(card)}</div>
    </section>
  );

  const column = (c: BoardColumn) => {
    if (c.kind === "noStep") return noStepColumn(c);
    if (c.kind === "step") return stepColumn(c);
    return strip(c.step, c.found, STRIPS[c.kind]);
  };

  const popStep = pop === null ? undefined : steps.find((s) => s.id === pop.step);
  const popGone = pop !== null && popStep === undefined;

  useEffect(() => {
    if (!popGone) return;
    setPop(null);
    toast(STALE_CONFIRM, "bad");
  }, [popGone]);

  const draftGone = draft !== null && !live.has(draft);
  useEffect(() => {
    if (!draftGone) return;
    setDraft(null);
    toast(STALE_CONFIRM, "bad");
  }, [draftGone]);

  const renameGone = renaming !== null && !live.has(renaming);
  useEffect(() => {
    if (!renameGone) return;
    setRenaming(null);
    toast(STALE_CONFIRM, "bad");
  }, [renameGone]);

  const noneFits = noTaskFits(p.filtered) && ui.kept === null && draft === null && renaming === null;

  return (
    <div className={["board", ...(picks === null ? [] : ["cards-pick"]), ...(picks?.active === true ? ["picking"] : [])].join(" ")}>
      {noneFits ? (
        <NoneFits />
      ) : (
        <>
          <BoardLine layout={layout} completing={projection.completing !== null} query={query} byDates={BY_DATES} onClear={() => setUi({ query: "" })} />
          <div className="nnl" ref={lane}>
            {layout.empty !== null && (
              <p className="note" data-empty-board="">
                {layout.empty}
              </p>
            )}
            {layout.columns.map(column)}
          </div>
        </>
      )}
      {menu.node}
      {cards.node}
      {pop !== null && popStep !== undefined && pop.kind === "colour" && <ColourPop name={stepLabel(popStep)} colour={popStep.colour} at={pop.at} back={pop.back} onPick={(c) => pickColour(popStep.id, c)} onClose={() => setPop(null)} />}
      {pop !== null && popStep !== undefined && pop.kind === "limit" && (
        <LimitPop step={popStep} at={pop.at} back={pop.back} onApply={(text) => applyLimit(popStep.id, text)} onClear={() => applyLimit(popStep.id, "")} onClose={() => setPop(null)} />
      )}
      {deleting.node}
    </div>
  );
}

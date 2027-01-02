import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Built } from "../../actions/intents";
import type { ItemId } from "../../domain/model";
import type { PlanSession } from "../../store/session";
import { useReadOnly } from "../common/readOnly";
import { toast } from "../../design/ui/Toast";
import { hasGroup, runBulk } from "../pick/bulkRun";
import { carriedWith } from "../pick/picks";
import { PICK_TEXT } from "../pick/text";
import type { PickApi } from "../pick/usePicks";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { NO_MOVES, type ItemMoves } from "../itemMenu/itemMenu";
import { useRun } from "../run";
import { useUiValue } from "../state";
import { columnById, type RowContext } from "./columns";
import type { ListModel } from "./model";
import type { ListPrefs } from "./prefs";
import { aimRow, aimRows, nudgeRow, type RowAim, type RowMove, type RowSpot } from "./rowDrop";
import { RowGrip } from "./RowGrip";
import { SortedNote } from "./SortedNote";
import { intoText, notShownText, sortedRefusal } from "./text";
import type { RowFlash } from "./useRowFlash";
import { useRowDrag } from "./useRowDrag";

export interface RowMovesHost {
  scroller(): HTMLElement;
  bounds(): { top: number; bottom: number };
  hit(x: number, y: number): RowSpot | null;
  settle(item: ItemId, focus: boolean, scroll: boolean): boolean;
}

export interface RowMovesInput extends RowMovesHost {
  session: PlanSession;
  ctx: RowContext;
  prefs: ListPrefs;
  model: ListModel;
  pick: PickApi | null;
  flash: RowFlash;
  onGrip(): void;
  onPrefs(next: ListPrefs): void;
}

export interface RowMoves {
  canMove(item: ItemId): boolean;
  grip(item: ItemId): ReactNode;
  onKey(e: ReactKeyboardEvent<HTMLElement>, item: ItemId): boolean;
  menuMoves(item: ItemId): ItemMoves;
  isLifted(item: ItemId): boolean;
  aim: Pick<RowMove, "line" | "lit" | "into"> | null;
  note: ReactNode;
  label: ReactNode;
  movable: boolean;
}

interface Pending {
  item: ItemId;
  focus: boolean;
  scroll: boolean;
}

const nameOf = (ctx: RowContext, id: ItemId): string => {
  const it = ctx.view.plan.items.get(id);
  if (it === undefined) throw new Error(`List: no item ${id}`);
  return it.name;
};

export function useRowMoves(p: RowMovesInput): RowMoves {
  const { ctx, prefs, model, flash } = p;
  const readOnly = useReadOnly(p.session);
  const { run } = useRun(p.session);
  const { ui } = useUiValue();
  const [note, setNote] = useState<{ item: ItemId; key: string } | null>(null);
  const pending = useRef<Pending | null>(null);
  const asked = useRef(ui.rowAsk);
  const shown = useMemo(() => new Set(model.order), [model]);
  const noteKey = JSON.stringify([ctx.view.plan.id, prefs.group, prefs.sort]);
  const canMove = (item: ItemId): boolean => !readOnly && shown.has(item) && !ctx.ghosts.has(item);

  if (note !== null && (note.key !== noteKey || readOnly)) setNote(null);

  const landed = (item: ItemId, built: Built | null, after: Omit<Pending, "item">): void => {
    if (built === null) {
      flash.show([item], "back");
      return;
    }
    setNote(null);
    flash.show([item], "land");
    pending.current = { item, ...after };
  };

  const act = (item: ItemId, aim: RowAim, after: Omit<Pending, "item">): void => {
    if (aim.k === "none") return;
    if (aim.k === "sorted") {
      setNote({ item, key: noteKey });
      flash.show([item], "back");
      return;
    }
    landed(item, run(aim.intent, aim.say), after);
  };

  const carriedBy = (item: ItemId): readonly ItemId[] | null => (p.pick === null ? null : carriedWith(p.pick.picks, item));

  const drop = (item: ItemId, spot: RowSpot): void => {
    const after = { focus: true, scroll: false };
    const set = carriedBy(item);
    if (set === null) {
      act(item, aimRow(ctx, prefs, model, item, spot), after);
      return;
    }
    const to = aimRows(ctx, model, set, item, spot);
    if (to.k === "set") landed(item, runBulk(p.session, run, set, to.edit), after);
  };

  const { drag, label, onGrip } = useRowDrag({
    scroller: p.scroller,
    bounds: p.bounds,
    hit: p.hit,
    can: canMove,
    onDrop: drop,
    onTap: (item, keys) => {
      if (ui.selecting && p.pick?.can(item) === true) p.pick.box(item, keys);
    },
  });

  useLayoutEffect(() => {
    const now = pending.current;
    if (now !== null && p.settle(now.item, now.focus, now.scroll)) pending.current = null;
  });

  useEffect(() => {
    const ask = ui.rowAsk;
    if (ask === asked.current) return;
    asked.current = ask;
    if (ask === null) return;
    if (!shown.has(ask.item)) {
      toast(notShownText(nameOf(ctx, ask.item)), "bad");
      return;
    }
    if (canMove(ask.item)) act(ask.item, nudgeRow(ctx, prefs, model, ask.item, ask.by), { focus: false, scroll: true });
  });

  const nudged = (item: ItemId, by: 1 | -1): RowMove | null => {
    const aim = canMove(item) ? nudgeRow(ctx, prefs, model, item, by) : null;
    return aim !== null && aim.k === "move" && aim.intent.t === "place" ? aim : null;
  };
  const nudge = (item: ItemId, by: 1 | -1): void => {
    const aim = nudged(item, by);
    if (aim === null) toast(STALE_CONFIRM, "bad");
    else act(item, aim, { focus: true, scroll: true });
  };
  const nudgeNow = useRef(nudge);
  useLayoutEffect(() => {
    nudgeNow.current = nudge;
  });
  const menuMoves = (item: ItemId): ItemMoves => {
    if (!canMove(item)) return NO_MOVES;
    const step = (by: 1 | -1) => (nudged(item, by) === null ? null : () => nudgeNow.current(item, by));
    return { up: step(-1), down: step(1) };
  };

  const set = drag === null ? null : carriedBy(drag.item);
  const inHand: ReadonlySet<ItemId> = new Set(drag === null ? [] : (set ?? [drag.item]));

  const aimAt = (item: ItemId, spot: RowSpot): RowMoves["aim"] => {
    if (set === null) {
      const one = aimRow(ctx, prefs, model, item, spot);
      return one.k === "move" ? one : null;
    }
    const all = aimRows(ctx, model, set, item, spot);
    return all.k === "set" ? { line: null, lit: all.lit, into: null } : null;
  };

  const aim = drag === null || drag.spot === null || !canMove(drag.item) ? null : aimAt(drag.item, drag.spot);

  const labelOf = (item: ItemId): string => {
    if (set !== null) return PICK_TEXT.what({ n: set.length, groups: hasGroup(ctx.view, set) });
    return aim === null || aim.into === null ? nameOf(ctx, item) : intoText(nameOf(ctx, item), aim.into);
  };

  const dismiss = (item: ItemId): void => {
    setNote(null);
    pending.current = { item, focus: true, scroll: false };
  };

  return {
    canMove,
    movable: !readOnly,
    grip: (item) =>
      canMove(item) ? (
        <RowGrip
          name={nameOf(ctx, item)}
          onDown={(e: ReactPointerEvent<HTMLButtonElement>) => {
            p.onGrip();
            onGrip(e, item);
          }}
        />
      ) : null,
    onKey: (e, item) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return false;
      if (readOnly) return false;
      e.preventDefault();
      act(item, nudgeRow(ctx, prefs, model, item, e.key === "ArrowUp" ? -1 : 1), { focus: true, scroll: true });
      return true;
    },
    menuMoves,
    isLifted: (item) => inHand.has(item),
    aim,
    note:
      note === null ? null : (
        <SortedNote
          text={sortedRefusal(prefs.sort.map((s) => columnById(s.id).title))}
          onArrange={() => {
            p.onPrefs({ ...prefs, sort: [] });
            dismiss(note.item);
          }}
          onClose={() => dismiss(note.item)}
        />
      ),
    label:
      drag === null || !ctx.view.plan.items.has(drag.item)
        ? null
        : createPortal(
            <div ref={label} className="row-label" aria-hidden="true">
              {labelOf(drag.item)}
            </div>,
            document.body,
          ),
  };
}

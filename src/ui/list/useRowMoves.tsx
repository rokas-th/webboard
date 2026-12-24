import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { ItemId } from "../../domain/model";
import type { PlanSession } from "../../store/session";
import { useReadOnly } from "../common/readOnly";
import { toast } from "../../design/ui/Toast";
import { useRun } from "../run";
import { useUiValue } from "../state";
import { columnById, type RowContext } from "./columns";
import type { ListModel } from "./model";
import type { ListPrefs } from "./prefs";
import { aimRow, nudgeRow, type RowAim, type RowMove, type RowSpot } from "./rowDrop";
import { RowGrip } from "./RowGrip";
import { SortedNote } from "./SortedNote";
import { intoText, notShownText, sortedRefusal } from "./text";
import { useRowDrag } from "./useRowDrag";

export const FLASH_MS = 700;

export type Flash = "land" | "back";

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
  onPrefs(next: ListPrefs): void;
}

export interface RowMoves {
  canMove(item: ItemId): boolean;
  grip(item: ItemId): ReactNode;
  onKey(e: ReactKeyboardEvent<HTMLElement>, item: ItemId): boolean;
  lifted: ItemId | null;
  aim: RowMove | null;
  flashOf(item: ItemId): Flash | undefined;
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
  const { ctx, prefs, model } = p;
  const readOnly = useReadOnly(p.session);
  const { run } = useRun(p.session);
  const { ui } = useUiValue();
  const [note, setNote] = useState<{ item: ItemId; key: string } | null>(null);
  const [flash, setFlash] = useState<{ item: ItemId; k: Flash } | null>(null);
  const pending = useRef<Pending | null>(null);
  const asked = useRef(ui.rowAsk);
  const shown = useMemo(() => new Set(model.order), [model]);
  const noteKey = JSON.stringify([ctx.view.plan.id, prefs.group, prefs.sort]);
  const canMove = (item: ItemId): boolean => !readOnly && shown.has(item) && !ctx.ghosts.has(item);

  if (note !== null && (note.key !== noteKey || readOnly)) setNote(null);

  const act = (item: ItemId, aim: RowAim, after: Omit<Pending, "item">): void => {
    if (aim.k === "none") return;
    if (aim.k === "sorted") {
      setNote({ item, key: noteKey });
      setFlash({ item, k: "back" });
      return;
    }
    const built = run(aim.intent, aim.say);
    if (built === null) {
      setFlash({ item, k: "back" });
      return;
    }
    setNote(null);
    setFlash({ item, k: "land" });
    pending.current = { item, ...after };
  };

  const { drag, label, onGrip } = useRowDrag({
    scroller: p.scroller,
    bounds: p.bounds,
    hit: p.hit,
    can: canMove,
    onDrop: (item, spot) => act(item, aimRow(ctx, prefs, model, item, spot), { focus: true, scroll: false }),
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

  useEffect(() => {
    if (flash === null) return;
    const t = window.setTimeout(() => setFlash(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [flash]);

  const found = drag === null || drag.spot === null || !canMove(drag.item) ? null : aimRow(ctx, prefs, model, drag.item, drag.spot);
  const aim = found !== null && found.k === "move" ? found : null;

  const dismiss = (item: ItemId): void => {
    setNote(null);
    pending.current = { item, focus: true, scroll: false };
  };

  return {
    canMove,
    movable: !readOnly,
    grip: (item) => (canMove(item) ? <RowGrip name={nameOf(ctx, item)} onDown={(e: ReactPointerEvent<HTMLButtonElement>) => onGrip(e, item)} /> : null),
    onKey: (e, item) => {
      if (!e.altKey || e.metaKey || e.ctrlKey || e.shiftKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return false;
      if (readOnly) return false;
      e.preventDefault();
      act(item, nudgeRow(ctx, prefs, model, item, e.key === "ArrowUp" ? -1 : 1), { focus: true, scroll: true });
      return true;
    },
    lifted: drag === null ? null : drag.item,
    aim,
    flashOf: (item) => (flash !== null && flash.item === item ? flash.k : undefined),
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
              {aim === null || aim.into === null ? nameOf(ctx, drag.item) : intoText(nameOf(ctx, drag.item), aim.into)}
            </div>,
            document.body,
          ),
  };
}

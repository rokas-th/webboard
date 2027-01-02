import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, ReactNode } from "react";
import type { ItemId } from "../../domain/model";
import type { PlanSession } from "../../store/session";
import { T } from "../../text";
import type { Point } from "../common/ContextMenu";
import { pointBelow } from "../common/pickMenu";
import { useReadOnly } from "../common/readOnly";
import { useDetail } from "../detail/DetailContext";
import { carriedWith } from "../pick/picks";
import { useBulkMenu } from "./useBulkMenu";
import { useItemMenu, type ItemMoves } from "./itemMenu";
import { useMarkTouch } from "./useMarkTouch";
import { useGroupMenu } from "./useGroupMenu";
import { inField, useRowHold, type RowHold } from "./useRowHold";

export interface RowHandlers {
  onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
  onPointerMove(e: ReactPointerEvent<HTMLElement>): void;
  onPointerUp(e: ReactPointerEvent<HTMLElement>): void;
  onPointerCancel(e: ReactPointerEvent<HTMLElement>): void;
  onClickCapture(e: ReactMouseEvent<HTMLElement>): void;
  onContextMenu(e: ReactMouseEvent<HTMLElement>): void;
}

export interface RowMenu {
  open(item: ItemId, anchor: HTMLElement, at: Point): void;
  handlers(item: ItemId): RowHandlers;
  onKey(e: ReactKeyboardEvent<HTMLElement>, item: ItemId): boolean;
  hold: RowHold;
  node: ReactNode;
}

const asksForMenu = (e: ReactKeyboardEvent<HTMLElement>): boolean => e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey);

export function menuByKey(e: ReactKeyboardEvent<HTMLElement>, open: (anchor: HTMLElement, at: Point) => void): boolean {
  if (!asksForMenu(e)) return false;
  e.preventDefault();
  open(e.currentTarget, pointBelow(e.currentTarget));
  return true;
}

export function useRowMenu(session: PlanSession, groupRows: boolean, movesOf: (item: ItemId) => ItemMoves, onChoosing: (item: ItemId) => void = () => undefined): RowMenu {
  const detail = useDetail();
  const readOnly = useReadOnly(session);
  const groups = useGroupMenu(session, readOnly, groupRows, detail.open);
  const one = useItemMenu(session, T.menu.item, readOnly, detail.open, movesOf);
  const many = useBulkMenu(session);
  const onMark = useMarkTouch();

  const open = (item: ItemId, anchor: HTMLElement, at: Point): void => {
    const it = session.view().plan.items.get(item);
    if (it === undefined) throw new Error(`Row menu: no item ${item}`);
    const set = detail.pick === null ? null : carriedWith(detail.pick.picks, item);
    if (set !== null) {
      many.open(set, item, anchor, at);
      return;
    }
    const group = it.kind === "group";
    if (group && !groupRows) {
      groups.open(item, anchor, at);
      return;
    }
    onChoosing(item);
    if (!detail.choose(item)) return;
    (group ? groups : one).open(item, anchor, at);
  };

  const hold = useRowHold((item, row) => open(item, row, pointBelow(row)));

  return {
    open,
    hold,
    handlers: (item) => ({
      onPointerDown: (e) => hold.down(e, item),
      onPointerMove: hold.move,
      onPointerUp: hold.up,
      onPointerCancel: hold.cancel,
      onClickCapture: hold.click,
      onContextMenu: (e) => {
        if (inField(e.target)) return;
        e.preventDefault();
        if (!hold.touching() && !onMark(e.target)) open(item, e.currentTarget, { x: e.clientX, y: e.clientY });
      },
    }),
    onKey: (e, item) => menuByKey(e, (anchor, at) => open(item, anchor, at)),
    node: (
      <>
        {groups.node}
        {one.node}
        {many.node}
      </>
    ),
  };
}

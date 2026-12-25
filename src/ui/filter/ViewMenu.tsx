import type { RefObject } from "react";
import type { PickRow, PickSection } from "../common/ContextMenu";
import { pointBelowEnd, usePickMenu } from "../common/pickMenu";
import { DELETE_VIEW, SAVE_CHANGES, UNDO_CHANGES, VIEW_MENU, VIEW_MENU_GLYPH } from "./text";
import { focusAllTasks, type ViewEdit } from "./views";

const row = (id: string, title: string): PickRow => ({ id, title, checked: false, checkable: false });

const CHANGES: PickSection = { title: null, rows: [row("save", SAVE_CHANGES), row("undo", UNDO_CHANGES)] };

const REMOVE: PickSection = { title: null, rows: [row("delete", DELETE_VIEW)] };

export function ViewMenu(p: { edit: ViewEdit; root: RefObject<HTMLElement | null>; className: string }) {
  const menu = usePickMenu(VIEW_MENU);
  const { active, changed } = p.edit;
  if (active === null) return null;

  const chosen = (id: string): void => {
    switch (id) {
      case "save":
        return p.edit.keepChanges();
      case "undo":
        return p.edit.undoChanges();
      case "delete":
        focusAllTasks(p.root);
        return p.edit.remove();
      default:
        throw new Error(`${VIEW_MENU}: no row ${id}`);
    }
  };

  return (
    <>
      <button
        type="button"
        className={p.className}
        aria-label={VIEW_MENU}
        aria-haspopup="menu"
        aria-expanded={menu.openFor === active.id}
        onClick={(e) => menu.open(active.id, e.currentTarget, pointBelowEnd(e.currentTarget), changed ? [CHANGES, REMOVE] : [REMOVE], chosen, active.name)}
      >
        {VIEW_MENU_GLYPH}
      </button>
      {menu.node}
    </>
  );
}

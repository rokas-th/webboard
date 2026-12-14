import { useLayoutEffect, useRef, type RefObject } from "react";
import type { PlanId } from "../../domain/model";

export type RowControl = "trash" | "restore" | "purge";

interface Leaving {
  id: PlanId;
  index: number;
  control: RowControl;
  before: readonly HTMLElement[];
}

const listOf = (control: RowControl, live: readonly PlanId[], trashed: readonly PlanId[]): readonly PlanId[] => (control === "trash" ? live : trashed);

function nearestBefore(before: readonly HTMLElement[]): void {
  const to = [...before].reverse().find((el) => {
    if (!el.isConnected) return false;
    el.focus();
    return document.activeElement === el;
  });
  if (to === undefined) throw new Error("Sidebar: no control before the emptied list takes the focus");
}

function focusRow(root: HTMLElement, id: PlanId, control: RowControl): boolean {
  const row = [...root.querySelectorAll<HTMLElement>("li[data-plan]")].find((li) => li.dataset.plan === id);
  if (row === undefined) throw new Error(`Sidebar: the row of ${id} is not rendered`);
  const first = row.querySelector<HTMLElement>("button");
  const target = row.querySelector<HTMLElement>(`[data-control="${control}"]`);
  if (first === null || target === null) throw new Error(`Sidebar: the row of ${id} has no ${control} control`);
  first.focus();
  target.focus();
  return document.activeElement === target;
}

export function useRowHandOver(
  root: RefObject<HTMLElement | null>,
  live: readonly PlanId[],
  trashed: readonly PlanId[],
  confirming: boolean,
  listed: (id: PlanId, control: RowControl) => boolean,
): (pressed: HTMLButtonElement, id: PlanId, control: RowControl, run: () => void) => void {
  const leaving = useRef<Leaving | null>(null);
  useLayoutEffect(() => {
    const l = leaving.current;
    if (l === null || (l.control === "purge" && confirming)) return;
    leaving.current = null;
    const ids = listOf(l.control, live, trashed);
    if (ids.includes(l.id)) return;
    const here = document.activeElement;
    if (here !== null && here !== document.body) return;
    const nav = root.current;
    if (nav === null) throw new Error("Sidebar: handing the focus on without its element");
    const nearest = [...ids.slice(l.index), ...ids.slice(0, l.index).reverse()];
    if (!nearest.some((id) => focusRow(nav, id, l.control))) nearestBefore(l.before);
  });
  return (pressed, id, control, run) => {
    const nav = root.current;
    const list = pressed.closest("ul");
    if (nav === null || list === null) throw new Error(`Sidebar: ${control} pressed outside its list`);
    const before = [...nav.querySelectorAll<HTMLElement>("button")].filter((b) => (list.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_PRECEDING) !== 0);
    leaving.current = document.activeElement === pressed ? { id, index: listOf(control, live, trashed).indexOf(id), control, before } : null;
    run();
    if (control !== "purge" && listed(id, control)) leaving.current = null;
  };
}

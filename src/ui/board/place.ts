import type { ItemId, StepId } from "../../domain/model";
import { landingIn, type BoardProjection } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import type { CardMoves, CardSpot } from "./cardMenu";
import { statusOf, type BoardColumn, type BoardLayout } from "./layout";

export type Mark = { card: ItemId; side: "before" | "after" };

export type Slot = { k: "column" } | { k: "same" } | { k: "spot"; spot: CardSpot; mark: Mark | null };

type OpenColumn = Extract<BoardColumn, { kind: "step" }>;

const openColumns = (layout: BoardLayout): readonly OpenColumn[] => layout.columns.filter((c): c is OpenColumn => c.kind === "step");

export function movesOf(view: PlanView, layout: BoardLayout, item: ItemId): CardMoves {
  const c = openColumns(layout).find((x) => x.shown.some((i) => i.id === item));
  if (c === undefined) return { up: null, down: null };
  const done = statusOf(view, item) === "done";
  const part = c.shown.filter((i) => !c.completing || (statusOf(view, i.id) === "done") === done);
  const at = part.findIndex((i) => i.id === item);
  return {
    up: at === 0 ? null : { step: c.step.id, before: part[at - 1].id },
    down: at === part.length - 1 ? null : { step: c.step.id, before: at + 2 < part.length ? part[at + 2].id : null },
  };
}

export interface Landed {
  same: boolean;
  below: ItemId | null;
}

export function landedAt(view: PlanView, projection: BoardProjection, column: readonly ItemId[], shown: readonly ItemId[], item: ItemId, to: StepId, before: ItemId | null): Landed {
  const { at, top } = landingIn(view.derived, projection, item, to, before);
  const order = column.filter((id) => id !== item);
  const rest = shown.filter((id) => id !== item);
  const below = rest.find((id) => order.indexOf(id) >= top + at) ?? null;
  const own = shown.indexOf(item);
  return { same: own >= 0 && (rest[own] ?? null) === below, below };
}

export function slotAt(view: PlanView, projection: BoardProjection, layout: BoardLayout, root: HTMLElement, item: ItemId, to: StepId, y: number): Slot {
  const c = openColumns(layout).find((x) => x.step.id === to);
  if (c === undefined || c.items.every((i) => i.id === item)) return { k: "column" };
  const shownEls = new Map([...root.querySelectorAll<HTMLElement>("[data-card]")].map((e) => [e.dataset.card, e]));
  const middleOf = (id: ItemId): number => {
    const el = shownEls.get(id);
    if (el === undefined) throw new Error(`Board: card ${id} is not on screen in step ${to}`);
    const r = el.getBoundingClientRect();
    return (r.top + r.bottom) / 2;
  };
  const rest = c.shown.map((i) => i.id).filter((id) => id !== item);
  const before = rest.find((id) => y < middleOf(id)) ?? null;
  const { same, below } = landedAt(
    view,
    projection,
    c.items.map((i) => i.id),
    c.shown.map((i) => i.id),
    item,
    to,
    before,
  );
  if (same) return { k: "same" };
  const last = rest[rest.length - 1];
  const line: Mark | null = below !== null ? { card: below, side: "before" } : last === undefined ? null : { card: last, side: "after" };
  return { k: "spot", spot: { step: to, before }, mark: line };
}

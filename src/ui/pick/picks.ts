import type { ItemId } from "../../domain/model";

export interface PickState {
  picked: ReadonlySet<ItemId>;
  pickAnchor: ItemId | null;
  selecting: boolean;
  selected: ItemId | null;
}

export type PickHow = "only" | "toggle" | "range";

export interface PressKeys {
  meta: boolean;
  ctrl: boolean;
  shift: boolean;
}

export const NO_KEYS: PressKeys = Object.freeze({ meta: false, ctrl: false, shift: false });

export const NO_PICKS: ReadonlySet<ItemId> = new Set();

type Ids = readonly ItemId[];

type Leaf = (id: ItemId) => boolean;

export function howOf(keys: PressKeys, boxed: boolean, anchored: boolean): PickHow {
  if (keys.shift && anchored) return "range";
  if (boxed || (!keys.shift && (keys.meta || keys.ctrl))) return "toggle";
  return "only";
}

export function settled(s: PickState): PickState {
  if (s.picked.size === 0) return s;
  const [first] = s.picked;
  return s.picked.size === 1 && !s.selecting ? { ...s, picked: NO_PICKS, selected: first } : { ...s, selected: null };
}

const startOf = (s: PickState, pickable: Ids): Ids => {
  if (s.picked.size > 0) return [...s.picked];
  return s.selected !== null && pickable.includes(s.selected) ? [s.selected] : [];
};

const tasksOf = (s: PickState, pickable: Ids, leaf: Leaf): Ids => (s.picked.size > 0 ? [...s.picked] : startOf(s, pickable).filter(leaf));

const withPicks = (s: PickState, ids: Ids, pickAnchor: ItemId | null): PickState => settled({ ...s, picked: new Set(ids), pickAnchor, selected: null });

function between(from: ItemId | null, to: ItemId, pickable: Ids): Ids {
  const ends = [from === null ? -1 : pickable.indexOf(from), pickable.indexOf(to)];
  if (ends.some((at) => at < 0)) throw new Error(`Select: no range from ${from} to ${to}`);
  return pickable.slice(Math.min(...ends), Math.max(...ends) + 1);
}

export function pickPress(s: PickState, id: ItemId, how: PickHow, pickable: Ids, leaf: Leaf): PickState {
  switch (how) {
    case "only":
      return { ...s, picked: NO_PICKS, pickAnchor: id, selected: id };
    case "toggle": {
      const start = startOf(s, pickable);
      return withPicks(s, start.includes(id) ? start.filter((x) => x !== id) : [...start, id], id);
    }
    case "range": {
      const ids = [...tasksOf(s, pickable, leaf), ...between(s.pickAnchor, id, pickable).filter(leaf)];
      return ids.length === 0 ? s : withPicks(s, ids, s.pickAnchor);
    }
  }
}

export const pickAll = (s: PickState, pickable: Ids, leaf: Leaf): PickState => withPicks(s, [...tasksOf(s, pickable, leaf), ...pickable.filter(leaf)], s.pickAnchor);

export function extendPick(s: PickState, by: 1 | -1, pickable: Ids, leaf: Leaf): PickState {
  const at = s.pickAnchor === null ? -1 : pickable.indexOf(s.pickAnchor);
  const ahead = by > 0 ? pickable.slice(at + 1) : pickable.slice(0, at < 0 ? pickable.length : at).reverse();
  const held = tasksOf(s, pickable, leaf);
  const taken = new Set(held);
  const next = ahead.find((id) => leaf(id) && !taken.has(id));
  return next === undefined ? s : withPicks(s, [...held, next], next);
}

export function prunePicks(s: PickState, pickable: ReadonlySet<ItemId>): PickState {
  const left = [...s.picked].filter((id) => pickable.has(id));
  return left.length === s.picked.size ? s : withPicks(s, left, s.pickAnchor);
}

export function livePicks(s: PickState, pickable: ReadonlySet<ItemId> | null): PickState {
  if (pickable !== null) return prunePicks(s, pickable);
  return s.picked.size === 0 && !s.selecting ? s : { ...s, picked: NO_PICKS, selecting: false };
}

export const startSelecting = (s: PickState, pickable: Ids): PickState => {
  const start = startOf(s, pickable);
  return start.length === 0 ? { ...s, selecting: true } : withPicks({ ...s, selecting: true }, start, s.pickAnchor);
};

export const clearPicks = (s: PickState): PickState => ({ ...s, picked: NO_PICKS, pickAnchor: null, selecting: false, selected: null });

export const barShown = (s: PickState): boolean => s.picked.size > 1 || (s.selecting && s.picked.size > 0);

export const carriedWith = (picks: ReadonlySet<ItemId> | null, item: ItemId): Ids | null => (picks !== null && picks.size > 1 && picks.has(item) ? [...picks] : null);

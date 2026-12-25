import { generateNKeysBetween } from "fractional-indexing";

export interface Keyed {
  id: string;
  order: string;
}

export interface Slot {
  order: string;
  rekeyed: readonly Keyed[];
}

export interface Slots {
  orders: readonly string[];
  rekeyed: readonly Keyed[];
}

export function slotsAfter(sibs: readonly Keyed[], after: string | null, n: number, missing: () => Error): Slots {
  const a = after === null ? null : sibs.find((s) => s.id === after);
  if (a === undefined) throw missing();
  const at = a === null ? 0 : sibs.indexOf(a) + 1;
  const next = at < sibs.length ? sibs[at] : null;
  if (n === 0 || a === null || next === null || next.order !== a.order) {
    return { orders: n === 0 ? [] : generateNKeysBetween(a?.order ?? null, next?.order ?? null, n), rekeyed: [] };
  }
  const first = sibs.findIndex((s) => s.order === a.order);
  const run = sibs.filter((s) => s.order === a.order);
  const last = first + run.length;
  const keys = generateNKeysBetween(first > 0 ? sibs[first - 1].order : null, last < sibs.length ? sibs[last].order : null, run.length + n);
  const slot = at - first;
  return {
    orders: keys.slice(slot, slot + n),
    rekeyed: run.map((s, k) => ({ id: s.id, order: keys[k < slot ? k : k + n] })),
  };
}

export function slotAfter(sibs: readonly Keyed[], after: string | null, missing: () => Error): Slot {
  const { orders, rekeyed } = slotsAfter(sibs, after, 1, missing);
  return { order: orders[0], rekeyed };
}

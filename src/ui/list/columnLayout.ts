export interface ColumnSlot {
  min: number;
  weight: number;
  fixed: number | null;
}

const total = (ns: readonly number[]): number => ns.reduce((a, b) => a + b, 0);

function share(rest: number, slots: readonly ColumnSlot[], held: ReadonlySet<number>): number[] {
  const free = slots.map((_, i) => i).filter((i) => !held.has(i));
  const room = rest - total([...held].map((i) => slots[i].min));
  const weight = total(free.map((i) => slots[i].weight));
  const parts = slots.map((s, i) => (held.has(i) ? s.min : (room * s.weight) / weight));
  const under = free.filter((i) => parts[i] < slots[i].min);
  return under.length === 0 ? parts : share(rest, slots, new Set([...held, ...under]));
}

const firstShare = (rest: number, slots: readonly ColumnSlot[]): number =>
  rest <= total(slots.map((s) => s.min)) ? slots[0].min : Math.max(slots[0].min, Math.floor(share(rest, slots, new Set())[0]));

export function columnWidths(available: number, slots: readonly ColumnSlot[], cap: number): number[] {
  if (slots.length === 0) throw new Error("List: no columns to lay out");
  if (!Number.isSafeInteger(available) || available < 0) throw new Error(`List: ${available} px is not an available width`);
  slots.forEach((s, i) => {
    if (!(s.min >= 1)) throw new Error(`List: column ${i} has a minimum of ${s.min}, below 1`);
    if (s.min > cap) throw new Error(`List: column ${i} has a minimum of ${s.min}, above the cap of ${cap}`);
    if (!(s.weight > 0)) throw new Error(`List: column ${i} has a weight of ${s.weight}, not above 0`);
    if (s.fixed !== null && !(Number.isSafeInteger(s.fixed) && s.fixed >= 1)) throw new Error(`List: column ${i} has a set width of ${s.fixed}, not a whole number of at least 1`);
  });
  const last = slots.length - 1;
  return slots.reduce<{ rest: number; ws: number[] }>(
    (acc, s, k) => {
      const w = s.fixed !== null ? Math.max(s.min, s.fixed) : Math.min(cap, k === last ? Math.max(s.min, acc.rest) : firstShare(acc.rest, slots.slice(k)));
      return { rest: acc.rest - w, ws: [...acc.ws, w] };
    },
    { rest: available, ws: [] },
  ).ws;
}

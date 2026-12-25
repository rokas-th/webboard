import type { ItemId } from "../../domain/model";
import type { ListSection } from "./model";

export function holdSections(
  held: readonly ListSection[],
  live: readonly ListSection[],
  alive: (id: ItemId) => boolean,
  added: ReadonlyMap<string, readonly ItemId[]>,
): readonly ListSection[] {
  const before = new Set(held.flatMap((s) => s.rows));
  const ownOf = (key: string): readonly ItemId[] => (added.get(key) ?? []).filter((id) => alive(id) && !before.has(id));
  const placed = new Set([...before, ...held.flatMap((s) => ownOf(s.key))]);
  const unplaced = (s: ListSection | undefined): readonly ItemId[] => (s === undefined ? [] : s.rows.filter((id) => !placed.has(id)));
  const liveAt = new Map(live.map((s) => [s.key, s]));
  const heldKeys = new Set(held.map((s) => s.key));
  const kept = held
    .map((s): ListSection => ({ ...(liveAt.get(s.key) ?? s), rows: [...s.rows.filter(alive), ...ownOf(s.key), ...unplaced(liveAt.get(s.key))] }))
    .filter((s) => s.rows.length > 0 || liveAt.has(s.key) || added.has(s.key));
  return live.reduce<readonly ListSection[]>((out, s, i) => {
    if (heldKeys.has(s.key)) return out;
    const rows = unplaced(s);
    if (rows.length === 0 && s.rows.length > 0) return out;
    const ahead = new Set(live.slice(0, i).map((l) => l.key));
    const at = out.reduce((last, o, n) => (ahead.has(o.key) ? n + 1 : last), 0);
    return [...out.slice(0, at), { ...s, rows }, ...out.slice(at)];
  }, kept);
}

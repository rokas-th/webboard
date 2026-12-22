import type { ItemId } from "./model";

export type Ranks = ReadonlyMap<ItemId, number | null>;

const cmp = (a: number, b: number): number => (a < b ? -1 : a > b ? 1 : 0);

const rankOf = (ranks: Ranks, id: ItemId): number | null => ranks.get(id) ?? null;

export function orderCards<T extends { id: ItemId }>(outline: readonly T[], ranks: Ranks): readonly T[] {
  const anchors = outline.flatMap((card, n) => {
    const rank = rankOf(ranks, card.id);
    return rank === null ? [] : [{ rank, n }];
  });
  const starts = [...anchors.map((a) => a.n), outline.length];
  const runs = anchors.map((a, k) => ({ rank: a.rank, n: a.n, cards: outline.slice(a.n, starts[k + 1]) }));
  return [...outline.slice(0, starts[0]), ...runs.sort((a, b) => cmp(a.rank, b.rank) || cmp(a.n, b.n)).flatMap((r) => r.cards)];
}

const filled = (stored: readonly (number | null)[]): readonly number[] => {
  const known = stored.flatMap((rank, at) => (rank === null ? [] : [{ rank, at }]));
  return stored.map((own, n) => {
    if (own !== null) return own;
    const above = known.filter((r) => r.at < n).pop();
    const below = known.find((r) => r.at > n);
    if (above === undefined) return below === undefined ? n : below.rank - (below.at - n);
    if (below === undefined) return above.rank + (n - above.at);
    return above.rank + ((below.rank - above.rank) * (n - above.at)) / (below.at - above.at);
  });
};

const between = (above: number | undefined, below: number | undefined): number => {
  if (above === undefined) {
    if (below === undefined) throw new Error("A card needs a neighbour to get a rank");
    return below - 1;
  }
  return below === undefined ? above + 1 : (above + below) / 2;
};

export function ranksForDrop(others: readonly ItemId[], ranks: Ranks, card: ItemId, at: number): ReadonlyMap<ItemId, number> {
  if (others.includes(card)) throw new Error(`Card ${card} cannot be its own neighbour`);
  if (!Number.isInteger(at) || at < 0 || at > others.length) throw new Error(`Card ${card} cannot be placed at ${at} of ${others.length} cards`);
  if (others.length === 0) return new Map();
  const stored = others.map((id) => rankOf(ranks, id));
  const pinned = filled(stored);
  const values = [...pinned.slice(0, at), between(pinned[at - 1], pinned[at]), ...pinned.slice(at)];
  const fresh = [...stored.slice(0, at), null, ...stored.slice(at)].map((s) => s === null);
  const ids = [...others.slice(0, at), card, ...others.slice(at)];
  const fits = values.every((v, n) => Number.isFinite(v) && (n === 0 || (!fresh[n] && !fresh[n - 1]) || values[n - 1] < v));
  const next = fits ? values : ids.map((_, n) => n);
  return new Map(ids.map((id, n): [ItemId, number] => [id, next[n]]).filter(([id, v]) => rankOf(ranks, id) !== v));
}

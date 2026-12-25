import type { Density } from "../device";

export const ROW_PX = 34;
export const COMPACT_ROW_PX = 28;
export const OVERSCAN = 10;

export const rowPx = (density: Density): number => (density === "compact" ? COMPACT_ROW_PX : ROW_PX);

export interface ListWindow {
  first: number;
  last: number;
  top: number;
  bottom: number;
}

const need = (ok: boolean, what: string, v: number): void => {
  if (!ok) throw new Error(`listWindow: ${what} ${v}`);
};

export function listWindow(scrollTop: number, height: number, count: number, row = ROW_PX, overscan = OVERSCAN): ListWindow {
  need(Number.isFinite(scrollTop) && scrollTop >= 0, "scrollTop", scrollTop);
  need(Number.isFinite(height) && height >= 0, "height", height);
  need(Number.isSafeInteger(count) && count >= 0, "count", count);
  const at = Math.min(scrollTop, Math.max(0, count * row - height));
  const first = Math.min(count, Math.max(0, Math.floor(at / row) - overscan));
  const last = Math.min(count, Math.max(first, Math.ceil((at + height) / row) + overscan));
  return { first, last, top: first * row, bottom: (count - last) * row };
}

export type Span = { k: "pad"; key: string; height: number } | { k: "rows"; first: number; last: number };

export function listSpans(win: ListWindow, count: number, row: number, pinned: number | null): readonly Span[] {
  if (pinned !== null && !(Number.isSafeInteger(pinned) && pinned >= 0 && pinned < count)) throw new Error(`listSpans: pinned ${pinned}`);
  const pad = (key: string, rows: number): Span => ({ k: "pad", key, height: rows * row });
  const above: Span[] =
    pinned !== null && pinned < win.first
      ? [pad("pad:top", pinned), { k: "rows", first: pinned, last: pinned + 1 }, pad("pad:above", win.first - pinned - 1)]
      : [pad("pad:top", win.first)];
  const below: Span[] =
    pinned !== null && pinned >= win.last
      ? [pad("pad:below", pinned - win.last), { k: "rows", first: pinned, last: pinned + 1 }, pad("pad:bottom", count - pinned - 1)]
      : [pad("pad:bottom", count - win.last)];
  const spans: Span[] = [...above, { k: "rows", first: win.first, last: win.last }, ...below];
  return spans.filter((s) => (s.k === "pad" ? s.height > 0 : s.last > s.first));
}

import { SLOP_PX } from "../timeline/touch";

export const PAGE_EDGE_PX = 28;
export const PAGE_DWELL_MS = 600;
export const SCROLL_EDGE_PX = 56;

const MIN_SPEED = 0.15;
const MAX_SPEED = 0.8;
const MAX_FRAME_MS = 50;

export type Side = -1 | 0 | 1;

export function pageSide(fromX: number, x: number, left: number, right: number): Side {
  if (x >= right - PAGE_EDGE_PX && x - fromX > SLOP_PX) return 1;
  if (x <= left + PAGE_EDGE_PX && fromX - x > SLOP_PX) return -1;
  return 0;
}

export function scrollSpeed(y: number, top: number, bottom: number): number {
  const down = y - (bottom - SCROLL_EDGE_PX);
  const up = top + SCROLL_EDGE_PX - y;
  const depth = Math.max(down, up);
  if (depth <= 0) return 0;
  const speed = MIN_SPEED + (MAX_SPEED - MIN_SPEED) * Math.min(depth / SCROLL_EDGE_PX, 1);
  return down >= up ? speed : -speed;
}

export function scrollBy(speed: number, elapsed: number): number {
  const px = Math.ceil(Math.abs(speed) * Math.min(elapsed, MAX_FRAME_MS));
  return speed < 0 ? -px : px;
}

import { scrollBy, scrollSpeed } from "../common/dragEdge";
import { SLOP_PX } from "./touch";

export interface EdgePoint {
  x: number;
  y: number;
}

export interface EdgeBox {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface EdgeHost {
  scroller(): HTMLElement;
  box(): EdgeBox;
}

type Axis = "x" | "y";

interface Track {
  from: EdgePoint;
  at: EdgePoint;
  free: Record<Axis, boolean>;
  axes: readonly Axis[];
  moved(dx: number): void;
}

export class EdgeScroll {
  host: EdgeHost;
  private track: Track | null = null;
  private frame: number | null = null;

  constructor(host: EdgeHost) {
    this.host = host;
  }

  start(from: EdgePoint, axes: readonly Axis[], moved: (dx: number) => void): void {
    this.stop();
    this.track = { from, at: from, free: { x: false, y: false }, axes, moved };
  }

  move(at: EdgePoint): void {
    const t = this.track;
    if (t === null) return;
    t.at = at;
    t.axes.forEach((axis) => {
      if (this.depth(t, axis) === 0) t.free[axis] = true;
    });
    if (this.frame === null && t.axes.some((axis) => this.speed(t, axis) !== 0)) this.watch(null);
  }

  stop(): void {
    this.track = null;
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.frame = null;
  }

  private depth(t: Track, axis: Axis): number {
    const b = this.host.box();
    return axis === "x" ? scrollSpeed(t.at.x, b.left, b.right) : scrollSpeed(t.at.y, b.top, b.bottom);
  }

  private speed(t: Track, axis: Axis): number {
    const speed = this.depth(t, axis);
    return t.free[axis] || Math.sign(speed) * (t.at[axis] - t.from[axis]) > SLOP_PX ? speed : 0;
  }

  private watch(last: number | null): void {
    this.frame = window.requestAnimationFrame((now) => {
      this.frame = null;
      const t = this.track;
      if (t === null) return;
      const speeds = t.axes.map((axis) => ({ axis, speed: this.speed(t, axis) })).filter((s) => s.speed !== 0);
      if (speeds.length === 0) return;
      if (last !== null) {
        const el = this.host.scroller();
        const was = { x: el.scrollLeft, y: el.scrollTop };
        speeds.forEach(({ axis, speed }) => {
          if (axis === "x") el.scrollLeft = was.x + scrollBy(speed, now - last);
          else el.scrollTop = was.y + scrollBy(speed, now - last);
        });
        if (el.scrollLeft === was.x && el.scrollTop === was.y && now > last) return;
        t.moved(el.scrollLeft - was.x);
      }
      if (this.track === t && this.frame === null) this.watch(now);
    });
  }
}

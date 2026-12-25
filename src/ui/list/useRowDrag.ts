import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import type { ItemId } from "../../domain/model";
import { isTouchOs, readPlatform } from "../../platform";
import { haptic } from "../../services/haptics";
import { HoldGesture, type HoldEvent } from "../board/hold";
import { useBackLayer } from "../common/dismiss";
import { scrollBy, scrollSpeed } from "../common/dragEdge";
import { keysOf } from "../pick/PickBox";
import type { PressKeys } from "../pick/picks";
import { isClick } from "../timeline/gesture";
import type { RowSpot } from "./rowDrop";

export interface RowDrag {
  item: ItemId;
  spot: RowSpot | null;
}

export interface RowDragHost {
  scroller(): HTMLElement;
  bounds(): { top: number; bottom: number };
  hit(x: number, y: number): RowSpot | null;
  can(item: ItemId): boolean;
  onDrop(item: ItemId, spot: RowSpot): void;
  onTap(item: ItemId, keys: PressKeys): void;
}

interface Press {
  item: ItemId;
  pointer: number;
  x: number;
  y: number;
  touch: boolean;
  mode: "press" | "drag" | "dead";
}

const DRAGGING = "row-dragging";
const OUT_X = 40;
const OUT_Y = 20;
const LABEL_X = 14;
const LABEL_Y = 10;
const LABEL_ABOVE = -48;

export const nearBox = (r: DOMRect, x: number, y: number): boolean => x >= r.left - OUT_X && x <= r.right + OUT_X && y >= r.top - OUT_Y && y <= r.bottom + OUT_Y;

const sameSpot = (a: RowSpot | null, b: RowSpot | null): boolean => {
  if (a === null || b === null) return a === b;
  if (a.k === "head") return b.k === "head" && a.section === b.section;
  return b.k === "row" && a.item === b.item && a.after === b.after;
};

class RowDragger {
  host: RowDragHost;
  private readonly show: (d: RowDrag | null) => void;
  private readonly label: RefObject<HTMLElement | null>;
  private press: Press | null = null;
  private spot: RowSpot | null = null;
  private undo: (() => void)[] = [];
  private frame: number | null = null;
  private captor: HTMLElement | null = null;
  private readonly hold = new HoldGesture({
    schedule: (ms, fn) => {
      const t = window.setTimeout(fn, ms);
      return () => window.clearTimeout(t);
    },
    emit: (events) => this.held(events),
  });

  constructor(host: RowDragHost, show: (d: RowDrag | null) => void, label: RefObject<HTMLElement | null>) {
    this.host = host;
    this.show = show;
    this.label = label;
  }

  down(e: ReactPointerEvent<HTMLElement>, item: ItemId): void {
    e.stopPropagation();
    const { os } = readPlatform(window);
    if (this.press !== null || e.button !== 0 || (os === "macos" && e.ctrlKey)) return;
    const touch = isTouchOs(os) && e.pointerType !== "mouse";
    this.press = { item, pointer: e.pointerId, x: e.clientX, y: e.clientY, touch, mode: "press" };
    this.listen("pointermove", (m) => this.move(m));
    this.listen("pointerup", (u) => this.up(u));
    this.listen("pointercancel", (c) => {
      if (this.press?.pointer === c.pointerId) this.stop();
    });
    this.listen(
      "pointerdown",
      (d) => {
        if (this.press !== null && d.pointerId !== this.press.pointer) this.abandon();
      },
      true,
    );
    this.listen(
      "keydown",
      (k) => {
        if (k.key !== "Escape" || this.press === null || this.press.mode !== "drag") return;
        k.preventDefault();
        k.stopPropagation();
        this.abandon();
      },
      true,
    );
    const hidden = (): void => {
      if (document.visibilityState === "hidden") this.stop();
    };
    document.addEventListener("visibilitychange", hidden);
    this.undo.push(() => document.removeEventListener("visibilitychange", hidden));
    if (touch) this.held(this.hold.down(sampleOf(e.nativeEvent)));
  }

  refresh(): void {
    const p = this.press;
    if (p === null || p.mode !== "drag") return;
    if (!this.host.can(p.item)) {
      this.abandon();
      return;
    }
    this.placeLabel(p);
    this.aim(p);
  }

  stop(): void {
    this.abandon();
    this.press = null;
    const undo = this.undo;
    this.undo = [];
    undo.forEach((f) => f());
  }

  private listen<K extends keyof WindowEventMap>(type: K, fn: (e: WindowEventMap[K]) => void, capture = false): void {
    window.addEventListener(type, fn, capture);
    this.undo.push(() => window.removeEventListener(type, fn, capture));
  }

  private move(e: PointerEvent): void {
    const p = this.press;
    if (p === null || p.pointer !== e.pointerId) return;
    if (p.touch) {
      this.held(this.hold.move(sampleOf(e)));
      return;
    }
    if (p.mode === "press" && !isClick(p, { x: e.clientX, y: e.clientY })) this.lift(p);
    if (p.mode === "drag") this.track(p, e.clientX, e.clientY);
  }

  private up(e: PointerEvent): void {
    const p = this.press;
    if (p === null || p.pointer !== e.pointerId) return;
    if (p.touch) {
      const events = this.hold.up(sampleOf(e));
      if (events.some((v) => v.k === "drop")) this.drop(p, e);
      else if (events.some((v) => v.k === "tap")) this.tap(p, e);
      else this.stop();
      return;
    }
    if (p.mode === "drag") this.drop(p, e);
    else if (p.mode === "press") this.tap(p, e);
    else this.stop();
  }

  private tap(p: Press, e: PointerEvent): void {
    this.stop();
    this.host.onTap(p.item, keysOf(e));
  }

  private held(events: readonly HoldEvent[]): void {
    events.forEach((ev) => {
      const p = this.press;
      if (p === null) throw new Error(`List: a hold emitted ${ev.k} without a held row`);
      if (ev.k === "held") {
        this.lift(p);
        if (p.mode === "drag") haptic("medium");
      }
      if (ev.k === "drag" && p.mode === "drag") this.track(p, ev.x, ev.y);
    });
  }

  private lift(p: Press): void {
    if (!this.host.can(p.item)) {
      this.abandon();
      return;
    }
    p.mode = "drag";
    this.captor = this.host.scroller();
    this.captor.setPointerCapture(p.pointer);
    if (p.touch) {
      const block = (e: Event): void => e.preventDefault();
      document.addEventListener("touchmove", block, { passive: false });
      this.undo.push(() => document.removeEventListener("touchmove", block));
    }
    document.documentElement.classList.add(DRAGGING);
    this.spot = null;
    this.show({ item: p.item, spot: null });
  }

  private track(p: Press, x: number, y: number): void {
    p.x = x;
    p.y = y;
    this.placeLabel(p);
    this.aim(p);
    if (this.frame === null && this.speed(p) !== 0) this.watch(null);
  }

  private aim(p: Press): void {
    const spot = this.host.hit(p.x, p.y);
    if (sameSpot(spot, this.spot)) return;
    this.spot = spot;
    this.show({ item: p.item, spot });
  }

  private placeLabel(p: Press): void {
    const el = this.label.current;
    if (el !== null) el.style.transform = `translate(${p.x + LABEL_X}px, ${p.y + (p.touch ? LABEL_ABOVE : LABEL_Y)}px)`;
  }

  private speed(p: Press): number {
    const { top, bottom } = this.host.bounds();
    return scrollSpeed(p.y, top, bottom);
  }

  private watch(last: number | null): void {
    this.frame = window.requestAnimationFrame((now) => {
      this.frame = null;
      const p = this.press;
      if (p === null || p.mode !== "drag") return;
      const speed = this.speed(p);
      if (speed === 0) return;
      if (last === null) {
        this.watch(now);
        return;
      }
      const el = this.host.scroller();
      const was = el.scrollTop;
      el.scrollTop = was + scrollBy(speed, now - last);
      if (el.scrollTop === was && now > last) return;
      this.aim(p);
      this.watch(now);
    });
  }

  private drop(p: Press, e: PointerEvent): void {
    const { item } = p;
    const spot = this.host.can(item) ? this.host.hit(e.clientX, e.clientY) : null;
    this.stop();
    if (spot !== null) this.host.onDrop(item, spot);
  }

  abandon(): void {
    const p = this.press;
    this.hold.cancelAll();
    if (this.frame !== null) window.cancelAnimationFrame(this.frame);
    this.frame = null;
    if (p === null) return;
    if (p.mode === "drag") {
      if (this.captor !== null && this.captor.hasPointerCapture(p.pointer)) this.captor.releasePointerCapture(p.pointer);
      this.captor = null;
      document.documentElement.classList.remove(DRAGGING);
      this.spot = null;
      this.show(null);
    }
    p.mode = "dead";
  }
}

const sampleOf = (e: PointerEvent) => ({ pointer: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });

export function useRowDrag(host: RowDragHost): { drag: RowDrag | null; label: RefObject<HTMLDivElement | null>; onGrip(e: ReactPointerEvent<HTMLElement>, item: ItemId): void } {
  const [drag, setDrag] = useState<RowDrag | null>(null);
  const label = useRef<HTMLDivElement>(null);
  const [dragger] = useState(() => new RowDragger(host, setDrag, label));
  useLayoutEffect(() => {
    dragger.host = host;
    dragger.refresh();
  });
  useEffect(() => () => dragger.stop(), [dragger]);
  useBackLayer(label, drag !== null, () => dragger.abandon());
  return { drag, label, onGrip: (e, item) => dragger.down(e, item) };
}

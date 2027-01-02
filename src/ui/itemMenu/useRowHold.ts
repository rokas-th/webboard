import { useEffect, useLayoutEffect, useRef, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent } from "react";
import type { ItemId } from "../../domain/model";
import { isTouchOs, readPlatform } from "../../platform";
import { haptic } from "../../services/haptics";
import { HoldGesture, type HoldEvent } from "../board/hold";

export const inField = (t: EventTarget): boolean => t instanceof Element && t.closest("input, textarea") !== null;

interface Holding {
  item: ItemId;
  row: HTMLElement;
  pointer: number;
}

export interface RowHold {
  down(e: ReactPointerEvent<HTMLElement>, item: ItemId): void;
  move(e: ReactPointerEvent<HTMLElement>): void;
  up(e: ReactPointerEvent<HTMLElement>): void;
  cancel(e: ReactPointerEvent<HTMLElement>): void;
  click(e: ReactMouseEvent<HTMLElement>): void;
  touching(): boolean;
  spent(): boolean;
}

export function useRowHold(onMenu: (item: ItemId, row: HTMLElement) => void): RowHold {
  const touchOs = isTouchOs(readPlatform(window).os);
  const gesture = useRef<HoldGesture | null>(null);
  const holding = useRef<Holding | null>(null);
  const spent = useRef(false);
  const stopScroll = useRef<(() => void) | null>(null);
  const latest = useRef(onMenu);
  useLayoutEffect(() => {
    latest.current = onMenu;
  });

  const freeScroll = (): void => {
    const unblock = stopScroll.current;
    stopScroll.current = null;
    if (unblock !== null) unblock();
  };

  const blockScroll = (): void => {
    const stop = (e: Event): void => e.preventDefault();
    document.addEventListener("touchmove", stop, { passive: false });
    stopScroll.current = () => document.removeEventListener("touchmove", stop);
  };

  const onHold = (events: readonly HoldEvent[]): void =>
    events.forEach((ev) => {
      if (ev.k === "tap" || ev.k === "drag") return;
      if (ev.k === "held") {
        spent.current = true;
        blockScroll();
        haptic("medium");
        return;
      }
      freeScroll();
      if (ev.k !== "menu") return;
      const h = holding.current;
      if (h === null) throw new Error("Row menu: a hold ended without its row");
      latest.current(h.item, h.row);
    });

  const gestureOf = (): HoldGesture => {
    const known = gesture.current;
    if (known !== null) return known;
    const made = new HoldGesture({
      schedule: (ms, fn) => {
        const t = window.setTimeout(fn, ms);
        return () => window.clearTimeout(t);
      },
      emit: onHold,
    });
    gesture.current = made;
    return made;
  };

  useEffect(() => {
    const lost = (e: PointerEvent): void => {
      const h = holding.current;
      if (h === null || h.pointer !== e.pointerId || gesture.current === null) return;
      holding.current = null;
      if (gesture.current.cancel(e.pointerId).length > 0) freeScroll();
    };
    window.addEventListener("pointerup", lost);
    window.addEventListener("pointercancel", lost);
    return () => {
      window.removeEventListener("pointerup", lost);
      window.removeEventListener("pointercancel", lost);
      gesture.current?.cancelAll();
      gesture.current = null;
      holding.current = null;
      freeScroll();
    };
  }, []);

  const byTouch = (e: ReactPointerEvent<HTMLElement>): boolean => touchOs && e.pointerType !== "mouse";
  const sample = (e: ReactPointerEvent<HTMLElement>) => ({ pointer: e.pointerId, x: e.clientX, y: e.clientY, t: e.timeStamp });
  const ended = (e: ReactPointerEvent<HTMLElement>, events: readonly HoldEvent[]): void => {
    onHold(events);
    if (holding.current?.pointer === e.pointerId) holding.current = null;
  };

  return {
    down: (e, item) => {
      spent.current = false;
      if (!byTouch(e) || inField(e.target)) return;
      if (holding.current === null) holding.current = { item, row: e.currentTarget, pointer: e.pointerId };
      onHold(gestureOf().down(sample(e)));
    },
    move: (e) => {
      if (byTouch(e)) onHold(gestureOf().move(sample(e)));
    },
    up: (e) => {
      if (byTouch(e)) ended(e, gestureOf().up(sample(e)));
    },
    cancel: (e) => {
      if (byTouch(e)) ended(e, gestureOf().cancel(e.pointerId));
    },
    click: (e) => {
      if (!spent.current || e.detail === 0) return;
      spent.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
    touching: () => holding.current !== null,
    spent: () => spent.current,
  };
}

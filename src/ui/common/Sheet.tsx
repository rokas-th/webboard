import { useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { isTouchOs, readPlatform } from "../../platform";
import { fromInnerModal, modalKeyDown, useModalFocus } from "./Dialog";
import { CloseButton, useOverlayEntry, useRequestClose, useScrimPress, type CloseReason, type DraftGuard } from "./dismiss";

const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

export const SWIPE_SHARE = 0.25;

export const FLICK_DISTANCE = 40;

export const FLICK_SPEED = 0.6;

export const SNAP_MS = 200;

export const SWIPE_SLOP = 8;

export const RELEASE_MS = 100;

export const DETENT_UP = 48;

export type SheetDetent = "medium" | "large";

const sheetListeners = new Set<() => void>();
let openSheets = 0;

const countSheets = (by: number): void => {
  openSheets += by;
  [...sheetListeners].forEach((cb) => cb());
};

const subscribeSheets = (cb: () => void): (() => void) => {
  sheetListeners.add(cb);
  return () => {
    sheetListeners.delete(cb);
  };
};

export function useSheetOpen(): boolean {
  return useSyncExternalStore(subscribeSheets, () => openSheets > 0);
}

type DetentProps = { detent?: undefined; onDetent?: undefined } | { detent: SheetDetent; onDetent(d: SheetDetent): void };

interface Sample {
  y: number;
  at: number;
}

interface Drag {
  id: number;
  start: Sample;
  moves: Sample[];
  moving: boolean;
}

function sheetOf(ref: { current: HTMLDivElement | null }): HTMLDivElement {
  const el = ref.current;
  if (el === null) throw new Error("Sheet swiped without its element");
  return el;
}

function releaseSpeed(d: Drag, y: number, now: number): number {
  const before = [d.start, ...d.moves].filter((s) => s.at < now);
  const recent = before.filter((s) => s.at >= now - RELEASE_MS);
  const base = recent[0] ?? before[before.length - 1] ?? d.start;
  return (y - base.y) / Math.max(1, now - base.at);
}

function useSwipeDown(ref: { current: HTMLDivElement | null }, close: (reason: CloseReason) => void, detents: DetentProps) {
  const drag = useRef<Drag | null>(null);
  const place = (dy: number): void => {
    const el = sheetOf(ref);
    el.style.transition = "none";
    el.style.transform = `translateY(${Math.max(0, dy)}px)`;
  };
  const snapBack = (): void => {
    const el = sheetOf(ref);
    el.style.transition = window.matchMedia(REDUCED_MOTION).matches ? "none" : `transform ${SNAP_MS}ms ease-out`;
    el.style.transform = "";
  };
  const end = (e: ReactPointerEvent<HTMLElement>): Drag | null => {
    const d = drag.current;
    if (d === null || d.id !== e.pointerId) return null;
    drag.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    return d;
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>): void => {
      if (e.pointerType !== "touch" || !isTouchOs(readPlatform(window).os) || drag.current !== null) return;
      if (e.target instanceof Element && e.target.closest("button") !== null) return;
      drag.current = { id: e.pointerId, start: { y: e.clientY, at: performance.now() }, moves: [], moving: false };
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>): void => {
      const d = drag.current;
      if (d === null || d.id !== e.pointerId) return;
      const dy = e.clientY - d.start.y;
      if (!d.moving) {
        if (Math.abs(dy) < SWIPE_SLOP) return;
        d.moving = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      d.moves.push({ y: e.clientY, at: performance.now() });
      place(dy);
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>): void => {
      const d = end(e);
      if (d === null || !d.moving) return;
      const dy = e.clientY - d.start.y;
      const height = sheetOf(ref).getBoundingClientRect().height;
      if (height <= 0) throw new Error("Sheet measured no height to swipe against");
      const speed = releaseSpeed(d, e.clientY, performance.now());
      const down = dy > SWIPE_SHARE * height || (dy > FLICK_DISTANCE && speed > FLICK_SPEED);
      const up = dy < -DETENT_UP || (dy < -FLICK_DISTANCE && speed < -FLICK_SPEED);
      snapBack();
      if (detents.detent === "large" && down) detents.onDetent("medium");
      else if (detents.detent === "medium" && up) detents.onDetent("large");
      else if (down) close("swipe");
    },
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>): void => {
      const d = end(e);
      if (d !== null && d.moving) snapBack();
    },
  };
}

type SheetProps = {
  title: string;
  label?: string;
  kind?: string;
  lead?: ReactNode;
  onClose: () => void;
  onKeep?: (guard: DraftGuard) => void;
  actions?: ReactNode;
  onKeyDown?(e: ReactKeyboardEvent<HTMLDivElement>): void;
  children: ReactNode;
} & DetentProps;

function SheetEnd(p: { actions: ReactNode }) {
  return p.actions === undefined ? <span className="sheet-head-end" aria-hidden="true" /> : <span className="sheet-actions">{p.actions}</span>;
}

function OpenSheet(p: SheetProps) {
  const ref = useRef<HTMLDivElement>(null);
  const touchOs = isTouchOs(readPlatform(window).os);
  useLayoutEffect(() => {
    countSheets(1);
    return () => countSheets(-1);
  }, []);
  useModalFocus(ref, "Sheet", touchOs);
  const { close, scope } = useRequestClose(ref, p.onClose, "Sheet", p.onKeep);
  useOverlayEntry(ref, close);
  const scrim = useScrimPress(() => close("scrim"));
  const swipe = useSwipeDown(ref, close, p.detent === undefined ? {} : { detent: p.detent, onDetent: p.onDetent });
  const bar = p.lead !== undefined || p.actions !== undefined;
  const closeButton = <CloseButton className="sheet-close" onPress={() => close("x")} />;
  return (
    <div className="overlay sheet-overlay" {...scrim}>
      <div
        ref={ref}
        className="sheet"
        role="dialog"
        aria-modal="true"
        aria-label={p.label ?? p.title}
        data-sheet={p.kind}
        tabIndex={-1}
        data-detent={p.detent}
        onKeyDown={(e) => {
          if (fromInnerModal(e)) return;
          p.onKeyDown?.(e);
          if (!e.defaultPrevented) modalKeyDown(e, () => close("escape"));
        }}
      >
        {touchOs && <span className="sheet-grabber" aria-hidden="true" />}
        <div className={bar ? "sheet-head sheet-head-bar" : "sheet-head"} {...swipe}>
          {bar ? (
            <span className="sheet-start">
              {closeButton}
              {p.lead !== undefined && <span className="sheet-lead">{p.lead}</span>}
            </span>
          ) : (
            closeButton
          )}
          <h3 className="sheet-title">{p.title}</h3>
          <SheetEnd actions={p.actions} />
        </div>
        <div className="sheet-body">{scope(p.children)}</div>
      </div>
    </div>
  );
}

export function Sheet(p: { open: boolean } & SheetProps) {
  if (!p.open) return null;
  const detents: DetentProps = p.detent === undefined ? {} : { detent: p.detent, onDetent: p.onDetent };
  return (
    <OpenSheet title={p.title} label={p.label} kind={p.kind} lead={p.lead} onClose={p.onClose} onKeep={p.onKeep} actions={p.actions} onKeyDown={p.onKeyDown} {...detents}>
      {p.children}
    </OpenSheet>
  );
}

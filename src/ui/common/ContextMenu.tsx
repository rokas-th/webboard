import { Fragment, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { keyboardShrinks, readPlatform } from "../../platform";
import type { NativeMenuRow, NativeMenuSection } from "../../services/nativeMenu";
import { CloseButton, useBackLayer } from "./dismiss";
import { moved } from "./menu";
import { openingFocus } from "./openingFocus";
import { systemBars } from "./systemBars";

export interface Point {
  x: number;
  y: number;
  edge?: "end";
  above?: true;
}

export interface PickRow extends NativeMenuRow {
  checkable: boolean;
}

export interface PickSection {
  title: string | null;
  rows: readonly PickRow[];
}

export const nativeSections = (sections: readonly PickSection[]): readonly NativeMenuSection[] =>
  sections.map((s) => ({ title: s.title, rows: s.rows.map((r) => ({ id: r.id, title: r.title, checked: r.checked })) }));

const MARGIN = 8;

const ROWS = '[role="menuitem"], [role="menuitemcheckbox"]';

const onButton = (t: EventTarget): boolean => t instanceof Element && t.closest("button") !== null;

export function clampedAt(at: Point, size: { width: number; height: number }, view: { width: number; height: number }): Point {
  const bars = systemBars();
  const fit = (v: number, extent: number, from: number, to: number): number => Math.max(from + MARGIN, Math.min(v, to - extent - MARGIN));
  return { x: fit(at.x, size.width, bars.left, view.width - bars.right), y: fit(at.y, size.height, bars.top, view.height - bars.bottom) };
}

const startOf = (at: Point, size: { width: number; height: number }): Point => ({
  x: at.edge === "end" ? at.x - size.width : at.x,
  y: at.above === true ? at.y - size.height : at.y,
});

const roomAbove = (at: Point): string | undefined => (at.above === true ? `${Math.max(0, at.y - systemBars().top - MARGIN)}px` : undefined);

export function ContextMenu(p: {
  label: string;
  heading?: string;
  at: Point;
  anchor: HTMLElement;
  sections: readonly PickSection[];
  onChosen(id: string): void;
  onClose(): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const headed = p.heading !== undefined;
  const [placed, setPlaced] = useState<Point>(() => ({ x: p.at.edge === "end" ? 0 : p.at.x, y: p.at.above === true ? 0 : p.at.y }));
  const [drift, setDrift] = useState<{ at: Point; y: number } | null>(null);
  const [opener] = useState(() => document.activeElement);
  const onClose = useRef(p.onClose);
  const anchor = useRef(p.anchor);
  const pressed = useRef(false);
  const opened = useRef({ at: p.at, top: 0, width: 0, resized: false });
  useLayoutEffect(() => {
    onClose.current = p.onClose;
    anchor.current = p.anchor;
  });
  useBackLayer(box, true, () => onClose.current());

  useLayoutEffect(() => {
    opened.current = { at: p.at, top: anchor.current.getBoundingClientRect().top, width: window.innerWidth, resized: false };
  }, [p.at]);

  useLayoutEffect(() => {
    const root = box.current;
    if (root === null) throw new Error(`${p.label}: the menu rendered without its element`);
    const r = root.getBoundingClientRect();
    const from = startOf(p.at, r);
    const start = { x: from.x, y: from.y + (drift !== null && drift.at === p.at ? drift.y : 0) };
    setPlaced(clampedAt(start, { width: r.width, height: r.height }, { width: window.innerWidth, height: window.innerHeight }));
  }, [p.at, p.label, drift]);

  useLayoutEffect(() => {
    const root = box.current;
    if (root === null) throw new Error(`${p.label}: the menu rendered without its element`);
    const first = root.querySelector<HTMLElement>(ROWS);
    if (first === null) throw new Error(`${p.label}: the menu has no row`);
    openingFocus(list.current ?? root, first).focus({ preventScroll: true });
    return () => {
      if (!root.contains(document.activeElement)) return;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, [p.label, opener]);

  useEffect(() => {
    const inMenu = (t: EventTarget | null): boolean => t instanceof Node && box.current !== null && box.current.contains(t);
    const away = (e: PointerEvent): void => {
      if (inMenu(e.target)) return;
      if (e.target instanceof Node && anchor.current.contains(e.target)) return;
      onClose.current();
    };
    const follow = (): void => {
      if (anchor.current.isConnected) setDrift({ at: opened.current.at, y: anchor.current.getBoundingClientRect().top - opened.current.top });
      else onClose.current();
    };
    const scrolled = (e: Event): void => {
      if (inMenu(e.target)) return;
      if (opened.current.resized) follow();
      else onClose.current();
    };
    // Opening the menu can put the keyboard away, since it takes the focus from the field.
    const resized = (): void => {
      if (!keyboardShrinks(readPlatform(window).os) || window.innerWidth !== opened.current.width) return onClose.current();
      opened.current.resized = true;
      follow();
    };
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("scroll", scrolled, true);
    window.addEventListener("resize", resized);
    return () => {
      document.removeEventListener("pointerdown", away, true);
      document.removeEventListener("scroll", scrolled, true);
      window.removeEventListener("resize", resized);
    };
  }, []);

  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>): void => {
    const close = e.currentTarget.querySelector<HTMLElement>(".menu-close");
    const onClosing = close !== null && document.activeElement === close;
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose.current();
      return;
    }
    if (e.key === "Tab") {
      e.preventDefault();
      if (close === null) onClose.current();
      else (onClosing ? e.currentTarget.querySelector<HTMLElement>(ROWS) : close)?.focus();
      return;
    }
    if (onClosing) {
      e.stopPropagation();
      return;
    }
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>(ROWS)];
    const to = moved(e.key, items.findIndex((b) => b === document.activeElement), items.length);
    if (to === null) return;
    e.preventDefault();
    items[to].focus();
  };

  const loose = p.sections.flatMap((s) => s.rows).find((r) => r.checked && !r.checkable);
  if (loose !== undefined) throw new Error(`${p.label}: the row ${loose.id} is checked but cannot be`);

  // A hold opens the menu as the finger lifts; the tap Android may still send then lands on what came up under it.
  const fromTheHold = (e: MouseEvent): boolean => e.detail > 0 && !pressed.current;

  const choose = (e: MouseEvent, id: string): void => {
    if (fromTheHold(e)) return;
    onClose.current();
    p.onChosen(id);
  };

  const rows = p.sections.map((s, i) => (
    <Fragment key={`${i}:${s.title ?? ""}`}>
      {i > 0 && <div className="context-menu-sep" role="separator" />}
      <div role="group" aria-label={s.title ?? undefined}>
        {s.title !== null && (
          <div className="context-menu-title" aria-hidden="true">
            {s.title}
          </div>
        )}
        {s.rows.map((r) => (
          <button
            key={r.id}
            type="button"
            className={r.checked ? "context-menu-row checked" : "context-menu-row"}
            role={r.checkable ? "menuitemcheckbox" : "menuitem"}
            aria-checked={r.checkable ? r.checked : undefined}
            data-row={r.id}
            tabIndex={-1}
            onClick={(e) => choose(e, r.id)}
          >
            {r.title}
          </button>
        ))}
      </div>
    </Fragment>
  ));

  return (
    <div
      ref={box}
      className={headed ? "context-menu headed" : "context-menu"}
      role={headed ? undefined : "menu"}
      aria-label={headed ? undefined : p.label}
      data-keys-off={headed ? "" : undefined}
      style={{ left: `${placed.x}px`, top: `${placed.y}px`, maxHeight: roomAbove(p.at) }}
      onPointerDown={() => {
        pressed.current = true;
      }}
      onMouseDown={(e) => {
        if (!pressed.current || !onButton(e.target)) e.preventDefault();
      }}
      onKeyDown={onKeyDown}
      onContextMenu={(e) => e.preventDefault()}
    >
      {headed ? (
        <>
          <div
            className="context-menu-head"
            onClickCapture={(e) => {
              if (fromTheHold(e)) e.stopPropagation();
            }}
          >
            <span className="context-menu-heading">{p.heading}</span>
            <CloseButton className="menu-close" onPress={() => onClose.current()} />
          </div>
          <div ref={list} className="context-menu-list" role="menu" aria-label={p.label}>
            {rows}
          </div>
        </>
      ) : (
        rows
      )}
    </div>
  );
}

import type { SyntheticEvent } from "react";
import type { ItemId } from "../../domain/model";
import type { PressKeys } from "./picks";
import { PICK_TEXT } from "./text";
import type { PickApi } from "./usePicks";

export const keysOf = (e: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): PressKeys => ({ meta: e.metaKey, ctrl: e.ctrlKey, shift: e.shiftKey });

const stop = (e: SyntheticEvent): void => e.stopPropagation();

function Mark() {
  return (
    <span className="pick-mark">
      <svg viewBox="0 0 16 16" aria-hidden="true" fill="none" stroke="currentColor">
        <polyline points="3.5,8.5 6.8,11.8 12.5,4.8" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </span>
  );
}

export function DrawnMark({ on }: { on: boolean }) {
  return (
    <span className={on ? "pick-box on" : "pick-box"} aria-hidden="true">
      <Mark />
    </span>
  );
}

export function OptionMark(p: { id: ItemId; pick: PickApi }) {
  return (
    <span
      className={p.pick.has(p.id) ? "pick-box on" : "pick-box"}
      aria-hidden="true"
      onClick={(e) => {
        e.stopPropagation();
        p.pick.box(p.id, keysOf(e));
      }}
    >
      <Mark />
    </span>
  );
}

export function PickBox(p: { id: ItemId; name: string; pick: PickApi }) {
  return (
    <button
      type="button"
      role="checkbox"
      className="pick-box"
      aria-checked={p.pick.has(p.id)}
      aria-label={PICK_TEXT.box(p.name)}
      onPointerDown={stop}
      onPointerUp={stop}
      onMouseDown={(e) => {
        e.stopPropagation();
        if (!e.shiftKey) return;
        e.preventDefault();
        e.currentTarget.focus({ preventScroll: true });
      }}
      onKeyDown={(e) => {
        if (e.key === " " || e.key === "Enter") e.stopPropagation();
      }}
      onClick={(e) => {
        e.stopPropagation();
        p.pick.box(p.id, keysOf(e));
      }}
    >
      <Mark />
    </button>
  );
}

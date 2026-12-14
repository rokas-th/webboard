import type { RefObject } from "react";
import { flushSync } from "react-dom";

export function pressStep(pressed: HTMLButtonElement, step: () => unknown, other: RefObject<HTMLButtonElement | null>, owner: string): void {
  const hadFocus = document.activeElement === pressed;
  flushSync(step);
  if (!hadFocus || !pressed.disabled) return;
  const to = other.current;
  if (to === null) throw new Error(`${owner}: no opposite step to keep the focus on`);
  to.focus();
  if (document.activeElement !== to) throw new Error(`${owner}: the opposite step did not take the focus`);
}

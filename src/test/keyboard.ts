import { vi } from "vitest";

export function focusByKeyboard(el: HTMLElement): void {
  vi.spyOn(el, "matches").mockImplementation((selector) => (selector === ":focus-visible" ? document.activeElement === el : Element.prototype.matches.call(el, selector)));
  el.focus();
}

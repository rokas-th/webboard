import { readPlatform } from "../../platform";

const keysInUse = (): boolean => document.activeElement !== null && document.activeElement.matches(":focus-visible");

// Lit up under a finger, the first row of an Android menu would look chosen; the arrow keys start from the menu as well.
export function openingFocus(menu: HTMLElement, first: HTMLElement): HTMLElement {
  if (readPlatform(window).os !== "android" || keysInUse()) return first;
  menu.tabIndex = -1;
  return menu;
}

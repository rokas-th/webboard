import { useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent } from "react";
import { keyboardCovers, keyboardShrinks, readPlatform } from "../../platform";
import { isField } from "../palette/keymap";

const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
};

const shrinks = (): boolean => keyboardShrinks(readPlatform(window).os);

export const useKeyboardHeight = (): number | null => useSyncExternalStore(subscribe, () => (shrinks() ? window.innerHeight : null));

export function useFieldAboveKeyboard(): void {
  useEffect(() => {
    if (!shrinks()) return;
    let height = window.innerHeight;
    return subscribe(() => {
      const shorter = window.innerHeight < height;
      height = window.innerHeight;
      const field = document.activeElement;
      if (shorter && isField(field)) field.scrollIntoView({ block: "nearest" });
    });
  }, []);
}

export function useRoomAboveKeyboard(on: boolean, place: () => HTMLElement, bring: () => void): void {
  const now = useRef({ place, bring });

  useLayoutEffect(() => {
    now.current = { place, bring };
  });

  useLayoutEffect(() => {
    if (!on || !keyboardCovers(readPlatform(window).os)) return;
    const view = window.visualViewport ?? null;
    if (view === null) throw new Error("useRoomAboveKeyboard: the window has no visual viewport to find the keyboard by");
    const el = now.current.place();
    let room = 0;
    const measure = (): void => {
      const box = el.getBoundingClientRect();
      const covered = Math.round(box.bottom + room - view.offsetTop - view.height);
      const next = Math.max(0, Math.min(Math.round(box.height) + room, covered));
      if (next === room) return;
      const more = next > room;
      room = next;
      el.style.marginBottom = `${room}px`;
      if (more) now.current.bring();
    };
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
      el.style.marginBottom = "";
    };
  }, [on]);
}

const COMPOSING_CODE = 229;

export const isComposingKey = (e: KeyboardEvent): boolean => e.keyCode === COMPOSING_CODE || (e.nativeEvent.isComposing && readPlatform(window).os !== "android");

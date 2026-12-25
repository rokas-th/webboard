import { useEffect, useSyncExternalStore, type KeyboardEvent } from "react";
import { keyboardShrinks, readPlatform } from "../../platform";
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

const COMPOSING_CODE = 229;

export const isComposingKey = (e: KeyboardEvent): boolean => e.nativeEvent.isComposing || e.keyCode === COMPOSING_CODE;

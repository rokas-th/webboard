import { useEffect, useRef } from "react";
import { isTouchOs, readPlatform } from "../../platform";

const MARKS = ".row-grip, .pick-box";

export function useMarkTouch(): (target: EventTarget) => boolean {
  const byFinger = useRef(false);
  useEffect(() => {
    const seen = (e: PointerEvent): void => {
      byFinger.current = isTouchOs(readPlatform(window).os) ? e.pointerType !== "mouse" : e.pointerType === "touch";
    };
    window.addEventListener("pointerdown", seen, true);
    return () => window.removeEventListener("pointerdown", seen, true);
  }, []);
  return (target) => byFinger.current && target instanceof Element && target.closest(MARKS) !== null;
}

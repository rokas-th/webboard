import { useLayoutEffect, type RefObject } from "react";

export function useHeightVar(ref: RefObject<HTMLElement | null>, name: string): void {
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null) throw new Error(`${name}: rendered without the element it measures`);
    const { style } = document.documentElement;
    const measure = (): void => style.setProperty(name, `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      observer.disconnect();
      style.removeProperty(name);
    };
  }, [ref, name]);
}

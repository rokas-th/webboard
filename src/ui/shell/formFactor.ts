import { useLayoutEffect, useRef, useState } from "react";
import { PHONE_MAX_SCREEN_SHORT, screenShort } from "../../platform";

export type FormFactor = "full" | "compact" | "phone";

export const FULL_MIN_WIDTH = 1180;

export function formFactor(m: { width: number; screenShort: number }): FormFactor {
  if (m.screenShort < PHONE_MAX_SCREEN_SHORT) return "phone";
  return m.width >= FULL_MIN_WIDTH ? "full" : "compact";
}

export const measuredForm = (): FormFactor => formFactor({ width: window.innerWidth, screenShort: screenShort(window) });

export function useWindowValue<T>(read: () => T, same: (a: T, b: T) => boolean, before: (was: T, next: T) => void): T {
  const [value, setValue] = useState<T>(read);
  const current = useRef<T>(value);
  const leaving = useRef(before);
  useLayoutEffect(() => {
    leaving.current = before;
  });
  useLayoutEffect(() => {
    const update = (): void => {
      const was = current.current;
      const next = read();
      if (same(was, next)) return;
      current.current = next;
      leaving.current(was, next);
      setValue(next);
    };
    update();
    window.addEventListener("resize", update);
    const observer = new ResizeObserver(update);
    observer.observe(document.documentElement);
    return () => {
      window.removeEventListener("resize", update);
      observer.disconnect();
    };
  }, [read, same]);
  return value;
}

export function useStampForm(form: FormFactor): void {
  useLayoutEffect(() => {
    document.documentElement.dataset.form = form;
  }, [form]);
}

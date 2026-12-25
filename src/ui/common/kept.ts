import { useLayoutEffect, useState, type Dispatch, type SetStateAction } from "react";

export function useKept<T>(store: WeakMap<object, { value: T }>, ask: object, first: () => T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => store.get(ask)?.value ?? first());
  useLayoutEffect(() => {
    store.set(ask, { value });
  }, [store, ask, value]);
  return [value, setValue];
}

import { useCallback, useEffect, useMemo, useState } from "react";
import type { ItemId } from "../../domain/model";

export const FLASH_MS = 700;

export type Flash = "land" | "back";

export interface RowFlash {
  of(item: ItemId): Flash | undefined;
  show(items: readonly ItemId[], k: Flash): void;
}

export function useRowFlash(): RowFlash {
  const [lit, setLit] = useState<{ items: ReadonlySet<ItemId>; k: Flash } | null>(null);

  useEffect(() => {
    if (lit === null) return;
    const t = window.setTimeout(() => setLit(null), FLASH_MS);
    return () => window.clearTimeout(t);
  }, [lit]);

  const show = useCallback((items: readonly ItemId[], k: Flash): void => setLit({ items: new Set(items), k }), []);

  return useMemo(() => ({ of: (item) => (lit !== null && lit.items.has(item) ? lit.k : undefined), show }), [lit, show]);
}

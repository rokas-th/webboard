import { num } from "../plural";
import type { Widen } from "../widen";

export const search = {
  search: "Search",
  thisPlan: "Search this plan",
  row: "Search…",
  hiddenMatches: "The matches are in steps hidden on this device.",
  count: (shown: number, total: number): string => `${num("en", shown)} of ${num("en", total)}`,
} as const;

export type SearchText = Widen<typeof search>;

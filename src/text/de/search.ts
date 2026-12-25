import type { SearchText } from "../en/search";
import { num } from "../plural";

export const search: SearchText = {
  search: "Suchen",
  thisPlan: "In diesem Plan suchen",
  row: "Suchen…",
  hiddenMatches: "Die Treffer liegen in Schritten, die auf diesem Gerät ausgeblendet sind.",
  count: (shown, total) => `${num("de", shown)} von ${num("de", total)}`,
};

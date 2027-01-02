import { num } from "../plural";
import type { Widen } from "../widen";

export interface PrintedSay {
  range: { from: string; to: string } | null;
  on: string;
  conflicts: number;
}

export const print = {
  item: "Item",
  start: "Start",
  end: "End",
  days: "Days",
  status: "Status",
  quarter: (n: number): string => `Q${n}`,
  withYear: (label: string, year: number): string => `${label} ${year}`,
  printed: (p: PrintedSay): string => {
    const range = p.range === null ? "" : `${p.range.from} → ${p.range.to} · `;
    const conflicts = p.conflicts === 0 ? "" : ` · ${p.conflicts} ${p.conflicts === 1 ? "conflict" : "conflicts"}`;
    return `${range}printed ${p.on}${conflicts}`;
  },
  dialog: {
    title: "Print plan",
    page: "Page",
    landscape: "Landscape",
    portrait: "Portrait",
    columns: "Columns",
    dates: "Start and end",
    content: "Content",
    chart: "Timeline bars",
    wrap: "Show long names in full",
    folded: "Leave out what is folded",
    preview: "Preview of the first page",
    onePage: "Everything fits on one A4 page.",
    firstPage: (rows: number): string => `The preview shows only the first A4 page. All ${num("en", rows)} rows are printed.`,
  },
  unreadable: "Saved print choices could not be read; they were reset.",
  notKept: (why: string): string => `The print choices could not be saved for the next print: ${why}`,
  foldedLeftOut: (groups: number): string => `Without the contents of ${num("en", groups)} folded ${groups === 1 ? "group" : "groups"}`,
} as const;

export type PrintText = Widen<typeof print>;

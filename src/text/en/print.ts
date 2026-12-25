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
} as const;

export type PrintText = Widen<typeof print>;

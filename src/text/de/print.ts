import type { PrintText } from "../en/print";
import { conflicts } from "./words";

export const print: PrintText = {
  item: "Eintrag",
  start: "Start",
  end: "Ende",
  days: "Tage",
  status: "Status",
  quarter: (n) => `Q${n}`,
  withYear: (label, year) => `${label} ${year}`,
  printed: (p) => [...(p.range === null ? [] : [`${p.range.from} → ${p.range.to}`]), `gedruckt am ${p.on}`, ...(p.conflicts === 0 ? [] : [conflicts(p.conflicts)])].join(" · "),
};

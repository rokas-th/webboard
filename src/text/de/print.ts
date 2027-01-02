import type { PrintText } from "../en/print";
import { amount, conflicts } from "./words";

export const print: PrintText = {
  item: "Eintrag",
  start: "Start",
  end: "Ende",
  days: "Tage",
  status: "Status",
  quarter: (n) => `Q${n}`,
  withYear: (label, year) => `${label} ${year}`,
  printed: (p) => [...(p.range === null ? [] : [`${p.range.from} → ${p.range.to}`]), `gedruckt am ${p.on}`, ...(p.conflicts === 0 ? [] : [conflicts(p.conflicts)])].join(" · "),
  dialog: {
    title: "Plan drucken",
    page: "Seite",
    landscape: "Querformat",
    portrait: "Hochformat",
    columns: "Spalten",
    dates: "Start und Ende",
    content: "Inhalt",
    chart: "Zeitbalken",
    wrap: "Lange Namen ganz zeigen",
    folded: "Eingeklapptes weglassen",
    preview: "Vorschau der ersten Seite",
    onePage: "Alles passt auf eine Seite.",
    firstPage: (rows) => `Die Vorschau zeigt nur die erste Seite. Gedruckt werden alle ${amount(rows)} Zeilen.`,
  },
  unreadable: "Die gespeicherte Druckauswahl konnte nicht gelesen werden; sie wurde zurückgesetzt.",
  foldedLeftOut: (groups) => (groups === 1 ? "Ohne den Inhalt von 1 eingeklappten Gruppe" : `Ohne den Inhalt von ${amount(groups)} eingeklappten Gruppen`),
};

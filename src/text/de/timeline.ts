import type { LinkType } from "../../domain/model";
import type { TimelineText } from "../en/timeline";
import { amount, quoted as q, signed, workingDays } from "./words";

const early: Readonly<Record<LinkType, (pred: string) => string>> = {
  FS: (pred) => `Hat vor dem Ende von ${pred} begonnen`,
  SS: (pred) => `Hat vor dem Start von ${pred} begonnen`,
  FF: (pred) => `Hat vor dem Ende von ${pred} geendet`,
  SF: (pred) => `Hat vor dem Start von ${pred} geendet`,
};

export const timeline: TimelineText = {
  today: "HEUTE",
  task: "Aufgabe",
  daysHead: "Tage",
  hideOutline: "Gliederung ausblenden",
  showOutline: "Gliederung einblenden",
  resizeOutline: "Breite der Gliederung ändern",
  noHolidays: (year) => `Keine Feiertagsdaten für ${year} – Termine rechnen nur mit Wochentagen und Betriebsferien`,
  week: (week, day) => `KW ${week} · ${day}`,
  rows: "Zeilen des Plans",
  collapse: (group) => `${q(group)} einklappen`,
  expand: (group) => `${q(group)} ausklappen`,
  days: (n) => `${amount(n)} T`,
  early: (type, pred) => early[type](q(pred)),
  milestone: (name, day) => `${name} · ${day}`,
  bar: (name, from, to, days) => `${name} · ${from} – ${to} · ${workingDays(days)}`,
  tooEarly: "beginnt früher, als der Vorgänger erlaubt",
  late: "verspätet",
  slip: (days) => `${signed(days)} T gegenüber dem Basisplan`,
  done: "erledigt",
  progress: (percent) => `${percent} %`,
  moves: (n) => `verschiebt ${amount(n)}`,
};

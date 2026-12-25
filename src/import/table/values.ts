import { inPlanWindow, type IsoDate, type SystemOrder } from "../../domain/dates";
import { MAX_TASK_DUR, type LinkType } from "../../domain/model";

export type DateOrder = "dmy" | "mdy";

export interface ReadLink {
  name: string;
  type: LinkType;
  lag: number;
}

const MONTHS: readonly (readonly string[])[] = [
  ["january", "januar", "jan"],
  ["february", "februar", "feb"],
  ["march", "märz", "maerz", "mar", "mär", "mrz"],
  ["april", "apr"],
  ["may", "mai"],
  ["june", "juni", "jun"],
  ["july", "juli", "jul"],
  ["august", "aug"],
  ["september", "sept", "sep"],
  ["october", "oktober", "oct", "okt"],
  ["november", "nov"],
  ["december", "dezember", "dec", "dez"],
];

const WEEKDAY =
  /^(?:mon(?:day|tag)?|mo|tue(?:s(?:day)?)?|di(?:enstag)?|wed(?:nesday)?|mi(?:ttwoch)?|thu(?:r(?:s(?:day)?)?)?|do(?:nnerstag)?|fri(?:day)?|fr(?:eitag)?|sat(?:urday)?|sa(?:mstag)?|sonnabend|sun(?:day)?|so(?:nntag)?)\.?,?\s+/;
const TIME = /(?:t|,?\s+)\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?\s*(?:[ap]\.?m\.?)?\s*(?:z|[+-]\d{2}:?\d{2})?$/;
const YEAR_FIRST = /^(\d{4})([-/])(\d{1,2})\2(\d{1,2})$/;
const YEAR_LAST = /^(\d{1,2})([./-])\s*(\d{1,2})\2\s*(\d{4}|\d{2})$/;
const DAY_MONTH = /^(\d{1,2})\.?[\s-]*([a-zä]+)\.?,?[\s-]*(\d{4}|\d{2})$/;
const MONTH_DAY = /^([a-zä]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4}|\d{2})$/;
const DAYS = /^(\d+)(?:[.,]0+)?\s*(?:d|days?|t|tage?|tg)?\.?$/i;
const PERCENT = /^(\d+(?:[.,]\d+)?)\s*(%?)$/;
const EXPORTED_LINK = /(?:^|, )(.+?) (FS|SS|FF|SF)([+-]\d+d)?(?=, |$)/gy;

const LINK_TYPES: ReadonlyMap<string, LinkType> = new Map([
  ["FS", "FS"],
  ["SS", "SS"],
  ["FF", "FF"],
  ["SF", "SF"],
]);

const datePart = (cell: string): string => cell.normalize("NFC").replace(/\s+/g, " ").trim().toLowerCase().replace(WEEKDAY, "").replace(TIME, "");

const fullYear = (y: string): string => (y.length === 4 ? y : Number(y) < 70 ? `20${y}` : `19${y}`);

const dateOf = (y: string, m: string, d: string): IsoDate | null => {
  const iso = `${fullYear(y)}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  return inPlanWindow(iso) ? iso : null;
};

const named = (y: string, month: string, d: string): IsoDate | null => {
  const at = MONTHS.findIndex((names) => names.includes(month));
  return at < 0 ? null : dateOf(y, String(at + 1), d);
};

export function readDate(cell: string, order: DateOrder): IsoDate | null {
  const s = datePart(cell);
  const iso = YEAR_FIRST.exec(s);
  if (iso !== null) return dateOf(iso[1], iso[3], iso[4]);
  const last = YEAR_LAST.exec(s);
  if (last !== null) return last[2] === "." || order === "dmy" ? dateOf(last[4], last[3], last[1]) : dateOf(last[4], last[1], last[3]);
  const day = DAY_MONTH.exec(s);
  if (day !== null) return named(day[3], day[2], day[1]);
  const month = MONTH_DAY.exec(s);
  return month === null ? null : named(month[3], month[1], month[2]);
}

const openParts = (cells: readonly string[]): (readonly [number, number])[] =>
  cells.flatMap((cell): (readonly [number, number])[] => {
    const m = YEAR_LAST.exec(datePart(cell));
    return m === null || m[2] === "." ? [] : [[Number(m[1]), Number(m[3])]];
  });

export function guessOrder(cells: readonly string[], locale: SystemOrder): DateOrder {
  const parts = openParts(cells);
  if (parts.some(([first]) => first > 12)) return "dmy";
  if (parts.some(([, second]) => second > 12)) return "mdy";
  return locale === "dm" ? "dmy" : "mdy";
}

export function fitsBothOrders(cells: readonly string[]): boolean {
  const parts = openParts(cells);
  return parts.some(([first, second]) => first !== second) && parts.every(([first, second]) => first <= 12 && second <= 12);
}

export function readDays(cell: string): number | null {
  const m = DAYS.exec(cell.trim());
  if (m === null) return null;
  const days = Number(m[1]);
  return days <= MAX_TASK_DUR ? days : null;
}

export function progressReader(cells: readonly string[]): (cell: string) => number | null {
  const parsed = cells.flatMap((cell) => {
    const m = PERCENT.exec(cell.trim());
    return m === null ? [] : [{ text: m[1], value: Number(m[1].replace(",", ".")), sign: m[2] !== "" }];
  });
  const fractions = parsed.some((p) => /[.,]/.test(p.text)) && parsed.every((p) => p.value <= 1 && !p.sign);
  return (cell) => {
    const m = PERCENT.exec(cell.trim());
    if (m === null) return null;
    const percent = Number(m[1].replace(",", ".")) * (fractions ? 100 : 1);
    return percent <= 100 ? Math.round(percent) : null;
  };
}

const typeOf = (text: string): LinkType => {
  const type = LINK_TYPES.get(text);
  if (type === undefined) throw new Error(`${text} is not a link type`);
  return type;
};

export function splitLinks(cell: string, known: (name: string) => boolean): readonly ReadLink[] {
  const exported = [...cell.matchAll(EXPORTED_LINK)];
  if (cell !== "" && exported.reduce((n, m) => n + m[0].length, 0) === cell.length) {
    return exported.map((m) => ({ name: m[1], type: typeOf(m[2]), lag: m[3] === undefined ? 0 : Number.parseInt(m[3], 10) }));
  }
  const names = known(cell) ? [cell] : cell.split(cell.includes(";") ? ";" : ",");
  return names.map((name) => name.trim()).filter((name) => name !== "").map((name) => ({ name, type: "FS", lag: 0 }));
}

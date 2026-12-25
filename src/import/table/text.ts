import { tableError } from "./problems";

export type Encoding = "utf-8" | "utf-16le" | "utf-16be" | "windows-1252";

export class TableError extends Error {}

export interface TableLine {
  n: number;
  cells: readonly string[];
}

export interface Table {
  head: readonly string[];
  headRow: number;
  lines: readonly TableLine[];
}

export const MAX_TABLE_ROWS = 2000;
export const MAX_TABLE_BYTES = 2 << 20;

const MARKS: readonly (readonly [Encoding, readonly number[]])[] = [
  ["utf-8", [0xef, 0xbb, 0xbf]],
  ["utf-16le", [0xff, 0xfe]],
  ["utf-16be", [0xfe, 0xff]],
];
const PROBE_BYTES = 1000;
const NUL_SHARE = 0.4;
const SEPARATORS = ["\t", ";", ","];
const SEP_LINE = /^sep=([^"\r\n])(?:\r\n|\r|\n|$)/i;
const GUARD = /^'(?=[=+\-@\t\r])/;

const decoded = (bytes: Uint8Array, encoding: Encoding): string | null => {
  try {
    return new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch (e) {
    if (e instanceof TypeError) return null;
    throw e;
  }
};

const nulShare = (bytes: Uint8Array, odd: 0 | 1): number => {
  const half = [...bytes.subarray(0, PROBE_BYTES)].filter((_, i) => i % 2 === odd);
  return half.length === 0 ? 0 : half.filter((b) => b === 0).length / half.length;
};

const certainEncoding = (bytes: Uint8Array): Encoding | null => {
  const marked = MARKS.find(([, mark]) => mark.every((b, i) => bytes[i] === b));
  if (marked !== undefined) return marked[0];
  if (nulShare(bytes, 1) >= NUL_SHARE) return "utf-16le";
  return nulShare(bytes, 0) >= NUL_SHARE ? "utf-16be" : null;
};

export function decodeTable(bytes: Uint8Array, file: string): { text: string; encoding: Encoding } {
  const readAs = (encoding: Encoding): { text: string; encoding: Encoding } | null => {
    const text = decoded(bytes, encoding);
    return text === null ? null : { text, encoding };
  };
  const certain = certainEncoding(bytes);
  const read = certain === null ? (readAs("utf-8") ?? readAs("windows-1252")) : readAs(certain);
  if (read === null || read.text.includes("\0")) throw new TableError(tableError.notText(file));
  return read;
}

interface Scan {
  records: readonly (readonly string[])[];
  separators: readonly string[];
  openedIn: number | null;
}

function scan(text: string, separators: readonly string[], onlyFirst: boolean): Scan {
  const records: string[][] = [];
  let record: string[] = [];
  let used: string[] = [];
  let cell = "";
  let fresh = true;
  let quoted = false;
  const endCell = (): void => {
    record.push(cell);
    cell = "";
    fresh = true;
  };
  const endRecord = (): void => {
    endCell();
    records.push(record);
    record = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += c;
        i += 1;
      } else quoted = false;
    } else if (c === '"' && fresh) {
      quoted = true;
      fresh = false;
    } else if (separators.includes(c)) {
      endCell();
      used.push(c);
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i += 1;
      endRecord();
      if (onlyFirst && records[records.length - 1].some((x) => x.trim() !== "")) return { records, separators: used, openedIn: null };
      used = [];
    } else {
      cell += c;
      fresh = fresh && c.trim() === "";
    }
  }
  if (quoted) return { records, separators: used, openedIn: records.length + 1 };
  if (!fresh || record.length > 0) endRecord();
  return { records, separators: used, openedIn: null };
}

const separatorOf = (text: string): string => {
  const { separators } = scan(text, SEPARATORS, true);
  const counts = SEPARATORS.map((s) => separators.filter((x) => x === s).length);
  return SEPARATORS[counts.indexOf(Math.max(...counts))];
};

const cleaned = (cell: string): string => cell.trim().replace(GUARD, "").trim().replace(/\r\n?/g, "\n");

export function parseTable(text: string): Table | null {
  if (new TextEncoder().encode(text).length > MAX_TABLE_BYTES) throw new TableError(tableError.tooLarge);
  const marked = text.replace(/^\uFEFF/, "");
  const named = SEP_LINE.exec(marked);
  const body = named === null ? marked : marked.slice(named[0].length);
  if (body.trim() === "") return null;
  const { records, openedIn } = scan(body, [named === null ? separatorOf(body) : named[1]], false);
  if (openedIn !== null) throw new TableError(tableError.openQuote(openedIn));
  const [head, ...lines] = records.map((r, i) => ({ n: i + 1, cells: r.map(cleaned) })).filter((r) => r.cells.some((c) => c !== ""));
  if (head === undefined) return null;
  if (lines.length > MAX_TABLE_ROWS) throw new TableError(tableError.tooManyRows(lines.length, MAX_TABLE_ROWS));
  return { head: head.cells, headRow: head.n, lines };
}

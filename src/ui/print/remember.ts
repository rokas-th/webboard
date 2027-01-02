import { toast } from "../../design/ui/Toast";
import { T } from "../../text";
import { prefsRecord } from "../board/text";
import { DEFAULT_PRINT, type PrintOptions } from "./options";

export const PRINT_KEY = "webboard.print";

const SHOWN_RAW = 200;

const TICKS = ["person", "dates", "status", "step", "waits", "chart", "wrap", "folded"] as const;

const KEYS = [...TICKS, "orientation", "v"].sort().join();

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

const isOptions = (v: Readonly<Record<string, unknown>>): v is Readonly<Record<string, unknown>> & PrintOptions => (v.orientation === "landscape" || v.orientation === "portrait") && TICKS.every((key) => typeof v[key] === "boolean");

const optionsOf = (v: PrintOptions): PrintOptions => ({ orientation: v.orientation, person: v.person, dates: v.dates, status: v.status, step: v.step, waits: v.waits, chart: v.chart, wrap: v.wrap, folded: v.folded });

export function parsePrint(raw: string): PrintOptions | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
  return isRecord(v) && v.v === 1 && Object.keys(v).sort().join() === KEYS && isOptions(v) ? optionsOf(v) : null;
}

export function loadPrint(storage: Storage): PrintOptions {
  const raw = storage.getItem(PRINT_KEY);
  if (raw === null) return DEFAULT_PRINT;
  const parsed = parsePrint(raw);
  if (parsed !== null) return parsed;
  storage.removeItem(PRINT_KEY);
  toast(T.print.unreadable, "bad", prefsRecord(raw, SHOWN_RAW));
  return DEFAULT_PRINT;
}

export function savePrint(storage: Storage, options: PrintOptions): void {
  storage.setItem(PRINT_KEY, JSON.stringify({ v: 1, ...optionsOf(options) }));
}

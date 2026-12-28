import { workCalendar, type WorkCalendar } from "../../domain/calendar";
import { toDay, weekStartOf, type Day, type WeekStart } from "../../domain/dates";
import type { ItemId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import type { FixedZoom, Zoom } from "../state";

export const PPD: Readonly<Record<FixedZoom, number>> = { Y: 3, Q: 6, "2M": 10, M: 16, "2W": 26, W: 40, D: 64 };
export const ROW = 34;
export const LEAD = 160;
export const FIT_MIN = 2;
export const FIT_MAX = 40;
export const DAY_TICKS_PPD = 28;
export const WEEK_TICKS_PPD = 10;
export const WEEK_NUMBER_PPD = 5;
export const BADGE_WIDTH = 45;
const BADGE_GAP = 2;
const TICK_INSET = 5;
const TICK_CHAR = 6;

export function underBadge(text: string, left: number, room: number, centre: number): boolean {
  const from = left + TICK_INSET;
  const to = Math.min(from + text.length * TICK_CHAR, left + room);
  const reach = BADGE_WIDTH / 2 + BADGE_GAP;
  return text !== "" && from < centre + reach && to > centre - reach;
}

export const LADDER: readonly FixedZoom[] = ["Y", "Q", "2M", "M", "2W", "W", "D"];

export const leadFor = (visible: number): number => Math.max(0, Math.min(LEAD, Math.floor(visible / 3)));

export function fitSpan(view: PlanView): { first: Day; last: Day } {
  const today = toDay(view.today);
  const starts = [...view.derived.start.values()];
  const ends = [...view.derived.end.values()];
  return {
    first: (starts.length === 0 ? today : Math.min(...starts)) - 7,
    last: (ends.length === 0 ? today : Math.max(...ends)) + 7,
  };
}

export function fitPpd(view: PlanView, visible: number): number {
  const { first, last } = fitSpan(view);
  return Math.min(FIT_MAX, Math.max(FIT_MIN, visible / (last - first + 1)));
}

export function pinched(ppd: number, step: 1 | -1): FixedZoom | null {
  const next = step === 1 ? LADDER.find((z) => PPD[z] > ppd) : [...LADDER].reverse().find((z) => PPD[z] < ppd);
  return next ?? null;
}

export function nextZoom(zoom: Zoom, fitPpd: number | null, by: 1 | -1): FixedZoom | null {
  if (zoom !== "F") return pinched(PPD[zoom], by);
  if (fitPpd === null) throw new Error("Zoom: a step from Fit before the timeline measured it");
  return pinched(fitPpd, by);
}

export interface Geometry {
  origin: Day;
  week: WeekStart;
  days: number;
  ppd: number;
  width: number;
  cal: WorkCalendar;
  span(id: ItemId): { start: Day; end: Day } | null;
  x(d: Day): number;
  dayAt(px: number): Day;
}

export const SCROLL_STEP = 480;
export const DAY_MARGIN = 960;

export interface DaySpan {
  from: Day;
  to: Day;
}

export const scrollStep = (left: number): number => Math.floor(Math.max(0, left) / SCROLL_STEP);

export function drawnDays(geo: Geometry, step: number, visible: number): DaySpan {
  const shown = Math.max(0, visible);
  const margin = Math.max(DAY_MARGIN, shown);
  const end = geo.origin + geo.days;
  const from = Math.max(geo.origin, geo.dayAt(step * SCROLL_STEP - margin));
  const to = Math.min(end, geo.dayAt((step + 1) * SCROLL_STEP + shown + margin) + 1);
  return { from: Math.min(from, end - 1), to };
}

function ppdOf(view: PlanView, zoom: Zoom, visible: number | undefined): number {
  if (zoom !== "F") return PPD[zoom];
  if (visible === undefined) throw new Error("Fit zoom needs the visible chart width");
  return fitPpd(view, visible);
}

export function geometry(view: PlanView, zoom: Zoom, week: WeekStart, visible?: number): Geometry {
  const today = toDay(view.today);
  const { start, end } = view.derived;
  const lo = Math.min(today, ...start.values());
  const hi = Math.max(today, ...end.values());
  const first = weekStartOf(lo - 7, week);
  const days = hi + 35 - first + 1;
  const ppd = ppdOf(view, zoom, visible);
  return {
    origin: first,
    week,
    days,
    ppd,
    width: Math.round(days * ppd),
    cal: workCalendar(view.plan.calendar),
    span: (id) => {
      const s = start.get(id);
      const e = end.get(id);
      return s === undefined || e === undefined ? null : { start: s, end: e };
    },
    x: (d) => Math.round((d - first) * ppd),
    dayAt: (px) => first + Math.floor(px / ppd),
  };
}

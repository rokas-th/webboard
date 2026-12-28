import { memo } from "react";
import { toDay, toIso, weekday, weekStartOf, yearOf, type Day, type WeekStart } from "../../domain/dates";
import { T } from "../../text";
import { BADGE_WIDTH, DAY_TICKS_PPD, underBadge, WEEK_NUMBER_PPD, WEEK_TICKS_PPD, type Geometry } from "./geometry";

const TEXT = T.timeline;
const { months: MONTHS, weekdays: WEEKDAYS } = T.dates;

const dateOf = (d: Day): number => Number(toIso(d).slice(8, 10));

const nextMonth = (y: number, m: number): Day => toDay(`${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, "0")}-01`);

export function isoWeek(d: Day): number {
  const thursday = d - (weekday(d) - 1) + 3;
  return Math.floor((thursday - toDay(`${yearOf(thursday)}-01-01`)) / 7) + 1;
}

export const mondayOf = (weekStart: Day, week: WeekStart): Day => (week === 1 ? weekStart : weekStart + 1);

interface Month {
  day: Day;
  next: Day;
  y: number;
  m: number;
}

const monthOf = (d: Day): number => Number(toIso(d).slice(5, 7));

const every = (from: Day, to: Day, step: number): Day[] => Array.from({ length: Math.max(0, Math.ceil((to - from) / step)) }, (_, i) => from + i * step);

function monthsIn(geo: Geometry, from: Day, to: Day): Month[] {
  const last = geo.origin + geo.days;
  const y0 = yearOf(from);
  const m0 = monthOf(from);
  const count = (yearOf(to - 1) - y0) * 12 + monthOf(to - 1) - m0 + 1;
  return Array.from({ length: count }, (_, i): Month => {
    const at = m0 - 1 + i;
    const y = y0 + Math.floor(at / 12);
    const m = (at % 12) + 1;
    return { day: Math.max(geo.origin, toDay(`${y}-${String(m).padStart(2, "0")}-01`)), next: Math.min(nextMonth(y, m), last), y, m };
  });
}

export const Scale = memo(function Scale(p: { geo: Geometry; from: Day; to: Day; today: Day; missing: readonly number[]; onHide: (() => void) | null }) {
  const { geo, from, to } = p;
  const months = monthsIn(geo, from, to);
  const tx = geo.x(p.today) + geo.ppd / 2;
  const compact = geo.ppd < WEEK_NUMBER_PPD;
  const monthText = (mo: Month): string => (compact && mo.m !== 1 && mo.day !== geo.origin ? MONTHS[mo.m - 1] : `${MONTHS[mo.m - 1]} ${mo.y}`);
  const weekText = (week: number, d: Day): string => (compact ? "" : geo.ppd >= WEEK_TICKS_PPD ? TEXT.week(week, dateOf(d)) : String(week));
  const tickClass = (base: string, text: string, d: Day, room: number): string => (underBadge(text, geo.x(d), room, tx) ? `${base} covered` : base);
  return (
    <div className="tl-head">
      <div className="tl-corner">
        <span>{TEXT.task}</span>
        <span className="days">{TEXT.daysHead}</span>
        {p.onHide !== null && (
          <button type="button" className="outline-collapse" aria-label={TEXT.hideOutline} title={TEXT.hideOutline} onClick={p.onHide}>
            ‹
          </button>
        )}
      </div>
      <div className="tl-scale" style={{ width: geo.width }}>
        {months.map((mo) => {
          const nodata = p.missing.includes(mo.y);
          return (
            <div
              key={mo.day}
              className={nodata ? "tl-month nodata" : "tl-month"}
              style={{ left: geo.x(mo.day), width: geo.x(mo.next) - geo.x(mo.day) }}
              title={nodata ? TEXT.noHolidays(mo.y) : undefined}
            >
              <span className="tl-month-text">{monthText(mo)}</span>
            </div>
          );
        })}
        {geo.ppd >= DAY_TICKS_PPD
          ? every(from, to, 1).map((d) => {
              const off = geo.cal.off(d);
              const cls = off !== null ? "tl-tick hol" : geo.cal.isWork(d) ? "tl-tick" : "tl-tick off";
              const text = `${WEEKDAYS[weekday(d) - 1].charAt(0)} ${dateOf(d)}`;
              return (
                <div key={d} className={tickClass(cls, text, d, geo.ppd)} style={{ left: geo.x(d), width: geo.ppd }} title={off === null ? undefined : off.name}>
                  {text}
                </div>
              );
            })
          : every(weekStartOf(from, geo.week), to, 7).map((d) => {
              const text = weekText(isoWeek(mondayOf(d, geo.week)), d);
              return (
                <div key={d} className={tickClass("tl-tick", text, d, 7 * geo.ppd)} data-day={toIso(d)} style={{ left: geo.x(d), width: 7 * geo.ppd }}>
                  {text}
                </div>
              );
            })}
        <div className="tl-today-label" style={{ left: tx, width: BADGE_WIDTH }}>
          {TEXT.today}
        </div>
      </div>
    </div>
  );
});

import { workCalendar, type Calendar, type ListedDay, type Tuning } from "../../domain/calendar";
import { fmtFull, toDay, toIso, yearOf, type Day, type IsoDate } from "../../domain/dates";
import { T } from "../../text";
import { useDateStyle } from "../DeviceProvider";
import { NOT_AVAILABLE, noticeText, type HolidayNotice } from "../../services/holidays";
import { originLabel } from "./origin";
import type { Said } from "../../services/appError";
import { SaidText } from "../common/SaidText";

export type DraftYear = { k: "loading" } | { k: "failed"; said: Said; tried: string };

const TEXT = T.calendar.days;

function scopeOf(cal: Calendar, day: ListedDay): string | null {
  if (day.kind === "added" || day.kind === "closure") return null;
  const year = cal.holidays.get(yearOf(toDay(day.date)));
  const found = year?.days.find((d) => d.date === day.date && d.name === day.name && d.kind === day.kind);
  if (found === undefined) throw new Error(`No fetched day ${day.name} on ${day.date} in the draft`);
  return found.scope;
}

function action(day: ListedDay, t: Tuning | undefined): { label: string; next: Tuning | null } | null {
  switch (day.kind) {
    case "public":
      return t?.kind === "work" ? { label: TEXT.off, next: null } : { label: TEXT.work, next: { kind: "work" } };
    case "optional":
    case "half":
      return t?.kind === "off" ? { label: TEXT.work, next: null } : { label: TEXT.off, next: { kind: "off" } };
    case "added":
      return { label: TEXT.remove, next: null };
    case "closure":
      return null;
  }
}

const retryable = (n: HolidayNotice): boolean => {
  const a = noticeText(n).action;
  return a === "retry" || (a === "calendar" && n.k === "failed" && !NOT_AVAILABLE.has(n.error.code));
};

export function DayList(p: {
  draft: Calendar;
  from: Day;
  to: Day;
  own: boolean;
  notices: readonly HolidayNotice[];
  draftYears: ReadonlyMap<number, DraftYear>;
  onTune(date: IsoDate, t: Tuning | null): void;
  onRetryDraft(year: number): void;
  onLoad(year: number): void;
}) {
  const style = useDateStyle();
  const fmtDay = (d: IsoDate): string => fmtFull(d, style);
  const cal = workCalendar(p.draft);
  const days = cal.listed(p.from, p.to);
  const missing = cal.missingYears(p.from, p.to);
  return (
    <div className="day-list-wrap">
      <p className="dimp">
        {TEXT.span(fmtDay(toIso(p.from)), fmtDay(toIso(p.to)))}
      </p>
      <ul className="day-list" aria-label={TEXT.title}>
        {missing.map((y) => {
          const drafted = p.draftYears.get(y);
          const loading = drafted === undefined ? p.own && p.notices.some((n) => n.year === y && n.k === "loading") : drafted.k === "loading";
          if (loading) {
            return (
              <li key={`missing ${y}`} className="day-missing">
                <span className="day-year">{TEXT.loading(y)}</span>
              </li>
            );
          }
          const failure = drafted?.k === "failed" ? drafted : undefined;
          const own = p.own && failure === undefined;
          const notices = own ? p.notices.filter((n) => n.year === y) : [];
          const notice = notices.find((n) => n.k === "failed");
          return (
            <li key={`missing ${y}`} className="day-missing">
              <span className="day-year">{TEXT.notLoaded(y)}</span>
              {own && notices.length === 0 && (
                <span className="day-detail">
                  <button type="button" className="button-small" onClick={() => p.onLoad(y)}>
                    {T.calendar.load}
                  </button>
                </span>
              )}
              {failure !== undefined && (
                <span className="day-detail">
                  <span>
                    <SaidText of={failure.said} />
                  </span> <span>{TEXT.tried(failure.tried)}</span>
                  <button type="button" className="button-small" onClick={() => p.onRetryDraft(y)}>
                    {T.calendar.retry}
                  </button>
                </span>
              )}
              {notice !== undefined && (
                <span className="day-detail">
                  <span>{noticeText(notice).detail}</span>
                  {retryable(notice) && (
                    <button type="button" className="button-small" onClick={() => p.onLoad(y)}>
                      {T.calendar.retry}
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
        {days.map((d, i) => {
          const act = action(d, p.draft.tuning.get(d.date));
          return (
            <li key={`${d.date} ${d.kind} ${d.name} ${i}`} className={d.counted ? "day-row counted" : "day-row"}>
              <span className="d">{fmtDay(d.date)}</span>
              <span className={d.kind === "closure" ? "day-name c" : "day-name"}>{d.name}</span>
              <span className="day-origin">{originLabel(d, p.draft.region, scopeOf(p.draft, d))}</span>
              {act !== null && (
                <button type="button" className="button-small" onClick={() => p.onTune(d.date, act.next)}>
                  {act.label}
                </button>
              )}
            </li>
          );
        })}
        {missing.length === 0 && days.length === 0 && <li className="day-row">{TEXT.none}</li>}
      </ul>
    </div>
  );
}

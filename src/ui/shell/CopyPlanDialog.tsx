import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { label } from "../../actions/copy";
import { Refused } from "../../actions/intents";
import { normalizeName } from "../../actions/names";
import { workCalendar, type Calendar } from "../../domain/calendar";
import { FIRST_PLAN_DATE, fmtFull, isCalendarDate, LAST_PLAN_DATE, toDay, toIso, type IsoDate } from "../../domain/dates";
import type { PlanId, PlanState } from "../../domain/model";
import { newId } from "../../log/ids";
import { isTouchOs, readPlatform } from "../../platform";
import { CANCEL_LABEL } from "../../services/alert";
import type { Clock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { copyCalendar, type CopyCalendar } from "../../store/copyCalendar";
import { buildPlanCopy, copyRefusal, copySpan, hasDates, liveItems, type CopyOptions, type CopySource } from "../../store/copyPlan";
import type { ImportResult } from "../../store/file";
import type { Registry } from "../../store/registry";
import { usePlanView, type PlanSession } from "../../store/session";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import { Dialog } from "../common/Dialog";
import { Sheet } from "../common/Sheet";
import { DATE_UNREADABLE } from "../copy";
import { useDateStyle } from "../DeviceProvider";
import { COPY_TEXT } from "./copyText";
import type { Made } from "./madeToast";
import { messageOf, type PlanFiles } from "./selection";

export interface CopyAsk {
  from: "plan";
  id: PlanId;
  name: string;
}

export function askCopy(session: PlanSession): CopyAsk | null {
  const view = session.view();
  const refused = copyRefusal(view);
  if (refused !== null) {
    toast(refused, "bad");
    return null;
  }
  return { from: "plan", id: view.plan.id, name: view.plan.name };
}

const START_IN_DAYS = 7;

const workingFrom = (calendar: Calendar, day: number): IsoDate => toIso(workCalendar(calendar).snapF(day));

type CopyDates =
  | { k: "unreadable" }
  | { k: "loading"; years: readonly number[] }
  | { k: "failed"; message: string; again: boolean }
  | { k: "ready"; value: CopyCalendar };

function datesAtOnce(plan: PlanState, start: string | null, today: IsoDate): CopyDates {
  if (start !== null && !isCalendarDate(start)) return { k: "unreadable" };
  try {
    const span = copySpan(plan, start, today, plan.calendar);
    if (plan.calendar.region !== null && span.missing.length > 0) return { k: "loading", years: span.missing };
    return { k: "ready", value: { calendar: plan.calendar, span, failed: [] } };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return { k: "failed", message: e.message, again: false };
  }
}

function useCopyDates(registry: Registry, plan: PlanState, start: string | null, today: IsoDate): { dates: CopyDates; again(): void } {
  const atOnce = useMemo(() => datesAtOnce(plan, start, today), [plan, start, today]);
  const [answer, setAnswer] = useState<{ to: CopyDates; dates: CopyDates } | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (atOnce.k !== "loading") return;
    const asked = { current: true };
    const take = (dates: CopyDates): void => {
      if (asked.current) setAnswer({ to: atOnce, dates });
    };
    copyCalendar(registry.holidays, plan, plan.calendar, start, today).then(
      (value) => take({ k: "ready", value }),
      (e: unknown) => {
        take({ k: "failed", message: messageOf(e), again: !(e instanceof Refused) });
        if (!(e instanceof AppError || e instanceof Refused)) throw e;
      },
    );
    return () => {
      asked.current = false;
    };
  }, [registry, plan, start, today, atOnce, turn]);
  return {
    dates: answer !== null && answer.to === atOnce ? answer.dates : atOnce,
    again: () => {
      setAnswer(null);
      setTurn((n) => n + 1);
    },
  };
}

interface BodyProps {
  ask: CopyAsk;
  session: PlanSession;
  registry: Registry;
  clock: Clock;
  files: PlanFiles;
  onMade(made: Made): void;
  onClose(): void;
}

function CopyPlanBody(p: BodyProps) {
  const view = usePlanView(p.session);
  const { plan } = view;
  const style = useDateStyle();
  const nameField = useRef<HTMLInputElement>(null);
  const shown = useRef(false);
  const chosen = useRef(false);
  const [name, setName] = useState(() => COPY_TEXT.nameOf(plan.name));
  const [start, setStart] = useState<string>(() => workingFrom(plan.calendar, toDay(view.today) + START_IN_DAYS));
  const [take, setTake] = useState({ people: true, notes: true, progress: false });
  const [error, setError] = useState<string | null>(null);
  const dated = hasDates(plan);
  const { dates, again } = useCopyDates(p.registry, plan, dated ? start : null, view.today);
  useLayoutEffect(() => {
    if (chosen.current || !dated || dates.k !== "ready") return;
    const { calendar } = dates.value;
    setStart((preset) => workingFrom(calendar, toDay(preset)));
  }, [dates, dated]);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  useEffect(() => {
    if (isTouchOs(readPlatform(window).os)) return;
    if (nameField.current === null) throw new Error("CopyPlanDialog rendered without its name field");
    nameField.current.focus();
    nameField.current.select();
  }, []);

  const copyOf = (calendar: Calendar): ImportResult => {
    const refused = copyRefusal(view);
    if (refused !== null) throw new Refused(refused);
    const source: CopySource = { plan, notes: new Map(take.notes ? liveItems(plan).map((id) => [id, p.session.note(id).toString()]) : []) };
    const options: CopyOptions = { ...take, name, start: dated ? start : null };
    return buildPlanCopy(source, options, calendar, { dev: p.registry.device.deviceId, ses: newId(), now: p.clock.now(), lbl: label.copied(plan.name) });
  };
  const create = (): void => {
    setError(null);
    if (dates.k === "unreadable") {
      setError(DATE_UNREADABLE);
      return;
    }
    if (dates.k !== "ready") return;
    const { calendar } = dates.value;
    p.files.copyPlan(
      () => copyOf(calendar),
      (message) => (shown.current ? setError(message) : toast(message, "bad")),
      (id) => {
        p.onClose();
        p.onMade({ id, before: p.ask.id, text: COPY_TEXT.made(normalizeName(name)) });
      },
    );
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
    e.preventDefault();
    create();
  };
  const tick = (key: keyof typeof take, text: string) => (
    <label>
      <input type="checkbox" checked={take[key]} onChange={(e) => setTake({ ...take, [key]: e.target.checked })} />
      {text}
    </label>
  );
  const range = dates.k === "ready" ? dates.value.span.range : null;
  return (
    <div className="sync-form copy-plan">
      <label className="sync-field">
        <span>{COPY_TEXT.name}</span>
        <input
          ref={nameField}
          type="text"
          autoComplete="off"
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setError(null);
          }}
          onKeyDown={onKeyDown}
        />
      </label>
      {dated ? (
        <label className="sync-field">
          <span>{COPY_TEXT.start}</span>
          <input
            type="date"
            min={FIRST_PLAN_DATE}
            max={LAST_PLAN_DATE}
            value={start}
            onChange={(e) => {
              chosen.current = true;
              setStart(e.target.value);
              setError(null);
            }}
            onKeyDown={onKeyDown}
          />
        </label>
      ) : (
        <p className="note">{COPY_TEXT.noDates}</p>
      )}
      <div className="copy-dates" aria-live="polite">
        {dates.k === "loading" && <p className="note">{COPY_TEXT.loading(dates.years)}</p>}
        {range !== null && <p className="note copy-range">{COPY_TEXT.range(fmtFull(range.from, style), fmtFull(range.to, style))}</p>}
        {dates.k === "ready" && dates.value.failed.length > 0 && (
          <p className="note bad">{COPY_TEXT.yearsFailed(dates.value.failed.map((f) => ({ year: f.year, reason: f.error.message })))}</p>
        )}
      </div>
      {dates.k === "failed" && (
        <div className="sync-buttons">
          <p className="sync-error bad" role="alert">
            {dates.message}
          </p>
          {dates.again && (
            <button type="button" className="button-small" onClick={again}>
              {COPY_TEXT.retry}
            </button>
          )}
        </div>
      )}
      <fieldset className="copy-take">
        <legend>{COPY_TEXT.takeAlong}</legend>
        {tick("people", COPY_TEXT.people)}
        {tick("notes", COPY_TEXT.notes)}
        {tick("progress", COPY_TEXT.progress)}
      </fieldset>
      {view.choices.length > 0 && <p className="note">{COPY_TEXT.openChoices}</p>}
      <p className="note">{COPY_TEXT.notCopied}</p>
      {error !== null && (
        <p className="sync-error bad" role="alert">
          {error}
        </p>
      )}
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-primary" {...inFlight(p.files.creating || dates.k === "loading" || dates.k === "failed", create)}>
          {COPY_TEXT.confirm}
        </button>
      </div>
    </div>
  );
}

export function CopyPlanDialog(p: Omit<BodyProps, "session"> & { session: PlanSession | null; frame?: "dialog" | "sheet" }) {
  const { ask, files, onClose } = p;
  const session = p.session !== null && p.session.view().plan.id === ask.id ? p.session : null;
  const gone = session === null;
  useEffect(() => {
    if (!gone) return;
    if (!files.creating) toast(COPY_TEXT.closed(ask.name), "bad");
    onClose();
  }, [gone]);
  if (session === null) return null;
  const body = <CopyPlanBody ask={ask} session={session} registry={p.registry} clock={p.clock} files={files} onMade={p.onMade} onClose={onClose} />;
  if (p.frame === "sheet") {
    return (
      <Sheet open title={COPY_TEXT.title} onClose={onClose}>
        <div className="copy-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={COPY_TEXT.title} onClose={onClose}>
      {body}
    </Dialog>
  );
}

import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { logLabel } from "../../actions/logLabel";
import { Refused } from "../../actions/intents";
import { normalizeName } from "../../actions/names";
import { workCalendar, type Calendar } from "../../domain/calendar";
import { FIRST_PLAN_DATE, fmtFull, isCalendarDate, LAST_PLAN_DATE, toDay, toIso, type IsoDate } from "../../domain/dates";
import type { ItemId, PlanId, PlanState } from "../../domain/model";
import { newId } from "../../log/ids";
import { isTouchOs, readPlatform } from "../../platform";
import { CANCEL_LABEL } from "../../services/alert";
import type { Clock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { copyCalendar, type CopyCalendar } from "../../store/copyCalendar";
import { buildPlanCopy, copyRefusal, copySpan, hasDates, type CopyOptions, type CopySource } from "../../store/copyPlan";
import type { ImportResult } from "../../store/file";
import type { Registry } from "../../store/registry";
import { usePlanView, type PlanSession } from "../../store/session";
import { templatePlan, type Template } from "../../store/templates";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import { Dialog } from "../common/Dialog";
import { AskIfTyped } from "../common/dismiss";
import { isComposingKey } from "../common/keyboard";
import { useKept } from "../common/kept";
import { Sheet } from "../common/Sheet";
import { DATE_UNREADABLE } from "../copy";
import { useDateStyle } from "../DeviceProvider";
import { COPY_TEXT, TEMPLATE_TEXT } from "./copyText";
import type { Made } from "./madeToast";
import type { PlanFiles } from "./selection";
import { sourceOf, templateList, useTemplates, type TemplateAsk } from "./templateFlows";
import { errorSaid, errorWhole } from "../../services/errorSaid";
import { SaidText } from "../common/SaidText";
import type { Said } from "../../services/appError";

export interface PlanAsk {
  from: "plan";
  id: PlanId;
  name: string;
}

export type CopyAsk = PlanAsk | TemplateAsk;

export function askCopy(session: PlanSession): PlanAsk | null {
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
  | { k: "failed"; said: Said; again: boolean }
  | { k: "ready"; value: CopyCalendar };

function datesAtOnce(plan: PlanState, start: string | null, today: IsoDate): CopyDates {
  if (start !== null && !isCalendarDate(start)) return { k: "unreadable" };
  try {
    const span = copySpan(plan, start, today, plan.calendar);
    if (plan.calendar.region !== null && span.missing.length > 0) return { k: "loading", years: span.missing };
    return { k: "ready", value: { calendar: plan.calendar, span, failed: [] } };
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return { k: "failed", said: errorSaid(e), again: false };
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
        take({ k: "failed", said: errorSaid(e), again: !(e instanceof Refused) });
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

interface Common {
  registry: Registry;
  clock: Clock;
  files: PlanFiles;
  frame?: "dialog" | "sheet";
  onMade(made: Made): void;
  onClose(): void;
}

type TakeAlong = Pick<CopyOptions, "people" | "notes" | "progress">;

interface BodyProps extends Common {
  ask: CopyAsk;
  plan: PlanState;
  today: IsoDate;
  preset: { name: string; take: TakeAlong };
  ticks: readonly (readonly [keyof TakeAlong, string])[];
  said: readonly string[];
  noDates: string;
  confirm: string;
  label: string;
  before: PlanId | null;
  source(): CopySource;
  made(name: string): string;
}

const CHOSEN = new WeakMap<object, { value: boolean }>();
const NAMES = new WeakMap<object, { value: string }>();
const STARTS = new WeakMap<object, { value: string }>();
const TAKEN = new WeakMap<object, { value: TakeAlong }>();

function CopyPlanBody(p: BodyProps) {
  const { plan, today } = p;
  const style = useDateStyle();
  const nameField = useRef<HTMLInputElement>(null);
  const shown = useRef(false);
  const [opened] = useState(p.preset);
  const [chosen, setChosen] = useKept(CHOSEN, p.ask, () => false);
  const [name, setName] = useKept(NAMES, p.ask, () => opened.name);
  const [start, setStart] = useKept(STARTS, p.ask, () => workingFrom(plan.calendar, toDay(today) + START_IN_DAYS));
  const [take, setTake] = useKept(TAKEN, p.ask, () => opened.take);
  const [error, setError] = useState<string | null>(null);
  const dated = hasDates(plan);
  const { dates, again } = useCopyDates(p.registry, plan, dated ? start : null, today);
  useLayoutEffect(() => {
    if (chosen || !dated || dates.k !== "ready") return;
    const { calendar } = dates.value;
    setStart((preset) => workingFrom(calendar, toDay(preset)));
  }, [dates, dated, chosen]);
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
    const options: CopyOptions = { ...take, name, start: dated ? start : null };
    return buildPlanCopy(p.source(), options, calendar, { dev: p.registry.device.deviceId, ses: newId(), now: p.clock.now(), lbl: p.label });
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
        p.onMade({ id, before: p.before, text: p.made(normalizeName(name)) });
      },
    );
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key !== "Enter" || isComposingKey(e)) return;
    e.preventDefault();
    create();
  };
  const tick = (key: keyof TakeAlong, text: string) => (
    <label key={key}>
      <input type="checkbox" checked={take[key]} onChange={(e) => setTake({ ...take, [key]: e.target.checked })} />
      {text}
    </label>
  );
  const range = dates.k === "ready" ? dates.value.span.range : null;
  return (
    <div className="sync-form copy-plan">
      <AskIfTyped when={!p.files.creating && (name !== opened.name || chosen || p.ticks.some(([key]) => take[key] !== opened.take[key]))} />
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
              setChosen(true);
              setStart(e.target.value);
              setError(null);
            }}
            onKeyDown={onKeyDown}
          />
        </label>
      ) : (
        <p className="note">{p.noDates}</p>
      )}
      <div className="copy-dates" aria-live="polite">
        {dates.k === "loading" && <p className="note">{COPY_TEXT.loading(dates.years)}</p>}
        {range !== null && <p className="note copy-range">{COPY_TEXT.range(fmtFull(range.from, style), fmtFull(range.to, style))}</p>}
        {dates.k === "ready" && dates.value.failed.length > 0 && (
          <p className="note bad">{COPY_TEXT.yearsFailed(dates.value.failed.map((f) => ({ year: f.year, reason: errorWhole(f.error) })))}</p>
        )}
      </div>
      {dates.k === "failed" && (
        <div className="sync-buttons">
          <p className="sync-error bad" role="alert">
            <SaidText of={dates.said} />
          </p>
          {dates.again && (
            <button type="button" className="button-small" onClick={again}>
              {COPY_TEXT.retry}
            </button>
          )}
        </div>
      )}
      {p.ticks.length > 0 && (
        <fieldset className="copy-take">
          <legend>{COPY_TEXT.takeAlong}</legend>
          {p.ticks.map(([key, text]) => tick(key, text))}
        </fieldset>
      )}
      {p.said.map((text) => (
        <p key={text} className="note">
          {text}
        </p>
      ))}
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
          {p.confirm}
        </button>
      </div>
    </div>
  );
}

const PLAN_PRESET: TakeAlong = { people: true, notes: true, progress: false };
const PLAN_TICKS: BodyProps["ticks"] = [
  ["people", COPY_TEXT.people],
  ["notes", COPY_TEXT.notes],
  ["progress", COPY_TEXT.progress],
];
const TEMPLATE_PRESET: TakeAlong = { people: false, notes: true, progress: false };
const TEMPLATE_TICKS: BodyProps["ticks"] = [["notes", COPY_TEXT.notes]];

function FromPlan(p: Common & { ask: PlanAsk; session: PlanSession }) {
  const { ask, session, ...common } = p;
  const view = usePlanView(session);
  const source = (): CopySource => {
    const refused = copyRefusal(session.view());
    if (refused !== null) throw new Refused(refused);
    return sourceOf(session);
  };
  return (
    <CopyPlanBody
      {...common}
      ask={ask}
      plan={view.plan}
      today={view.today}
      preset={{ name: COPY_TEXT.nameOf(view.plan.name), take: PLAN_PRESET }}
      ticks={PLAN_TICKS}
      said={[...(view.choices.length > 0 ? [COPY_TEXT.openChoices] : []), COPY_TEXT.notCopied]}
      noDates={COPY_TEXT.noDates}
      confirm={COPY_TEXT.confirm}
      label={logLabel.copied(view.plan.name)}
      before={ask.id}
      source={source}
      made={COPY_TEXT.made}
    />
  );
}

const hasNotes = (notes: ReadonlyMap<ItemId, string>): boolean => [...notes.values()].some((text) => text.trim() !== "");

function FromTemplate(p: Common & { ask: TemplateAsk; template: Template }) {
  const { ask, template, ...common } = p;
  const content = useMemo(() => templatePlan(template), [template]);
  return (
    <CopyPlanBody
      {...common}
      ask={ask}
      plan={content.plan}
      today={p.clock.today()}
      preset={{ name: template.name, take: TEMPLATE_PRESET }}
      ticks={hasNotes(content.notes) ? TEMPLATE_TICKS : []}
      said={[]}
      noDates={TEMPLATE_TEXT.noDates}
      confirm={TEMPLATE_TEXT.useConfirm}
      label={logLabel.fromTemplate(template.name)}
      before={ask.before}
      source={() => content}
      made={TEMPLATE_TEXT.made}
    />
  );
}

export function CopyPlanDialog(p: Common & { ask: CopyAsk; session: PlanSession | null }) {
  const { ask, session, ...common } = p;
  const { files, onClose } = p;
  const template = templateList(useTemplates(p.registry)).find((t) => t.id === ask.id);
  const open = session !== null && session.view().plan.id === ask.id ? session : null;
  const gone = ask.from === "template" ? template === undefined : open === null;
  useEffect(() => {
    if (!gone) return;
    if (!files.creating) toast(ask.from === "template" ? TEMPLATE_TEXT.gone : COPY_TEXT.closed(ask.name), "bad");
    onClose();
  }, [gone]);
  const body =
    ask.from === "template"
      ? template !== undefined && <FromTemplate {...common} ask={ask} template={template} />
      : open !== null && <FromPlan {...common} ask={ask} session={open} />;
  if (body === false) return null;
  const title = ask.from === "template" ? TEMPLATE_TEXT.useTitle(ask.name) : COPY_TEXT.title;
  if (p.frame === "sheet") {
    return (
      <Sheet open title={title} onClose={onClose}>
        <div className="copy-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={title} onClose={onClose}>
      {body}
    </Dialog>
  );
}

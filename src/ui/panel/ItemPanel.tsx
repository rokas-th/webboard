import { useContext, useEffect, useId, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { fmtNear, isCalendarDate, toIso, type DateStyle, type Day, type IsoDate } from "../../domain/dates";
import { MAX_TASK_DUR, type Horizon, type Item, type ItemId, type PlanState, type Schedule, type Status } from "../../domain/model";
import { goneSet, statusPreds } from "../../domain/derive";
import { projectBoard, stepModeOf, storedStepOf } from "../../domain/steps";
import { childrenOf } from "../../plan/project";
import type { PlanView } from "../../store/doc";
import { usePlanView, type PlanSession } from "../../store/session";
import { ChoiceBanner } from "../choices/ChoiceBanner";
import { itemChoices } from "../choices/describe";
import { FixActions } from "../choices/FixActions";
import { pressStep } from "../../design/ui/stepFocus";
import { toast } from "../../design/ui/Toast";
import { planGroupPath } from "../list/groups";
import { NO_STEP } from "../list/text";
import { OpenChoice, useRun, WITH_UNDO, type Run } from "../run";
import { useDateStyle } from "../DeviceProvider";
import { duplicateRow } from "../duplicate";
import { useViewer } from "../filter/useFiltered";
import { useUiValue } from "../state";
import { derivedStatus } from "../status";
import { LinksEditor } from "./LinksEditor";
import { placeStep } from "./placeStep";
import { groupOptions, regroupIntent, TOP_LEVEL } from "./regroup";
import { dateUnreadable, EndField, WholeField } from "./typed";
import { DUR_NOT_WHOLE } from "../copy";
import { bindTextarea, type NoteBinding } from "./noteBinding";
import { TextField } from "./TextField";
import { AssigneesField } from "../people/AssigneesField";
import { ASSIGNEES } from "../people/text";
import { T } from "../../text";
import { stepLabel } from "../../text/step";

const TEXT = T.panel.item;

const STATUSES: readonly { v: Status; label: string }[] = [
  { v: "todo", label: TEXT.statuses.todo },
  { v: "doing", label: TEXT.statuses.doing },
  { v: "done", label: TEXT.statuses.done },
];

const HORIZONS: readonly { v: Horizon; label: string }[] = [
  { v: "now", label: T.names.virtualStep.now },
  { v: "next", label: T.names.virtualStep.next },
  { v: "later", label: T.names.virtualStep.later },
];

const horizonOf = (v: string): Horizon => {
  const found = HORIZONS.find((h) => h.v === v);
  if (found === undefined) throw new Error(`ItemPanel: no horizon ${v}`);
  return found.v;
};

const horizonLabel = (h: Horizon): string => {
  const found = HORIZONS.find((x) => x.v === h);
  if (found === undefined) throw new Error(`ItemPanel: no horizon ${h}`);
  return found.label;
};

const statusOf = (v: string): Status => {
  const found = STATUSES.find((s) => s.v === v);
  if (found === undefined) throw new Error(`ItemPanel: no status ${v}`);
  return found.v;
};

const statusLabel = (s: Status): string => {
  const found = STATUSES.find((x) => x.v === s);
  if (found === undefined) throw new Error(`ItemPanel: no status ${s}`);
  return found.label;
};

const dayText = (m: ReadonlyMap<ItemId, Day>, it: Item, what: string, today: IsoDate, style: DateStyle): string => {
  const d = m.get(it.id);
  if (d === undefined) throw new Error(`ItemPanel: scheduled item ${it.id} has no derived ${what}`);
  return fmtNear(toIso(d), today, style);
};

const scheduleOf = (it: Item): Schedule => {
  if (it.schedule === null) throw new Error(`ItemPanel: item ${it.id} has no schedule`);
  return it.schedule;
};

function ProgressField(p: { value: number; readOnly: boolean; onCommit(v: number): boolean }) {
  const [draft, setDraft] = useState(p.value);
  useEffect(() => setDraft(p.value), [p.value]);
  if (p.readOnly) return <span className="val">{`${p.value}\u00a0%`}</span>;
  const commit = (): void => {
    if (draft === p.value) return;
    if (!p.onCommit(draft)) setDraft(p.value);
  };
  return (
    <span className="inline">
      <input
        type="range"
        min={0}
        max={100}
        step={5}
        aria-label={TEXT.progress}
        data-detail-field="progress"
        value={draft}
        onChange={(e) => setDraft(Number(e.target.value))}
        onPointerUp={commit}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      <span className="val">{`${draft}\u00a0%`}</span>
    </span>
  );
}

function GroupFields(p: { view: PlanView; item: Item }) {
  const style = useDateStyle();
  const plan = p.view.plan;
  const start = p.view.derived.start.get(p.item.id);
  const end = p.view.derived.end.get(p.item.id);
  const kids = childrenOf(plan, p.item.id).filter((c) => !c.trashed).length;
  const progress = p.view.derived.progress.get(p.item.id);
  return (
    <>
      <div className="fields">
        <label>{TEXT.span}</label>
        <span className="val">{start === undefined || end === undefined ? "—" : `${fmtNear(toIso(start), p.view.today, style)} – ${fmtNear(toIso(end), p.view.today, style)}`}</span>
        <label>{TEXT.items}</label>
        <span className="val">{kids}</span>
      </div>
      {progress !== undefined && <p className="val-line">{T.panel.plan.progress(progress)}</p>}
      <p className="note">{TEXT.groupDates}</p>
    </>
  );
}

function HorizonField(p: { item: Item; horizon: Horizon; readOnly: boolean; run: Run }) {
  const id = useId();
  return (
    <>
      <label htmlFor={id}>{TEXT.horizon}</label>
      {p.readOnly ? (
        <span className="val">{horizonLabel(p.horizon)}</span>
      ) : (
        <select
          id={id}
          data-detail-field="horizon"
          value={p.horizon}
          onChange={(e) => {
            const next = horizonOf(e.target.value);
            if (next !== p.horizon) p.run.run({ t: "schedule", item: p.item.id, set: { horizon: next } });
          }}
        >
          {HORIZONS.map((h) => (
            <option key={h.v} value={h.v}>
              {h.label}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function StepField(p: { view: PlanView; item: Item; readOnly: boolean; run: Run }) {
  const id = useId();
  const board = projectBoard(p.view.plan, p.view.derived);
  const at = goneSet(p.view.plan).has(p.item.id) ? storedStepOf(p.view.plan, p.item) : board.columnOf.get(p.item.id);
  const current = board.steps.find((s) => s.id === at);
  return (
    <>
      <label htmlFor={id}>{TEXT.step}</label>
      {p.readOnly ? (
        <span className="val">{current === undefined ? NO_STEP : stepLabel(current)}</span>
      ) : (
        <select
          id={id}
          data-detail-field="step"
          value={current === undefined ? "" : current.id}
          onChange={(e) => {
            const next = e.target.value;
            if (current === undefined || next !== current.id) p.run.run({ t: "toStep", items: [p.item.id], step: next });
          }}
        >
          {current === undefined && (
            <option value="" disabled hidden>
              {NO_STEP}
            </option>
          )}
          {board.steps.map((s) => (
            <option key={s.id} value={s.id}>
              {stepLabel(s)}
            </option>
          ))}
        </select>
      )}
    </>
  );
}

function ScheduleFields(p: { view: PlanView; item: Item; readOnly: boolean; run: Run }) {
  const it = p.item;
  const sc = scheduleOf(it);
  const statusId = useId();
  const assigneesId = useId();
  const style = useDateStyle();
  const dated = sc.start !== null && !it.trashed;
  const milestone = it.kind === "milestone";
  const derivedFromPreds = milestone && statusPreds(p.view.plan, it.id).length > 0;
  const shownStatus = (): Status => {
    if (it.trashed) return sc.status;
    return derivedStatus(p.view, it.id, "ItemPanel");
  };
  const schedule = (set: Partial<Schedule>): boolean => p.run.run({ t: "schedule", item: it.id, set }) !== null;
  const shorter = useRef<HTMLButtonElement>(null);
  const longer = useRef<HTMLButtonElement>(null);
  return (
    <div className="fields">
      <label>{milestone ? TEXT.date : TEXT.start}</label>
      <TextField
        type="date"
        className="date-input"
        label={milestone ? TEXT.date : TEXT.start}
        value={sc.start ?? ""}
        readOnly={p.readOnly}
        field="start"
        onCommit={(next) => isCalendarDate(next) && schedule({ start: next })}
        onUnreadable={dateUnreadable}
      />
      {sc.start === null && stepModeOf(p.view.plan) === "dates" && <HorizonField item={it} horizon={sc.horizon} readOnly={p.readOnly} run={p.run} />}
      {!milestone && (
        <>
          <label>{TEXT.duration}</label>
          <span className="inline">
            {!p.readOnly && (
              <button
                ref={shorter}
                type="button"
                className="step"
                aria-label={TEXT.shorter}
                disabled={sc.dur <= 1}
                onClick={(e) => pressStep(e.currentTarget, () => p.run.run({ t: "resize", item: it.id, dur: sc.dur - 1 }), longer, "ItemPanel")}
              >
                −
              </button>
            )}
            {p.readOnly ? (
              <span className="val">{TEXT.days(sc.dur)}</span>
            ) : (
              <>
                <WholeField
                  label={TEXT.duration}
                  value={sc.dur}
                  min={1}
                  max={MAX_TASK_DUR}
                  inputMode="numeric"
                  notWhole={DUR_NOT_WHOLE}
                  field="dur"
                  onCommit={(dur) => p.run.run({ t: "resize", item: it.id, dur }) !== null}
                />
                <span className="val">{TEXT.dayUnit(sc.dur)}</span>
              </>
            )}
            {!p.readOnly && (
              <button
                ref={longer}
                type="button"
                className="step"
                aria-label={TEXT.longer}
                disabled={sc.dur >= MAX_TASK_DUR}
                onClick={(e) => pressStep(e.currentTarget, () => p.run.run({ t: "resize", item: it.id, dur: sc.dur + 1 }), shorter, "ItemPanel")}
              >
                +
              </button>
            )}
          </span>
          <label>{TEXT.end}</label>
          {dated && !p.readOnly ? (
            <EndField view={p.view} item={it} label={TEXT.end} run={p.run} field="end" />
          ) : (
            <span className="val">{dated ? dayText(p.view.derived.end, it, "end", p.view.today, style) : "—"}</span>
          )}
        </>
      )}
      {stepModeOf(p.view.plan) === "steps" && <StepField view={p.view} item={it} readOnly={p.readOnly} run={p.run} />}
      <label htmlFor={statusId}>{TEXT.status}</label>
      {derivedFromPreds ? (
        <span className="val">
          {shownStatus() === "done" ? TEXT.reached : TEXT.open} <span className="dimc">{TEXT.fromPredecessors}</span>
        </span>
      ) : p.readOnly ? (
        <span className="val">{statusLabel(sc.status)}</span>
      ) : (
        <select
          id={statusId}
          data-detail-field="status"
          value={sc.status}
          onChange={(e) => {
            const next = statusOf(e.target.value);
            if (next !== sc.status) schedule({ status: next });
          }}
        >
          {STATUSES.map((s) => (
            <option key={s.v} value={s.v}>
              {s.label}
            </option>
          ))}
        </select>
      )}
      <label id={assigneesId}>{ASSIGNEES}</label>
      <AssigneesField view={p.view} item={it} readOnly={p.readOnly} run={p.run} labelledBy={assigneesId} />
      {!milestone && (
        <>
          <label>{TEXT.progress}</label>
          <ProgressField value={sc.progress} readOnly={p.readOnly} onCommit={(v) => schedule({ progress: v })} />
        </>
      )}
    </div>
  );
}

export function PlaceFields(p: { plan: PlanState; item: Item; readOnly: boolean; run: Run; onDuplicate?: () => void }) {
  const { plan, item: it } = p;
  const groupId = useId();
  const options = groupOptions(plan, it.id);
  const current = options.find((o) => o.id === it.place.parent);
  const currentLabel = it.place.parent === null ? TOP_LEVEL : planGroupPath(plan, it.place.parent);
  const up = placeStep(plan, it, -1);
  const down = placeStep(plan, it, 1);
  const upButton = useRef<HTMLButtonElement>(null);
  const downButton = useRef<HTMLButtonElement>(null);
  const regroup = (value: string): void => {
    const parent = value === "" ? null : value;
    if (parent === it.place.parent) return;
    p.run.run(regroupIntent(plan, it.id, parent));
  };
  return (
    <>
      <div className="fields">
        <label htmlFor={groupId}>{TEXT.group}</label>
        {p.readOnly || current === undefined ? (
          <span className="val">{currentLabel}</span>
        ) : (
          <select id={groupId} data-detail-field="group" value={it.place.parent ?? ""} onChange={(e) => regroup(e.target.value)}>
            {options.map((o) => (
              <option key={o.id ?? ""} value={o.id ?? ""}>
                {o.label}
              </option>
            ))}
          </select>
        )}
      </div>
      {!p.readOnly && (
        <div className="actions">
          <button ref={upButton} type="button" className="button-small" disabled={up === null} onClick={up === null ? undefined : (e) => pressStep(e.currentTarget, () => p.run.run(up, WITH_UNDO), downButton, "ItemPanel")}>
            {TEXT.moveUp}
          </button>
          <button ref={downButton} type="button" className="button-small" disabled={down === null} onClick={down === null ? undefined : (e) => pressStep(e.currentTarget, () => p.run.run(down, WITH_UNDO), upButton, "ItemPanel")}>
            {TEXT.moveDown}
          </button>
          {p.onDuplicate !== undefined && (
            <button type="button" className="button-small" onClick={p.onDuplicate}>
              {TEXT.duplicate}
            </button>
          )}
          {it.schedule !== null && it.schedule.start !== null && (
            <button type="button" className="button-small" onClick={() => p.run.run({ t: "schedule", item: it.id, set: { start: null } })}>
              {TEXT.unschedule}
            </button>
          )}
        </div>
      )}
    </>
  );
}

function noteKey(e: ReactKeyboardEvent<HTMLTextAreaElement>, command: boolean): "undo" | "redo" | null {
  const key = e.key.toLowerCase();
  if ((e.metaKey || e.ctrlKey) && key === "z") return e.shiftKey ? "redo" : "undo";
  if (!command && e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey && key === "y") return "redo";
  return null;
}

function Note(p: { session: PlanSession; item: ItemId; readOnly: boolean; command: boolean }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  const binding = useRef<NoteBinding | null>(null);
  const readOnly = useRef(p.readOnly);
  readOnly.current = p.readOnly;
  useEffect(() => {
    const el = ref.current;
    if (el === null) throw new Error("Note rendered without its textarea");
    const session = p.session;
    const b = bindTextarea(el, session.note(p.item), () => session.readOnlyReason);
    binding.current = b;
    return () => {
      binding.current = null;
      b.dispose();
    };
  }, [p.session, p.item]);
  const onKeyDown = (e: ReactKeyboardEvent<HTMLTextAreaElement>): void => {
    const k = noteKey(e, p.command);
    if (k === null) return;
    e.preventDefault();
    e.stopPropagation();
    if (readOnly.current) {
      const reason = p.session.readOnlyReason;
      if (reason !== null) toast(reason, "bad");
      return;
    }
    const b = binding.current;
    if (b === null) throw new Error("Note keys arrived before its binding");
    if (k === "redo") b.redo();
    else b.undo();
  };
  return <textarea ref={ref} aria-label={TEXT.notes} data-detail-field="note" placeholder={TEXT.notesPlaceholder} readOnly={p.readOnly} onKeyDown={onKeyDown} />;
}

function FirstChoice(p: { view: PlanView; item: ItemId; local: string }) {
  const open = useContext(OpenChoice);
  if (open === null) throw new Error("ItemPanel needs an OpenChoice provider");
  const c = itemChoices(p.view, p.item)[0];
  if (c === undefined) return null;
  return <ChoiceBanner choice={c} local={p.local} onChoose={() => open(c.id)} />;
}

export function ItemPanel(p: { session: PlanSession; item: ItemId; local: string; command: boolean; readOnly?: boolean; frame?: "dialog" | "sheet"; naming: boolean; onNamed(): void }) {
  const view = usePlanView(p.session);
  const run = useRun(p.session);
  const { ui, setUi } = useUiValue();
  const viewer = useViewer(p.session.view().plan.id);
  const root = useRef<HTMLDivElement>(null);
  const { naming, onNamed } = p;
  useEffect(() => {
    if (!naming) return;
    const input = root.current?.querySelector(".title-input");
    if (!(input instanceof HTMLInputElement)) throw new Error(`ItemPanel: no name field to focus for ${p.item}`);
    input.focus();
    input.select();
    onNamed();
  }, [naming, onNamed, p.item]);
  const it = view.plan.items.get(p.item);
  if (it === undefined) throw new Error(`ItemPanel: no item ${p.item}`);
  const readOnly = p.readOnly === true || it.trashed;
  return (
    <div className="detail-body" ref={root}>
      <FirstChoice view={view} item={it.id} local={p.local} />
      <TextField
        className="title-input"
        label={TEXT.name}
        value={it.name}
        readOnly={readOnly}
        field="name"
        onCommit={(next) => run.run({ t: "rename", item: it.id, name: next }) !== null}
      />
      {it.kind === "group" ? <GroupFields view={view} item={it} /> : <ScheduleFields view={view} item={it} readOnly={readOnly} run={run} />}
      <FixActions view={view} item={it.id} readOnly={readOnly} run={run} />
      <PlaceFields
        plan={view.plan}
        item={it}
        readOnly={readOnly}
        run={run}
        onDuplicate={() => duplicateRow(run.run, () => p.session.view(), ui, setUi, viewer, it.id)}
      />
      {it.kind !== "group" && <LinksEditor view={view} item={it} readOnly={readOnly} frame={p.frame ?? "dialog"} run={run} />}
      <h2>{TEXT.notes}</h2>
      <Note session={p.session} item={it.id} readOnly={readOnly} command={p.command} />
      {!readOnly && (
        <div className="actions">
          <button type="button" className="button-small button-danger" onClick={() => run.run({ t: "trash", items: [it.id] }, WITH_UNDO)}>
            {TEXT.delete}
          </button>
        </div>
      )}
    </div>
  );
}

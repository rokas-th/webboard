import { useMemo } from "react";
import { workCalendar } from "../../domain/calendar";
import { isCalendarDate, toIso } from "../../domain/dates";
import { MAX_TASK_DUR, type Item } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { toast } from "../../design/ui/Toast";
import { useDateStyle } from "../DeviceProvider";
import { DATE_UNREADABLE } from "../copy";
import type { Run } from "../run";
import { endChange } from "./endChange";
import { TextField } from "./TextField";
import { WHOLE } from "./whole";

export const dateUnreadable = (): void => toast(DATE_UNREADABLE, "bad");

export function WholeField(p: { label: string; value: number; min: number; max: number; notWhole: string; inputMode?: "numeric"; field?: string; onCommit(n: number): boolean }) {
  const notWhole = (): void => toast(p.notWhole, "bad");
  const commit = (next: string): boolean => {
    if (next === "") return false;
    if (!WHOLE.test(next)) {
      notWhole();
      return false;
    }
    const n = Number(next);
    if (n === p.value) return false;
    return p.onCommit(n);
  };
  return <TextField type="number" inputMode={p.inputMode} className="num-input" label={p.label} min={String(p.min)} max={String(p.max)} value={String(p.value)} readOnly={false} field={p.field} onCommit={commit} onUnreadable={notWhole} />;
}

export function EndField(p: { view: PlanView; item: Item; label: string; run: Run; field?: string }) {
  const it = p.item;
  const style = useDateStyle();
  const cal = useMemo(() => workCalendar(p.view.plan.calendar), [p.view.plan.calendar]);
  const start = p.view.derived.start.get(it.id);
  const end = p.view.derived.end.get(it.id);
  if (start === undefined || end === undefined) throw new Error(`EndField: scheduled item ${it.id} has no derived start or end`);
  const commit = (next: string): boolean => {
    if (!isCalendarDate(next)) return false;
    const got = endChange(p.view, cal, it.id, next, style);
    if (got.k === "write") return p.run.run(got.intent) !== null;
    toast(got.message, "bad");
    return false;
  };
  return (
    <TextField
      type="date"
      className="date-input"
      label={p.label}
      min={toIso(start)}
      max={toIso(cal.addWork(start, MAX_TASK_DUR - 1))}
      value={toIso(end)}
      readOnly={false}
      field={p.field}
      onCommit={commit}
      onUnreadable={dateUnreadable}
    />
  );
}

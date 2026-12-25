import type { OutcomeRow, Pick, ResolveOptions } from "../../actions/resolve";
import type { DateStyle, WeekStart } from "../../domain/dates";
import type { Choice } from "../../plan/choices";
import type { PlanSession } from "../../store/session";
import { T } from "../../text";
import { impactText } from "../calendar/impact";
import { describeUnit, unitSay } from "./describe";
import { sideSummary } from "./outcome";

export interface SideContent {
  summary: string;
  values: string[];
  stopped: string[];
  kept: string[];
  impact: string | null;
  rows: readonly OutcomeRow[];
}

export function sideContent(session: PlanSession, choice: Choice, pick: Pick, opts: ResolveOptions, style: DateStyle, week: WeekStart): SideContent {
  const rp = session.previewResolve(choice.id, pick, opts);
  const plan = session.view().plan;
  const side = choice.sides.find((s) => s.key === pick.side);
  if (side === undefined) throw new Error(`Choice ${choice.id} has no side ${pick.side}`);
  const labels = new Map(session.history().map((e) => [e.id, e.label]));
  const values = choice.units.filter((u) => side.values.has(u)).map((u) => T.choices.line(unitSay(u, plan), describeUnit(u, side.values.get(u), plan, labels, style, week)));
  const stopped = rp.preview.stopped.map((s) => {
    const it = plan.items.get(s.id);
    if (it === undefined) throw new Error(`No item ${s.id}`);
    return T.choices.stopped(s.reason, it.name);
  });
  return {
    summary: sideSummary(rp),
    values,
    stopped,
    kept: [...rp.preview.kept],
    impact: choice.kind === "calendar" ? impactText(rp.preview) : null,
    rows: rp.rows,
  };
}

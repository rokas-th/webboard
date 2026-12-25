import { useContext, useMemo } from "react";
import { schedView } from "../../domain/derive";
import { MAX_LAG, type ItemId } from "../../domain/model";
import { lagThatHolds, type Conflict, type SchedView } from "../../domain/schedule";
import { choiceHolding } from "../../plan/choices";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { OpenChoice, type Run } from "../run";
import { useDateStyle } from "../DeviceProvider";
import { dayLabel, dayLabelNear } from "../timeline/dayText";

type Early = Extract<Conflict, { kind: "early" }>;

const TEXT = T.choices.fix;

const nameOf = (view: PlanView, id: ItemId): string => {
  const it = view.plan.items.get(id);
  if (it === undefined) throw new Error(`No item ${id}`);
  return it.name;
};

const linkOf = (view: PlanView, k: string) => {
  const link = view.plan.links.get(k);
  if (link === undefined) throw new Error(`Conflict link ${k} is not in the plan`);
  return link;
};

const mine = (view: PlanView, item: ItemId, c: Conflict): boolean => {
  if (c.kind === "early") return c.succ === item;
  if (c.kind === "dayoff") return c.item === item;
  return linkOf(view, c.link).to === item;
};

const isLocked = (c: Early): boolean => c.succLock === "done" || c.succLock === "doing";

function holdingLag(view: PlanView, sv: SchedView, c: Early): number {
  const succ = sv.items.get(c.succ);
  const pred = sv.items.get(c.pred);
  if (succ === undefined || pred === undefined) throw new Error(`Conflict on ${c.link} has an end with no schedule`);
  return lagThatHolds(succ, linkOf(view, c.link), pred, sv.cal);
}

type Button = readonly [string, () => void];

function Fix(p: { view: PlanView; conflict: Conflict; sv: SchedView | null; readOnly: boolean; run: Run }) {
  const open = useContext(OpenChoice);
  const style = useDateStyle();
  if (open === null) throw new Error("FixActions needs an OpenChoice provider");
  const c = p.conflict;
  const view = p.view;
  const sv = p.sv;
  const lag = useMemo(() => (c.kind === "early" && isLocked(c) && sv !== null ? holdingLag(view, sv, c) : null), [view, sv, c]);
  const fix = (how: "push" | "shorten" | "remove"): void => {
    p.run.run({ t: "fix", conflict: c, how });
  };
  const line = (text: string, cls: string, writes: readonly Button[], reads: readonly Button[] = []) => {
    const buttons = [...reads, ...(p.readOnly ? [] : writes)];
    return (
      <div className="conflict-line">
        <p className={cls}>{text}</p>
        {buttons.length > 0 && (
          <div className="actions">
            {buttons.map(([label, onClick]) => (
              <button key={label} type="button" className="button-small" onClick={onClick}>
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  };
  if (c.kind === "dayoff") {
    return line(TEXT.dayOff(dayLabel(c.shownFrom, style)), "dayoff-text", [[TEXT.snap, () => p.run.run({ t: "snap", item: c.item })]]);
  }
  if (c.kind === "loop") {
    return line(TEXT.loop(nameOf(p.view, linkOf(p.view, c.link).from)), "conflict-text", [[TEXT.removeLink, () => fix("remove")]]);
  }
  const pred = nameOf(p.view, c.pred);
  if (isLocked(c)) {
    if (lag === null) throw new Error(`Conflict on ${c.link} has no schedule view`);
    const shorten: readonly Button[] = Math.abs(lag) > MAX_LAG ? [] : [[TEXT.shorten(lag), () => fix("shorten")]];
    return line(T.timeline.early(linkOf(p.view, c.link).type, pred), "conflict-text", [...shorten, [TEXT.removeLink, () => fix("remove")]]);
  }
  const text = TEXT.early(pred);
  if (c.succLock === "held") return line(text, "conflict-text", [], [[TEXT.openChoice, () => open(choiceHolding(p.view.choices, p.view.plan, c.succ))]]);
  return line(text, "conflict-text", [[TEXT.push(nameOf(p.view, c.succ), dayLabelNear(c.need, p.view.today, style)), () => fix("push")]]);
}

export function FixActions(p: { view: PlanView; item: ItemId; readOnly: boolean; run: Run }) {
  const found = p.view.derived.conflicts.filter((c) => mine(p.view, p.item, c));
  const needsSv = found.some((c) => c.kind === "early" && isLocked(c));
  const { plan, held } = p.view;
  const sv = useMemo(() => (needsSv ? schedView(plan, held) : null), [needsSv, plan, held]);
  if (found.length === 0) return null;
  return (
    <div className="conflicts">
      {found.map((c) => (
        <Fix key={c.kind === "dayoff" ? "dayoff" : `${c.kind}:${c.link}`} view={p.view} conflict={c} sv={sv} readOnly={p.readOnly} run={p.run} />
      ))}
    </div>
  );
}

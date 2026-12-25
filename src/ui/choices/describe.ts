import { q } from "../../actions/copy";
import { regionKey } from "../../domain/calendar";
import { fmtShort, type DateStyle, type WeekStart } from "../../domain/dates";
import { followGroup, NO_NAMES } from "../../domain/defaults";
import type { DefaultsValue, ItemId, PlanState, StepId } from "../../domain/model";
import { peopleOf } from "../../domain/people";
import { stepsOf, type Step } from "../../domain/steps";
import type { ActionId, UnitKey } from "../../log/types";
import { choiceOf, heldItems, sideState, type Choice } from "../../plan/choices";
import { decodeAs, key, parseKey } from "../../plan/units";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import type { DefaultsSay, UnitSay } from "../../text/en/choices";
import { planGroupPath } from "../list/groups";
import { regionText, weekdaysText } from "../panel/calendarText";
import { orderedSides } from "./order";
import { stepLabel } from "../../text/step";

const TEXT = T.choices;
const VALUE = TEXT.value;

const nameOf = (plan: PlanState, id: ItemId): string => {
  const it = plan.items.get(id);
  if (it === undefined) throw new Error(`No item ${id}`);
  return it.name;
};

function spanText(from: string, to: string, style: DateStyle): string {
  if (from === to) return fmtShort(from, style);
  if (style.format !== "system" || from.slice(0, 7) !== to.slice(0, 7)) return `${fmtShort(from, style)}–${fmtShort(to, style)}`;
  switch (style.order) {
    case "dm":
      return `${Number(from.slice(8, 10))}–${fmtShort(to, style)}`;
    case "md":
      return `${fmtShort(from, style)}–${Number(to.slice(8, 10))}`;
    case "dm-de":
      return `${Number(from.slice(8, 10))}.–${fmtShort(to, style)}`;
  }
}

function sourceText(region: string, plan: PlanState): string {
  if (region.startsWith("oh:")) return "OpenHolidays";
  if (region.startsWith("govuk:")) return "GOV.UK";
  if (region === "opm") return "US OPM";
  if (region.startsWith("ics:")) {
    const own = plan.calendar.region;
    return own !== null && own.src === "ics" && regionKey(own) === region ? regionText(own) : VALUE.calendarLink;
  }
  throw new Error(`Unknown holiday region ${region}`);
}

export function describeUnit(u: UnitKey, v: unknown, plan: PlanState, labels: ReadonlyMap<ActionId, string>, style: DateStyle, week: WeekStart): string {
  const k = parseKey(u);
  switch (k.kind) {
    case "pn":
    case "n":
      return q(decodeAs("name", u, v));
    case "e":
      return decodeAs("existence", u, v).t ? VALUE.inTrash : VALUE.inPlan;
    case "s": {
      const s = decodeAs("sched", u, v);
      return VALUE.schedule(s.start === null ? null : fmtShort(s.start, style), s.dur, s.status);
    }
    case "p": {
      const parent = decodeAs("place", u, v).parent;
      return VALUE.place(parent === null ? null : planGroupPath(plan, parent));
    }
    case "r":
      return VALUE.references(Object.keys(decodeAs("refs", u, v)).sort());
    case "l": {
      const l = decodeAs("link", u, v);
      return l === null ? VALUE.noLink : VALUE.link(l.type, l.lag);
    }
    case "cr": {
      const r = decodeAs("region", u, v);
      return VALUE.region(r === null ? null : regionText(r));
    }
    case "cw":
      return weekdaysText(decodeAs("weekdays", u, v), week);
    case "cc": {
      const c = decodeAs("closure", u, v);
      return c === null ? VALUE.noClosure : VALUE.closure(spanText(c.from, c.to, style), c.name);
    }
    case "ct": {
      const t = decodeAs("tuning", u, v);
      if (t === null) return VALUE.notTuned;
      if (t.kind === "add") return VALUE.dayOff(t.name);
      return t.kind === "work" ? VALUE.workDay : VALUE.countedOff;
    }
    case "ch": {
      const y = decodeAs("holidayYear", u, v);
      return y === null ? VALUE.noHolidays(k.arg) : VALUE.holidays(k.arg, y.days.length, sourceText(y.region, plan));
    }
    case "b": {
      const b = decodeAs("baseline", u, v);
      return VALUE.baseline(b === null ? null : b.name);
    }
    case "a": {
      if (decodeAs("activity", u, v)) return VALUE.stands;
      const label = labels.get(k.arg);
      if (label === undefined) throw new Error(`No label for action ${k.arg}`);
      return VALUE.undone(label);
    }
    case "ws": {
      const s = decodeAs("step", u, v);
      return VALUE.step(s === null ? null : { name: stepLabel({ id: k.arg, name: s.n }), colour: s.c, completes: s.d === true, limit: s.l ?? null });
    }
    case "wi": {
      const ref = decodeAs("stepRef", u, v);
      return ref === null ? VALUE.noStep : VALUE.inStep(liveStepName(plan, ref));
    }
    case "wr":
      return decodeAs("rank", u, v) === null ? VALUE.outlineOrder : VALUE.byHand;
    case "pp": {
      const p = decodeAs("person", u, v);
      return VALUE.person(p === null ? null : { name: p.n, initials: p.i, colour: p.c });
    }
    case "pa": {
      const ids = decodeAs("assignees", u, v) ?? [];
      const live = peopleOf(plan).filter((p) => ids.includes(p.id));
      return VALUE.assigned(
        live.map((p) => p.name),
        ids.length - live.length,
      );
    }
    case "pd":
      return VALUE.defaults(defaultsSay(decodeAs("defaults", u, v), plan));
  }
}

function defaultGroup(plan: PlanState, id: ItemId | null): DefaultsSay["group"] {
  if (id === null) return { k: "root" };
  const gone = followGroup(plan, id, NO_NAMES).gone;
  if (gone === null) {
    const group = plan.items.get(id);
    if (group === undefined) throw new Error(`pd: the followed group ${id} is not in the plan`);
    return { k: "in", name: group.name };
  }
  if (gone.why === "missing" || gone.name === null) return { k: "missing" };
  return { k: gone.why === "trashed" ? "trashed" : "notGroup", name: gone.name };
}

function defaultStep(plan: PlanState, id: StepId | null): DefaultsSay["step"] {
  if (id === null) return { k: "firstOpen" };
  const step = liveStep(plan, id);
  return step === undefined ? { k: "removed" } : { k: step.completes ? "completing" : "open", name: stepLabel(step) };
}

function defaultWho(plan: PlanState, id: DefaultsValue["who"]): DefaultsSay["who"] {
  if (id === null) return { k: "nobody" };
  const person = peopleOf(plan).find((p) => p.id === id);
  return person === undefined ? { k: "removed" } : { k: "person", name: person.name };
}

const defaultsSay = (d: DefaultsValue, plan: PlanState): DefaultsSay => ({
  days: d.dur,
  dated: d.dated,
  who: defaultWho(plan, d.who),
  group: defaultGroup(plan, d.group),
  step: defaultStep(plan, d.step),
});

const liveStep = (plan: PlanState, id: StepId): Step | undefined => stepsOf(plan).find((s) => s.id === id);

const liveStepName = (plan: PlanState, id: StepId): string | null => {
  const step = liveStep(plan, id);
  return step === undefined ? null : stepLabel(step);
};

export function unitSay(u: UnitKey, plan: PlanState): UnitSay {
  const k = parseKey(u);
  switch (k.kind) {
    case "e":
    case "n":
    case "s":
    case "p":
    case "r":
    case "wi":
    case "wr":
    case "pa":
      return { k: "item", name: nameOf(plan, k.arg) };
    case "l":
      if (k.to === undefined) throw new Error(`Link ${u} has no successor`);
      return { k: "link", from: nameOf(plan, k.arg), to: nameOf(plan, k.to) };
    case "cr":
    case "cw":
    case "cc":
    case "ct":
    case "ch":
      return { k: "calendar" };
    case "pn":
      return { k: "planName" };
    case "b":
      return { k: "baseline", name: plan.baselines.get(k.arg)?.name ?? null };
    case "a":
      return { k: "change" };
    case "ws":
      return { k: "step", name: liveStepName(plan, k.arg) };
    case "pp":
      return { k: "person", name: peopleOf(plan).find((x) => x.id === k.arg)?.name ?? null };
    case "pd":
      return { k: "defaults" };
  }
}

export const unitSubject = (u: UnitKey, plan: PlanState): string => TEXT.subject(unitSay(u, plan));

export function itemChoices(view: PlanView, item: ItemId): Choice[] {
  const links = [...view.plan.links.values()].filter((l) => l.from === item || l.to === item).map((l) => key.l(l.from, l.to));
  const units = [key.e(item), key.n(item), key.s(item), key.p(item), key.r(item), key.wi(item), key.wr(item), key.pa(item), ...links];
  const found = new Set(units.map((u) => choiceOf(view.choices, u)).filter((c): c is Choice => c !== null));
  return view.choices.filter((c) => found.has(c));
}

export function heldChoice(view: PlanView): Choice | null {
  const [item] = view.held;
  return item === undefined ? null : (view.choices.find((c) => heldItems([c], view.plan).has(item)) ?? null);
}

export const bannerText = (choice: Choice, local: string): string => TEXT.changedOn(orderedSides(choice, local).map((s) => s.said));

export const sideText = (choice: Choice, side: string, plan: PlanState): string => TEXT.side(sideState(choice, side, plan));

export const choiceText = (choice: Choice, local: string, plan: PlanState): string => TEXT.either(orderedSides(choice, local).map((s) => sideState(choice, s.key, plan)));

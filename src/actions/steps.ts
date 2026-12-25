import { ranksForDrop } from "../domain/cardOrder";
import { goneSet } from "../domain/derive";
import { STEP_COLOURS, type Item, type ItemId, type ItemKind, type PlanState, type Schedule, type StepColour, type StepId, type StepValue } from "../domain/model";
import { landingIn, MAX_STEP_LIMIT, MAX_STEP_NAME, projectBoard, stepModeOf, stepNameKey, stepsOf, storedStepOf, type Step } from "../domain/steps";
import { newId } from "../log/ids";
import type { Write } from "../log/types";
import { applyWrites } from "../plan/project";
import type { PlanView } from "../store/doc";
import { planRules } from "../plan/rules";
import * as codec from "../plan/units";
import { key } from "../plan/units";
import { refusal, sentence } from "./copy";
import { nothingToChange, Refused, type Ctx, type PlaceCardIntent, type StepIntent, type ToStepIntent } from "./intents";
import { itemsSubject, labelOf, type Label } from "./logLabel";
import { hasPredecessor, live } from "./lookup";
import { normalizeName } from "./names";
import { slotAfter, type Keyed } from "./slot";
import { changedTo, changeOf, refusedFor, UNCHANGED, type Verdict } from "./verdict";
import { stepLabel } from "../text/step";

export interface StepDraft {
  own: readonly Write[];
  label: Label;
  sentences: readonly string[];
}

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const valueOfStep = (s: Step): StepValue => ({
  n: s.name,
  c: s.colour,
  o: s.order,
  ...(s.completes ? { d: true } : {}),
  ...(s.limit === null ? {} : { l: s.limit }),
});

const stepWrite = (s: Step): Write => own(key.ws(s.id), codec.step.enc(valueOfStep(s)));

const refWrite = (item: ItemId, step: StepId | null): Write => own(key.wi(item), codec.stepRef.enc(step));

const schedWrite = (item: ItemId, s: Schedule): Write => own(key.s(item), codec.sched.enc(s));

const missingStep = (id: StepId | null): Error => new Error(`Step ${id} is not in this plan`);

const liveStep = (plan: PlanState, id: StepId): Step => {
  const s = stepsOf(plan).find((x) => x.id === id);
  if (s === undefined) throw missingStep(id);
  return s;
};

const checkColour = (colour: StepColour): StepColour => {
  if (!STEP_COLOURS.includes(colour)) throw new Error(`Step colour ${colour} is not one of ${STEP_COLOURS.join(", ")}`);
  return colour;
};

const checkName = (plan: PlanState, raw: string, self: StepId | null): string => {
  const name = normalizeName(raw);
  if ([...name].length > MAX_STEP_NAME) throw new Refused(refusal.stepNameLong);
  const taken = stepsOf(plan).find((s) => s.id !== self && [s.name, stepLabel(s)].some((n) => stepNameKey(n) === stepNameKey(name)));
  if (taken !== undefined) throw new Refused(refusal.stepNameTaken(stepLabel(taken)));
  return name;
};

const changed = (before: Step, after: Step): Write => {
  const w = stepWrite(after);
  if (planRules.same(w.u, w.v, codec.step.enc(valueOfStep(before)))) throw nothingToChange();
  return w;
};

const keyed = (steps: readonly Step[]): Keyed[] => steps.map((s) => ({ id: s.id, order: s.order }));

const rekeyedWrites = (plan: PlanState, rekeyed: readonly Keyed[]): Write[] => rekeyed.map((r) => stepWrite({ ...liveStep(plan, r.id), order: r.order }));

const scheduleOf = (it: Item): Schedule => {
  if (it.schedule === null) throw new Error(`Group ${it.id} has no step`);
  return it.schedule;
};

const statusIn = (view: PlanView, id: ItemId) => {
  const s = view.derived.status.get(id);
  if (s === undefined) throw new Error(`Item ${id} has no status`);
  return s;
};

export function switchWritesOf(view: PlanView): readonly Write[] {
  const plan = view.plan;
  if (stepModeOf(plan) === "steps") return [];
  const gone = goneSet(plan);
  return [...plan.items.values()]
    .filter((i) => i.kind !== "group" && !gone.has(i.id) && i.schedule !== null && i.schedule.start !== null && statusIn(view, i.id) !== "done")
    .map((i) => {
      const h = view.derived.horizon.get(i.id);
      if (h === undefined) throw new Error(`Item ${i.id} has no horizon`);
      return refWrite(i.id, h);
    });
}

export const switchWrites = (ctx: Ctx): readonly Write[] => switchWritesOf(ctx.view);

export function switched(ctx: Ctx, d: StepDraft): StepDraft {
  if (stepModeOf(ctx.view.plan) === "steps") return d;
  const edited = new Set(d.own.map((x) => x.u));
  return { own: [...switchWrites(ctx).filter((x) => !edited.has(x.u)), ...d.own], label: d.label, sentences: [...d.sentences, sentence.switched] };
}

const switchedPlanOf = (view: PlanView): PlanState => {
  const sw = switchWritesOf(view);
  return sw.length === 0 ? view.plan : applyWrites(view.plan, sw);
};

const switchedPlan = (ctx: Ctx): PlanState => switchedPlanOf(ctx.view);

const plain = (own: readonly Write[], label: Label): StepDraft => ({ own, label, sentences: [] });

const heldBy = (base: PlanState, id: StepId): Item[] => [...base.items.values()].filter((i) => i.kind !== "group" && storedStepOf(base, i) === id);

const openOf = (view: PlanView, base: PlanState, held: readonly Item[]): Item[] => {
  const gone = goneSet(base);
  return held.filter((i) => !gone.has(i.id) && statusIn(view, i.id) !== "done");
};

const openIn = (ctx: Ctx, base: PlanState, held: readonly Item[]): Item[] => openOf(ctx.view, base, held);

export interface StepHolding {
  held: number;
  hidden: number;
}

export function stepHolding(view: PlanView, step: StepId): StepHolding {
  const s = liveStep(view.plan, step);
  const base = switchedPlanOf(view);
  const held = heldBy(base, s.id);
  return { held: held.length, hidden: held.length - openOf(view, base, held).length };
}

const doneWrite = (it: Item): Write => schedWrite(it.id, { ...scheduleOf(it), status: "done", progress: 100 });

interface StepChange {
  item: Item;
  writes: readonly Write[];
}

const statusChange = (plan: PlanState, it: Item, writes: readonly Write[]): Verdict<StepChange> =>
  it.kind === "milestone" && hasPredecessor(plan, it.id) ? refusedFor("milestoneStatus", new Refused(refusal.milestoneStatus(it.name))) : changedTo({ item: it, writes });

const completingOf = (plan: PlanState): Step | null => stepsOf(plan).find((s) => s.completes) ?? null;

const editDraft = (ctx: Ctx, intent: StepIntent): StepDraft => {
  const plan = ctx.view.plan;
  switch (intent.op) {
    case "add": {
      const colour = checkColour(intent.colour);
      const name = checkName(plan, intent.name, null);
      const slot = slotAfter(keyed(stepsOf(plan)), intent.after, () => missingStep(intent.after));
      const added: StepValue = { n: name, c: colour, o: slot.order };
      return plain([own(key.ws(newId()), codec.step.enc(added)), ...rekeyedWrites(plan, slot.rekeyed)], labelOf("stepAdded", name));
    }
    case "rename": {
      const s = liveStep(plan, intent.step);
      const name = checkName(plan, intent.name, s.id);
      return plain([changed(s, { ...s, name })], labelOf("stepRenamed", s.name, name));
    }
    case "colour": {
      const s = liveStep(plan, intent.step);
      const colour = checkColour(intent.colour);
      return plain([changed(s, { ...s, colour })], labelOf("stepColoured", s.name, colour));
    }
    case "limit": {
      const s = liveStep(plan, intent.step);
      if (intent.limit !== null && (!Number.isInteger(intent.limit) || intent.limit < 1 || intent.limit > MAX_STEP_LIMIT)) throw new Refused(refusal.stepLimit);
      return plain([changed(s, { ...s, limit: intent.limit })], labelOf("stepLimit", s.name, intent.limit));
    }
    case "reorder": {
      const s = liveStep(plan, intent.step);
      const all = stepsOf(plan);
      const at = all.findIndex((x) => x.id === s.id);
      const prev = at === 0 ? null : all[at - 1].id;
      if (intent.after === s.id) throw new Error(`Step ${s.id} cannot follow itself`);
      if (prev === intent.after) throw nothingToChange();
      const slot = slotAfter(
        keyed(all.filter((x) => x.id !== s.id)),
        intent.after,
        () => missingStep(intent.after),
      );
      return plain([stepWrite({ ...s, order: slot.order }), ...rekeyedWrites(plan, slot.rekeyed)], labelOf("stepReordered", s.name));
    }
    case "completes": {
      const s = liveStep(plan, intent.step);
      const others = intent.completes ? stepsOf(plan).filter((x) => x.id !== s.id && x.completes) : [];
      const writes = [...(s.completes === intent.completes ? [] : [stepWrite({ ...s, completes: intent.completes })]), ...others.map((x) => stepWrite({ ...x, completes: false }))];
      if (writes.length === 0) throw nothingToChange();
      if (intent.completes && !s.completes) {
        if (stepsOf(plan).length === 1) throw new Refused(refusal.lastOpenStep);
        const base = switchedPlan(ctx);
        const open = openIn(ctx, base, heldBy(base, s.id));
        if (open.length > 0) throw new Refused(refusal.stepHoldsOpen(stepLabel(s), open.length));
      }
      return plain(writes, labelOf("stepCompletes", s.name, intent.completes));
    }
    case "noneCompletes": {
      const completing = stepsOf(plan).filter((x) => x.completes);
      if (completing.length === 0) throw nothingToChange();
      return plain(
        completing.map((x) => stepWrite({ ...x, completes: false })),
        labelOf("noneCompletes", completing.map((x) => x.name)),
      );
    }
    case "delete": {
      const s = liveStep(plan, intent.step);
      const rest = stepsOf(plan).filter((x) => x.id !== s.id);
      if (rest.length === 0) throw new Refused(refusal.lastStep);
      if (rest.every((x) => x.completes)) throw new Refused(refusal.lastOpenStep);
      if (intent.to === s.id) throw new Error(`Step ${s.id} cannot take its own items`);
      const to = intent.to === null ? null : liveStep(plan, intent.to);
      const base = switchedPlan(ctx);
      const held = heldBy(base, s.id);
      const open = openIn(ctx, base, held);
      if (to === null && held.length > 0) throw new Refused(refusal.stepNotEmpty(stepLabel(s), held.length, held.length - open.length));
      const intoCompleting = to !== null && to.completes;
      const finished = intoCompleting ? open.flatMap((i) => changeOf(statusChange(plan, i, [doneWrite(i)]))).flatMap((c) => c.writes) : [];
      const moves = to === null ? [] : held.map((i) => refWrite(i.id, to.id));
      return plain([own(key.ws(s.id), codec.step.enc(null)), ...moves, ...finished], labelOf("stepDeleted", s.name, moves.length, to === null ? null : to.name));
    }
  }
};

export const stepVerdicts = (view: PlanView, step: StepId): ((id: ItemId) => Verdict<StepChange>) => {
  const plan = view.plan;
  const target = liveStep(plan, step);
  const completing = completingOf(plan);
  const into = completing !== null && completing.id === target.id;
  const base = switchedPlanOf(view);
  return (id) => {
    const it = live(plan, id);
    if (it.kind === "group") return refusedFor("group", new Error(`Group ${it.id} has no step`));
    const sc = scheduleOf(it);
    const done = statusIn(view, it.id) === "done";
    if (into) return done ? UNCHANGED : statusChange(plan, it, [doneWrite(it)]);
    const ref = refWrite(it.id, target.id);
    if (done) return statusChange(plan, it, [schedWrite(it.id, { ...sc, status: "todo", progress: sc.progress === 100 ? 0 : sc.progress }), ref]);
    return storedStepOf(base, it) === target.id ? UNCHANGED : changedTo({ item: it, writes: [ref] });
  };
};

const toStepDraft = (ctx: Ctx, intent: ToStepIntent): StepDraft => {
  const target = liveStep(ctx.view.plan, intent.step);
  const verdictOf = stepVerdicts(ctx.view, target.id);
  const moved = [...new Set(intent.items)].flatMap((id) => changeOf(verdictOf(id)));
  if (moved.length === 0) throw nothingToChange();
  return plain(moved.flatMap((m) => m.writes), labelOf("toStep", itemsSubject(moved.map((m) => m.item.name)), target.name));
};

const placeCardDraft = (ctx: Ctx, intent: PlaceCardIntent): StepDraft => {
  const plan = ctx.view.plan;
  const it = live(plan, intent.item);
  scheduleOf(it);
  const target = liveStep(plan, intent.step);
  const board = projectBoard(plan, ctx.view.derived);
  const stays = board.columnOf.get(it.id) === target.id;
  const { others, at, top } = landingIn(ctx.view.derived, board, it.id, target.id, intent.before);
  if (stays) {
    const column = board.columns.find((c) => c.step !== null && c.step.id === target.id);
    if (column === undefined) throw new Error(`Board: step ${target.id} has no column`);
    if (column.items.findIndex((i) => i.id === it.id) === top + at) throw nothingToChange();
  }
  const ranked = [...ranksForDrop(others, plan.workflow.ranks, it.id, at)].map(([id, r]) => own(key.wr(id), codec.rank.enc(r)));
  if (stays) return plain(ranked, labelOf("reordered", it.name));
  const moved = toStepDraft(ctx, { t: "toStep", items: [it.id], step: target.id });
  return switched(ctx, { ...moved, own: [...moved.own, ...ranked] });
};

export function stepDraft(ctx: Ctx, intent: StepIntent | ToStepIntent | PlaceCardIntent): StepDraft {
  if (intent.t === "placeCard") return placeCardDraft(ctx, intent);
  return switched(ctx, intent.t === "toStep" ? toStepDraft(ctx, intent) : editDraft(ctx, intent));
}

export interface CreateStep {
  own: readonly Write[];
  done: boolean;
}

export function createStepWrites(ctx: Ctx, id: ItemId, kind: ItemKind, step: StepId | undefined): CreateStep {
  const plan = ctx.view.plan;
  if (kind === "group") {
    if (step !== undefined) throw new Error("A group has no step");
    return { own: [], done: false };
  }
  if (step !== undefined) {
    const s = liveStep(plan, step);
    const completing = completingOf(plan);
    return { own: [refWrite(id, s.id)], done: completing !== null && completing.id === s.id };
  }
  if (stepModeOf(plan) === "dates") return { own: [], done: false };
  const fallback = ctx.view.defaults.step;
  if (fallback !== null) {
    const s = liveStep(plan, fallback);
    if (s.completes) throw new Error(`Default step ${s.id} completes items`);
    return { own: [refWrite(id, s.id)], done: false };
  }
  const first = stepsOf(plan).find((s) => !s.completes);
  if (first === undefined) throw new Refused(refusal.noOpenStep);
  return { own: [refWrite(id, first.id)], done: false };
}

export function duplicateStepWrites(plan: PlanState, copies: readonly (readonly [from: ItemId, to: ItemId])[]): readonly Write[] {
  return copies.flatMap(([from, to]) => {
    const stored = plan.workflow.items.get(from);
    return stored === undefined ? [] : [refWrite(to, stored)];
  });
}

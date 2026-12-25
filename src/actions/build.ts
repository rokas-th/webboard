import { generateNKeysBetween } from "fractional-indexing";
import { closureTooLong, MAX_CLOSURE_DAYS, regionKey, workCalendar, type Calendar, type Closure, type Tuning, type WorkCalendar } from "../domain/calendar";
import { FIRST_PLAN_DATE, inPlanWindow, LAST_PLAN_DATE, isCalendarDate, toDay, toIso, type Day, type IsoDate } from "../domain/dates";
import { logDate } from "../domain/logDate";
import { derive, goneSet, lockOf, schedView, type Derived } from "../domain/derive";
import { stepModeOf } from "../domain/steps";
import { linkKey, MAX_LAG, MAX_TASK_DUR, type Item, type ItemId, type ItemKind, type Link, type PersonId, type Place, type PlanState, type Schedule, type StepId } from "../domain/model";
import { lagThatHolds, push, recalendar, type Conflict, type PushResult, type RecalResult, type Sched, type SchedView, type Stop } from "../domain/schedule";
import { newId } from "../log/ids";
import type { Action, DeviceId, SessionId, UnitKey, Write } from "../log/types";
import { choiceHolding } from "../plan/choices";
import { applySchedules, applyWrites, childrenOf, liveLinks, outlineOf } from "../plan/project";
import { planRules } from "../plan/rules";
import * as codec from "../plan/units";
import { key, validateWrite } from "../plan/units";
import { T } from "../text";
import { labelToast, refusal, sentence } from "./copy";
import { HeldRefused, nothingToChange, Refused, type Built, type Ctx, type Intent, type NoteCopy, type Preview } from "./intents";
import { calendarEffect, itemsSubject, labelOf, logLabel, pushEffect, writeLabel, type Label, type Subject } from "./logLabel";
import { hasPredecessor, itemOf, live, notInsideTrash } from "./lookup";
import { endsRefusal, loopRefusal } from "./linkRules";
import { normalizeName } from "./names";
import { isCalendarWrite, settleText, unique } from "./settle";
import { slotsAfter } from "./slot";
import { createPeopleWrites, duplicatePeopleWrites, personDraft } from "./people";
import { defaultsDraft } from "./defaults";
import { defaultsOf } from "../domain/defaults";
import { createStepWrites, duplicateStepWrites, stepDraft, switched } from "./steps";

export { normalizeName };

export interface Derivation {
  writes: readonly Write[];
  push: PushResult | null;
  recal: RecalResult | null;
}

interface Draft {
  own: readonly Write[];
  roots: readonly ItemId[];
  newNotes: readonly ItemId[];
  noteCopies?: readonly NoteCopy[];
  ownStarts?: readonly UnitKey[];
  label(d: Derivation, preview: Preview): Label;
  sentences: readonly string[];
}

const own = (u: UnitKey, v: unknown): Write => ({ u, v, c: "own" });

const scheduleOf = (it: Item): Schedule => {
  if (it.schedule === null) throw new Error(`Group ${it.id} has no schedule`);
  return it.schedule;
};

const datedStart = (it: Item): IsoDate => {
  const start = scheduleOf(it).start;
  if (start === null) throw new Refused(refusal.noDates(it.name));
  return start;
};

const checkDur = (it: Item, dur: number): void => {
  if (it.kind === "milestone") {
    if (dur !== 0) throw new Refused(refusal.milestoneDur);
    return;
  }
  if (!validTaskDur(dur)) throw new Refused(refusal.taskDur);
};

const validTaskDur = (dur: number): boolean => Number.isInteger(dur) && dur >= 1 && dur <= MAX_TASK_DUR;

const checkStart = (start: IsoDate | null | undefined): void => {
  if (start !== null && start !== undefined && isCalendarDate(start) && !inPlanWindow(start)) throw new Refused(refusal.dateRange);
};

const checkLag = (lag: number): void => {
  if (Math.abs(lag) > MAX_LAG) throw new Refused(refusal.lagRange);
};

const bounded = (s: Schedule): Schedule => {
  checkStart(s.start);
  if (s.dur > MAX_TASK_DUR) throw new Refused(refusal.taskDur);
  return s;
};

const schedWrite = (id: ItemId, s: Schedule): Write => own(key.s(id), codec.sched.enc(bounded(s)));

const untrashedDescendants = (plan: PlanState, group: ItemId): Item[] =>
  childrenOf(plan, group)
    .filter((c) => !c.trashed)
    .flatMap((c) => [c, ...(c.kind === "group" ? untrashedDescendants(plan, c.id) : [])]);

export const datedIn = (plan: PlanState, it: Item): readonly ItemId[] =>
  (it.kind === "group" ? untrashedDescendants(plan, it.id) : [it]).filter((i) => i.kind !== "group" && scheduleOf(i).start !== null).map((i) => i.id);

export const isInside = (plan: PlanState, at: ItemId | null, ancestor: ItemId): boolean =>
  at !== null && (at === ancestor || isInside(plan, itemOf(plan, at).place.parent, ancestor));

interface Ordered {
  order: string;
  rekeyed: readonly Write[];
}

interface OrderedAll {
  orders: readonly string[];
  rekeyed: readonly Write[];
}

const ordersAfter = (plan: PlanState, parent: ItemId | null, after: ItemId | null, self: ItemId | null, n: number): OrderedAll => {
  const sibs = childrenOf(plan, parent)
    .filter((s) => s.id !== self)
    .map((s) => ({ id: s.id, order: s.place.order }));
  const slots = slotsAfter(sibs, after, n, () => new Error(`Item ${after} is not a child of ${parent ?? "the top level"}`));
  return {
    orders: slots.orders,
    rekeyed: slots.rekeyed.map((r) => own(key.p(r.id), codec.place.enc({ parent, order: r.order }))),
  };
};

const orderAfter = (plan: PlanState, parent: ItemId | null, after: ItemId | null, self: ItemId | null): Ordered => {
  const { orders, rekeyed } = ordersAfter(plan, parent, after, self, 1);
  return { order: orders[0], rekeyed };
};

const checkParent = (plan: PlanState, parent: ItemId | null, placed: readonly Item[]): void => {
  if (parent === null) return;
  const p = itemOf(plan, parent);
  if (p.kind !== "group") throw new Error(`Item ${p.id} is not a group`);
  if (placed.some((it) => isInside(plan, p.id, it.id))) throw new Refused(refusal.selfParent);
  live(plan, p.id);
};

const placedLabel = (plan: PlanState, what: Subject, parent: ItemId | null): Label =>
  parent === null ? labelOf("top", what) : labelOf("into", what, itemOf(plan, parent).name);

const lastIdOf = (xs: readonly Item[]): ItemId | null => (xs.length === 0 ? null : xs[xs.length - 1].id);

const placeAllDraft = (ctx: Ctx, ids: readonly ItemId[], parent: ItemId | null): Draft => {
  const plan = ctx.view.plan;
  const given = unique(ids).map((id) => live(plan, id));
  checkParent(plan, parent, given);
  const joining = new Set(given.filter((it) => it.place.parent !== parent).map((it) => it.id));
  if (joining.size === 0) throw nothingToChange();
  const moved = outlineOf(plan).flatMap(({ item }) => (joining.has(item.id) ? [item] : []));
  const sibs = childrenOf(plan, parent);
  const after = lastIdOf(sibs.filter((s) => s.kind !== "group" && !s.trashed)) ?? lastIdOf(sibs);
  const { orders, rekeyed } = ordersAfter(plan, parent, after, null, moved.length);
  return {
    own: [...moved.map((it, n) => own(key.p(it.id), codec.place.enc({ parent, order: orders[n] }))), ...rekeyed],
    roots: [],
    newNotes: [],
    ...plain(placedLabel(plan, itemsSubject(moved.map((it) => it.name)), parent)),
  };
};

const sameAsCurrent = (ctx: Ctx, w: Write): boolean => {
  const current = ctx.log.unit(w.u);
  return current !== undefined && planRules.same(w.u, w.v, current.value);
};

const nameOf = (ctx: Ctx, id: ItemId): string => itemOf(ctx.view.plan, id).name;

const pushed = (ctx: Ctx, d: Derivation): Label =>
  d.push === null
    ? []
    : pushEffect(
        d.push.moves.size,
        d.push.stopped.map((s) => ({ reason: s.reason, name: nameOf(ctx, s.id) })),
      );

const storedStart = (d: Derivation, id: ItemId): IsoDate | null => {
  const u = key.s(id);
  const x = d.writes.find((y) => y.u === u);
  if (x === undefined) throw new Error(`No write to ${u} in this action`);
  return codec.decodeAs("sched", u, x.v).start;
};

const resnapped = (x: Write, cal: WorkCalendar): Write => {
  const sc = codec.decodeAs("sched", x.u, x.v);
  if (sc.start === null) throw new Error(`Own start ${x.u} has no start to snap`);
  return { ...x, v: codec.sched.enc(bounded({ ...sc, start: toIso(cal.snapF(toDay(sc.start))) })) };
};

const linkEnd = (view: SchedView, l: Link, id: ItemId): Sched => {
  const s = view.items.get(id);
  if (s === undefined) throw new Error(`Link ${linkKey(l.from, l.to)}: ${id} is not scheduled`);
  return s;
};

const plain = (label: Label, sentences: readonly string[] = []) => ({ label: () => label, sentences });

const withPush = (ctx: Ctx, label: Label): Pick<Draft, "label" | "sentences"> => ({
  label: (d) => [...label, ...pushed(ctx, d)],
  sentences: [],
});

const calendarUnits = (cal: Calendar): Map<UnitKey, unknown> =>
  new Map<UnitKey, unknown>([
    [key.cr, codec.region.enc(cal.region)],
    [key.cw, codec.weekdays.enc(cal.workdays)],
    ...[...cal.closures].map(([id, c]): [UnitKey, unknown] => {
      if (c.id !== id) throw new Error(`Closure ${c.id} is listed under ${id}`);
      return [key.cc(id), codec.closure.enc({ from: c.from, to: c.to, name: c.name })];
    }),
    ...[...cal.tuning].map(([date, t]): [UnitKey, unknown] => [key.ct(date), codec.tuning.enc(t)]),
    ...[...cal.holidays].map(([year, h]): [UnitKey, unknown] => [key.ch(year), codec.holidayYear.enc(h)]),
  ]);

const checkedCalendar = (cal: Calendar): Calendar => {
  if (cal.workdays.length === 0) throw new Refused(refusal.noWorkdays);
  const closures = new Map(
    [...cal.closures].map(([id, c]): [string, Closure] => {
      if (c.name.trim() === "" || c.from === "") throw new Refused(refusal.closure);
      if (toDay(c.to) < toDay(c.from)) throw new Refused(refusal.closureOrder);
      if (!inPlanWindow(c.from) || !inPlanWindow(c.to)) throw new Refused(refusal.dateRange);
      return [id, { ...c, name: normalizeName(c.name) }];
    }),
  );
  if ([...cal.tuning.keys()].some((d) => !inPlanWindow(d))) throw new Refused(refusal.dateRange);
  const tuning = new Map(
    [...cal.tuning].map(([date, t]): [IsoDate, Tuning] => [date, t.kind === "add" ? { kind: "add", name: normalizeName(t.name) } : t]),
  );
  return { ...cal, closures, tuning };
};

const refuseLongClosures = (cal: Calendar, written: (id: string) => boolean): void => {
  if ([...cal.closures].some(([id, c]) => written(id) && closureTooLong(c.from, c.to))) throw new Refused(refusal.closureLength(MAX_CLOSURE_DAYS));
};

const linkOf = (plan: PlanState, k: string): Link => {
  const l = plan.links.get(k);
  if (l === undefined) throw new Error(`Link ${k} is not in this plan`);
  return l;
};

const removeLink = (ctx: Ctx, l: Link): Draft => ({
  own: [own(key.l(l.from, l.to), codec.link.enc(null))],
  roots: [],
  newNotes: [],
  ...plain(labelOf("unlinked", nameOf(ctx, l.from), nameOf(ctx, l.to))),
});

const snapDraft = (ctx: Ctx, it: Item): Draft => {
  const cal = workCalendar(ctx.view.plan.calendar);
  const start = toIso(cal.snapF(toDay(datedStart(it))));
  return {
    own: [schedWrite(it.id, { ...scheduleOf(it), start })],
    roots: [it.id],
    newNotes: [],
    ...withPush(ctx, labelOf("snapped", it.name, logDate(start, ctx.view.today))),
  };
};

const sameConflict = (a: Conflict, b: Conflict): boolean =>
  a.kind === "dayoff" ? b.kind === "dayoff" && a.item === b.item : b.kind !== "dayoff" && a.kind === b.kind && a.link === b.link;

const fixDraft = (ctx: Ctx, conflict: Conflict, how: "push" | "shorten" | "remove"): Draft => {
  const plan = ctx.view.plan;
  const current = ctx.view.derived.conflicts.find((c) => sameConflict(c, conflict));
  if (current === undefined) throw new Refused(refusal.fixed);
  if (current.kind === "loop") {
    if (how !== "remove") throw new Refused(refusal.loopFix);
    return removeLink(ctx, linkOf(plan, current.link));
  }
  if (current.kind === "dayoff") {
    if (how !== "push") throw new Error(`A day-off start is fixed by push, not ${how}`);
    const it = itemOf(plan, current.item);
    if (ctx.view.held.has(it.id)) throw new HeldRefused(refusal.heldFix(it.name), choiceHolding(ctx.view.choices, ctx.view.plan, it.id));
    return snapDraft(ctx, it);
  }
  const succ = itemOf(plan, current.succ);
  const l = linkOf(plan, current.link);
  if (current.succLock === "held") throw new HeldRefused(refusal.heldFix(succ.name), choiceHolding(ctx.view.choices, ctx.view.plan, succ.id));
  if (how === "remove") return removeLink(ctx, l);
  if (how === "push") {
    if (current.succLock === "done" || current.succLock === "doing") throw new Refused(refusal.lockedFix(succ.name, current.succLock));
    const start = toIso(current.need);
    return {
      own: [schedWrite(succ.id, { ...scheduleOf(succ), start })],
      roots: [succ.id],
      newNotes: [],
      ...withPush(ctx, labelOf("earliest", succ.name, logDate(start, ctx.view.today))),
    };
  }
  const view = schedView(plan, ctx.view.held);
  const lag = lagThatHolds(linkEnd(view, l, l.to), l, linkEnd(view, l, l.from), view.cal);
  checkLag(lag);
  return {
    own: [own(key.l(l.from, l.to), codec.link.enc({ type: l.type, lag }))],
    roots: [],
    newNotes: [],
    ...plain(labelOf("shortened", nameOf(ctx, l.from), nameOf(ctx, l.to), lag)),
  };
};

const duplicateDraft = (ctx: Ctx, id: ItemId): Draft => {
  const plan = ctx.view.plan;
  const it = live(plan, id);
  const gone = goneSet(plan);
  const kids = (parent: Item): Item[] => childrenOf(plan, parent.id).filter((c) => !gone.has(c.id));
  const below = (parent: Item): Item[] => kids(parent).flatMap((c) => [c, ...below(c)]);
  const originals = [it, ...below(it)];
  const ids = new Map(originals.map((o): [ItemId, ItemId] => [o.id, newId()]));
  const copyOf = (from: ItemId): ItemId => {
    const to = ids.get(from);
    if (to === undefined) throw new Error(`Item ${from} is not copied by this duplicate`);
    return to;
  };
  const ordered = orderAfter(plan, it.place.parent, it.id, null);
  const places = new Map<ItemId, Place>([
    [it.id, { parent: it.place.parent, order: ordered.order }],
    ...originals.flatMap((g) => {
      const children = kids(g);
      const keys = generateNKeysBetween(null, null, children.length);
      return children.map((c, n): [ItemId, Place] => [c.id, { parent: copyOf(g.id), order: keys[n] }]);
    }),
  ]);
  const placeOf = (from: ItemId): Place => {
    const at = places.get(from);
    if (at === undefined) throw new Error(`Item ${from} has no place in this duplicate`);
    return at;
  };
  const name = normalizeName(T.actions.copyName(it.name));
  const itemWrites = originals.flatMap((o) => {
    const to = copyOf(o.id);
    return [
      own(key.e(to), codec.existence.enc({ k: o.kind, t: false })),
      own(key.n(to), codec.name.enc(o === it ? name : o.name)),
      own(key.p(to), codec.place.enc(placeOf(o.id))),
      ...(o.schedule === null ? [] : [schedWrite(to, { ...o.schedule, status: "todo", progress: 0 })]),
    ];
  });
  const links = liveLinks(plan)
    .filter((l) => ids.has(l.to) && !gone.has(l.from))
    .map((l) => own(key.l(ids.has(l.from) ? copyOf(l.from) : l.from, copyOf(l.to)), codec.link.enc({ type: l.type, lag: l.lag })));
  const copies = originals.map((o): NoteCopy => [o.id, copyOf(o.id)]);
  return {
    own: [...itemWrites, ...ordered.rekeyed, ...links, ...duplicateStepWrites(plan, copies), ...duplicatePeopleWrites(plan, copies)],
    roots: [],
    newNotes: originals.map((o) => copyOf(o.id)),
    noteCopies: copies,
    ...plain(labelOf("duplicated", it.kind, it.name, name, originals.length - 1, links.length)),
  };
};

interface NewItem {
  id: ItemId;
  base: readonly Write[];
}

interface NewWork {
  kind: Exclude<ItemKind, "group">;
  start: IsoDate | null;
  dur: number;
  step: StepId | undefined;
  who: PersonId | undefined;
}

const baseWrites = (id: ItemId, kind: ItemKind, name: string, place: Place): readonly Write[] => [
  own(key.e(id), codec.existence.enc({ k: kind, t: false })),
  own(key.n(id), codec.name.enc(name)),
  own(key.p(id), codec.place.enc(place)),
];

const createdDraft = (ctx: Ctx, made: readonly NewItem[], work: NewWork, label: Label): Draft => {
  const plan = ctx.view.plan;
  if (work.kind === "milestone" && work.dur !== 0) throw new Refused(refusal.milestoneDur);
  if (work.kind === "task" && !validTaskDur(work.dur)) throw new Refused(refusal.taskDur);
  checkStart(work.start);
  const start = work.start === null ? null : toIso(workCalendar(plan.calendar).snapF(toDay(work.start)));
  const writes = made.flatMap(({ id, base }) => {
    const stepped = createStepWrites(ctx, id, work.kind, work.step);
    const schedule: Schedule = { start, dur: work.dur, status: stepped.done ? "done" : "todo", progress: stepped.done ? 100 : 0, horizon: "later" };
    return [...base, schedWrite(id, schedule), ...stepped.own, ...createPeopleWrites(plan, id, work.kind, work.who)];
  });
  const written = { own: writes, label, sentences: [] };
  const d = work.step === undefined ? written : switched(ctx, written);
  return {
    own: d.own,
    roots: [],
    newNotes: made.map(({ id }) => id),
    ownStarts: start === null ? [] : made.map(({ id }) => key.s(id)),
    ...plain(d.label, d.sentences),
  };
};

const createManyDraft = (ctx: Ctx, intent: Extract<Intent, { t: "createMany" }>): Draft => {
  const plan = ctx.view.plan;
  const { parent } = intent;
  if (intent.names.length === 0) throw nothingToChange();
  const names = intent.names.map(normalizeName);
  checkParent(plan, parent, []);
  const after = lastIdOf(childrenOf(plan, parent).filter((s) => !s.trashed));
  const { orders, rekeyed } = ordersAfter(plan, parent, after, null, names.length);
  const made = names.map((name, n): NewItem => {
    const id = newId();
    return { id, base: baseWrites(id, "task", name, { parent, order: orders[n] }) };
  });
  const label = names.length === 1 ? labelOf("added", "task", names[0]) : labelOf("addedMany", names.length, parent === null ? null : itemOf(plan, parent).name);
  const d = createdDraft(ctx, made, { kind: "task", start: intent.start, dur: intent.dur, step: intent.step, who: intent.who ?? undefined }, label);
  return { ...d, own: [...d.own, ...rekeyed] };
};

const SCHEDULE_FIELDS: readonly (keyof Schedule)[] = ["start", "dur", "status", "progress", "horizon"];

const scheduleDraft = (ctx: Ctx, id: ItemId, set: Partial<Schedule>): Draft => {
  const plan = ctx.view.plan;
  const it = live(plan, id);
  const sc = scheduleOf(it);
  if (set.horizon !== undefined && stepModeOf(plan) === "steps") throw new Refused(refusal.horizonInSteps);
  if (set.dur !== undefined) checkDur(it, set.dur);
  checkStart(set.start);
  if (set.progress !== undefined && (!Number.isInteger(set.progress) || set.progress < 0 || set.progress > 100)) {
    throw new Refused(refusal.progress);
  }
  if (set.status !== undefined && it.kind === "milestone" && hasPredecessor(plan, it.id)) throw new Refused(refusal.milestoneStatus(it.name));
  const status = set.status ?? sc.status;
  if (status === "done" && set.progress !== undefined && set.progress !== 100) {
    throw new Refused(set.status === "done" ? refusal.doneProgress : refusal.doneSetProgress(it.name));
  }
  const cal = workCalendar(plan.calendar);
  const start = set.start === undefined ? sc.start : set.start === null ? null : toIso(cal.snapF(toDay(set.start)));
  const reopened = sc.status === "done" && status !== "done" && sc.progress === 100;
  const next: Schedule = {
    start,
    dur: set.dur ?? sc.dur,
    status,
    progress: set.progress ?? (status === "done" ? 100 : reopened ? 0 : sc.progress),
    horizon: set.horizon ?? sc.horizon,
  };
  const fields = SCHEDULE_FIELDS.filter((k) => set[k] !== undefined);
  const one = (d: Derivation): Label => {
    switch (fields[0]) {
      case "start": {
        const stored = storedStart(d, it.id);
        return stored === null ? labelOf("unscheduled", it.name) : labelOf("scheduled", it.name, logDate(stored, ctx.view.today));
      }
      case "dur":
        return labelOf("resized", it.name, next.dur);
      case "status":
        return labelOf("marked", it.name, next.status);
      case "progress":
        return labelOf("progress", it.name, next.progress);
      case "horizon":
        return labelOf("horizon", it.name, next.horizon);
    }
  };
  const moves = next.start !== null && (next.start !== sc.start || next.dur !== sc.dur);
  return {
    own: [schedWrite(it.id, next)],
    roots: moves ? [it.id] : [],
    newNotes: [],
    ownStarts: start === null || set.start === undefined ? [] : [key.s(it.id)],
    label: (d) => [...(fields.length === 1 ? one(d) : labelOf("changed", it.name)), ...pushed(ctx, d)],
    sentences: [],
  };
};

const draftOf = (ctx: Ctx, intent: Intent): Draft => {
  const plan = ctx.view.plan;
  const none = { roots: [], newNotes: [] } as const;
  switch (intent.t) {
    case "create": {
      const name = normalizeName(intent.name);
      if (intent.parent !== null && live(plan, intent.parent).kind !== "group") throw new Error(`Item ${intent.parent} is not a group`);
      const id = newId();
      const ordered = orderAfter(plan, intent.parent, intent.after, null);
      const base = [...baseWrites(id, intent.kind, name, { parent: intent.parent, order: ordered.order }), ...ordered.rekeyed];
      const label = labelOf("added", intent.kind, name);
      if (intent.kind === "group") {
        const extra = [...createStepWrites(ctx, id, intent.kind, intent.step).own, ...createPeopleWrites(plan, id, intent.kind, intent.who)];
        if (intent.start !== null || intent.dur !== undefined) throw new Error("A group has no start or duration");
        return { own: [...base, ...extra], roots: [], newNotes: [id], ...plain(label) };
      }
      const dur = intent.dur ?? (intent.kind === "milestone" ? 0 : defaultsOf(plan).dur);
      return createdDraft(ctx, [{ id, base }], { kind: intent.kind, start: intent.start, dur, step: intent.step, who: intent.who }, label);
    }
    case "createMany":
      return createManyDraft(ctx, intent);
    case "rename": {
      const it = live(plan, intent.item);
      const name = normalizeName(intent.name);
      return { own: [own(key.n(it.id), codec.name.enc(name))], ...none, ...plain(labelOf("renamed", it.name, name)) };
    }
    case "planName": {
      const name = normalizeName(intent.name);
      return { own: [own(key.pn, codec.name.enc(name))], ...none, ...plain(labelOf("planRenamed", name)) };
    }
    case "schedule":
      return scheduleDraft(ctx, intent.item, intent.set);
    case "move": {
      if (!Number.isInteger(intent.days)) throw new Error(`A move is in whole working days, not ${intent.days}`);
      const moved = unique(
        intent.items.flatMap((id) => {
          const it = live(plan, id);
          if (it.kind !== "group") datedStart(it);
          return datedIn(plan, it);
        }),
      );
      const cal = workCalendar(plan.calendar);
      const writes = moved.map((id) => {
        const sc = scheduleOf(itemOf(plan, id));
        const from = sc.start;
        if (from === null) throw new Error(`Moved item ${id} has no start`);
        const start = intent.days === 0 ? from : toIso(cal.addWork(cal.snapF(toDay(from)), intent.days));
        return schedWrite(id, { ...sc, start });
      });
      const what: Subject = intent.items.length === 1 ? { k: "item", name: itemOf(plan, intent.items[0]).name } : { k: "items", n: moved.length };
      return { own: writes, roots: moved, newNotes: [], ...withPush(ctx, labelOf("moved", what, intent.days)) };
    }
    case "resize": {
      const it = live(plan, intent.item);
      if (it.kind === "milestone") throw new Refused(refusal.milestoneDur);
      datedStart(it);
      checkDur(it, intent.dur);
      return {
        own: [schedWrite(it.id, { ...scheduleOf(it), dur: intent.dur })],
        roots: [it.id],
        newNotes: [],
        ...withPush(ctx, labelOf("resized", it.name, intent.dur)),
      };
    }
    case "place": {
      const it = live(plan, intent.item);
      checkParent(plan, intent.parent, [it]);
      const sibs = childrenOf(plan, it.place.parent);
      const at = sibs.findIndex((s) => s.id === it.id);
      const prev = at > 0 ? sibs[at - 1].id : null;
      const stays = intent.parent === it.place.parent && prev === intent.after;
      const ordered: Ordered = stays ? { order: it.place.order, rekeyed: [] } : orderAfter(plan, intent.parent, intent.after, it.id);
      const label = intent.parent === it.place.parent ? labelOf("reordered", it.name) : placedLabel(plan, itemsSubject([it.name]), intent.parent);
      return { own: [own(key.p(it.id), codec.place.enc({ parent: intent.parent, order: ordered.order })), ...ordered.rekeyed], ...none, ...plain(label) };
    }
    case "placeAll":
      return placeAllDraft(ctx, intent.items, intent.parent);
    case "trash":
    case "restore": {
      const ids = unique(intent.items);
      const trash = intent.t === "trash";
      const writes = ids.map((id) => {
        const it = notInsideTrash(plan, itemOf(plan, id));
        return own(key.e(it.id), codec.existence.enc({ k: it.kind, t: trash }));
      });
      const what = itemsSubject(ids.map((id) => itemOf(plan, id).name));
      return {
        own: writes,
        ...none,
        ...(trash ? plain(labelOf("trashed", what), [ids.length === 1 ? sentence.trashUndo : sentence.trashUndoMany]) : plain(labelOf("restored", what))),
      };
    }
    case "link": {
      const f = itemOf(plan, intent.from);
      const t = itemOf(plan, intent.to);
      const ends = endsRefusal(plan, f.id, t.id);
      if (ends !== null) throw new Refused(ends);
      live(plan, f.id);
      live(plan, t.id);
      if (!Number.isInteger(intent.lag)) throw new Error(`A lag is in whole working days, not ${intent.lag}`);
      checkLag(intent.lag);
      const loop = loopRefusal(plan, f.id, t.id);
      if (loop !== null) throw new Refused(loop);
      const label = plan.links.has(linkKey(f.id, t.id)) ? labelOf("linkChanged", f.name, t.name) : labelOf("linked", f.name, t.name, intent.type);
      return {
        own: [own(key.l(f.id, t.id), codec.link.enc({ type: intent.type, lag: intent.lag }))],
        roots: [f.id],
        newNotes: [],
        ...withPush(ctx, label),
      };
    }
    case "unlink":
      return removeLink(ctx, linkOf(plan, intent.link));
    case "calendar": {
      const cal = checkedCalendar(intent.next);
      const next = calendarUnits(cal);
      const base = calendarUnits(intent.base ?? plan.calendar);
      const writes = unique([...next.keys(), ...base.keys()])
        .filter((u) => !planRules.same(u, next.get(u) ?? null, base.get(u) ?? null))
        .map((u) => own(u, next.get(u) ?? null));
      const written = new Set(writes.map((x) => x.u));
      refuseLongClosures(cal, (id) => written.has(key.cc(id)));
      return {
        own: writes,
        ...none,
        label: (_d, p) => [...labelOf("calendar"), ...calendarEffect(p.endsChanged, p.movedLater)],
        sentences: [sentence.calendarUndo],
      };
    }
    case "snap": {
      const it = live(plan, intent.item);
      scheduleOf(it);
      return snapDraft(ctx, it);
    }
    case "fix":
      return fixDraft(ctx, intent.conflict, intent.how);
    case "duplicate":
      return duplicateDraft(ctx, intent.item);
    case "step":
    case "toStep":
    case "placeCard": {
      const d = stepDraft(ctx, intent);
      return { own: d.own, ...none, ...plain(d.label, d.sentences) };
    }
    case "person":
    case "assign":
    case "unassign":
    case "assignees":
    case "assigneesAll": {
      const d = personDraft(ctx, intent);
      return { own: d.own, ...none, ...plain(d.label, d.sentences) };
    }
    case "defaults": {
      const d = defaultsDraft(ctx, intent);
      return { own: d.own, ...none, ...plain(d.label, d.sentences) };
    }
    case "baseline": {
      if (intent.op === "save") {
        const name = normalizeName(intent.name);
        const dates = Object.fromEntries(
          [...schedView(plan, new Set()).items.values()].map((s) => [s.id, { start: toIso(s.start), dur: s.dur }]),
        );
        return {
          own: [own(key.b(newId()), codec.baseline.enc({ name, at: ctx.view.today, dates }))],
          ...none,
          ...plain(labelOf("baselineSaved", name)),
        };
      }
      const b = plan.baselines.get(intent.id);
      if (b === undefined) throw new Error(`Baseline ${intent.id} is not in this plan`);
      if (intent.op === "remove") return { own: [own(key.b(b.id), codec.baseline.enc(null))], ...none, ...plain(labelOf("baselineRemoved", b.name)) };
      const name = normalizeName(intent.name);
      return {
        own: [own(key.b(b.id), codec.baseline.enc({ name, at: b.at, dates: b.dates }))],
        ...none,
        ...plain(labelOf("baselineRenamed", b.name, name)),
      };
    }
  }
};

const newHolidayYears = (ctx: Ctx, ownWrites: readonly Write[], after: PlanState, next: Derived): Write[] => {
  const region = after.calendar.region;
  if (region === null) return [];
  const calendarWrites = ownWrites.filter(isCalendarWrite);
  const beforeYears =
    calendarWrites.length === 0 ? ctx.view.derived.missingYears : derive(applyWrites(ctx.view.plan, calendarWrites), ctx.view.held, ctx.view.today).missingYears;
  const before = new Set(beforeYears);
  return next.missingYears
    .filter((y) => !before.has(y) && !ownWrites.some((x) => x.u === key.ch(y)))
    .flatMap((y) => {
      const cached = ctx.cachedHolidays(regionKey(region), y);
      return cached === null ? [] : [own(key.ch(y), codec.holidayYear.enc(cached))];
    });
};

const mergedDerived = (ws: readonly Write[]): Map<UnitKey, Write> =>
  ws.reduce((m, x) => {
    const earlier = m.get(x.u);
    return m.set(x.u, earlier === undefined ? x : planRules.mergeDerived(x.u, earlier, x));
  }, new Map<UnitKey, Write>());

const lockedBefore = (ctx: Ctx, view: SchedView, held: ReadonlySet<ItemId>): SchedView => ({
  ...view,
  items: new Map(
    [...view.items].map(([id, s]): [ItemId, Sched] => [id, s.lock !== null ? s : { ...s, lock: lockOf(ctx.view.derived.status.get(id), held.has(id)) }]),
  ),
});

const startsOnly = (plan: PlanState, ownWrites: readonly Write[]): ReadonlyMap<ItemId, Schedule> | null => {
  const moved = new Map<ItemId, Schedule>();
  const ok = ownWrites.every((x) => {
    const k = codec.parseKey(x.u);
    if (k.kind !== "s" || moved.has(k.arg)) return false;
    const it = plan.items.get(k.arg);
    if (it === undefined || it.schedule === null || it.schedule.start === null) return false;
    validateWrite(x);
    const next = codec.decodeAs("sched", x.u, x.v);
    if (next.start === null || next.status !== it.schedule.status || (it.kind === "task" && next.dur < 1)) return false;
    moved.set(it.id, next);
    return true;
  });
  return ok ? moved : null;
};

const movedView = (plan: PlanState, held: ReadonlySet<ItemId>, moved: ReadonlyMap<ItemId, Schedule>): SchedView => {
  const base = schedView(plan, held);
  return {
    ...base,
    items: new Map(
      [...base.items].map(([id, s]): [ItemId, Sched] => {
        const next = moved.get(id);
        if (next === undefined) return [id, s];
        if (next.start === null) throw new Error(`Moved item ${id} has no start`);
        return [id, { ...s, start: toDay(next.start), dur: s.kind === "milestone" ? 0 : next.dur }];
      }),
    ),
  };
};

export function planAfter(plan: PlanState, writes: readonly Write[]): PlanState {
  return startsOnly(plan, writes) === null ? applyWrites(plan, writes) : applySchedules(plan, writes);
}

export function withDerived(ctx: Ctx, ownWrites: readonly Write[], roots: readonly ItemId[], held: ReadonlySet<ItemId>): Derivation {
  const plan = ctx.view.plan;
  const moved = startsOnly(plan, ownWrites);
  const applied: { moved: ReadonlyMap<ItemId, Schedule> } | { after: PlanState } = moved === null ? { after: applyWrites(plan, ownWrites) } : { moved };
  const ownUnits = new Map(ownWrites.map((x): [UnitKey, Write] => [x.u, x]));
  const recal = "after" in applied && ownWrites.some(isCalendarWrite) ? recalendar(schedView(plan, held), workCalendar(applied.after.calendar)) : null;
  const pushView = (): SchedView => ("after" in applied ? schedView(applied.after, held) : movedView(plan, held, applied.moved));
  const pushResult = roots.length > 0 ? push(lockedBefore(ctx, pushView(), held), roots) : null;
  const scheduleAfter = (id: ItemId): Schedule =>
    "after" in applied ? scheduleOf(itemOf(applied.after, id)) : (applied.moved.get(id) ?? scheduleOf(itemOf(plan, id)));
  const derivedWrite = (id: ItemId, start: Day | undefined, dur: number | undefined, c: Write["c"]): Write => {
    const u = key.s(id);
    const sc = scheduleAfter(id);
    if (sc.start === null) {
      throw new Error(ownUnits.has(u) ? `Derived write to ${u}, which this action unschedules` : `Derived write to unscheduled ${id}`);
    }
    if (start !== undefined && start > toDay(LAST_PLAN_DATE)) throw new Refused(refusal.movedPast(nameOf(ctx, id)));
    if (start !== undefined && start < toDay(FIRST_PLAN_DATE)) throw new Error(`Derived write moves ${id} before ${FIRST_PLAN_DATE}`);
    if (dur !== undefined && dur > MAX_TASK_DUR) throw new Refused(refusal.stretched(nameOf(ctx, id)));
    return { u, v: codec.sched.enc(bounded({ ...sc, start: start === undefined ? sc.start : toIso(start), dur: dur ?? sc.dur })), c };
  };
  const recalWrites: Write[] =
    recal === null
      ? []
      : [
          ...[...recal.starts].map(([id, start]) => derivedWrite(id, start, recal.durs.get(id), "recalendar")),
          ...[...recal.durs].filter(([id]) => !recal.starts.has(id)).map(([id, dur]) => derivedWrite(id, undefined, dur, "recalendar")),
          ...[...recal.pushed.moves].map(([id, start]) => derivedWrite(id, start, recal.durs.get(id), "push")),
        ];
  const pushWrites = pushResult === null ? [] : [...pushResult.moves].map(([id, start]) => derivedWrite(id, start, undefined, "push"));
  const pushedOwn = new Map(pushWrites.filter((x) => ownUnits.has(x.u)).map((x): [UnitKey, Write] => [x.u, x]));
  const merged = ownWrites.map((o) => {
    const p = pushedOwn.get(o.u);
    return p === undefined ? o : { u: o.u, v: p.v, c: o.c };
  });
  const derived = mergedDerived([...recalWrites, ...pushWrites].filter((x) => !ownUnits.has(x.u)));
  return { writes: [...merged, ...derived.values()], push: pushResult, recal };
}

const sameStop = (a: Stop, b: Stop): boolean => a.id === b.id && a.reason === b.reason;

const recalStopsCaused = (ctx: Ctx, recal: RecalResult): Stop[] => {
  const unchanged = recalendar(schedView(ctx.view.plan, ctx.view.held), workCalendar(ctx.view.plan.calendar)).pushed.stopped;
  return recal.pushed.stopped.filter((s) => !unchanged.some((u) => sameStop(s, u)));
};

const itemState = (plan: PlanState, dv: Derived, id: ItemId): string => {
  const it = plan.items.get(id);
  if (it === undefined) return "absent";
  return JSON.stringify([!it.trashed, dv.start.get(id) ?? null, dv.end.get(id) ?? null, dv.status.get(id) ?? null, it.name, it.place.parent, it.place.order]);
};

export function previewOf(
  ctx: Ctx,
  after: PlanState,
  d: { push: PushResult | null; recal: RecalResult | null },
  kept: readonly string[],
  next: Derived = derive(after, ctx.view.held, ctx.view.today),
): Preview {
  const beforePlan = ctx.view.plan;
  const before = ctx.view.derived;
  const ids = unique([...beforePlan.items.values(), ...after.items.values()].filter((i) => i.kind !== "group").map((i) => i.id));
  return {
    itemsChanged: ids.filter((id) => itemState(beforePlan, before, id) !== itemState(after, next, id)).length,
    endsChanged: ids.filter((id) => before.end.get(id) !== next.end.get(id)).length,
    movedLater: (d.push?.moves.size ?? 0) + (d.recal?.movedLater ?? 0),
    stopped: [...(d.push?.stopped ?? []), ...(d.recal === null ? [] : recalStopsCaused(ctx, d.recal))],
    conflictsAfter: next.conflicts.length,
    kept,
  };
}

export function buildAction(ctx: Ctx, intent: Intent): Built {
  const plan = ctx.view.plan;
  const draft = draftOf(ctx, intent);
  if (draft.own.every((x) => sameAsCurrent(ctx, x))) throw nothingToChange();
  const first = withDerived(ctx, draft.own, draft.roots, ctx.view.held);
  const firstAfter = planAfter(plan, first.writes);
  const firstNext = derive(firstAfter, ctx.view.held, ctx.view.today);
  const years = newHolidayYears(ctx, draft.own, firstAfter, firstNext);
  const calendarWrites = [...draft.own.filter(isCalendarWrite), ...years];
  const cal = workCalendar(calendarWrites.length === 0 ? plan.calendar : applyWrites(plan, calendarWrites).calendar);
  const starts = new Set(draft.ownStarts ?? []);
  const snapped = draft.own.map((x) => (starts.has(x.u) ? resnapped(x, cal) : x));
  const unchanged = years.length === 0 && snapped.every((x, i) => planRules.same(x.u, x.v, draft.own[i].v));
  const d = unchanged ? first : withDerived(ctx, [...snapped, ...years], draft.roots, ctx.view.held);
  const after = unchanged ? firstAfter : applyWrites(plan, d.writes);
  const preview = previewOf(ctx, after, d, [], unchanged ? firstNext : derive(after, ctx.view.held, ctx.view.today));
  const label = draft.label(d, preview);
  const action: Action = { id: newId(), dev: ctx.dev, ses: ctx.ses, at: ctx.now, par: [...ctx.log.heads], lbl: writeLabel(label), w: d.writes };
  const settled = settleText(ctx, d.writes);
  const sentences = settled === null ? draft.sentences : [...draft.sentences, settled];
  return {
    action,
    newNotes: draft.newNotes,
    ...(draft.noteCopies === undefined ? {} : { noteCopies: draft.noteCopies }),
    toast: labelToast(label, sentences),
    sentences,
    preview,
  };
}

export function initialAction(a: { dev: DeviceId; ses: SessionId; now: number; name: string; calendar: Calendar }): Action {
  const name = normalizeName(a.name);
  const cal = checkedCalendar(a.calendar);
  refuseLongClosures(cal, () => true);
  const w = [own(key.pn, codec.name.enc(name)), ...[...calendarUnits(cal)].map(([u, v]) => own(u, v))];
  w.forEach(validateWrite);
  return { id: newId(), dev: a.dev, ses: a.ses, at: a.now, par: [], lbl: logLabel.created(name), w };
}

import { generateNKeysBetween } from "fractional-indexing";
import { refusal } from "../actions/copy";
import { Refused } from "../actions/intents";
import { normalizeName } from "../actions/names";
import { workCalendar, type Calendar } from "../domain/calendar";
import { inPlanWindow, LAST_PLAN_DATE, toDay, toIso, yearOf, type Day, type IsoDate } from "../domain/dates";
import { goneSet, schedView } from "../domain/derive";
import {
  EMPTY_PEOPLE,
  linkKey,
  type DefaultsValue,
  type Item,
  type ItemId,
  type Link,
  type LinkKey,
  type People,
  type PersonId,
  type PersonValue,
  type PlanState,
  type Schedule,
  type StepId,
  type Workflow,
} from "../domain/model";
import { need } from "../domain/need";
import { endOf, startOf } from "../domain/schedule";
import { stepModeOf, stepsOf, storedStepOf } from "../domain/steps";
import { newId } from "../log/ids";
import type { Action, DeviceId, SessionId } from "../log/types";
import { childrenOf } from "../plan/project";
import { stateWrites } from "../plan/units";
import type { PlanView } from "./doc";
import { remap, type ImportResult } from "./file";
import { newPlanId } from "./plan-id";

export interface CopySource {
  plan: PlanState;
  notes: ReadonlyMap<ItemId, string>;
}

export interface CopyOptions {
  name: string;
  start: IsoDate | null;
  people: boolean;
  notes: boolean;
  progress: boolean;
}

export interface CopySpan {
  range: { from: IsoDate; to: IsoDate } | null;
  missing: readonly number[];
}

export interface CopyStamp {
  dev: DeviceId;
  ses: SessionId;
  now: number;
  lbl: string;
}

interface Dates {
  start: Day;
  end: Day;
}

const NONE_HELD: ReadonlySet<ItemId> = new Set();

export function liveItems(plan: PlanState): readonly ItemId[] {
  const gone = goneSet(plan);
  return [...plan.items.keys()].filter((id) => !gone.has(id));
}

export function hasDates(plan: PlanState): boolean {
  return schedView(plan, NONE_HELD).items.size > 0;
}

function movedDates(plan: PlanState, start: IsoDate | null, target: Calendar): ReadonlyMap<ItemId, Dates> {
  const source = schedView(plan, NONE_HELD);
  const scheds = [...source.items.values()];
  if (scheds.length === 0) return new Map();
  if (start === null) throw new Error("A copy of a plan with dates needs a start");
  const wanted = toDay(start);
  if (!inPlanWindow(start)) throw new Refused(refusal.dateRange);
  const cal = workCalendar(target);
  const days = [...new Set(scheds.map((s) => startOf(s, source.cal)))].sort((a, b) => a - b);
  const steps = days.slice(1).map((day, n) => source.cal.workBetween(days[n], day) - 1);
  const starts = steps.reduce<Day[]>((made, step) => [...made, cal.addWork(made[made.length - 1], step)], [cal.snapF(wanted)]);
  const moved = new Map(days.map((day, n): [Day, Day] => [day, starts[n]]));
  const dates = scheds.map((s): [ItemId, Dates] => {
    const to = moved.get(startOf(s, source.cal));
    if (to === undefined) throw new Error(`Item ${s.id} has no moved start`);
    return [s.id, { start: to, end: endOf({ ...s, start: to }, cal) }];
  });
  const past = dates.find(([, d]) => d.end > toDay(LAST_PLAN_DATE));
  if (past !== undefined) throw new Refused(refusal.movedPast(need(plan.items, past[0], "plan entry").name));
  return new Map(dates);
}

function ordersOf(plan: PlanState, live: ReadonlyMap<ItemId, Item>): ReadonlyMap<ItemId, string> {
  const groups = [...live.values()].filter((i) => i.kind === "group").map((i) => i.id);
  return new Map(
    [null, ...groups].flatMap((parent): [ItemId, string][] => {
      const siblings = childrenOf(plan, parent).filter((i) => live.has(i.id));
      const orders = siblings.map((i) => i.place.order);
      const keys = new Set(orders).size === orders.length ? orders : generateNKeysBetween(null, null, orders.length);
      return siblings.map((i, n) => [i.id, keys[n]]);
    }),
  );
}

function peopleOfCopy(plan: PlanState, live: ReadonlyMap<ItemId, Item>): People {
  const persons = new Map([...plan.people.persons].filter((p): p is [PersonId, PersonValue] => p[1] !== null));
  return {
    persons,
    assignees: new Map(
      [...plan.people.assignees]
        .map(([item, ids]): [ItemId, readonly PersonId[]] => [item, (ids ?? []).filter((id) => persons.has(id))])
        .filter(([item, ids]) => live.has(item) && ids.length > 0),
    ),
  };
}

function firstOpenStep(plan: PlanState): StepId {
  const first = stepsOf(plan).find((s) => !s.completes);
  if (first === undefined) throw new Refused(refusal.noOpenStep);
  return first.id;
}

function workflowOfCopy(plan: PlanState, live: ReadonlyMap<ItemId, Item>, progress: boolean): Workflow {
  const cards = stepModeOf(plan) === "steps" ? [...live.values()].filter((i) => i.schedule !== null) : [];
  const first = progress || cards.length === 0 ? null : firstOpenStep(plan);
  return {
    steps: plan.workflow.steps,
    items: new Map(cards.map((i): [ItemId, StepId] => [i.id, first ?? storedStepOf(plan, i)])),
    ranks: progress ? new Map([...plan.workflow.ranks].filter(([item]) => live.has(item))) : new Map(),
  };
}

function defaultsOfCopy(defaults: DefaultsValue | null, live: ReadonlyMap<ItemId, Item>, people: People): DefaultsValue | null {
  if (defaults === null) return null;
  const { who, group } = defaults;
  return {
    ...defaults,
    who: who !== null && people.persons.has(who) ? who : null,
    group: group !== null && live.has(group) ? group : null,
  };
}

export function copyState(plan: PlanState, o: CopyOptions, target: Calendar): PlanState {
  const name = normalizeName(o.name);
  const gone = goneSet(plan);
  const live = new Map([...plan.items].filter(([id]) => !gone.has(id)));
  const dates = movedDates(plan, o.start, target);
  const orders = ordersOf(plan, live);
  const people = o.people ? peopleOfCopy(plan, live) : EMPTY_PEOPLE;
  const scheduleOfCopy = (id: ItemId, s: Schedule): Schedule => {
    const moved = dates.get(id);
    return {
      ...s,
      start: moved === undefined ? null : toIso(moved.start),
      ...(o.progress ? {} : { status: "todo", progress: 0 }),
    };
  };
  return {
    id: plan.id,
    name,
    items: new Map(
      [...live].map(([id, i]): [ItemId, Item] => [
        id,
        { ...i, schedule: i.schedule === null ? null : scheduleOfCopy(id, i.schedule), place: { parent: i.place.parent, order: need(orders, id, "order") } },
      ]),
    ),
    links: new Map([...plan.links.values()].filter((l) => live.has(l.from) && live.has(l.to)).map((l): [LinkKey, Link] => [linkKey(l.from, l.to), l])),
    calendar: target,
    baselines: new Map(),
    workflow: workflowOfCopy(plan, live, o.progress),
    people,
    defaults: defaultsOfCopy(plan.defaults, live, people),
  };
}

export function copySpan(plan: PlanState, start: IsoDate | null, today: IsoDate, target: Calendar): CopySpan {
  const dates = [...movedDates(plan, start, target).values()];
  const now = toDay(today);
  const from = dates.reduce((first, d) => Math.min(first, d.start), Infinity);
  const to = dates.reduce((last, d) => Math.max(last, d.end), -Infinity);
  const nextYear = toDay(`${yearOf(now) + 1}-01-01`);
  return {
    range: dates.length === 0 ? null : { from: toIso(from), to: toIso(to) },
    missing: workCalendar(target).missingYears(Math.min(now, from), Math.max(nextYear, to)),
  };
}

export function buildPlanCopy(source: CopySource, o: CopyOptions, target: Calendar, stamp: CopyStamp): ImportResult {
  const planId = newPlanId();
  const state = copyState(source.plan, o, target);
  const { plan, idMap } = remap(state, planId);
  const notes = new Map(
    [...state.items.keys()].map((old): [ItemId, string] => {
      const id = idMap.get(old);
      if (id === undefined) throw new Error(`Item ${old} has no new id`);
      return [id, o.notes ? need(source.notes, old, "note") : ""];
    }),
  );
  const action: Action = {
    id: newId(),
    dev: stamp.dev,
    ses: stamp.ses,
    at: stamp.now,
    par: [],
    lbl: stamp.lbl,
    w: stateWrites(plan, "own", () => false),
  };
  return { planId, action, newNotes: [...notes.keys()], notes, idMap };
}

export function copyRefusal(view: Pick<PlanView, "unreadable" | "newer" | "pending">): string | null {
  if (view.unreadable.length > 0 || view.newer) return refusal.copyUnreadable;
  return view.pending > 0 ? refusal.copyPending : null;
}

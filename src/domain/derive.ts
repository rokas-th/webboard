import { workCalendar } from "./calendar";
import { toDay, type Day, type IsoDate } from "./dates";
import { linkKey, scheduleOf, type BaselineId, type Horizon, type Item, type ItemId, type Link, type PlanState, type Status } from "./model";
import { need } from "./need";
import { conflicts, endOf, loopLinks, startOf, type Conflict, type Lock, type Sched, type SchedView } from "./schedule";

export interface Derived {
  start: ReadonlyMap<ItemId, Day>;
  end: ReadonlyMap<ItemId, Day>;
  status: ReadonlyMap<ItemId, Status>;
  horizon: ReadonlyMap<ItemId, Horizon>;
  late: ReadonlySet<ItemId>;
  conflicts: readonly Conflict[];
  missingYears: readonly number[];
  progress: ReadonlyMap<ItemId, number>;
  planProgress: number | null;
  slip(baseline: BaselineId): ReadonlyMap<ItemId, number>;
}

interface Basis {
  gone: ReadonlySet<ItemId>;
  live: ReadonlyMap<ItemId, Item>;
  status: ReadonlyMap<ItemId, Status>;
  view: SchedView;
}

const goneOf = new WeakMap<PlanState["items"], ReadonlySet<ItemId>>();

export const goneSet = (plan: PlanState): ReadonlySet<ItemId> => {
  const known = goneOf.get(plan.items);
  if (known !== undefined) return known;
  const found = findGone(plan);
  goneOf.set(plan.items, found);
  return found;
};

const findGone = (plan: PlanState): ReadonlySet<ItemId> => {
  const gone = new Map<ItemId, boolean>();
  plan.items.forEach((_, id) => {
    const path: ItemId[] = [];
    let at: ItemId | null = id;
    while (at !== null && !gone.has(at)) {
      const seen = path.indexOf(at);
      if (seen >= 0) throw new Error(`parent cycle: ${path.slice(seen).sort().join(", ")}`);
      path.push(at);
      const child: ItemId = at;
      at = need(plan.items, child, "plan entry").place.parent;
      if (at === null) break;
      const parent = plan.items.get(at);
      if (parent === undefined) throw new Error(`unknown parent ${at} of ${child}`);
      if (parent.kind !== "group") throw new Error(`parent ${at} of ${child} is not a group`);
    }
    const above = at !== null && gone.get(at) === true;
    path.reduceRight((acc, p) => {
      const g = acc || need(plan.items, p, "plan entry").trashed;
      gone.set(p, g);
      return g;
    }, above);
  });
  return new Set([...gone].filter(([, g]) => g).map(([id]) => id));
};

export const lockOf = (status: Status | undefined, held: boolean): Lock | null =>
  status === "done" ? "done" : status === "doing" ? "doing" : held ? "held" : null;

interface Graph {
  gone: ReadonlySet<ItemId>;
  live: ReadonlyMap<ItemId, Item>;
  links: Link[];
  preds: ReadonlyMap<ItemId, readonly ItemId[]>;
}

const graphOf = (plan: PlanState): Graph => {
  const gone = goneSet(plan);
  const live = new Map([...plan.items].filter(([id, i]) => !gone.has(id) && i.kind !== "group"));
  const links = [...plan.links.values()].filter((l) => live.has(l.from) && live.has(l.to));
  const loops = loopLinks(links);
  const preds = new Map<ItemId, ItemId[]>();
  links
    .filter((l) => !loops.has(linkKey(l.from, l.to)))
    .forEach((l) => preds.set(l.to, [...(preds.get(l.to) ?? []), l.from]));
  return { gone, live, links, preds };
};

export const statusPreds = (plan: PlanState, id: ItemId): readonly ItemId[] => graphOf(plan).preds.get(id) ?? [];

const basis = (plan: PlanState, held: ReadonlySet<ItemId>): Basis => {
  const { gone, live, links, preds } = graphOf(plan);
  const status = new Map<ItemId, Status>();
  const statusOf = (id: ItemId): Status => {
    const known = status.get(id);
    if (known !== undefined) return known;
    const i = need(live, id, "plan entry");
    const from = preds.get(id) ?? [];
    const s: Status =
      i.kind === "milestone" && from.length > 0
        ? from.every((p) => statusOf(p) === "done")
          ? "done"
          : "todo"
        : scheduleOf(i).status;
    status.set(id, s);
    return s;
  };
  live.forEach((_, id) => statusOf(id));
  const items = new Map(
    [...live.values()].flatMap((i) => {
      if (i.kind === "group") throw new Error(`group ${i.id} in the schedule view`);
      const sc = scheduleOf(i);
      if (sc.start === null) return [];
      const s: Sched = {
        id: i.id,
        kind: i.kind,
        start: toDay(sc.start),
        dur: i.kind === "milestone" ? 0 : sc.dur,
        lock: lockOf(need(status, i.id, "status"), held.has(i.id)),
      };
      return [[i.id, s] as const];
    }),
  );
  return { gone, live, status, view: { items, links, cal: workCalendar(plan.calendar) } };
};

export function schedView(plan: PlanState, held: ReadonlySet<ItemId>): SchedView {
  return basis(plan, held).view;
}

const horizonOf = (days: number): Horizon => (days <= 14 ? "now" : days <= 56 ? "next" : "later");

export function derive(plan: PlanState, held: ReadonlySet<ItemId>, today: IsoDate): Derived {
  const { gone, live, status, view } = basis(plan, held);
  const { cal } = view;
  const now = toDay(today);
  const scheds = [...view.items.values()];
  const start = new Map(scheds.map((s) => [s.id, startOf(s, cal)] as const));
  const end = new Map(scheds.map((s) => [s.id, endOf(s, cal)] as const));

  const children = new Map<ItemId, Item[]>();
  [...plan.items.values()].forEach((i) => {
    const parent = i.place.parent;
    if (gone.has(i.id) || parent === null) return;
    children.set(parent, [...(children.get(parent) ?? []), i]);
  });
  const groups = [...plan.items.values()].filter((i) => i.kind === "group" && !gone.has(i.id));

  const spans = new Map<ItemId, readonly [Day, Day] | null>();
  const spanOf = (g: ItemId): readonly [Day, Day] | null => {
    const known = spans.get(g);
    if (known !== undefined) return known;
    const parts = (children.get(g) ?? []).flatMap((c): (readonly [Day, Day])[] => {
      if (c.kind === "group") {
        const s = spanOf(c.id);
        return s === null ? [] : [s];
      }
      return start.has(c.id) ? [[need(start, c.id, "start"), need(end, c.id, "end")]] : [];
    });
    const span = parts.length === 0 ? null : ([Math.min(...parts.map((p) => p[0])), Math.max(...parts.map((p) => p[1]))] as const);
    spans.set(g, span);
    return span;
  };
  groups.forEach((g) => {
    const s = spanOf(g.id);
    if (s === null) return;
    start.set(g.id, s[0]);
    end.set(g.id, s[1]);
  });

  const weights = new Map<ItemId, readonly [number, number]>();
  const weightIn = (parts: readonly Item[]): readonly [number, number] =>
    parts.reduce<readonly [number, number]>((acc, c) => {
      if (c.kind === "group") {
        const [sum, dur] = weightOf(c.id);
        return [acc[0] + sum, acc[1] + dur];
      }
      if (c.kind !== "task") return acc;
      const sc = scheduleOf(c);
      const p = need(status, c.id, "status") === "done" ? 100 : sc.progress;
      return [acc[0] + sc.dur * p, acc[1] + sc.dur];
    }, [0, 0]);
  const weightOf = (g: ItemId): readonly [number, number] => {
    const known = weights.get(g);
    if (known !== undefined) return known;
    const w = weightIn(children.get(g) ?? []);
    weights.set(g, w);
    return w;
  };
  const holdsTask = (parts: readonly Item[]): boolean => parts.some((c) => c.kind === "task" || (c.kind === "group" && holdsTask(children.get(c.id) ?? [])));
  const progressIn = (what: string, parts: readonly Item[]): number | null => {
    if (!holdsTask(parts)) return null;
    const [sum, dur] = weightIn(parts);
    if (dur === 0) throw new Error(`${what} has tasks but no duration`);
    return Math.round(sum / dur);
  };
  const progress = new Map(
    groups.flatMap((g) => {
      const p = progressIn(`group ${g.id}`, children.get(g.id) ?? []);
      return p === null ? [] : [[g.id, p] as const];
    }),
  );
  const planProgress = progressIn(
    "the plan",
    [...plan.items.values()].filter((i) => i.place.parent === null && !gone.has(i.id)),
  );

  const horizon = new Map(
    [...live.values()]
      .filter((i) => need(status, i.id, "status") !== "done")
      .map((i) => {
        const s = view.items.get(i.id);
        if (s === undefined) return [i.id, scheduleOf(i).horizon] as const;
        return [i.id, need(status, i.id, "status") === "doing" ? "now" : horizonOf(need(start, i.id, "start") - now)] as const;
      }),
  );

  const late = new Set(scheds.filter((s) => need(status, s.id, "status") !== "done" && need(end, s.id, "end") < now).map((s) => s.id));

  const stored = new Map(scheds.map((s) => [s.id, s.start] as const));
  const lo = Math.min(now, ...scheds.map((s) => need(start, s.id, "start")));
  const hi = Math.max(now, ...scheds.map((s) => need(end, s.id, "end")));

  const signedWork = (a: Day, b: Day): number =>
    a === b ? 0 : a < b ? cal.workBetween(cal.after(a), b) : -cal.workBetween(cal.after(b), a);

  const slip = (id: BaselineId): ReadonlyMap<ItemId, number> => {
    const b = plan.baselines.get(id);
    if (b === undefined) throw new Error(`no baseline ${id}`);
    return new Map(
      Object.entries(b.dates).flatMap(([item, d]) => {
        const current = view.items.get(item);
        if (current === undefined) return [];
        return [[item, signedWork(endOf({ ...current, start: toDay(d.start), dur: d.dur }, cal), need(end, item, "end"))] as const];
      }),
    );
  };

  return {
    start,
    end,
    status,
    horizon,
    late,
    conflicts: conflicts(view, stored),
    missingYears: cal.missingYears(lo, hi),
    progress,
    planProgress,
    slip,
  };
}

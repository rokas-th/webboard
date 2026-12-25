import type { ItemId, PlanState } from "../domain/model";
import { newId } from "../log/ids";
import type { LogState } from "../log/state";
import { OWNER_CAUSES, type Action, type UnitKey, type Write } from "../log/types";
import { choices, type Choice } from "../plan/choices";
import { applyWrites, projectPlan } from "../plan/project";
import { parseKey, type UnitKind } from "../plan/units";
import { sentence } from "./copy";
import type { Ctx } from "./intents";
import { subjectText, type Subject } from "./logLabel";
import { baselineName, personNameIn, shownStepNameIn, stepNameIn } from "./names";

export const CALENDAR_UNITS: ReadonlySet<UnitKind> = new Set<UnitKind>(["cr", "cw", "cc", "ct", "ch"]);

export const isCalendarWrite = (x: Write): boolean => CALENDAR_UNITS.has(parseKey(x.u).kind);

export const unique = <T>(xs: readonly T[]): T[] => [...new Set(xs)];

const ITEM_KINDS: ReadonlySet<UnitKind> = new Set<UnitKind>(["e", "n", "s", "p", "r", "wi", "wr", "pa"]);

export const itemOfUnit = (u: UnitKey): ItemId | null => {
  const k = parseKey(u);
  if (ITEM_KINDS.has(k.kind)) return k.arg;
  if (k.kind === "l") {
    if (k.to === undefined) throw new Error(`Link ${u} has no successor`);
    return k.to;
  }
  return null;
};

export const forkWith = (log: LogState, a: Action): LogState => {
  const fork = log.fork();
  const delta = fork.add([a]);
  if (delta.refused.length > 0) throw new Error(delta.refused.map((r) => r.message).join("; "));
  if (!delta.added.includes(a.id)) throw new Error(`Action ${a.id} was not applied (pending)`);
  return fork;
};

const nameIn = (plans: readonly PlanState[], id: ItemId): string => {
  const it = plans.map((p) => p.items.get(id)).find((x) => x !== undefined);
  if (it === undefined) throw new Error(`No item ${id}`);
  return it.name;
};

const GONE = { name: null, removed: true } as const;

const unitSubject = (log: LogState, plans: readonly PlanState[], u: UnitKey, stepName: typeof stepNameIn): Subject => {
  const k = parseKey(u);
  if (CALENDAR_UNITS.has(k.kind)) return { k: "calendar" };
  if (k.kind === "pn") return { k: "planName" };
  if (k.kind === "pd") return { k: "defaults" };
  if (k.kind === "a") return { k: "change" };
  if (k.kind === "b") return { k: "baseline", name: baselineName(log, plans, u, k.arg) };
  if (k.kind === "ws") return { k: "step", ...(stepName(log, plans, u, k.arg) ?? GONE) };
  if (k.kind === "pp") return { k: "person", ...(personNameIn(log, plans, k.arg) ?? GONE) };
  throw new Error(`No subject for ${u}`);
};

export const subjectOf = (log: LogState, plans: readonly PlanState[], ids: readonly ItemId[], units: readonly UnitKey[], stepName: typeof stepNameIn = stepNameIn): Subject => {
  if (ids.length === 1) return { k: "item", name: nameIn(plans, ids[0]) };
  if (ids.length > 1) return { k: "items", n: ids.length };
  const parts = [...new Map(units.map((u) => unitSubject(log, plans, u, stepName)).map((s): [string, Subject] => [subjectText(s), s])).values()];
  return parts.length === 1 ? parts[0] : { k: "several", of: parts };
};

const itemLess = (c: Choice): boolean => c.kind === "activity" || c.items.length === 0;

export function settleText(ctx: Ctx, w: readonly Write[]): string | null {
  const touched = new Set(w.filter((x) => OWNER_CAUSES.has(x.c)).map((x) => x.u));
  const hit = ctx.view.choices.filter((c) => c.units.some((u) => touched.has(u)));
  if (hit.length === 0) return null;
  const probe: Action = { id: newId(), dev: ctx.dev, ses: ctx.ses, at: ctx.now, par: [...ctx.log.heads], lbl: "", w };
  const fork = forkWith(ctx.log, probe);
  const open = choices(fork, projectPlan(ctx.view.plan.id, fork), ctx.devices);
  const openUnits = new Set(open.flatMap((o) => o.units));
  const stillOpen = new Set(open.flatMap((o) => o.units.flatMap((u) => {
    const id = itemOfUnit(u);
    return id === null ? [] : [id];
  })));
  const named = [applyWrites(ctx.view.plan, w.filter((x) => parseKey(x.u).kind !== "a")), ctx.view.plan];
  const sentences = hit.flatMap((c): string[] => {
    if (itemLess(c)) {
      return c.units.some((u) => openUnits.has(u)) ? [] : [sentence.settled(subjectOf(fork, named, [], c.units, shownStepNameIn))];
    }
    const settled = unique(
      c.units
        .filter((u) => touched.has(u))
        .flatMap((u) => {
          const id = itemOfUnit(u);
          return id === null ? [] : [id];
        }),
    ).filter((id) => !stillOpen.has(id));
    if (settled.length === 0) return [];
    const parts = new Set(c.sides.flatMap((s) => s.actions));
    const remain = c.items.filter((id) => open.some((o) => o.items.includes(id) && o.sides.some((s) => s.actions.some((a) => parts.has(a)))));
    return [sentence.settledItems(subjectOf(fork, named, settled, []), remain.length)];
  });
  return sentences.length === 0 ? null : sentences.join(" ");
}

import type { Intent } from "../../actions/intents";
import { goneSet } from "../../domain/derive";
import type { Item, ItemId, PersonId, StepId } from "../../domain/model";
import { storedAssigneesOf } from "../../domain/people";
import { childrenOf } from "../../plan/project";
import { landedAt } from "../board/place";
import type { BulkEdit } from "../pick/bulkRun";
import type { RowContext } from "./columns";
import { groupPath } from "./groups";
import type { ListModel, ListSection } from "./model";
import type { ListPrefs } from "./prefs";
import { assignedSay, inGroupSay, inStepSay, movedSay, NOT_IN_A_GROUP, unassignedSay } from "./text";
import { stepLabel } from "../../text/step";

export type RowSpot = { k: "head"; section: string } | { k: "row"; item: ItemId; after: boolean };

export interface RowLine {
  row: ItemId;
  side: "before" | "after";
}

export interface RowMove {
  k: "move";
  intent: Intent;
  line: RowLine | null;
  lit: string | null;
  into: string | null;
  say: string;
}

export type RowAim = { k: "none" } | { k: "sorted" } | RowMove;

export type RowsAim = { k: "none" } | { k: "set"; edit: BulkEdit; lit: string };

const NONE: RowAim = { k: "none" };

const SORTED: RowAim = { k: "sorted" };

interface Aiming {
  ctx: RowContext;
  item: Item;
  own: ListSection;
  to: ListSection;
  spot: RowSpot;
}

interface Landing {
  parent: ItemId | null;
  after: ItemId | null;
  index: number;
}

const lastOf = <T,>(xs: readonly T[]): T | null => (xs.length === 0 ? null : xs[xs.length - 1]);

const itemOf = (ctx: RowContext, id: ItemId): Item => {
  const it = ctx.view.plan.items.get(id);
  if (it === undefined) throw new Error(`List: no item ${id} to move`);
  return it;
};

const outlineAt = (ctx: RowContext, id: ItemId): number => {
  const at = ctx.outline.get(id);
  if (at === undefined) throw new Error(`List: item ${id} is not in the outline`);
  return at;
};

const sectionWith = (model: ListModel, item: ItemId): ListSection | null => model.sections.find((s) => s.rows.includes(item)) ?? null;

const sectionAt = (model: ListModel, spot: RowSpot): ListSection | null => (spot.k === "row" ? sectionWith(model, spot.item) : (model.sections.find((s) => s.key === spot.section) ?? null));

const others = (a: Aiming): readonly ItemId[] => a.to.rows.filter((id) => id !== a.item.id);

const slotOf = (rows: readonly ItemId[], spot: RowSpot): number => {
  if (spot.k === "head") return rows.length;
  const at = rows.indexOf(spot.item);
  if (at < 0) throw new Error(`List: row ${spot.item} is not in the section it was pointed at in`);
  return spot.after ? at + 1 : at;
};

const liveBelow = (ctx: RowContext, rows: readonly ItemId[], slot: number): ItemId | null => rows.slice(slot).find((id) => !ctx.ghosts.has(id)) ?? null;

const liveAbove = (ctx: RowContext, rows: readonly ItemId[], slot: number): ItemId | null => lastOf(rows.slice(0, slot).filter((id) => !ctx.ghosts.has(id)));

const siblings = (ctx: RowContext, parent: ItemId | null, item: ItemId): readonly Item[] => childrenOf(ctx.view.plan, parent).filter((s) => s.id !== item);

const landBefore = (a: Aiming, rows: readonly ItemId[], parent: ItemId | null, child: ItemId): Landing => {
  const sibs = siblings(a.ctx, parent, a.item.id);
  const at = sibs.findIndex((s) => s.id === child);
  if (at < 0) throw new Error(`List: item ${child} is not a child of ${parent ?? "the top level"}`);
  const line = outlineAt(a.ctx, child);
  return { parent, after: at === 0 ? null : sibs[at - 1].id, index: rows.filter((id) => outlineAt(a.ctx, id) < line).length };
};

const landLast = (a: Aiming, rows: readonly ItemId[], parent: ItemId | null): Landing => {
  const sibs = siblings(a.ctx, parent, a.item.id);
  const last = lastOf(sibs.filter((s) => s.kind !== "group" && !s.trashed));
  if (last === null) return { parent, after: lastOf(sibs)?.id ?? null, index: rows.length };
  const line = outlineAt(a.ctx, last.id);
  return { parent, after: last.id, index: rows.filter((id) => outlineAt(a.ctx, id) <= line).length };
};

const childHolding = (ctx: RowContext, parent: ItemId | null, id: ItemId): ItemId | null => {
  const up = itemOf(ctx, id).place.parent;
  if (up === parent) return id;
  return up === null ? null : childHolding(ctx, parent, up);
};

const landBelow = (a: Aiming, rows: readonly ItemId[], parent: ItemId | null, next: ItemId | null): Landing => {
  const child = next === null ? null : childHolding(a.ctx, parent, next);
  return child === null ? landLast(a, rows, parent) : landBefore(a, rows, parent, child);
};

const lineAt = (a: Aiming, rows: readonly ItemId[], index: number): RowLine => {
  const own = a.to.rows.indexOf(a.item.id);
  if (own >= 0 && index === own) return { row: a.item.id, side: a.spot.k === "row" && a.to.rows.indexOf(a.spot.item) > own ? "after" : "before" };
  if (index < rows.length) return { row: rows[index], side: "before" };
  return { row: rows[rows.length - 1], side: "after" };
};

const groupName = (ctx: RowContext, group: ItemId | null): string | null => (group === null ? null : groupPath(ctx.view, group));

const placed = (a: Aiming, rows: readonly ItemId[], land: Landing): RowAim => {
  const { ctx, item } = a;
  const joins = land.parent !== item.place.parent;
  if (!joins && a.to.rows.indexOf(item.id) === land.index) return NONE;
  const group = groupName(ctx, land.parent);
  const head = a.spot.k === "head";
  return {
    k: "move",
    intent: { t: "place", item: item.id, parent: land.parent, after: land.after },
    line: head ? null : lineAt(a, rows, land.index),
    lit: head ? a.to.key : null,
    into: joins ? (group ?? NOT_IN_A_GROUP) : null,
    say: joins ? inGroupSay(item.name, group) : movedSay(item.name),
  };
};

const intoGroup = (a: Aiming, group: ItemId | null, byHand: boolean): RowAim => {
  const { ctx, item } = a;
  if (group !== null && goneSet(ctx.view.plan).has(group)) return NONE;
  const rows = others(a);
  if (!byHand) {
    const land = landLast(a, rows, group);
    return { k: "move", intent: { t: "place", item: item.id, parent: group, after: land.after }, line: null, lit: a.to.key, into: null, say: inGroupSay(item.name, groupName(ctx, group)) };
  }
  const before = liveBelow(ctx, rows, slotOf(rows, a.spot));
  const aim = placed(a, rows, before === null ? landLast(a, rows, group) : landBefore(a, rows, group, before));
  return aim.k === "move" ? { ...aim, into: null } : aim;
};

const intoStep = (a: Aiming, step: StepId | null, byHand: boolean): RowAim => {
  const { ctx, item } = a;
  if (step === null || !ctx.board.columnOf.has(item.id)) return NONE;
  const column = ctx.board.columns.find((c) => c.step !== null && c.step.id === step);
  if (column === undefined || column.step === null) throw new Error(`List: step ${step} has no column on the Board`);
  const stays = ctx.board.columnOf.get(item.id) === step;
  const say = stays ? movedSay(item.name) : inStepSay(item.name, stepLabel(column.step));
  const cards = column.items.map((i) => i.id);
  if (!byHand || cards.every((id) => id === item.id)) {
    return stays ? NONE : { k: "move", intent: { t: "toStep", items: [item.id], step }, line: null, lit: a.to.key, into: null, say };
  }
  const rows = others(a);
  const before = rows.slice(slotOf(rows, a.spot)).find((id) => cards.includes(id)) ?? null;
  const shown = a.to.rows.filter((id) => cards.includes(id));
  const { same, below } = landedAt(ctx.view, ctx.board, cards, shown, item.id, step, before);
  if (same) return NONE;
  const last = lastOf(shown.filter((id) => id !== item.id));
  const head = a.spot.k === "head" || (below === null && last === null);
  const line: RowLine | null = below !== null ? { row: below, side: "before" } : last !== null ? { row: last, side: "after" } : null;
  return { k: "move", intent: { t: "placeCard", item: item.id, step, before }, line: head ? null : line, lit: head ? a.to.key : null, into: null, say };
};

const heldFrom = (own: ListSection): PersonId | null => (own.of.k === "person" || own.of.k === "former" ? own.of.person : null);

const underAnother = (ctx: RowContext, people: readonly PersonId[], person: PersonId): string | null => {
  const first = ctx.view.people.people.find((p) => people.includes(p.id));
  if (first === undefined) throw new Error(`List: nobody of ${people.join(", ")} is in this plan`);
  return first.id === person ? null : first.name;
};

const handedTo = (ctx: RowContext, own: ListSection | null, item: ItemId, person: PersonId): readonly PersonId[] => {
  const from = own === null ? null : heldFrom(own);
  return [...new Set([...storedAssigneesOf(ctx.view.plan, item).filter((id) => id !== from), person])];
};

const intoPerson = (a: Aiming, person: PersonId): RowAim => {
  const { ctx, item } = a;
  const people = handedTo(ctx, a.own, item.id, person);
  return {
    k: "move",
    intent: { t: "assignees", item: item.id, people },
    line: null,
    lit: a.to.key,
    into: null,
    say: assignedSay(item.name, a.to.title, underAnother(ctx, people, person)),
  };
};

const besideOwnGroup = (a: Aiming): RowAim => {
  const { ctx, item } = a;
  const parent = item.place.parent;
  const rows = others(a);
  const slot = slotOf(rows, a.spot);
  const below = liveBelow(ctx, rows, slot);
  const above = liveAbove(ctx, rows, slot);
  if (below !== null && itemOf(ctx, below).place.parent === parent) return placed(a, rows, landBefore(a, rows, parent, below));
  if (above !== null && itemOf(ctx, above).place.parent === parent) return placed(a, rows, landBelow(a, rows, parent, below));
  return NONE;
};

const amongAll = (a: Aiming): RowAim => {
  const { ctx } = a;
  const rows = others(a);
  const slot = slotOf(rows, a.spot);
  const below = liveBelow(ctx, rows, slot);
  const above = liveAbove(ctx, rows, slot);
  const onGhost = a.spot.k === "row" && ctx.ghosts.has(a.spot.item);
  const joinsAbove = above !== null && (below === null || (a.spot.k === "row" && a.spot.after && !onGhost));
  if (joinsAbove) return placed(a, rows, landBelow(a, rows, itemOf(ctx, above).place.parent, below));
  if (below === null) return NONE;
  return placed(a, rows, landBefore(a, rows, itemOf(ctx, below).place.parent, below));
};

const aimed = (a: Aiming, byHand: boolean): RowAim => {
  const { of } = a.to;
  switch (of.k) {
    case "all":
      return amongAll(a);
    case "group":
      return intoGroup(a, of.group, byHand);
    case "step":
      return intoStep(a, of.step, byHand);
    case "person":
      return a.to.key === a.own.key ? besideOwnGroup(a) : intoPerson(a, of.person);
    case "former":
      return a.to.key === a.own.key ? besideOwnGroup(a) : NONE;
    case "unassigned":
      return a.to.key === a.own.key
        ? besideOwnGroup(a)
        : { k: "move", intent: { t: "assignees", item: a.item.id, people: [] }, line: null, lit: a.to.key, into: null, say: unassignedSay(a.item.name) };
  }
};

export function aimRow(ctx: RowContext, prefs: Pick<ListPrefs, "sort">, model: ListModel, item: ItemId, spot: RowSpot): RowAim {
  const own = sectionWith(model, item);
  const to = sectionAt(model, spot);
  if (own === null || to === null || ctx.ghosts.has(item)) return NONE;
  const byHand = prefs.sort.length === 0;
  if (!byHand && to.key === own.key) return SORTED;
  if (spot.k === "row" && spot.item === item) return NONE;
  return aimed({ ctx, item: itemOf(ctx, item), own, to, spot }, byHand);
}

const editInto = (ctx: RowContext, model: ListModel, picks: readonly ItemId[], to: ListSection): BulkEdit | null => {
  const { of } = to;
  switch (of.k) {
    case "all":
    case "former":
      return null;
    case "group":
      return of.group !== null && goneSet(ctx.view.plan).has(of.group) ? null : { t: "group", group: of.group };
    case "step":
      return of.step === null ? null : { t: "step", step: of.step };
    case "person": {
      const { person } = of;
      return { t: "people", person, sets: picks.map((item) => ({ item, people: handedTo(ctx, sectionWith(model, item), item, person) })) };
    }
    case "unassigned":
      return { t: "nobody" };
  }
};

export function aimRows(ctx: RowContext, model: ListModel, picks: readonly ItemId[], item: ItemId, spot: RowSpot): RowsAim {
  const own = sectionWith(model, item);
  const to = sectionAt(model, spot);
  if (own === null || to === null || to.key === own.key || ctx.ghosts.has(item)) return { k: "none" };
  const edit = editInto(ctx, model, picks, to);
  return edit === null ? { k: "none" } : { k: "set", edit, lit: to.key };
}

const firstMove = <T,>(xs: readonly T[], aimAt: (x: T) => RowAim): RowAim => {
  let found: RowAim = NONE;
  xs.some((x) => {
    found = aimAt(x);
    return found.k !== "none";
  });
  return found;
};

export function nudgeRow(ctx: RowContext, prefs: Pick<ListPrefs, "sort">, model: ListModel, item: ItemId, by: 1 | -1): RowAim {
  const at = model.sections.findIndex((s) => s.rows.includes(item));
  if (at < 0 || ctx.ghosts.has(item)) return NONE;
  if (prefs.sort.length > 0) return SORTED;
  const own = model.sections[at];
  const live = (rows: readonly ItemId[]): ItemId[] => rows.filter((id) => !ctx.ghosts.has(id));
  const inOrder = <T,>(xs: readonly T[]): readonly T[] => (by > 0 ? xs : [...xs].reverse());
  const mine = own.rows.indexOf(item);
  const ahead = inOrder(live(by > 0 ? own.rows.slice(mine + 1) : own.rows.slice(0, mine)));
  const within = firstMove(ahead, (id) => aimRow(ctx, prefs, model, item, { k: "row", item: id, after: by > 0 }));
  const people = own.of.k === "person" || own.of.k === "former" || own.of.k === "unassigned";
  if (within.k !== "none" || (people && ahead.length > 0)) return within;
  const next = inOrder(by > 0 ? model.sections.slice(at + 1) : model.sections.slice(0, at));
  return firstMove(next, (s) => {
    const [near] = inOrder(live(s.rows));
    return aimRow(ctx, prefs, model, item, near === undefined ? { k: "head", section: s.key } : { k: "row", item: near, after: by < 0 });
  });
}

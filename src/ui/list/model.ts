import { formerText } from "../../actions/copy";
import type { ItemId, PersonId, StepColour, StepId } from "../../domain/model";
import { fitting, narrowMatcher, type Narrow } from "../filter/filter";
import { heldOf } from "../people/assign";
import { stepOf, columnById, type RowContext, type SortValue } from "./columns";
import { listGroups } from "./groups";
import type { ColumnId, ListPrefs, SortKey } from "./prefs";
import { UNASSIGNED } from "../people/text";
import { NO_STEP } from "./text";
import { stepLabel } from "../../text/step";

export type SectionOf =
  | { k: "all" }
  | { k: "group"; group: ItemId | null }
  | { k: "step"; step: StepId | null }
  | { k: "person"; person: PersonId }
  | { k: "former"; person: PersonId }
  | { k: "unassigned" };

export interface ListSection {
  key: string;
  of: SectionOf;
  title: string;
  swatch: StepColour | null;
  group: ItemId | null;
  rows: readonly ItemId[];
}

export interface ListModel {
  sections: readonly ListSection[];
  order: readonly ItemId[];
  fits: number;
  shown: number;
}

const outlineAt = (ctx: RowContext, id: ItemId): number => {
  const at = ctx.outline.get(id);
  if (at === undefined) throw new Error(`List: item ${id} is not in the outline`);
  return at;
};

const byPlan = (ctx: RowContext) => (a: ItemId, b: ItemId): number => outlineAt(ctx, a) - outlineAt(ctx, b);

export const planOrder = (ctx: RowContext): ItemId[] => listGroups(ctx.view).flatMap((s) => s.items).sort(byPlan(ctx));

const compareValues = (a: SortValue, b: SortValue): number => {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "string" && typeof b === "string") return a.localeCompare(b);
  throw new Error(`List: cannot compare ${JSON.stringify(a)} with ${JSON.stringify(b)}`);
};

export function sortRows(ctx: RowContext, sort: readonly SortKey[], rows: readonly ItemId[]): ItemId[] {
  const plan = byPlan(ctx);
  const keys = sort.map((s) => ({ dir: s.dir, spec: columnById(s.id) }));
  const keyed = rows.map((id) => ({ id, values: keys.map((k) => k.spec.sortKey(ctx, id)) }));
  const compare = (a: (typeof keyed)[number], b: (typeof keyed)[number]): number => {
    const decided = keys
      .map((k, i) => {
        const x = a.values[i];
        const y = b.values[i];
        if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
        const c = compareValues(x, y);
        return k.dir === "asc" ? c : -c;
      })
      .find((c) => c !== 0);
    return decided ?? plan(a.id, b.id);
  };
  return keyed.sort(compare).map((k) => k.id);
}

const boardOrder = (ctx: RowContext, rows: readonly ItemId[]): ItemId[] => {
  const rank = new Map(ctx.board.columns.flatMap((c) => c.items).map((i, n): [ItemId, number] => [i.id, n]));
  const placed = rows.flatMap((id) => {
    const n = rank.get(id);
    return n === undefined ? [] : [{ id, n }];
  });
  const rest = rows.filter((id) => !rank.has(id));
  return [...placed.sort((a, b) => a.n - b.n).map((p) => p.id), ...sortRows(ctx, [], rest)];
};

export function sortClick(prefs: ListPrefs, id: ColumnId, shift: boolean): ListPrefs {
  if (shift) {
    const at = prefs.sort.find((s) => s.id === id);
    if (at === undefined) return { ...prefs, sort: [...prefs.sort, { id, dir: "asc" }] };
    if (at.dir === "asc") return { ...prefs, sort: prefs.sort.map((s) => (s.id === id ? { id, dir: "desc" } : s)) };
    return { ...prefs, sort: prefs.sort.filter((s) => s.id !== id) };
  }
  const primary = prefs.sort[0];
  if (primary === undefined || primary.id !== id) return { ...prefs, sort: [{ id, dir: "asc" }] };
  return { ...prefs, sort: primary.dir === "asc" ? [{ id, dir: "desc" }] : [] };
}

interface Bucket {
  key: string;
  of: SectionOf;
  title: string;
  swatch: StepColour | null;
  group: ItemId | null;
  pick(rows: readonly ItemId[]): ItemId[];
}

const picking = (test: (id: ItemId) => boolean): Bucket["pick"] => (rows) => rows.filter(test);

export const outlineSectionKey = (group: ItemId | null): string => (group === null ? "outline:none" : `outline:${group}`);

export const ALL_KEY = "all";

const outlineBuckets = (ctx: RowContext, rows: readonly ItemId[]): Bucket[] => {
  const rank = new Map(rows.map((id, i): [ItemId, number] => [id, i]));
  return listGroups(ctx.view).map((s) => ({
    key: outlineSectionKey(s.group),
    of: { k: "group", group: s.group },
    title: s.name,
    swatch: null,
    group: s.group,
    pick: () =>
      s.items
        .flatMap((id) => {
          const at = rank.get(id);
          return at === undefined ? [] : [{ id, at }];
        })
        .sort((a, b) => a.at - b.at)
        .map((r) => r.id),
  }));
};

const stepBuckets = (ctx: RowContext): Bucket[] => [
  { key: "step:none", of: { k: "step", step: null }, title: NO_STEP, swatch: null, group: null, pick: picking((id) => stepOf(ctx, id) === null) },
  ...ctx.board.steps.map((s) => ({
    key: `step:${s.id}`,
    of: { k: "step" as const, step: s.id },
    title: stepLabel(s),
    swatch: s.colour,
    group: null,
    pick: picking((id) => stepOf(ctx, id)?.id === s.id),
  })),
];

const personBuckets = (ctx: RowContext, rows: readonly ItemId[]): Bucket[] => {
  const firstLive = (id: ItemId): string | null => heldOf(ctx.view, id)[0] ?? null;
  const formerOf = (id: ItemId) => {
    const list = ctx.view.people.assignees.get(id) ?? [];
    return list.length === 0 || firstLive(id) !== null ? null : list[0];
  };
  const formers = [
    ...new Map(
      rows.flatMap((id): [PersonId, string | null][] => {
        const f = formerOf(id);
        return f === null || f.kind !== "former" ? [] : [[f.id, f.name]];
      }),
    ),
  ];
  return [
    ...ctx.view.people.people.map((p) => ({
      key: `person:${p.id}`,
      of: { k: "person" as const, person: p.id },
      title: p.name,
      swatch: p.colour,
      group: null,
      pick: picking((id) => firstLive(id) === p.id),
    })),
    ...formers.map(([fid, name]) => ({
      key: `former:${fid}`,
      of: { k: "former" as const, person: fid },
      title: formerText(name),
      swatch: null,
      group: null,
      pick: picking((id) => {
        const f = formerOf(id);
        return f !== null && f.kind === "former" && f.id === fid;
      }),
    })),
    { key: "unassigned", of: { k: "unassigned" }, title: UNASSIGNED, swatch: null, group: null, pick: picking((id) => (ctx.view.people.assignees.get(id) ?? []).length === 0) },
  ];
};

const bucketsOf = (ctx: RowContext, prefs: ListPrefs, rows: readonly ItemId[]): Bucket[] => {
  if (prefs.group === "outline") return outlineBuckets(ctx, rows);
  if (prefs.group === "step") return stepBuckets(ctx);
  if (prefs.group === "assignee") return personBuckets(ctx, rows);
  return [{ key: ALL_KEY, of: { k: "all" }, title: "", swatch: null, group: null, pick: (all) => [...all] }];
};

export function listModel(ctx: RowContext, prefs: ListPrefs, narrow: Narrow): ListModel {
  const all = planOrder(ctx);
  const visible = narrowMatcher(narrow);
  const rows = visible === null ? all : all.filter(visible);
  const sorted = prefs.group === "step" && prefs.sort.length === 0 ? boardOrder(ctx, rows) : sortRows(ctx, prefs.sort, rows);
  const sections = bucketsOf(ctx, prefs, sorted)
    .map((b) => ({ key: b.key, of: b.of, title: b.title, swatch: b.swatch, group: b.group, rows: b.pick(sorted) }))
    .filter((s) => s.rows.length > 0);
  const placed = sections.flatMap((s) => s.rows);
  if (placed.length !== sorted.length) throw new Error(`listModel: ${sorted.length} rows but ${placed.length} placed by ${prefs.group}`);
  const live = all.filter((id) => !ctx.ghosts.has(id));
  return {
    sections,
    order: placed,
    fits: live.filter((id) => fitting({ ...narrow, search: null }, id)).length,
    shown: live.filter((id) => fitting(narrow, id)).length,
  };
}

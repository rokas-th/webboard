import { generateKeyBetween, generateNKeysBetween } from "fractional-indexing";
import { derive } from "../domain/derive";
import { linkKey, type Item, type ItemId, type Link, type LinkKey, type PersonId, type PersonValue, type PlanState, type Status } from "../domain/model";
import { personNameKey } from "../domain/people";
import { derivedId } from "../log/derived";
import { newId } from "../log/ids";
import type { Action, Write } from "../log/types";
import { cmp, projectPlan } from "../plan/project";
import { assignees, existence, key, link, linkEnds, name, person, place, refs, sched } from "../plan/units";
import { AppError } from "../services/ipc";
import { previewOf } from "./build";
import { q, toastOf } from "./copy";
import type { Built, Ctx } from "./intents";

export interface UpdateFile {
  fileName: string;
  plan: PlanState;
  notes: ReadonlyMap<ItemId, string>;
}

export interface FieldChange {
  field: string;
  plan: string;
  file: string;
}

export interface UpdateItem {
  id: ItemId;
  name: string;
}

export interface AddedItem extends UpdateItem {
  back: boolean;
  note: FieldChange | null;
}

export interface ChangedItem extends UpdateItem {
  fields: readonly FieldChange[];
}

export interface NoteReplacement {
  item: ItemId;
  plan: string;
  file: string;
}

export interface ChangeSet {
  fileName: string;
  noMatch: boolean;
  added: readonly AddedItem[];
  changed: readonly ChangedItem[];
  notInFile: readonly UpdateItem[];
  people: readonly string[];
  notUpdated: readonly string[];
  writes: readonly Write[];
  notes: readonly (readonly [ItemId, string])[];
  replaced: readonly NoteReplacement[];
}

export const changeCount = (s: ChangeSet): number => s.added.length + s.changed.length + s.people.length;

const STATUS: Readonly<Record<Status, string>> = { todo: "to do", doing: "in progress", done: "done" };

const own = (u: string, v: unknown): Write => ({ u, v, c: "own" });

const byOrder = (a: Item, b: Item): number => cmp(a.place.order, b.place.order) || cmp(a.id, b.id);

const lagText = (l: { type: string; lag: number }): string => `${l.type}${l.lag === 0 ? "" : l.lag > 0 ? `+${l.lag}` : String(l.lag)}`;

const EXCERPT = 60;

const excerpt = (text: string): string => {
  if (text === "") return "empty";
  const chars = [...text.replace(/\r\n|\r|\n/g, " ")];
  return chars.length <= EXCERPT ? chars.join("") : `${chars.slice(0, EXCERPT - 1).join("")}…`;
};

const days = (n: number): string => `${n} ${n === 1 ? "day" : "days"}`;

const canon = (v: unknown): string =>
  JSON.stringify(v, (_, x: unknown) => {
    if (x instanceof Map) return [...x].sort(([a], [b]) => cmp(String(a), String(b)));
    if (typeof x === "object" && x !== null && !Array.isArray(x)) return Object.fromEntries(Object.entries(x).sort(([a], [b]) => cmp(a, b)));
    return x;
  });

const must = <K, V>(m: ReadonlyMap<K, V>, k: K, what: string): V => {
  const v = m.get(k);
  if (v === undefined) throw new Error(`No ${what} for ${String(k)}`);
  return v;
};

const livePeople = (plan: PlanState): [PersonId, PersonValue][] =>
  [...plan.people.persons].flatMap(([id, v]): [PersonId, PersonValue][] => (v === null ? [] : [[id, v]])).sort(([a, x], [b, y]) => cmp(x.o, y.o) || cmp(a, b));

const liveSteps = (plan: PlanState): unknown[] =>
  [...plan.workflow.steps.values()].flatMap((s) => (s === null ? [] : [s])).sort((a, b) => cmp(a.o, b.o)).map((s) => ({ n: s.n, c: s.c, d: s.d ?? false, l: s.l ?? null }));

const calendarOf = (plan: PlanState): unknown => ({
  region: plan.calendar.region,
  workdays: plan.calendar.workdays,
  closures: [...plan.calendar.closures.values()].map((c) => ({ from: c.from, to: c.to, name: c.name })).sort((a, b) => cmp(canon(a), canon(b))),
  tuning: plan.calendar.tuning,
});

const baselinesOf = (plan: PlanState, item: (id: ItemId) => ItemId): unknown =>
  [...plan.baselines.values()]
    .map((b) => ({ name: b.name, at: b.at, dates: Object.fromEntries(Object.entries(b.dates).map(([k, d]) => [item(k), d])) }))
    .sort((a, b) => cmp(canon(a), canon(b)));

export function changeSetOf(plan: PlanState, noteOf: (item: ItemId) => string, file: UpdateFile, makePersonId: () => PersonId = newId): ChangeSet {
  const target = (source: ItemId): ItemId => derivedId(plan.id, source);
  const planLive = (id: ItemId): Item | undefined => {
    const it = plan.items.get(id);
    return it === undefined || it.trashed ? undefined : it;
  };
  const fileItems = [...file.plan.items.values()].filter((i) => !i.trashed);
  const fileOf = new Map(fileItems.map((f): [ItemId, Item] => [target(f.id), f]));
  const targets = new Set(fileOf.keys());
  const planItems = [...plan.items.values()].filter((i) => !i.trashed);
  const notInFile = planItems.filter((i) => !targets.has(i.id)).map((i): UpdateItem => ({ id: i.id, name: i.name }));
  const matched = fileItems.filter((f) => planLive(target(f.id)) !== undefined);
  const nothing = { fileName: file.fileName, added: [], changed: [], notInFile, people: [], notUpdated: [], writes: [], notes: [], replaced: [] };
  if (matched.length === 0 && planItems.length > 0) return { ...nothing, noMatch: true };

  fileItems.forEach((f) => {
    const there = plan.items.get(target(f.id));
    if (there !== undefined && (there.kind === "group") !== (f.kind === "group")) {
      throw new AppError("update.kind", `${q(there.name)} is a ${there.kind} in this plan and a ${f.kind} in ${file.fileName}; WebBoard cannot turn a group into a task or milestone or back.`);
    }
  });

  const planPersons = livePeople(plan);
  const planByKey = new Map(planPersons.map(([id, v]): [string, PersonId] => [personNameKey(v.n), id]));
  const filePersons = livePeople(file.plan);
  const missing = filePersons.filter(([, v]) => !planByKey.has(personNameKey(v.n)));
  const lastOrder = planPersons.reduce<string | null>((m, [, v]) => (m === null || v.o > m ? v.o : m), null);
  const orders = generateNKeysBetween(lastOrder, null, missing.length);
  const added = missing.map(([fileId, v], i): [PersonId, PersonId, PersonValue] => [fileId, makePersonId(), { ...v, o: orders[i] }]);
  const personOf = new Map<PersonId, PersonId>([
    ...filePersons.flatMap(([fileId, v]): [PersonId, PersonId][] => {
      const there = planByKey.get(personNameKey(v.n));
      return there === undefined ? [] : [[fileId, there]];
    }),
    ...added.map(([fileId, id]): [PersonId, PersonId] => [fileId, id]),
  ]);
  const fileNameOf = new Map(filePersons.map(([id, v]): [PersonId, string] => [id, v.n]));
  const planNameOf = new Map(planPersons.map(([id, v]): [PersonId, string] => [id, v.n]));
  const restyled = planPersons.some(([, v]) => {
    const twin = filePersons.find(([, w]) => personNameKey(w.n) === personNameKey(v.n));
    return twin !== undefined && (twin[1].i !== v.i || twin[1].c !== v.c);
  });

  const fileAssignees = (f: Item): PersonId[] =>
    (file.plan.people.assignees.get(f.id) ?? []).map((p) => {
      if (!fileNameOf.has(p)) throw new AppError("update.person", `${q(f.name)} is assigned to a person removed in ${file.fileName}; assign it again there and export it once more.`);
      return must(personOf, p, "plan person");
    });
  const personName = new Map<PersonId, string>([...planNameOf, ...added.map(([, id, v]): [PersonId, string] => [id, v.n])]);
  const namesOf = (ids: readonly PersonId[]): string => (ids.length === 0 ? "nobody" : ids.map((p) => personName.get(p) ?? "a removed person").sort(cmp).join(", "));

  const keyOf = new Map<ItemId, string>();
  const positions = new Map<ItemId, FieldChange>();
  const parentOf = (f: Item): ItemId | null => (f.place.parent === null ? null : target(f.place.parent));
  const childrenOf = new Map<ItemId | null, ItemId[]>();
  [...fileItems].sort(byOrder).forEach((f) => {
    const p = parentOf(f);
    childrenOf.set(p, [...(childrenOf.get(p) ?? []), target(f.id)]);
  });
  childrenOf.forEach((kids, parent) => {
    const stays = (t: ItemId): boolean => planLive(t)?.place.parent === parent;
    const planKey = (t: ItemId): string => {
      const it = planLive(t);
      if (it === undefined) throw new Error(`Item ${t} is not in this plan`);
      return it.place.order;
    };
    const kept = kids.filter(stays);
    const inPlan = [...kept].sort((a, b) => cmp(planKey(a), planKey(b)) || cmp(a, b));
    const increasing = kept.every((t, i) => i === 0 || planKey(kept[i - 1]) < planKey(t));
    if (increasing && inPlan.every((t, i) => t === kept[i])) {
      kids.reduce<string | null>((prev, t, i) => {
        if (stays(t)) return planKey(t);
        const next = kids.slice(i + 1).find(stays);
        const made = generateKeyBetween(prev, next === undefined ? null : planKey(next));
        keyOf.set(t, made);
        return made;
      }, null);
      return;
    }
    const fresh = generateNKeysBetween(null, null, kids.length);
    kids.forEach((t, i) => keyOf.set(t, fresh[i]));
    kept.forEach((t, i) => {
      const was = inPlan.indexOf(t);
      if (was !== i) positions.set(t, { field: "position", plan: String(was + 1), file: String(i + 1) });
    });
  });

  const nameIn = (id: ItemId): string => fileOf.get(id)?.name ?? plan.items.get(id)?.name ?? id;
  const parentName = (id: ItemId | null): string => (id === null ? "top level" : nameIn(id));
  const fileLinks = [...file.plan.links.values()]
    .filter((l) => fileOf.has(target(l.from)) && fileOf.has(target(l.to)))
    .map((l): Link => ({ ...l, from: target(l.from), to: target(l.to) }));
  const fileLinkKeys = new Set(fileLinks.map((l) => linkKey(l.from, l.to)));
  const linkWrites: Write[] = [];
  const linkRows = new Map<ItemId, FieldChange[]>();
  const row = (to: ItemId, change: FieldChange): void => {
    if (planLive(to) === undefined) return;
    linkRows.set(to, [...(linkRows.get(to) ?? []), change]);
  };
  fileLinks.forEach((l) => {
    const there = plan.links.get(linkKey(l.from, l.to));
    if (there !== undefined && there.type === l.type && there.lag === l.lag) return;
    linkWrites.push(own(key.l(l.from, l.to), link.enc({ type: l.type, lag: l.lag })));
    row(l.to, { field: `link from ${nameIn(l.from)}`, plan: there === undefined ? "none" : lagText(there), file: lagText(l) });
  });
  [...plan.links.entries()]
    .filter(([k, l]: [LinkKey, Link]) => targets.has(l.from) && targets.has(l.to) && !fileLinkKeys.has(k))
    .forEach(([, l]) => {
      linkWrites.push(own(key.l(l.from, l.to), link.enc(null)));
      row(l.to, { field: `link from ${nameIn(l.from)}`, plan: lagText(l), file: "none" });
    });

  const itemWrites: Write[] = [];
  const addedItems: AddedItem[] = [];
  const changed: ChangedItem[] = [];
  const notes: (readonly [ItemId, string])[] = [];
  const replaced: NoteReplacement[] = [];
  const noteRow = (planNote: string, fileNote: string): FieldChange => ({ field: "note", plan: excerpt(planNote), file: excerpt(fileNote) });
  fileItems.forEach((f) => {
    const t = target(f.id);
    const planNote = noteOf(t);
    const fileNote = file.notes.get(f.id) ?? "";
    const parent = parentOf(f);
    const wanted = fileAssignees(f);
    const p = planLive(t);
    if (p === undefined) {
      const order = must(keyOf, t, "order key");
      const earlier = plan.items.get(t);
      const hadPeople = earlier !== undefined && (plan.people.assignees.get(t) ?? []).length > 0;
      itemWrites.push(
        own(key.e(t), existence.enc({ k: f.kind, t: false })),
        own(key.n(t), name.enc(f.name)),
        ...(f.schedule === null ? [] : [own(key.s(t), sched.enc(f.schedule))]),
        own(key.p(t), place.enc({ parent, order })),
        ...(Object.keys(f.refs).length === 0 ? [] : [own(key.r(t), refs.enc(f.refs))]),
        ...(wanted.length > 0 || hadPeople ? [own(key.pa(t), assignees.enc(wanted.length === 0 ? null : [...wanted].sort(cmp)))] : []),
      );
      const overwrites = planNote !== "" && planNote !== fileNote;
      addedItems.push({ id: t, name: f.name, back: earlier !== undefined, note: overwrites ? noteRow(planNote, fileNote) : null });
      if (overwrites) replaced.push({ item: t, plan: planNote, file: fileNote });
      else notes.push([t, fileNote]);
      return;
    }
    const fields: FieldChange[] = [];
    if (p.name !== f.name) {
      fields.push({ field: "name", plan: p.name, file: f.name });
      itemWrites.push(own(key.n(t), name.enc(f.name)));
    }
    if (p.kind !== f.kind) {
      fields.push({ field: "kind", plan: p.kind, file: f.kind });
      itemWrites.push(own(key.e(t), existence.enc({ k: f.kind, t: false })));
    }
    if (p.schedule !== null && f.schedule !== null) {
      const a = p.schedule;
      const b = f.schedule;
      const timing: FieldChange[] = [
        ...(a.start === b.start ? [] : [{ field: "start", plan: a.start ?? "none", file: b.start ?? "none" }]),
        ...(a.dur === b.dur ? [] : [{ field: "duration", plan: days(a.dur), file: days(b.dur) }]),
        ...(a.progress === b.progress ? [] : [{ field: "progress", plan: `${a.progress}%`, file: `${b.progress}%` }]),
        ...(a.status === b.status ? [] : [{ field: "status", plan: STATUS[a.status], file: STATUS[b.status] }]),
      ];
      fields.push(...timing);
      if (timing.length > 0) itemWrites.push(own(key.s(t), sched.enc({ ...a, start: b.start, dur: b.dur, progress: b.progress, status: b.status })));
    }
    const moved = p.place.parent !== parent;
    if (moved) fields.push({ field: "group", plan: parentName(p.place.parent), file: parentName(parent) });
    const position = positions.get(t);
    if (position !== undefined) fields.push(position);
    const order = keyOf.get(t);
    if (moved || (order !== undefined && order !== p.place.order)) itemWrites.push(own(key.p(t), place.enc({ parent, order: order ?? p.place.order })));
    const had = plan.people.assignees.get(t) ?? [];
    const hadNames = namesOf(had);
    const wantNames = namesOf(wanted);
    if (canon([...had].sort(cmp)) !== canon([...wanted].sort(cmp))) {
      fields.push({ field: "assignees", plan: hadNames, file: wantNames });
      itemWrites.push(own(key.pa(t), assignees.enc(wanted.length === 0 ? null : [...wanted].sort(cmp))));
    }
    fields.push(...(linkRows.get(t) ?? []));
    if (planNote !== fileNote) {
      fields.push(noteRow(planNote, fileNote));
      replaced.push({ item: t, plan: planNote, file: fileNote });
    }
    if (fields.length > 0) changed.push({ id: t, name: p.name, fields });
  });

  const fileDefaults = file.plan.defaults;
  const defaultsOf = (d: PlanState["defaults"], group: (id: ItemId) => ItemId, who: ReadonlyMap<PersonId, string>, steps: PlanState["workflow"]["steps"]): unknown =>
    d === null
      ? null
      : {
          dur: d.dur,
          dated: d.dated,
          group: d.group === null ? null : group(d.group),
          who: d.who === null ? null : (who.get(d.who) ?? d.who),
          step: d.step === null ? null : (steps.get(d.step)?.n ?? d.step),
        };
  const notUpdated = [
    ...(plan.name === file.plan.name ? [] : ["plan name"]),
    ...(canon(liveSteps(plan)) === canon(liveSteps(file.plan)) ? [] : ["steps"]),
    ...(restyled ? ["people’s initials and colours"] : []),
    ...(canon(calendarOf(plan)) === canon(calendarOf(file.plan)) ? [] : ["calendar"]),
    ...(canon(baselinesOf(plan, (id) => id)) === canon(baselinesOf(file.plan, target)) ? [] : ["baselines"]),
    ...(canon(defaultsOf(plan.defaults, (id) => id, planNameOf, plan.workflow.steps)) === canon(defaultsOf(fileDefaults, target, fileNameOf, file.plan.workflow.steps)) ? [] : ["defaults"]),
  ];
  const peopleWrites = added.map(([, id, v]) => own(key.pp(id), person.enc(v)));
  return {
    fileName: file.fileName,
    noMatch: false,
    added: addedItems,
    changed,
    notInFile,
    people: added.map(([, , v]) => v.n),
    notUpdated,
    writes: [...peopleWrites, ...itemWrites, ...linkWrites],
    notes,
    replaced,
  };
}

const replacedLine = (n: number): string[] =>
  n === 0 ? [] : [n === 1 ? "Replaced 1 note; Undo does not bring it back." : `Replaced ${n} notes; Undo does not bring them back.`];

export function buildUpdate(ctx: Ctx, set: ChangeSet, hasNote: (item: ItemId) => boolean): Built {
  const lbl = `Updated from ${set.fileName}`;
  const action: Action = { id: newId(), dev: ctx.dev, ses: ctx.ses, at: ctx.now, par: [...ctx.log.heads], lbl, w: set.writes };
  const fork = ctx.log.fork();
  const delta = fork.add([action]);
  if (delta.refused.length > 0) throw new AppError("update.refused", `WebBoard refuses the update from ${set.fileName}: ${delta.refused.map((r) => r.message).join("; ")}`);
  const after = projectPlan(ctx.view.plan.id, fork);
  const next = derive(after, ctx.view.held, ctx.view.today);
  const before = new Set(ctx.view.derived.conflicts.flatMap((c) => (c.kind === "loop" ? [c.link] : [])));
  const loops = next.conflicts.flatMap((c) => (c.kind === "loop" && !before.has(c.link) ? [c.link] : []));
  if (loops.length > 0) {
    const named = (id: ItemId): string => q(after.items.get(id)?.name ?? id);
    const text = loops.map((l) => {
      const { from, to } = linkEnds(`l:${l}`);
      return `${named(from)} → ${named(to)}`;
    });
    throw new AppError("update.loop", `The update from ${set.fileName} would make a loop of links: ${text.join("; ")}`);
  }
  const sentences = replacedLine(set.replaced.length);
  return {
    action,
    newNotes: [...set.notes.map(([item]) => item), ...set.replaced.map((r) => r.item)].filter((item) => !hasNote(item)),
    noteTexts: [...set.notes.filter(([item, text]) => text !== "" || hasNote(item)), ...set.replaced.map((r): readonly [ItemId, string] => [r.item, r.file])],
    toast: toastOf(lbl, sentences),
    sentences,
    preview: previewOf(ctx, after, { push: null, recal: null }, [], next),
  };
}

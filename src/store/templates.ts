import { normalizeName } from "../actions/names";
import type { ItemId } from "../domain/model";
import { need } from "../domain/need";
import { newId } from "../log/ids";
import { LogState } from "../log/state";
import type { UnitKey, Write } from "../log/types";
import { projectPlan } from "../plan/project";
import { planRules } from "../plan/rules";
import { stateWrites, validateWrite } from "../plan/units";
import { notifyEach } from "../services/clock";
import { AppError, templatesRead, templatesReset, templatesWrite } from "../services/ipc";
import { copyState, type CopySource } from "./copyPlan";

export type TemplateId = string;

export interface Template {
  readonly id: TemplateId;
  readonly name: string;
  readonly savedAt: unknown;
  readonly writes: unknown;
  readonly notes: unknown;
}

export type TemplatesState = { k: "loading" } | { k: "ready"; list: readonly Template[] } | { k: "failed"; message: string; canReset: boolean };

interface TemplateFile {
  v: 1;
  templates: readonly Template[];
}

const TEXT = {
  newer: "These templates were saved by a newer WebBoard. Update to use them.",
  unread: (reason: string): string => `Templates could not be read: ${reason}`,
  foreign: (reason: string): string => `templates.json does not hold WebBoard templates: ${reason}.`,
  unreadable: (name: string, reason: string): string => `“${name}” cannot be read: ${reason}`,
  gone: "This template was already deleted.",
  listed: (name: string): string => `“${name}” is already in the list of templates.`,
};

const START = "2001-01-01";
const CORRUPT = "templates.corrupt";
const NEWER = "templates.newer";

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

const isFilled = (v: unknown): v is string => typeof v === "string" && v.trim() !== "";

export function templateFrom(source: CopySource, name: string, now: number): Template {
  const { region, workdays } = source.plan.calendar;
  const plan = copyState(
    source.plan,
    { name, start: START, people: false, notes: true, progress: false },
    { region, workdays, closures: new Map(), tuning: new Map(), holidays: new Map() },
  );
  return {
    id: newId(),
    name: plan.name,
    savedAt: now,
    writes: stateWrites(plan, "own", () => false).map((w): [UnitKey, unknown] => [w.u, w.v]),
    notes: Object.fromEntries([...plan.items.keys()].map((id): [ItemId, string] => [id, need(source.notes, id, "note")])),
  };
}

function writesOf(content: unknown): Write[] {
  if (!Array.isArray(content)) throw new Error("its content is not a list");
  return content.map((entry: unknown): Write => {
    if (!Array.isArray(entry) || entry.length !== 2 || typeof entry[0] !== "string") throw new Error("its content holds an entry that is not a key and a value");
    const w: Write = { u: entry[0], v: entry[1], c: "own" };
    validateWrite(w);
    return w;
  });
}

function notesOf(raw: unknown, items: ReadonlyMap<ItemId, unknown>): ReadonlyMap<ItemId, string> {
  if (!isRecord(raw)) throw new Error("its notes are not an object");
  const notes = new Map(
    Object.entries(raw).map(([item, text]): [ItemId, string] => {
      if (typeof text !== "string") throw new Error(`the note of ${item} is not text`);
      if (!items.has(item)) throw new Error(`a note belongs to no item (${item})`);
      return [item, text];
    }),
  );
  const bare = [...items.keys()].find((item) => !notes.has(item));
  if (bare !== undefined) throw new Error(`the item ${bare} has no note`);
  return notes;
}

function contentOf(t: Template): CopySource {
  const log = new LogState(planRules);
  const { refused } = log.add([{ id: newId(), dev: "template", ses: "template", at: 0, par: [], lbl: t.name, w: writesOf(t.writes) }]);
  if (refused.length > 0) throw new Error(refused[0].message);
  const plan = { ...projectPlan(t.id, log), name: t.name };
  return { plan, notes: notesOf(t.notes, plan.items) };
}

export function templatePlan(t: Template): CopySource {
  try {
    return contentOf(t);
  } catch (e) {
    throw new AppError("templates.unreadable", TEXT.unreadable(t.name, messageOf(e)), e);
  }
}

const foreign = (reason: string): AppError => new AppError(CORRUPT, TEXT.foreign(reason));

function entryOf(raw: unknown, n: number): Template {
  if (!isRecord(raw)) throw foreign(`entry ${n + 1} is not an object`);
  const { id, name, savedAt, writes, notes } = raw;
  if (!isFilled(id)) throw foreign(`entry ${n + 1} has no id`);
  if (!isFilled(name)) throw foreign(`entry ${n + 1} has no name`);
  return { savedAt, writes, notes, ...raw, id, name };
}

function parseTemplates(raw: unknown): readonly Template[] {
  if (raw === null) return [];
  if (!isRecord(raw)) throw foreign("it is not an object");
  if (typeof raw.v === "number" && raw.v > 1) throw new AppError(NEWER, TEXT.newer);
  if (raw.v !== 1) throw foreign("its version is not 1");
  if (!Array.isArray(raw.templates)) throw foreign("templates is not a list");
  const list = raw.templates.map(entryOf);
  const twice = list.find((t, n) => list.findIndex((o) => o.id === t.id) !== n);
  if (twice !== undefined) throw foreign(`two entries have the id ${twice.id}`);
  return list;
}

async function readState(): Promise<TemplatesState> {
  try {
    return { k: "ready", list: parseTemplates(await templatesRead()) };
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    if (e.code === NEWER) return { k: "failed", message: e.message, canReset: false };
    return { k: "failed", message: TEXT.unread(e.message), canReset: e.code === CORRUPT };
  }
}

const placeOf = (list: readonly Template[], id: TemplateId): number => {
  const at = list.findIndex((t) => t.id === id);
  if (at === -1) throw new AppError("templates.gone", TEXT.gone);
  return at;
};

const inserted = (list: readonly Template[], t: Template, at: number): readonly Template[] => {
  if (list.some((o) => o.id === t.id)) throw new AppError("templates.listed", TEXT.listed(t.name));
  return [...list.slice(0, at), t, ...list.slice(at)];
};

const afterEither = (): void => undefined;

export class TemplateStore {
  private current: TemplatesState = { k: "loading" };
  private queue: Promise<void> = Promise.resolve();
  private readonly subscribers = new Set<() => void>();

  state(): TemplatesState {
    return this.current;
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  load(): Promise<void> {
    return this.queued(async () => this.show(await readState()));
  }

  add(t: Template): Promise<void> {
    return this.queued(async () => {
      const list = this.listed();
      await this.write(inserted(list, t, list.length));
    });
  }

  rename(id: TemplateId, name: string): Promise<void> {
    return this.queued(async () => {
      const list = this.listed();
      const at = placeOf(list, id);
      const normal = normalizeName(name);
      await this.write(list.map((t, n) => (n === at ? { ...t, name: normal } : t)));
    });
  }

  remove(id: TemplateId): Promise<{ template: Template; at: number }> {
    return this.queued(async () => {
      const list = this.listed();
      const at = placeOf(list, id);
      await this.write(list.filter((_, n) => n !== at));
      return { template: list[at], at };
    });
  }

  putBack(t: Template, at: number): Promise<void> {
    return this.queued(async () => this.write(inserted(this.listed(), t, at)));
  }

  setAside(): Promise<void> {
    return this.queued(async () => {
      const s = this.current;
      if (s.k !== "failed") throw new Error("The templates can be read, so their file stays in place");
      if (!s.canReset) throw new AppError("templates.unread", s.message);
      await templatesReset();
      this.show({ k: "ready", list: [] });
    });
  }

  settled(): Promise<void> {
    return this.queue;
  }

  private queued<T>(run: () => Promise<T>): Promise<T> {
    const done = this.queue.then(run);
    this.queue = done.then(afterEither, afterEither);
    return done;
  }

  private listed(): readonly Template[] {
    const s = this.current;
    if (s.k === "loading") throw new Error("The templates were never loaded");
    if (s.k === "failed") throw new AppError("templates.unread", s.message);
    return s.list;
  }

  private async write(list: readonly Template[]): Promise<void> {
    const file: TemplateFile = { v: 1, templates: list };
    await templatesWrite(file);
    this.show({ k: "ready", list });
  }

  private show(next: TemplatesState): void {
    this.current = next;
    notifyEach(this.subscribers);
  }
}

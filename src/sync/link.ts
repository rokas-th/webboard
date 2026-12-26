import type * as Y from "yjs";
import type { ActionId, DeviceId } from "../log/types";
import { AppError } from "../services/ipc";
import type { PersistedDoc } from "../store/persist";
import { readActions } from "../store/read-actions";
import type { ProviderFactory, ProviderLike, ProviderStatus } from "./provider";

const MAX_BACKOFF_MS = 30_000;
export const CONFIRM_AFTER_MS = 1_000;
export const CONFIRM_LATEST_MS = 10_000;
export const LATE_MS = 5_000;
export const SILENT_MS = 15_000;
export const SILENT_MOST_MS = 480_000;
export const WAKE_GAP_MS = 60_000;

export const backOffMs = (attempt: number): number => Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);

class Waiting {
  private readonly par = new Map<ActionId, readonly ActionId[]>();
  private readonly mine = new Set<ActionId>();
  private readonly unreadable = new Set<ActionId>();
  private covered = new Set<ActionId>();
  count = 0;

  constructor(
    private readonly map: Y.Map<unknown>,
    private readonly dev: DeviceId,
    heads: readonly ActionId[],
  ) {
    this.add([...map.keys()]);
    this.cover(heads);
  }

  add(ids: readonly ActionId[]): void {
    const fresh = ids.filter((id) => !this.par.has(id) && !this.unreadable.has(id));
    const read = readActions(
      fresh.map((id): readonly [string, unknown] => [id, this.map.get(id)]),
      () => undefined,
    );
    read.ok.forEach((a) => {
      this.par.set(a.id, a.par);
      if (a.dev !== this.dev) return;
      this.mine.add(a.id);
      if (!this.covered.has(a.id)) this.count += 1;
    });
    read.unreadable
      .filter((u) => u.dev === this.dev)
      .forEach((u) => {
        this.unreadable.add(u.id);
        this.count += 1;
      });
  }

  waits(id: ActionId): boolean {
    return this.mine.has(id) && !this.covered.has(id);
  }

  heads(): ActionId[] {
    const parents = new Set([...this.par.values()].flat());
    return [...this.par.keys()].filter((id) => !parents.has(id));
  }

  cover(heads: readonly ActionId[]): void {
    const seen = new Set<ActionId>();
    const stack = [...heads];
    for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(this.par.get(id) ?? []));
    }
    this.covered = seen;
    this.count = [...this.mine].filter((id) => !seen.has(id)).length + this.unreadable.size;
  }
}

type Timer = ReturnType<typeof setTimeout>;

export type PlanSize = "fine" | "near" | "full";

function nearIn(message: string): boolean | null {
  const told: unknown = JSON.parse(message);
  if (typeof told !== "object" || told === null || !("kind" in told)) throw new Error("The server sent a message without a kind");
  if (told.kind !== "size") return null;
  if (!("near" in told) || typeof told.near !== "boolean") throw new Error("The server sent a size message of an unexpected shape");
  return told.near;
}

interface Waits {
  pause: Timer | null;
  latest: Timer | null;
  late: Timer | null;
  silent: Timer | null;
}

export interface Asked {
  heads: readonly ActionId[];
  notes: number;
}

export interface NoteLedger {
  unsent(): number;
  close(): number;
}

export interface Link<F> {
  readonly doc: string;
  readonly host: string;
  readonly room: string;
  readonly persisted: PersistedDoc;
  readonly waiting: Waiting;
  readonly notes: NoteLedger | null;
  notesTold: number;
  provider: ProviderLike | null;
  status: ProviderStatus;
  synced: boolean;
  stopped: boolean;
  dead: boolean;
  fault: F | null;
  attempt: number;
  timer: Timer | null;
  asked: Asked | null;
  again: boolean;
  late: boolean;
  near: boolean;
  answeredAt: number;
  silences: number;
  readonly waits: Waits;
  off: () => void;
}

export interface LinkOwner<F> {
  factory: ProviderFactory;
  now(): number;
  ticketCommand: string;
  ticket(doc: string): Promise<unknown>;
  ticketFailed(link: Link<F>, e: AppError): void;
  confirmed(link: Link<F>, asked: Asked): void;
  silent(link: Link<F>): void;
  changed(): void;
  onStatus(link: Link<F>, status: ProviderStatus): void;
  onSynced(link: Link<F>, on: boolean): void;
  onClose(link: Link<F>, ev: { code: number; reason: string }): void;
}

export interface LinkTarget<F> {
  doc: string;
  host: string;
  room: string;
  persisted: PersistedDoc;
  device: DeviceId;
  heads: readonly ActionId[];
  notes: NoteLedger | null;
  fault: F | null;
}

export function ticketOf(raw: unknown, command: string): string {
  if (typeof raw !== "object" || raw === null || !("ticket" in raw) || typeof raw.ticket !== "string") {
    throw new AppError("ipc.shape", `${command} answered an unexpected shape`);
  }
  return raw.ticket;
}

class StoppedWhileConnecting extends Error {
  constructor(doc: string) {
    super(`Sync of ${doc} stopped while its ticket was fetched`);
    this.name = "StoppedWhileConnecting";
  }
}

export class Links<F> {
  private readonly open = new Map<string, Link<F>>();
  private readonly handled = new WeakSet<object>();

  constructor(private readonly owner: LinkOwner<F>) {}

  get(doc: string): Link<F> | undefined {
    return this.open.get(doc);
  }

  has(doc: string): boolean {
    return this.open.has(doc);
  }

  all(): Link<F>[] {
    return [...this.open.values()];
  }

  make(t: LinkTarget<F>): Link<F> {
    const map = t.persisted.ydoc.getMap("actions");
    const notes = t.persisted.ydoc.getMap("notes");
    const link: Link<F> = {
      doc: t.doc,
      host: t.host,
      room: t.room,
      persisted: t.persisted,
      waiting: new Waiting(map, t.device, t.heads),
      notes: t.notes,
      notesTold: t.notes?.unsent() ?? 0,
      provider: null,
      status: "connecting",
      synced: false,
      stopped: false,
      dead: false,
      fault: t.fault,
      attempt: 0,
      timer: null,
      asked: null,
      again: false,
      late: false,
      near: false,
      answeredAt: 0,
      silences: 0,
      waits: { pause: null, latest: null, late: null, silent: null },
      off: () => {
        map.unobserve(observer);
        if (t.notes !== null) notes.unobserveDeep(noted);
      },
    };
    const observer = (event: Y.YMapEvent<unknown>): void => {
      link.waiting.add([...event.keysChanged]);
      if (event.transaction.origin !== link.provider) this.edited(link);
      this.owner.changed();
    };
    const noted = (_events: unknown, transaction: Y.Transaction): void => {
      if (transaction.origin !== link.provider) this.edited(link);
      const unsent = link.notes?.unsent() ?? 0;
      if (unsent === link.notesTold) return;
      link.notesTold = unsent;
      this.owner.changed();
    };
    map.observe(observer);
    if (t.notes !== null) notes.observeDeep(noted);
    this.provide(link);
    this.open.set(t.doc, link);
    this.connect(link);
    return link;
  }

  private provide(link: Link<F>): void {
    const provider: ProviderLike = this.owner.factory(link.host, link.room, link.persisted.ydoc, () => this.params(link, provider));
    link.provider = provider;
    provider.on("status", (s) => {
      if (link.provider === provider) this.onStatus(link, s.status);
    });
    provider.on("synced", (on) => {
      if (link.provider === provider) this.onSynced(link, on);
    });
    provider.on("connection-close", (ev) => {
      if (link.provider === provider && !link.dead && !link.stopped) this.owner.onClose(link, ev);
    });
    provider.on("custom-message", (message) => {
      const near = nearIn(message);
      if (near === null || link.provider !== provider || link.dead || link.near === near) return;
      link.near = near;
      this.owner.changed();
    });
  }

  unsent(link: Link<F>): number {
    return link.waiting.count + (link.notes?.unsent() ?? 0);
  }

  settled(link: Link<F>): boolean {
    return link.synced && !link.late;
  }

  private edited(link: Link<F>): void {
    if (link.dead || link.stopped || !link.synced) return;
    const ask = (): void => this.confirm(link);
    if (link.waits.pause !== null) clearTimeout(link.waits.pause);
    link.waits.pause = setTimeout(ask, CONFIRM_AFTER_MS);
    link.waits.latest ??= setTimeout(ask, CONFIRM_LATEST_MS);
  }

  confirm(link: Link<F>): void {
    this.calm(link, ["pause", "latest"]);
    if (link.dead || link.stopped || !link.synced) return;
    if (link.asked !== null) {
      link.again = true;
      return;
    }
    const asked: Asked = { heads: link.waiting.heads(), notes: link.notes?.close() ?? 0 };
    link.asked = asked;
    link.waits.late = setTimeout(() => {
      link.waits.late = null;
      link.late = true;
      this.owner.changed();
    }, LATE_MS);
    link.waits.silent = setTimeout(() => this.renew(link), Math.min(SILENT_MS * 2 ** link.silences, SILENT_MOST_MS));
    this.providerOf(link).confirm(() => this.answered(link, asked));
  }

  wake(): void {
    const before = this.owner.now() - WAKE_GAP_MS;
    this.all()
      .filter((l) => this.settled(l) && l.asked === null && l.answeredAt < before)
      .forEach((l) => this.confirm(l));
  }

  private answered(link: Link<F>, asked: Asked): void {
    if (link.asked !== asked) return;
    const { again } = link;
    this.calm(link, ["late", "silent"]);
    link.asked = null;
    link.again = false;
    link.late = false;
    link.silences = 0;
    link.answeredAt = this.owner.now();
    this.owner.confirmed(link, asked);
    link.notesTold = link.notes?.unsent() ?? 0;
    this.owner.changed();
    if (again) this.edited(link);
  }

  private renew(link: Link<F>): void {
    link.silences += 1;
    this.owner.silent(link);
    if (link.timer !== null) clearTimeout(link.timer);
    const old = this.providerOf(link);
    this.provide(link);
    old.destroy();
    this.onStatus(link, "disconnected");
    this.connect(link);
  }

  private calm(link: Link<F>, which: readonly (keyof Waits)[]): void {
    which.forEach((w) => {
      const timer = link.waits[w];
      if (timer !== null) clearTimeout(timer);
      link.waits[w] = null;
    });
  }

  private forget(link: Link<F>): void {
    this.calm(link, ["pause", "latest", "late", "silent"]);
    link.asked = null;
    link.again = false;
    link.late = false;
  }

  connect(link: Link<F>): void {
    link.timer = null;
    if (link.dead || link.stopped) return;
    void this.providerOf(link)
      .connect()
      .catch((e: unknown) => {
        if (typeof e === "object" && e !== null && this.handled.has(e)) return;
        throw e;
      });
  }

  schedule(link: Link<F>, ms: number): void {
    if (link.timer !== null) clearTimeout(link.timer);
    link.timer = setTimeout(() => this.connect(link), ms);
  }

  backOff(link: Link<F>): void {
    this.schedule(link, backOffMs(link.attempt));
    link.attempt += 1;
  }

  halt(link: Link<F>): void {
    link.stopped = true;
    this.forget(link);
    if (link.timer !== null) clearTimeout(link.timer);
    link.timer = null;
    this.providerOf(link).disconnect();
  }

  drop(link: Link<F>): void {
    link.dead = true;
    this.forget(link);
    if (link.timer !== null) clearTimeout(link.timer);
    link.timer = null;
    link.off();
    this.providerOf(link).destroy();
    if (this.open.get(link.doc) === link) this.open.delete(link.doc);
  }

  private providerOf(link: Link<F>): ProviderLike {
    if (link.provider === null) throw new Error(`The link for ${link.doc} has no provider yet`);
    return link.provider;
  }

  private async params(link: Link<F>, provider: ProviderLike): Promise<Record<string, string>> {
    let ticket: string;
    try {
      ticket = ticketOf(await this.owner.ticket(link.doc), this.owner.ticketCommand);
    } catch (e) {
      provider.disconnect();
      if (e instanceof AppError) {
        this.handled.add(e);
        if (!link.dead && link.provider === provider) this.owner.ticketFailed(link, e);
      }
      throw e;
    }
    if (link.dead || link.stopped || link.provider !== provider) {
      const stop = new StoppedWhileConnecting(link.doc);
      this.handled.add(stop);
      throw stop;
    }
    return { ticket };
  }

  private onStatus(link: Link<F>, status: ProviderStatus): void {
    if (link.dead) return;
    link.status = status;
    if (status === "connected") {
      link.attempt = 0;
      link.near = false;
    }
    if (status === "disconnected") {
      link.synced = false;
      this.forget(link);
    }
    this.owner.onStatus(link, status);
  }

  private onSynced(link: Link<F>, on: boolean): void {
    if (link.dead) return;
    link.synced = on;
    if (on) this.confirm(link);
    else this.forget(link);
    this.owner.onSynced(link, on);
  }
}

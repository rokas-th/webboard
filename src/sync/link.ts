import type * as Y from "yjs";
import type { ActionId, DeviceId } from "../log/types";
import { AppError } from "../services/ipc";
import type { PersistedDoc } from "../store/persist";
import { readActions } from "../store/read-actions";
import type { ProviderFactory, ProviderLike, ProviderStatus } from "./provider";

const MAX_BACKOFF_MS = 30_000;
export const LATER_MS = 300_000;
const MINUTES = /Try again in (\d+) minutes?\.$/;
const LATER = /Try again later\.$/;

export const backOffMs = (attempt: number): number => Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS);

export function rateWait(message: string): number | null {
  const minutes = MINUTES.exec(message);
  if (minutes !== null) return Number(minutes[1]) * 60_000;
  return LATER.test(message) ? LATER_MS : null;
}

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

export interface Link<F> {
  readonly doc: string;
  readonly persisted: PersistedDoc;
  readonly waiting: Waiting;
  provider: ProviderLike | null;
  status: ProviderStatus;
  synced: boolean;
  stopped: boolean;
  dead: boolean;
  fault: F | null;
  attempt: number;
  timer: ReturnType<typeof setTimeout> | null;
  off: () => void;
}

export interface LinkOwner<F> {
  factory: ProviderFactory;
  online(): boolean;
  ticketCommand: string;
  ticket(doc: string): Promise<unknown>;
  ticketFailed(link: Link<F>, e: AppError): void;
  delivered(link: Link<F>): void;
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
    const link: Link<F> = {
      doc: t.doc,
      persisted: t.persisted,
      waiting: new Waiting(map, t.device, t.heads),
      provider: null,
      status: "connecting",
      synced: false,
      stopped: false,
      dead: false,
      fault: t.fault,
      attempt: 0,
      timer: null,
      off: () => map.unobserve(observer),
    };
    const observer = (event: Y.YMapEvent<unknown>): void => {
      link.waiting.add([...event.keysChanged]);
      if (event.transaction.origin !== link.provider && link.status === "connected" && link.synced && this.owner.online()) this.owner.delivered(link);
      this.owner.changed();
    };
    map.observe(observer);
    const provider = this.owner.factory(t.host, t.room, t.persisted.ydoc, () => this.params(link));
    link.provider = provider;
    provider.on("status", (s) => this.onStatus(link, s.status));
    provider.on("synced", (on) => this.onSynced(link, on));
    provider.on("connection-close", (ev) => {
      if (!link.dead && !link.stopped) this.owner.onClose(link, ev);
    });
    this.open.set(t.doc, link);
    this.connect(link);
    return link;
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
    if (link.timer !== null) clearTimeout(link.timer);
    link.timer = null;
    this.providerOf(link).disconnect();
  }

  drop(link: Link<F>): void {
    link.dead = true;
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

  private async params(link: Link<F>): Promise<Record<string, string>> {
    let ticket: string;
    try {
      ticket = ticketOf(await this.owner.ticket(link.doc), this.owner.ticketCommand);
    } catch (e) {
      this.providerOf(link).disconnect();
      if (e instanceof AppError) {
        this.handled.add(e);
        if (!link.dead) this.owner.ticketFailed(link, e);
      }
      throw e;
    }
    if (link.dead || link.stopped) {
      const stop = new StoppedWhileConnecting(link.doc);
      this.handled.add(stop);
      throw stop;
    }
    return { ticket };
  }

  private onStatus(link: Link<F>, status: ProviderStatus): void {
    if (link.dead) return;
    link.status = status;
    if (status === "connected") link.attempt = 0;
    if (status === "disconnected") link.synced = false;
    this.owner.onStatus(link, status);
  }

  private onSynced(link: Link<F>, on: boolean): void {
    if (link.dead) return;
    link.synced = on;
    this.owner.onSynced(link, on);
  }
}

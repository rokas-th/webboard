import { notifyEach } from "../services/clock";
import { AppError, syncMarkRevoked, syncStatus, syncTicket, type SpaceInfo, type SyncStatus } from "../services/ipc";
import { saidPlainly } from "../services/errorSaid";
import type { PersistedDoc } from "../store/persist";
import { isShareId, SPACE_PREFIX } from "../store/plan-id";
import { PlanGone, RegistryClosed, type Registry } from "../store/registry";
import type { PlanSession } from "../store/session";
import { T } from "../text";
import { faultWhole, raisedBy, type FaultWords } from "./faultSaid";
import { Links, type Asked, type Link, type PlanSize } from "./link";
import type { ProviderFactory, ProviderStatus } from "./provider";
import { rateWait } from "./rateWait";

export type ErrorCode =
  | "revoked"
  | "unknown-account"
  | "unauthorized"
  | "lapsed"
  | "keychain"
  | "local-failed"
  | "not-configured"
  | "failed"
  | "limited"
  | "unreachable"
  | "store-failed"
  | "rejected"
  | "too-large"
  | "account-full";

export type SyncState<W = number> =
  | { kind: "off" }
  | { kind: "synced" }
  | { kind: "syncing" }
  | { kind: "receiving" }
  | { kind: "offline"; waiting: W }
  | ({
      kind: "error";
      code: ErrorCode;
      since: number;
      doc: string | null;
      waiting: W;
      op: "load" | "save" | null;
    } & FaultWords);

type ErrorState = Extract<SyncState, { kind: "error" }>;
export type Fault = Omit<ErrorState, "kind" | "waiting">;

export interface OwnRoom {
  host: string;
  room: string;
  synced: boolean;
  message: string | null;
  fault: ErrorCode | null;
  halted: boolean;
}

export interface OwnRooms {
  ownRoom(doc: string): OwnRoom | null;
  subscribe(cb: () => void): () => void;
}

export interface SyncManagerDeps {
  factory: ProviderFactory;
  registry: Registry;
  sessions: () => Iterable<PlanSession>;
  online: () => boolean;
  onlineChange: (cb: () => void) => () => void;
  awake: (cb: () => void) => () => void;
  now: () => number;
}

const PRECEDENCE: readonly ErrorCode[] = [
  "revoked",
  "unknown-account",
  "unauthorized",
  "lapsed",
  "keychain",
  "local-failed",
  "not-configured",
  "failed",
  "too-large",
  "account-full",
  "rejected",
  "store-failed",
  "limited",
  "unreachable",
];
const rank = (c: ErrorCode): number => PRECEDENCE.indexOf(c);
const LIMITED = rank("limited");

export const outranksOffline = (c: ErrorCode): boolean => rank(c) <= LIMITED;

export const graver = (held: Fault | null, next: Fault): Fault => (held === null || rank(next.code) <= rank(held.code) ? next : held);

export const ACCOUNT_FULL = "Account full";

const isIndex = (doc: string): boolean => doc.startsWith(SPACE_PREFIX);
const { chip: CHIP, fault: FAULT } = T.sync;

export function holdsPlan(registry: Registry, doc: string): boolean {
  return registry.plans().find((p) => p.id === doc)?.loaded === true;
}

const hhmm = (ms: number): string => {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};

function localFailedText(s: ErrorState): string {
  if (s.doc === null) return CHIP.stateUnread;
  if (!isIndex(s.doc)) throw new Error(`local-failed names ${s.doc}, which is not a plan list`);
  if (s.op === "save") return CHIP.listUnsaved;
  if (s.cause === "store.corrupt") return CHIP.listDamaged;
  return CHIP.listUnread;
}

function errorText(s: ErrorState, docName: (doc: string) => string | null): string {
  const name = s.doc === null || isIndex(s.doc) ? null : docName(s.doc);
  switch (s.code) {
    case "revoked":
      return CHIP.revoked;
    case "unauthorized":
      return CHIP.unauthorized;
    case "unknown-account":
      return CHIP.unknownAccount;
    case "lapsed":
      return CHIP.lapsed;
    case "keychain":
      return CHIP.keychain;
    case "local-failed":
      return localFailedText(s);
    case "not-configured":
      return CHIP.notConfigured;
    case "failed": {
      const why = faultWhole(s);
      if (why === null) throw new Error("A failed sync state carries no message");
      return CHIP.failed(why);
    }
    case "limited":
      return CHIP.limited;
    case "unreachable":
      return CHIP.unreachable(hhmm(s.since));
    case "store-failed":
      return CHIP.storeFailed(name, hhmm(s.since));
    case "rejected":
      if (s.doc !== null && isIndex(s.doc)) return CHIP.rejectedList;
      return name === null ? CHIP.rejected : CHIP.rejectedPlan;
    case "too-large":
      return s.doc !== null && isIndex(s.doc) ? CHIP.listTooLarge : CHIP.tooLarge(name);
    case "account-full":
      return CHIP.accountFull;
  }
}

export function chipText(c: SyncState, docName: (doc: string) => string | null): string {
  switch (c.kind) {
    case "off":
      return CHIP.off;
    case "synced":
      return CHIP.synced;
    case "syncing":
      return CHIP.syncing;
    case "receiving":
      return CHIP.receiving;
    case "offline":
      return c.waiting === 0 ? CHIP.offline : CHIP.waiting(c.waiting);
    case "error":
      return errorText(c, docName);
  }
}

function parseStatus(raw: unknown): { space: SpaceInfo | null; revoked: boolean } {
  const bad = (): AppError => new AppError("ipc.shape", "sync_status answered an unexpected shape");
  if (typeof raw !== "object" || raw === null || !("space" in raw) || !("revoked" in raw) || typeof raw.revoked !== "boolean") throw bad();
  const space: unknown = raw.space;
  if (space === null) return { space: null, revoked: raw.revoked };
  if (
    typeof space === "object" &&
    "server" in space &&
    typeof space.server === "string" &&
    "spaceId" in space &&
    typeof space.spaceId === "string" &&
    "deviceId" in space &&
    typeof space.deviceId === "string" &&
    "deviceName" in space &&
    typeof space.deviceName === "string"
  ) {
    const info: SpaceInfo = { server: space.server, spaceId: space.spaceId, deviceId: space.deviceId, deviceName: space.deviceName };
    if ("account" in space) {
      if (typeof space.account !== "string" || space.account !== space.spaceId) throw bad();
      info.account = space.account;
    }
    if ("linkId" in space) {
      if (typeof space.linkId !== "string" || info.account === undefined) throw bad();
      info.linkId = space.linkId;
    }
    if ("syncOff" in space) {
      if (space.syncOff !== true || info.account === undefined) throw bad();
      info.syncOff = true;
    }
    return { space: info, revoked: raw.revoked };
  }
  throw bad();
}

type SyncLink = Link<Fault>;

export class SyncManager implements OwnRooms {
  private readonly deps: SyncManagerDeps;
  private readonly subscribers = new Set<() => void>();
  private readonly links: Links<Fault>;
  private readonly carried = new Map<string, Fault>();
  private loading = new Set<string>();
  private offs: (() => void)[] = [];
  private gen = 0;
  private running = false;
  private space: SpaceInfo | null = null;
  private host = "";
  private global: Fault | null = null;
  private indexFault: Fault | null = null;
  private attached = false;
  private attaching = false;
  private revokedLatch = false;
  private warming = false;
  private rewarm = false;
  private last: SyncState = { kind: "off" };
  private read: SyncStatus | null = null;

  constructor(deps: SyncManagerDeps) {
    this.deps = deps;
    this.links = new Links<Fault>({
      factory: deps.factory,
      now: () => deps.now(),
      ticketCommand: "sync_ticket",
      ticket: (doc) => syncTicket(doc),
      ticketFailed: (link, e) => this.ticketFailed(link, e),
      confirmed: (link, asked) => this.confirmed(link, asked),
      silent: (link) => this.unreachable(link),
      changed: () => this.emit(),
      onStatus: (link, status) => this.onStatus(link, status),
      onSynced: (link, on) => this.onSynced(link, on),
      onClose: (link, ev) => this.onClose(link, ev),
    });
  }

  private get registry(): Registry {
    return this.deps.registry;
  }

  private get indexId(): string {
    if (this.space === null) throw new Error("No space is joined");
    return SPACE_PREFIX + this.space.spaceId;
  }

  private room(doc: string): string {
    if (this.space === null) throw new Error("No space is joined");
    return this.space.account === undefined ? doc : `${this.space.account}.${doc}`;
  }

  private fault(code: ErrorCode, doc: string | null, message: string | null, op: Fault["op"] = null): Fault {
    return { code, since: this.deps.now(), doc, message, cause: null, op };
  }

  private raised(code: ErrorCode, doc: string | null, e: AppError, op: Fault["op"] = null): Fault {
    return { ...this.fault(code, doc, null, op), ...raisedBy(e) };
  }

  private emit(): void {
    notifyEach(this.subscribers);
  }

  joined(): SyncStatus | null {
    return this.read;
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  async start(): Promise<void> {
    this.teardown();
    const gen = this.gen;
    this.running = true;
    this.revokedLatch = false;
    this.offs.push(this.deps.onlineChange(() => this.emit()));
    this.offs.push(this.deps.awake(() => this.links.wake()));
    this.offs.push(this.registry.subscribe(() => this.onRegistry(gen)));
    let status: { space: SpaceInfo | null; revoked: boolean };
    try {
      status = parseStatus(await syncStatus());
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (gen !== this.gen) return;
      this.read = null;
      this.global = this.statusFault(e);
      if (e.code === "sync.io") await this.attachTheOneOnDisk(true);
      if (gen === this.gen) this.emit();
      return;
    }
    if (gen !== this.gen) return;
    this.read = status;
    const space = status.space;
    if (space === null || space.syncOff === true) {
      await this.attachTheOnlyOne();
      if (gen === this.gen) this.emit();
      return;
    }
    this.space = space;
    this.host = new URL(space.server).host;
    if (status.revoked || this.revokedLatch) {
      if (status.revoked) {
        this.registry.setSpaceReadOnly(true);
        this.revokedLatch = true;
        this.global = this.fault("revoked", null, null);
      }
      await this.attachRecorded(space.spaceId, true);
      if (gen === this.gen) this.emit();
      return;
    }
    this.registry.setSpaceReadOnly(false);
    await this.attach(gen);
    if (gen !== this.gen || this.revokedLatch) return;
    this.registry.nameThisDevice(this.registry.renamedDevice() ?? space.deviceName);
    this.emit();
  }

  stop(): void {
    this.teardown();
    this.emit();
  }

  async restart(): Promise<void> {
    this.stop();
    await this.start();
  }

  async markRevoked(): Promise<void> {
    if (this.revokedLatch) return;
    this.revokedLatch = true;
    const gen = this.gen;
    if (this.read !== null) this.read = { ...this.read, revoked: true };
    this.global = this.fault("revoked", null, null);
    this.links.all().forEach((l) => this.links.halt(l));
    this.emit();
    let failure: AppError | null = null;
    try {
      await syncMarkRevoked();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      failure = e;
    }
    if (failure !== null && failure.code === "sync.not_joined") {
      if (gen !== this.gen) throw failure;
      this.global = this.raised("failed", null, failure);
      this.emit();
      return;
    }
    this.registry.setSpaceReadOnly(true);
    if (gen !== this.gen) {
      if (failure !== null) throw failure;
      return;
    }
    if (failure !== null || this.global?.code !== "revoked") this.global = failure === null ? this.fault("revoked", null, null) : this.raised("revoked", null, failure);
    this.emit();
  }

  state(): SyncState {
    const next = this.compute();
    if (JSON.stringify(next) === JSON.stringify(this.last)) return this.last;
    this.last = next;
    return next;
  }

  private compute(): SyncState {
    if (!this.running) return { kind: "off" };
    const links = this.links.all();
    const faults = [this.global, this.indexFault, ...links.map((l) => l.fault)].filter((f): f is Fault => f !== null);
    if (this.space === null && faults.length === 0) return { kind: "off" };
    const waiting = links.reduce((n, l) => n + this.links.unsent(l), 0);
    const top = [...faults].sort((a, b) => rank(a.code) - rank(b.code) || a.since - b.since)[0];
    if (top !== undefined && outranksOffline(top.code)) return { kind: "error", ...top, waiting };
    if (!this.deps.online()) return { kind: "offline", waiting };
    if (top !== undefined) return { kind: "error", ...top, waiting };
    if ([...this.deps.sessions()].some((s) => !isShareId(s.view().plan.id) && s.view().pending > 0)) return { kind: "receiving" };
    if (links.length === 0 || links.some((l) => !this.links.settled(l))) return { kind: "syncing" };
    return { kind: "synced" };
  }

  private lost(e: AppError): Fault {
    return { ...this.raised("local-failed", null, e), reset: true };
  }

  private statusFault(e: AppError): Fault {
    if (e.code.startsWith("keychain.")) return this.raised("keychain", null, e);
    if (e.code === "sync.http") return this.raised("unreachable", null, e);
    if (e.code === "sync.io") return this.lost(e);
    return this.raised("failed", null, e);
  }

  private async attachTheOneOnDisk(joined: boolean): Promise<void> {
    const spaces = this.registry.localSpaces();
    if (spaces.length !== 1) return;
    await this.attachRecorded(spaces[0], joined);
  }

  private async attachTheOnlyOne(): Promise<void> {
    const spaces = this.registry.localSpaces();
    if (spaces.length > 1) {
      this.global = this.fault("failed", null, FAULT.manySpaces(spaces));
      return;
    }
    await this.attachTheOneOnDisk(false);
  }

  private async attachRecorded(spaceId: string, joined: boolean): Promise<void> {
    await this.registry.attachSpace(spaceId, joined).then(
      () => undefined,
      (e: unknown) => {
        if (!(e instanceof AppError) || this.registry.indexErrorOf(SPACE_PREFIX + spaceId) !== e) throw e;
      },
    );
  }

  private async attach(gen: number): Promise<void> {
    if (this.space === null) throw new Error("No space is joined");
    const spaceId = this.space.spaceId;
    this.attaching = true;
    try {
      await this.registry.attachSpace(spaceId);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (gen !== this.gen) return;
      this.attaching = false;
      this.indexFault = this.raised("local-failed", this.indexId, e, "load");
      this.emit();
      return;
    }
    if (gen !== this.gen) return;
    this.attaching = false;
    this.attached = true;
    const e = this.registry.indexErrorOf(this.indexId);
    this.indexFault = e === null ? null : this.indexFaultFor(e, "save");
    this.scan(gen);
    this.emit();
  }

  private onRegistry(gen: number): void {
    if (gen !== this.gen || this.space === null || this.revokedLatch) {
      this.emit();
      return;
    }
    const reg = this.registry;
    const ix = this.indexId;
    const spaceId = this.space.spaceId;
    this.links
      .all()
      .filter((l) => reg.reloading(l.doc) || (!isIndex(l.doc) && reg.isGone(l.doc)))
      .forEach((l) => this.links.drop(l));
    const open = reg.attachedSpace() === spaceId;
    if (this.attached && !open) this.attached = false;
    const e = reg.indexErrorOf(ix);
    if (e !== null) this.indexFault = this.indexFaultFor(e, open ? "save" : "load");
    else if (open) this.indexFault = null;
    if (!this.attached) {
      if (open && !this.attaching && this.global === null) {
        void this.attach(gen).then(() => {
          if (gen === this.gen && this.space !== null) this.registry.nameThisDevice(this.registry.renamedDevice() ?? this.space.deviceName);
        });
      }
      this.emit();
      return;
    }
    if (this.global === null) this.scan(gen);
    this.emit();
  }

  private indexFaultFor(e: AppError, op: "load" | "save"): Fault {
    const f = this.indexFault;
    if (f !== null && f.op === op && f.cause === e.code && f.message === e.message) return f;
    return this.raised("local-failed", this.indexId, e, op);
  }

  private failing(doc: string): boolean {
    return this.registry.failures().has(doc) || this.registry.indexErrorOf(doc) !== null;
  }

  private scan(gen: number): void {
    if (this.space === null) throw new Error("No space is joined");
    const spaceId = this.space.spaceId;
    const docs = [this.indexId, ...this.registry.plans().flatMap((p) => (p.space === spaceId ? [p.id] : []))];
    this.links.all().forEach((link) => {
      if (this.failing(link.doc) || this.registry.reloading(link.doc)) return;
      void this.registry.doc(link.doc).then(
        (d) => {
          if (gen !== this.gen || this.links.get(link.doc) !== link || d === link.persisted) return;
          this.links.drop(link);
          this.makeLink(link.doc, d);
          this.emit();
        },
        (e: unknown) => this.loadFailed(link.doc, e, gen),
      );
    });
    docs.filter((d) => !this.links.has(d) && !this.loading.has(d) && !this.failing(d) && !this.registry.reloading(d)).forEach((d) => this.load(d, gen));
  }

  private load(doc: string, gen: number): void {
    const loading = this.loading;
    loading.add(doc);
    void this.registry.doc(doc).then(
      (d) => {
        loading.delete(doc);
        if (gen !== this.gen || this.global !== null || this.revokedLatch || this.links.has(doc) || this.registry.reloading(doc)) return;
        this.makeLink(doc, d);
        this.emit();
      },
      (e: unknown) => {
        loading.delete(doc);
        this.loadFailed(doc, e, gen);
      },
    );
  }

  private loadFailed(doc: string, e: unknown, gen: number): void {
    if (e instanceof AppError && (this.registry.failures().get(doc) === e || this.registry.indexErrorOf(doc) === e)) {
      if (gen === this.gen) this.emit();
      return;
    }
    if (gen !== this.gen && e instanceof RegistryClosed) return;
    if (e instanceof PlanGone) return;
    throw e;
  }

  private makeLink(doc: string, persisted: PersistedDoc): void {
    const fault = this.carried.get(doc) ?? null;
    this.carried.delete(doc);
    this.links.make({
      doc,
      host: this.host,
      room: this.room(doc),
      persisted,
      device: this.registry.device.deviceId,
      heads: this.registry.syncedHeads(doc) ?? [],
      notes: isIndex(doc) ? null : this.registry.noteLedger(doc, doc),
      fault,
    });
  }

  private ticketFailed(link: SyncLink, e: AppError): void {
    if (link.stopped && e.code !== "sync.revoked") return;
    switch (e.code) {
      case "sync.revoked":
        void this.markRevoked();
        return;
      case "sync.unauthorized":
      case "keychain.missing":
        this.stopAll(this.raised("unauthorized", null, e));
        return;
      case "sync.unknown_account":
        this.stopAll(this.raised("unknown-account", null, e));
        return;
      case "sync.lapsed":
        this.stopAll({ ...this.fault("lapsed", null, FAULT.lapsed), cause: e.code, said: saidPlainly(FAULT.lapsed) });
        return;
      case "keychain.unavailable":
      case "keychain.io":
        this.stopAll(this.raised("keychain", null, e));
        return;
      case "sync.update_required":
        this.stopAll(this.raised("failed", null, e));
        return;
      case "sync.not_configured":
        this.stopAll(this.raised("not-configured", null, e));
        return;
      case "sync.io":
        this.stopAll(this.lost(e));
        return;
      case "sync.gone":
        if (isIndex(link.doc)) this.stopAll(this.raised("failed", null, e));
        else this.erase(link);
        return;
      case "sync.rate_limited": {
        const wait = rateWait(e.message);
        if (wait === null) {
          this.stopDoc(link, this.raised("failed", link.doc, e));
          return;
        }
        this.setFault(link, this.raised("limited", link.doc, e));
        this.links.schedule(link, wait);
        this.emit();
        return;
      }
      case "sync.http":
        this.setFault(link, link.fault?.code === "unreachable" ? { ...link.fault, ...raisedBy(e) } : this.raised("unreachable", link.doc, e));
        this.links.backOff(link);
        this.emit();
        return;
      default:
        this.stopDoc(link, this.raised("failed", link.doc, e));
    }
  }

  private setFault(link: SyncLink, fault: Fault): void {
    link.fault = graver(link.fault, fault);
  }

  private confirmed(link: SyncLink, asked: Asked): void {
    link.waiting.cover(asked.heads);
    void this.registry.setSynced(link.doc, asked);
  }

  private unreachable(link: SyncLink): void {
    if (link.fault?.code !== "unreachable") this.setFault(link, this.fault("unreachable", link.doc, null));
  }

  private warm(): void {
    if (this.warming) {
      this.rewarm = true;
      return;
    }
    this.warming = true;
    this.rewarm = false;
    void this.registry.warm().then(
      () => {
        this.warming = false;
        if (this.rewarm) this.warm();
      },
      (e: unknown) => {
        this.warming = false;
        throw e;
      },
    );
  }

  private onStatus(link: SyncLink, status: ProviderStatus): void {
    if (status === "connected" && (link.fault?.code === "unreachable" || link.fault?.code === "limited")) link.fault = null;
    this.emit();
  }

  private onSynced(link: SyncLink, on: boolean): void {
    if (on) {
      if (link.fault?.code === "store-failed" || link.fault?.code === "unreachable" || link.fault?.code === "limited") link.fault = null;
      if (!isIndex(link.doc)) this.warm();
    }
    this.emit();
  }

  private onClose(link: SyncLink, ev: { code: number; reason: string }): void {
    switch (ev.code) {
      case 4403:
        void this.markRevoked();
        return;
      case 4402:
        this.stopAll(this.fault("lapsed", null, FAULT.lapsed));
        return;
      case 4410:
        if (isIndex(link.doc)) this.stopAll(this.fault("failed", null, FAULT.indexGone));
        else this.erase(link);
        return;
      case 4413:
        this.stopDoc(link, ev.reason === ACCOUNT_FULL ? this.fault("account-full", link.doc, FAULT.accountFull) : this.fault("too-large", link.doc, this.tooLargeText(link.doc)));
        return;
      case 1007:
        this.stopDoc(link, this.fault("rejected", link.doc, this.rejectedText(link.doc)));
        return;
      case 1011:
      case 4500:
        this.stopDoc(link, this.fault("store-failed", link.doc, this.storeText(link.doc)));
        return;
      default:
        if (link.status === "connected") return;
        this.unreachable(link);
        this.emit();
    }
  }

  private planName(doc: string): string | null {
    return this.registry.plans().find((p) => p.id === doc)?.name ?? null;
  }

  private tooLargeText(doc: string): string {
    if (isIndex(doc)) return FAULT.tooLargeIndex;
    return holdsPlan(this.registry, doc) ? FAULT.tooLargeHeld : FAULT.tooLargeMissing;
  }

  private rejectedText(doc: string): string {
    const name = isIndex(doc) ? null : this.planName(doc);
    return FAULT.rejected(name);
  }

  private storeText(doc: string): string {
    if (isIndex(doc)) return FAULT.storeIndex;
    const name = this.planName(doc);
    return FAULT.store(name);
  }

  private stopDoc(link: SyncLink, fault: Fault): void {
    this.setFault(link, fault);
    this.links.halt(link);
    this.emit();
  }

  private stopAll(fault: Fault): void {
    this.global = fault;
    this.links.all().forEach((l) => {
      if (!l.stopped) this.links.halt(l);
    });
    this.emit();
  }

  private erase(link: SyncLink): void {
    this.links.drop(link);
    this.emit();
    if (this.registry.isClosed()) return;
    void this.registry.markGone(link.doc);
  }

  ownRoom(doc: string): OwnRoom | null {
    const link = this.links.get(doc);
    if (this.space === null) return null;
    const synced = link !== undefined && this.links.settled(link) && !link.stopped && this.global === null && this.deps.online();
    const fault = this.global ?? link?.fault ?? null;
    return { host: this.host, room: this.room(doc), synced, message: fault === null ? null : faultWhole(fault), fault: fault?.code ?? null, halted: this.global === null && link?.stopped === true };
  }

  size(doc: string): PlanSize {
    const link = this.links.get(doc);
    if (link?.fault?.code === "too-large") return "full";
    return link?.near === true ? "near" : "fine";
  }

  capRefused(doc: string): boolean {
    return this.links.get(doc)?.fault?.cause === "sync.too_many_plans";
  }

  retryCapped(): void {
    if (this.global !== null || this.revokedLatch) return;
    this.links
      .all()
      .filter((l) => !l.dead && l.fault?.cause === "sync.too_many_plans")
      .forEach((l) => {
        l.fault = null;
        l.stopped = false;
        l.attempt = 0;
        this.links.connect(l);
      });
    this.emit();
  }

  private teardown(): void {
    this.gen += 1;
    this.running = false;
    this.offs.splice(0).forEach((off) => off());
    this.links.all().forEach((l) => {
      if (l.fault?.code === "store-failed") this.carried.set(l.doc, l.fault);
      this.links.drop(l);
    });
    this.loading = new Set();
    this.space = null;
    this.global = null;
    this.indexFault = null;
    this.attached = false;
    this.attaching = false;
  }
}

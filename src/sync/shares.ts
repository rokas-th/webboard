import type * as Y from "yjs";
import { Refused } from "../actions/intents";
import type { ActionId } from "../log/types";
import { notifyEach } from "../services/clock";
import { worded } from "../services/appError";
import { errorWhole, saidPlainly, wordedAround } from "../services/errorSaid";
import {
  AppError,
  shareAuthors,
  shareAuthorsHeld,
  shareClaim,
  shareClearEndedTokens,
  shareForget,
  shareList,
  shareRemoveMember,
  shareTicket,
  shareView,
  type GuestRole,
  type Membership,
  type OwnerMembership,
  type ShareInvite,
  type ShareMember,
  type ShareRole,
  type ShareStage,
  type ShareState,
} from "../services/ipc";
import type { PersistedDoc } from "../store/persist";
import { isPlanId, isShareId } from "../store/plan-id";
import { PlanGone, RegistryClosed, type Registry } from "../store/registry";
import { shareOffered } from "./offered";
import { SHARE_TEXT } from "../ui/share/text";
import { AuthorBook, parseAuthors } from "./authors";
import { raisedBy } from "./faultSaid";
import { backOffMs, Links, ticketOf, type Asked, type Link, type PlanSize } from "./link";
import { ACCOUNT_FULL, graver, outranksOffline, type ErrorCode, type Fault, type OwnRooms, type SyncState } from "./manager";
import { LIST, OwnShares, type OwnStart, type OwnWork, type ShareFault, type StopRisk, type StopRiskKind } from "./owned";
import type { ProviderFactory, ProviderStatus } from "./provider";
import { LATER_MS, rateWait } from "./rateWait";
import { readBack, unsentIn, type ReadBack } from "./readBack";
import type { Ended } from "./shareFlow";

export interface ShareManagerDeps {
  factory: ProviderFactory;
  registry: Registry;
  own: OwnRooms;
  online: () => boolean;
  onlineChange: (cb: () => void) => () => void;
  awake: (cb: () => void) => () => void;
  now: () => number;
}

type ShareLink = Link<Fault>;
type Over = Exclude<ShareState, "live">;

interface Connection {
  confirmed: boolean;
  tries: number;
  timer: ReturnType<typeof setTimeout> | null;
  reading: ReadBack | null;
}

export type Unsent = number | "unknown";
export type ShareSyncState = SyncState<Unsent>;

export interface GuestView {
  role: GuestRole;
  members: readonly ShareMember[];
}

export interface OwnerView {
  role: "owner";
  members: readonly ShareMember[];
  invites: readonly ShareInvite[];
}

const STATES: readonly ShareState[] = ["live", "removed", "device-removed", "ended"];
const STAGES: readonly ShareStage[] = ["filling", "shared", "ending"];
const GUEST_ROLES: readonly GuestRole[] = ["editor", "viewer"];
const ROLES: readonly ShareRole[] = ["owner", ...GUEST_ROLES];

const ENDS: ReadonlyMap<string, Over> = new Map([
  ["share.access_ended", "removed"],
  ["share.revoked", "device-removed"],
  ["share.ended", "ended"],
]);

export const endsShare = (code: string): boolean => ENDS.has(code);

const FAULTS: ReadonlyMap<string, ErrorCode> = new Map([
  ["share.lapsed", "lapsed"],
  ["share.rate_limited", "limited"],
  ["share.http", "unreachable"],
  ["share.readback", "unreachable"],
  ["share.unauthorized", "unauthorized"],
  ["keychain.missing", "unauthorized"],
  ["keychain.unavailable", "keychain"],
  ["keychain.io", "keychain"],
  ["share.io", "local-failed"],
  ["share.corrupt", "local-failed"],
]);

const bad = (cmd: string): AppError => new AppError("ipc.shape", `${cmd} answered an unexpected shape`);

function parseMembership(raw: unknown, cmd: string): Membership {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("server" in raw) ||
    typeof raw.server !== "string" ||
    !("shareId" in raw) ||
    typeof raw.shareId !== "string" ||
    !isShareId(raw.shareId) ||
    !("plan" in raw) ||
    typeof raw.plan !== "string" ||
    !isPlanId(raw.plan) ||
    !("memberId" in raw) ||
    typeof raw.memberId !== "string" ||
    !("deviceId" in raw) ||
    typeof raw.deviceId !== "string" ||
    !("state" in raw) ||
    !("kind" in raw)
  ) {
    throw bad(cmd);
  }
  const state = STATES.find((s) => s === raw.state);
  if (state === undefined) throw bad(cmd);
  const base = { server: raw.server, shareId: raw.shareId, plan: raw.plan, memberId: raw.memberId, deviceId: raw.deviceId, state };
  if (raw.kind === "guest" && "role" in raw) {
    const role = GUEST_ROLES.find((r) => r === raw.role);
    const named = "ownerName" in raw ? raw.ownerName : undefined;
    if (named !== undefined && typeof named !== "string") throw bad(cmd);
    if (role !== undefined) return { ...base, kind: "guest", role, ...(named === undefined ? {} : { ownerName: named }) };
  }
  if (raw.kind === "owner" && "space" in raw && typeof raw.space === "string" && "stage" in raw) {
    const stage = STAGES.find((s) => s === raw.stage);
    if (stage !== undefined) return { ...base, kind: "owner", space: raw.space, stage };
  }
  throw bad(cmd);
}

function parseShares(raw: unknown): readonly Membership[] {
  if (!Array.isArray(raw)) throw bad("share_list");
  return raw.map((m) => parseMembership(m, "share_list"));
}

export async function checkShares(): Promise<void> {
  if (!shareOffered()) return;
  try {
    await shareList();
  } catch (e) {
    if (!(e instanceof AppError) || e.code === "share.corrupt") throw e;
    console.error(e);
  }
}

const isDevice = (raw: unknown): raw is ShareMember["devices"][number] =>
  typeof raw === "object" &&
  raw !== null &&
  "id" in raw &&
  typeof raw.id === "string" &&
  "name" in raw &&
  typeof raw.name === "string" &&
  "lastSeenAt" in raw &&
  typeof raw.lastSeenAt === "number";

const isMember = (raw: unknown): raw is ShareMember =>
  typeof raw === "object" &&
  raw !== null &&
  "id" in raw &&
  typeof raw.id === "string" &&
  "name" in raw &&
  typeof raw.name === "string" &&
  "role" in raw &&
  ROLES.some((r) => r === raw.role) &&
  "devices" in raw &&
  Array.isArray(raw.devices) &&
  raw.devices.every(isDevice) &&
  "removed" in raw &&
  typeof raw.removed === "boolean";

function parseGuestView(raw: unknown): GuestView {
  if (typeof raw !== "object" || raw === null || !("role" in raw) || !("members" in raw) || !Array.isArray(raw.members) || !raw.members.every(isMember)) {
    throw bad("share_view");
  }
  const role = GUEST_ROLES.find((r) => r === raw.role);
  if (role === undefined) throw bad("share_view");
  return { role, members: raw.members };
}

const isInvite = (raw: unknown): raw is ShareInvite =>
  typeof raw === "object" &&
  raw !== null &&
  "id" in raw &&
  typeof raw.id === "string" &&
  "kind" in raw &&
  (raw.kind === "person" || raw.kind === "device") &&
  "role" in raw &&
  (raw.role === null || ROLES.some((r) => r === raw.role)) &&
  "name" in raw &&
  (raw.name === null || typeof raw.name === "string") &&
  "member" in raw &&
  (raw.member === null || typeof raw.member === "string") &&
  "expiresAt" in raw &&
  typeof raw.expiresAt === "number";

function parseOwnerView(raw: unknown): OwnerView {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("role" in raw) ||
    raw.role !== "owner" ||
    !("members" in raw) ||
    !Array.isArray(raw.members) ||
    !raw.members.every(isMember) ||
    !("invites" in raw) ||
    !Array.isArray(raw.invites) ||
    !raw.invites.every(isInvite)
  ) {
    throw bad("share_view");
  }
  return { role: "owner", members: raw.members, invites: raw.invites };
}

function parseOwner(raw: unknown, cmd: string): OwnerMembership {
  const m = parseMembership(raw, cmd);
  if (m.kind !== "owner") throw bad(cmd);
  return m;
}

const roomOf = (m: Membership): string => `${m.shareId}.${m.plan}`;

export class ShareManager {
  private readonly deps: ShareManagerDeps;
  private readonly links: Links<Fault>;
  private readonly subscribers = new Set<() => void>();
  private readonly connections = new Map<ShareLink, Connection>();
  private readonly uncertain = new Map<string, string | null>();
  private readonly measured = new Map<string, number>();
  private readonly kept = new Map<string, Unsent>();
  private turns = new Map<string, Promise<void>>();
  private readonly shown = new Map<string, ShareSyncState>();
  private readonly counts = new Map<string, number>();
  private readonly countFaults = new Map<string, string>();
  private readonly mine: OwnShares;
  private readonly lapsed = new Set<string>();
  private loading = new Set<string>();
  private offs: (() => void)[] = [];
  private shares: readonly Membership[] = [];
  private unread: AppError | null = null;
  private keyKept: AppError | null = null;
  private asked = false;
  private listTries = 0;
  private listTimer: ReturnType<typeof setTimeout> | null = null;
  private changes = 0;
  private gen = 0;
  private running = false;

  constructor(deps: ShareManagerDeps) {
    this.deps = deps;
    this.mine = new OwnShares({
      factory: deps.factory,
      registry: deps.registry,
      own: deps.own,
      online: () => deps.online(),
      now: () => deps.now(),
      ready: () => this.running && this.asked && this.unread === null,
      owned: () => this.shares.filter((s) => s.kind === "owner"),
      link: (shareId) => this.links.get(shareId),
      settled: (link) => this.links.settled(link),
      relink: (shareId) => this.retry(shareId),
      roomOf,
      parse: parseOwner,
      inTurn: (keys, work) => this.inTurn(keys, work),
      put: (m) => this.put(m),
      remove: (shareId) => this.remove(shareId),
      changed: () => this.emit(),
    });
    this.links = new Links<Fault>({
      factory: deps.factory,
      now: () => deps.now(),
      ticketCommand: "share_ticket",
      ticket: (shareId) => shareTicket(shareId),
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

  private emit(): void {
    this.changes += 1;
    notifyEach(this.subscribers);
    this.mine.tick();
  }

  private put(m: OwnerMembership): void {
    const at = this.shares.findIndex((s) => s.shareId === m.shareId);
    this.take(at === -1 ? [...this.shares, m] : this.shares.map((s, i) => (i === at ? m : s)));
    this.publish();
  }

  private remove(shareId: string): void {
    this.shares = this.shares.filter((s) => s.shareId !== shareId);
    [this.uncertain, this.measured, this.kept, this.shown, this.counts, this.countFaults].forEach((m) => m.delete(shareId));
    this.publish();
  }

  version(): number {
    return this.changes;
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
    this.offs.push(this.deps.onlineChange(() => this.emit()));
    this.offs.push(this.deps.awake(() => this.links.wake()));
    this.offs.push(
      this.deps.own.subscribe(() => {
        this.resume();
        this.emit();
      }),
    );
    this.offs.push(
      this.registry.subscribe(() => {
        if (gen !== this.gen) return;
        this.scan();
        this.emit();
      }),
    );
    await this.readList();
  }

  stop(): void {
    this.teardown();
    this.emit();
  }

  private resume(): void {
    this.shares.forEach((m) => {
      if (m.kind !== "owner") return;
      const own = this.deps.own.ownRoom(m.plan);
      if (own?.fault === "lapsed") this.lapsed.add(m.shareId);
      if (own?.synced !== true || !this.lapsed.delete(m.shareId)) return;
      const link = this.links.get(m.shareId);
      if (link?.fault?.code === "lapsed" && !link.stopped) this.links.schedule(link, 0);
    });
  }

  async refresh(): Promise<void> {
    const failed = await this.readList();
    if (failed !== null) throw failed;
  }

  private async readList(): Promise<AppError | null> {
    if (!this.running) throw new Error("The share manager is not running");
    const gen = this.gen;
    return this.inTurn([LIST, ...this.shares.map((s) => s.shareId)], async () => {
      if (gen !== this.gen) return null;
      let shares: readonly Membership[];
      try {
        shares = parseShares(await shareList());
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        if (gen !== this.gen) return e;
        this.unread = e;
        this.asked = true;
        this.readListLater();
        this.emit();
        return e;
      }
      if (gen !== this.gen || this.registry.isClosed()) return null;
      this.unread = null;
      this.asked = true;
      this.listRead();
      this.take(shares);
      this.publish();
      await this.clearKeys(gen);
      return null;
    });
  }

  private readListLater(): void {
    if (this.listTimer !== null) clearTimeout(this.listTimer);
    this.listTimer = setTimeout(() => {
      this.listTimer = null;
      void this.readList();
    }, backOffMs(this.listTries));
    this.listTries += 1;
  }

  private listRead(): void {
    if (this.listTimer !== null) clearTimeout(this.listTimer);
    this.listTimer = null;
    this.listTries = 0;
  }

  private async clearKeys(gen: number): Promise<void> {
    let kept: AppError | null = null;
    try {
      await shareClearEndedTokens();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      kept = e;
    }
    if (gen !== this.gen || kept?.message === this.keyKept?.message) return;
    this.keyKept = kept;
    this.emit();
  }

  async join(server: string, code: string, deviceName: string): Promise<string> {
    const m = parseMembership(await shareClaim(server, code, deviceName), "share_claim");
    if (this.registry.plans().some((p) => p.id === m.plan)) return this.giveBack(m);
    try {
      await this.refresh();
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      throw wordedAround(e.code, SHARE_TEXT.joinedUnread, e);
    }
    if (!this.registry.plans().some((p) => p.id === m.shareId)) throw new Refused(SHARE_TEXT.joinedUnlisted);
    return m.shareId;
  }

  private async giveBack(m: Membership): Promise<never> {
    const left = await this.inTurn([LIST, m.shareId], async () => {
      let failed: AppError | null = null;
      try {
        await shareRemoveMember(m.shareId, m.memberId);
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        failed = e;
      }
      await shareForget(m.shareId);
      return failed;
    });
    if (this.shares.some((s) => s.shareId === m.shareId)) await this.readList();
    throw left === null ? worded("share.own_plan", SHARE_TEXT.ownPlan, left) : wordedAround("share.own_plan", SHARE_TEXT.ownPlanLeft, left);
  }

  private async noticingTheEnd<T>(ask: () => Promise<T>): Promise<T> {
    const gen = this.gen;
    try {
      return await ask();
    } catch (e) {
      if (e instanceof AppError && this.endOf(e) !== null && gen === this.gen) await this.readList();
      throw e;
    }
  }

  async view(shareId: string): Promise<GuestView> {
    const gen = this.gen;
    const seen = await this.noticingTheEnd(async () => parseGuestView(await shareView(shareId)));
    if (gen === this.gen && this.learnOwner(shareId, seen)) this.publish();
    return seen;
  }

  async ownView(shareId: string): Promise<OwnerView> {
    const gen = this.gen;
    const seen = await this.noticingTheEnd(async () => parseOwnerView(await shareView(shareId)));
    const count = seen.members.filter((m) => !m.removed).length;
    if (gen !== this.gen || (this.counts.get(shareId) === count && !this.countFaults.has(shareId))) return seen;
    this.counts.set(shareId, count);
    this.countFaults.delete(shareId);
    this.emit();
    return seen;
  }

  authors(shareId: string): Promise<AuthorBook> {
    return this.noticingTheEnd(async () => new AuthorBook(parseAuthors(await shareAuthors(shareId), "share_authors")));
  }

  async authorsHeld(shareId: string): Promise<AuthorBook | null> {
    const held = await shareAuthorsHeld(shareId);
    return held === null ? null : new AuthorBook(parseAuthors(held, "share_authors_held"));
  }

  unsent(shareId: string, id: ActionId): boolean {
    return this.links.get(shareId)?.waiting.waits(id) ?? false;
  }

  private async count(shareId: string): Promise<void> {
    const gen = this.gen;
    try {
      await this.ownView(shareId);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (gen !== this.gen) return;
      this.countFaults.set(shareId, errorWhole(e));
      this.emit();
    }
  }

  people(shareId: string): number | null {
    return this.counts.get(shareId) ?? null;
  }

  peopleFault(shareId: string): string | null {
    return this.countFaults.get(shareId) ?? null;
  }

  share(plan: string, ownerName: string): Promise<void> {
    return this.mine.share(plan, ownerName);
  }

  stopSharing(shareId: string, accepted: readonly StopRiskKind[] = []): Promise<Ended> {
    return this.mine.stop(shareId, accepted);
  }

  stopRisks(shareId: string): readonly StopRisk[] {
    return this.mine.stopRisks(shareId);
  }

  starting(plan: string): OwnStart | null {
    return this.mine.starting(plan);
  }

  cancelStart(plan: string): void {
    this.mine.cancelStart(plan);
  }

  trouble(plan: string): readonly string[] {
    return this.mine.trouble(plan);
  }

  tryAgain(plan: string): void {
    this.mine.retry(plan);
  }

  shareAgain(shareId: string): void {
    this.mine.again(shareId);
  }

  work(shareId: string): OwnWork | null {
    return this.mine.work(shareId);
  }

  async leave(shareId: string): Promise<void> {
    await shareRemoveMember(shareId, this.membershipOf(shareId).memberId);
    await this.removeCopy(shareId);
  }

  retry(shareId: string): void {
    const link = this.links.get(shareId);
    if (link === undefined || !link.stopped) return;
    this.drop(link);
    this.scan();
    this.emit();
  }

  stopped(shareId: string): boolean {
    return this.links.get(shareId)?.stopped === true;
  }

  size(shareId: string): PlanSize {
    const link = this.links.get(shareId);
    if (link?.fault?.code === "too-large") return "full";
    return link?.near === true ? "near" : "fine";
  }

  private learnOwner(shareId: string, seen: GuestView): boolean {
    const owner = seen.members.find((m) => m.role === "owner");
    if (owner === undefined || this.ownerName(shareId) === owner.name) return false;
    this.shares = this.shares.map((s) => (s.shareId === shareId && s.kind === "guest" ? { ...s, ownerName: owner.name } : s));
    return true;
  }

  ownerName(shareId: string): string | null {
    const m = this.shares.find((s) => s.shareId === shareId);
    return m?.kind === "guest" ? (m.ownerName ?? null) : null;
  }

  async removeCopy(shareId: string): Promise<void> {
    const gen = this.gen;
    try {
      await this.inTurn([LIST, shareId], async () => {
        if (this.unread !== null || this.shares.some((s) => s.shareId === shareId)) await shareForget(shareId);
        this.shares = this.shares.filter((s) => s.shareId !== shareId);
        [this.uncertain, this.measured, this.kept, this.shown].forEach((m) => m.delete(shareId));
        this.publish();
        await this.registry.removeGuestCopy(shareId);
      });
    } catch (e) {
      if (gen === this.gen && this.running) void this.readList();
      throw e;
    }
  }

  listError(): AppError | null {
    return this.unread;
  }

  asking(): boolean {
    return !this.asked;
  }

  faults(): readonly string[] {
    return this.faultLines().map((f) => f.text);
  }

  faultLines(): readonly ShareFault[] {
    const general = [
      ...(this.unread === null ? [] : [errorWhole(this.unread)]),
      ...(this.keyKept === null ? [] : [SHARE_TEXT.keyKept(errorWhole(this.keyKept))]),
      ...(this.registry.strayShareCopies().length > 0 ? [SHARE_TEXT.strayInSpace] : []),
    ];
    return [...general.map((text) => ({ text, opens: null, retries: null })), ...this.mine.faults()];
  }

  waiting(shareId: string): Unsent {
    const kept = this.kept.get(shareId);
    if (kept !== undefined) return kept;
    const m = this.shares.find((s) => s.shareId === shareId);
    const link = this.links.get(shareId);
    if (m === undefined || link === undefined || this.uncertain.has(shareId)) return "unknown";
    if (m.kind === "guest" && m.role === "viewer") return this.measured.get(shareId) ?? "unknown";
    return this.links.unsent(link);
  }

  state(shareId: string): ShareSyncState {
    const next = this.compute(shareId);
    const last = this.shown.get(shareId);
    if (last !== undefined && JSON.stringify(next) === JSON.stringify(last)) return last;
    this.shown.set(shareId, next);
    return next;
  }

  private compute(shareId: string): ShareSyncState {
    const m = this.shares.find((s) => s.shareId === shareId);
    if (!this.running || m === undefined || m.state !== "live") return { kind: "off" };
    const link = this.links.get(shareId);
    if (link === undefined) return this.deps.online() ? { kind: "syncing" } : { kind: "offline", waiting: "unknown" };
    const waiting = this.waiting(shareId);
    const fault = link.fault;
    if (fault !== null && outranksOffline(fault.code)) return { kind: "error", ...fault, waiting };
    if (!this.deps.online()) return { kind: "offline", waiting };
    if (fault !== null) return { kind: "error", ...fault, waiting };
    if (this.registry.openSessions().some((s) => s.view().plan.id === this.docOf(m) && s.view().pending > 0)) return { kind: "receiving" };
    return this.links.settled(link) ? { kind: "synced" } : { kind: "syncing" };
  }

  private docOf(m: Membership): string {
    return m.kind === "guest" ? m.shareId : m.plan;
  }

  memberId(shareId: string): string | null {
    return this.shares.find((s) => s.shareId === shareId)?.memberId ?? null;
  }

  private membershipOf(shareId: string): Membership {
    const m = this.shares.find((s) => s.shareId === shareId);
    if (m === undefined) throw new Error(`Share ${shareId} has no membership on this computer`);
    return m;
  }

  private membership(link: ShareLink): Membership {
    return this.membershipOf(link.doc);
  }

  private publish(): void {
    this.registry.setShares(this.shares, new Map(this.uncertain));
  }

  private scan(): void {
    const listed = new Map(this.registry.plans().flatMap((p) => (p.share?.state === "live" ? [[p.share.id, p.id]] : [])));
    this.links
      .all()
      .filter((l) => {
        const doc = listed.get(l.doc);
        return doc === undefined || this.registry.reloading(doc);
      })
      .forEach((l) => this.drop(l));
    listed.forEach((doc, shareId) => {
      if (this.loading.has(shareId) || this.registry.failures().has(doc) || this.registry.reloading(doc)) return;
      this.load(shareId, doc);
    });
  }

  private load(shareId: string, doc: string): void {
    const gen = this.gen;
    const loading = this.loading;
    loading.add(shareId);
    void this.registry.doc(doc).then(
      (d) => {
        loading.delete(shareId);
        if (gen !== this.gen || this.registry.reloading(doc)) return;
        const m = this.shares.find((s) => s.shareId === shareId);
        if (m === undefined || m.state !== "live") return;
        const link = this.links.get(shareId);
        if (link?.persisted === d) return;
        if (link !== undefined) this.drop(link);
        this.makeLink(m, d);
        this.emit();
      },
      (e: unknown) => {
        loading.delete(shareId);
        if (e instanceof AppError && this.registry.failures().get(doc) === e) return;
        if (gen !== this.gen && e instanceof RegistryClosed) return;
        if (e instanceof PlanGone) return;
        throw e;
      },
    );
  }

  private makeLink(m: Membership, persisted: PersistedDoc): void {
    const room = roomOf(m);
    this.links.make({
      doc: m.shareId,
      host: new URL(m.server).host,
      room,
      persisted,
      device: this.registry.device.deviceId,
      heads: this.registry.syncedHeads(room) ?? [],
      notes: this.registry.noteLedger(this.docOf(m), room),
      fault: null,
    });
  }

  private fault(link: ShareLink, code: ErrorCode, message: string | null): Fault {
    return { code, since: this.deps.now(), doc: this.docOf(this.membership(link)), message, cause: null, op: null };
  }

  private stopLink(link: ShareLink, fault: Fault): void {
    link.fault = graver(link.fault, fault);
    this.disconnected(link);
    this.links.halt(link);
    this.emit();
  }

  private endOf(e: AppError): Over | null {
    return ENDS.get(e.code) ?? null;
  }

  private faultFor(link: ShareLink, e: AppError): Fault {
    const code = FAULTS.get(e.code) ?? "failed";
    if (code === "unreachable" && link.fault?.code === "unreachable") return { ...link.fault, ...raisedBy(e) };
    const words = code === "lapsed" ? { message: SHARE_TEXT.lapsed, cause: e.code, said: saidPlainly(SHARE_TEXT.lapsed) } : raisedBy(e);
    return { ...this.fault(link, code, null), ...words };
  }

  private checkFailed(link: ShareLink, e: AppError): void {
    const why = errorWhole(e);
    if (!this.uncertain.has(link.doc) || this.uncertain.get(link.doc) === why) return;
    this.uncertain.set(link.doc, why);
    this.publish();
  }

  private ticketFailed(link: ShareLink, e: AppError): void {
    if (link.stopped) return;
    const end = this.endOf(e);
    if (end !== null) {
      void this.inTurn([link.doc], async () => {
        if (this.links.get(link.doc) === link) this.over(link, end);
      });
      return;
    }
    const fault = this.faultFor(link, e);
    this.checkFailed(link, e);
    const wait = fault.code === "lapsed" ? LATER_MS : fault.code === "limited" ? rateWait(e.message) : null;
    if (wait === null && fault.code !== "unreachable") {
      this.stopLink(link, fault);
      if (fault.code === "keychain") void this.readList();
      return;
    }
    link.fault = graver(link.fault, fault);
    if (wait === null) this.links.backOff(link);
    else this.links.schedule(link, wait);
    this.emit();
  }

  private askAgain(link: ShareLink, connection: Connection, e: AppError, again: () => void): void {
    const end = this.endOf(e);
    if (end !== null) {
      this.over(link, end);
      return;
    }
    const fault = this.faultFor(link, e);
    const wait = fault.code === "lapsed" ? LATER_MS : fault.code === "limited" ? rateWait(e.message) : null;
    link.fault = graver(link.fault, fault);
    connection.timer = setTimeout(again, wait ?? backOffMs(connection.tries));
    connection.tries += 1;
    this.checkFailed(link, e);
    this.emit();
  }

  private over(link: ShareLink, state: Over): void {
    this.uncertainEnd(link);
    this.take(this.shares.map((s) => (s.shareId === link.doc ? { ...s, state } : s)));
    this.drop(link);
    this.publish();
  }

  private uncertainEnd(link: ShareLink): void {
    if (this.uncertain.has(link.doc)) this.kept.set(link.doc, "unknown");
    this.uncertain.delete(link.doc);
  }

  private take(shares: readonly Membership[]): void {
    shares.forEach((s) => {
      if (s.state === "live") this.kept.delete(s.shareId);
      else if (!this.kept.has(s.shareId)) this.kept.set(s.shareId, this.waiting(s.shareId));
    });
    this.shares = shares;
  }

  private inTurn<T>(keys: readonly string[], work: () => Promise<T>): Promise<T> {
    const before = keys.map((k) => this.turns.get(k) ?? Promise.resolve());
    const run = Promise.all(before).then(work);
    const settled = run.then(
      () => undefined,
      () => undefined,
    );
    keys.forEach((k) => this.turns.set(k, settled));
    return run;
  }

  private confirmed(link: ShareLink, asked: Asked): void {
    const m = this.membership(link);
    if (m.kind === "guest" && (m.role === "viewer" || this.connections.get(link)?.confirmed !== true)) return;
    link.waiting.cover(asked.heads);
    void this.registry.setSynced(roomOf(m), asked);
  }

  private unreachable(link: ShareLink): void {
    if (link.fault?.code !== "unreachable") link.fault = graver(link.fault, this.fault(link, "unreachable", null));
  }

  private onStatus(link: ShareLink, status: ProviderStatus): void {
    this.disconnected(link);
    if (status === "connected") {
      if (link.fault?.code === "unreachable" || link.fault?.code === "limited" || link.fault?.code === "lapsed") link.fault = null;
      if (this.membership(link).kind === "guest") {
        const connection: Connection = { confirmed: false, tries: 0, timer: null, reading: null };
        this.connections.set(link, connection);
        void this.learnRole(link, connection);
      } else {
        void this.count(link.doc);
      }
    }
    this.emit();
  }

  private disconnected(link: ShareLink): void {
    const connection = this.connections.get(link);
    if (connection === undefined) return;
    if (connection.timer !== null) clearTimeout(connection.timer);
    this.connections.delete(link);
    connection.reading?.cancel();
  }

  private async learnRole(link: ShareLink, connection: Connection): Promise<void> {
    connection.timer = null;
    await this.inTurn([link.doc], async () => {
      if (this.connections.get(link) !== connection) return;
      let seen: GuestView;
      try {
        seen = parseGuestView(await shareView(link.doc));
      } catch (e) {
        if (!(e instanceof AppError)) throw e;
        if (this.connections.get(link) === connection) this.askAgain(link, connection, e, () => void this.learnRole(link, connection));
        return;
      }
      if (this.connections.get(link) !== connection) return;
      const role = seen.role;
      this.learnOwner(link.doc, seen);
      connection.confirmed = true;
      connection.tries = 0;
      link.fault = null;
      this.uncertain.delete(link.doc);
      if (role === "editor") this.measured.delete(link.doc);
      this.take(this.shares.map((s) => (s.shareId === link.doc && s.kind === "guest" ? { ...s, role } : s)));
      this.links.confirm(link);
      if (role === "viewer" && !this.measured.has(link.doc)) void this.measure(link, connection);
      this.publish();
    });
  }

  private async measure(link: ShareLink, connection: Connection): Promise<void> {
    connection.timer = null;
    const m = this.membership(link);
    const reading = readBack({
      factory: this.deps.factory,
      host: new URL(m.server).host,
      room: roomOf(m),
      ticket: async () => ticketOf(await shareTicket(link.doc), "share_ticket"),
    });
    connection.reading = reading;
    let room: Y.Doc;
    try {
      room = await reading.done;
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (this.connections.get(link) !== connection) return;
      connection.reading = null;
      this.askAgain(link, connection, e, () => void this.measure(link, connection));
      return;
    }
    if (this.connections.get(link) !== connection) return;
    connection.reading = null;
    connection.tries = 0;
    link.fault = null;
    this.measured.set(link.doc, unsentIn(link.persisted.ydoc, room));
    this.emit();
  }

  private onSynced(link: ShareLink, on: boolean): void {
    if (on && link.fault?.code === "store-failed") link.fault = null;
    this.emit();
  }

  private onClose(link: ShareLink, ev: { code: number; reason: string }): void {
    switch (ev.code) {
      case 4402:
      case 4403:
      case 4410:
        return;
      case 4409:
        this.uncertain.set(link.doc, null);
        this.measured.delete(link.doc);
        this.publish();
        return;
      case 4413:
        this.stopLink(link, ev.reason === ACCOUNT_FULL ? this.fault(link, "account-full", SHARE_TEXT.accountFull) : this.fault(link, "too-large", SHARE_TEXT.tooLarge));
        return;
      case 1007:
        this.stopLink(link, this.fault(link, "rejected", SHARE_TEXT.rejected));
        return;
      case 1011:
      case 4500:
        this.stopLink(link, this.fault(link, "store-failed", SHARE_TEXT.store));
        return;
      default:
        if (link.status === "connected") return;
        this.unreachable(link);
        this.emit();
    }
  }

  private drop(link: ShareLink): void {
    this.disconnected(link);
    this.links.drop(link);
  }

  private teardown(): void {
    this.gen += 1;
    this.running = false;
    this.mine.reset();
    this.offs.splice(0).forEach((off) => off());
    this.links.all().forEach((l) => this.drop(l));
    this.lapsed.clear();
    this.loading = new Set();
    this.turns = new Map();
    this.unread = null;
    this.keyKept = null;
    this.asked = false;
    this.listRead();
  }
}

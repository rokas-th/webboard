import { notifyEach } from "../services/clock";
import { AppError, answerOf, LICENCE_CHANGED, licenceStatus, syncEntitlement, syncTurnOn, type Entitlement, type LicenceChanged } from "../services/ipc";
import { listened } from "../services/tabBar";
import { backOffMs } from "./link";
import type { SyncManager } from "./manager";

export interface LicenceView {
  read: boolean;
  entitlement: Entitlement | null;
  claimable: boolean;
  problems: readonly AppError[];
  unverified: number | null;
  pending: boolean;
  deaf: AppError | null;
  unsettled: AppError | null;
  refused: RefusedCommand | null;
  dateUnread: boolean;
}

export interface RefusedCommand {
  lines: readonly string[];
  buying: boolean;
  unfinished: boolean;
  newAccount: boolean;
}

const UNREAD: LicenceView = { read: false, entitlement: null, claimable: false, problems: [], unverified: null, pending: false, deaf: null, unsettled: null, refused: null, dateUnread: false };

const UNREAD_AFTER = 3;

export const NOT_SIGNED_IN: readonly string[] = ["sync.unknown_account", "sync.unauthorized", "keychain.missing"];

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

export const syncHeld = (e: Entitlement | null): boolean => e !== null && e.products.webboard !== undefined;

export function parseLicenceChanged(x: unknown): Exclude<LicenceChanged, { kind: "posted" }> | { kind: "posted" } {
  if (record(x)) {
    if (x.kind === "posted" && record(x.entitlement)) return { kind: "posted" };
    if (x.kind === "unclaimed" && typeof x.productId === "string") return { kind: "unclaimed", productId: x.productId };
    if (x.kind === "failed" && typeof x.code === "string" && typeof x.message === "string") return { kind: "failed", code: x.code, message: x.message };
  }
  throw new AppError("ipc.shape", `${LICENCE_CHANGED} carried ${answerOf(x)}, which is not posted, unclaimed or failed`);
}

async function attempt<T>(work: () => Promise<T>, problems: AppError[]): Promise<T | null> {
  try {
    return await work();
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    problems.push(e);
    return null;
  }
}

export class Licence {
  private readonly manager: SyncManager;
  private readonly sells: boolean;
  private readonly subscribers = new Set<() => void>();
  private now: LicenceView = UNREAD;
  private gen = 0;
  private off: (() => void) | null = null;
  private session = 0;
  private lapseRead = false;
  private again: ReturnType<typeof setTimeout> | null = null;

  constructor(manager: SyncManager, sells: boolean) {
    this.manager = manager;
    this.sells = sells;
  }

  view(): LicenceView {
    return this.now;
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  private put(next: LicenceView): void {
    this.now = next;
    notifyEach(this.subscribers);
  }

  setPending(pending: boolean): void {
    this.put({ ...this.now, pending });
  }

  refuse(refused: RefusedCommand | null): void {
    this.put({ ...this.now, refused });
  }

  private async listen(): Promise<void> {
    const session = this.session;
    const problems: AppError[] = [];
    const off = await attempt(() => listened(LICENCE_CHANGED, (payload) => void this.changed(payload)), problems);
    if (session !== this.session) {
      off?.();
      return;
    }
    this.off = off;
    this.put({ ...this.now, deaf: problems[0] ?? null });
  }

  watch(started: Promise<void>): () => void {
    this.session += 1;
    const session = this.session;
    const leave = this.manager.subscribe(() => this.followLapse());
    if (!this.sells) {
      return () => {
        this.session += 1;
        this.gen += 1;
        leave();
        this.forgetLapse();
      };
    }
    void Promise.all([started, this.listen()]).then(async () => {
      if (session === this.session && this.sellsHere()) await this.read();
    });
    return () => {
      this.session += 1;
      this.gen += 1;
      leave();
      this.forgetLapse();
      this.off?.();
      this.off = null;
    };
  }

  private sellsHere(): boolean {
    const joined = this.manager.joined();
    return joined !== null && (joined.space === null || joined.space.account !== undefined);
  }

  private followLapse(): void {
    const state = this.manager.state();
    if (state.kind === "synced" || state.kind === "receiving") this.lapseOver();
    if (!this.lapsed() || this.lapseRead) return;
    this.lapseRead = true;
    void this.readLapse(1);
  }

  private lapsed(): boolean {
    const state = this.manager.state();
    return state.kind === "error" && state.code === "lapsed";
  }

  private forgetLapse(): void {
    this.lapseRead = false;
    if (this.again !== null) clearTimeout(this.again);
    this.again = null;
  }

  private lapseOver(): void {
    if (!this.lapseRead) return;
    this.forgetLapse();
    if (syncHeld(this.now.entitlement)) {
      if (this.now.dateUnread) this.put({ ...this.now, dateUnread: false });
      return;
    }
    this.put({ ...this.now, entitlement: null, dateUnread: false, read: !this.sells });
    if (this.sells) void this.read();
  }

  private async readLapse(tries: number): Promise<void> {
    const session = this.session;
    await this.read();
    if (session !== this.session || !this.lapseRead) return;
    if (!this.lapsed()) {
      this.forgetLapse();
      return;
    }
    if (this.now.entitlement !== null || !this.hasAccount() || this.now.problems.some((e) => NOT_SIGNED_IN.includes(e.code))) return;
    if (tries >= UNREAD_AFTER && !this.now.dateUnread) this.put({ ...this.now, dateUnread: true });
    this.again = setTimeout(() => void this.readLapse(tries + 1), backOffMs(tries - 1));
  }

  private hasAccount(): boolean {
    const joined = this.manager.joined();
    return joined !== null && !joined.revoked && joined.space?.account !== undefined;
  }

  private async changed(payload: unknown): Promise<void> {
    const change = parseLicenceChanged(payload);
    if (change.kind === "posted") this.put({ ...this.now, unsettled: null, refused: null });
    if (change.kind === "failed") this.put({ ...this.now, unsettled: new AppError(change.code, change.message) });
    if (change.kind === "unclaimed") this.put({ ...this.now, claimable: true });
    await this.read();
  }

  async retry(): Promise<void> {
    this.put({ ...this.now, unsettled: null });
    if (this.now.deaf !== null) await this.listen();
    await this.read();
  }

  async read(): Promise<void> {
    this.gen += 1;
    const gen = this.gen;
    const problems: AppError[] = [];
    const status = this.sells ? await attempt(licenceStatus, problems) : null;
    if (gen !== this.gen) return;
    problems.push(...(status === null ? [] : status.failed).map(({ code, message }) => new AppError(code, message)));
    const account = this.hasAccount();
    const entitlement = status !== null ? status.entitlement : account ? await attempt(syncEntitlement, problems) : null;
    if (gen !== this.gen) return;
    if (problems.some((e) => e.code === "sync.revoked")) await this.manager.markRevoked();
    if (syncHeld(entitlement) && this.stopped()) {
      await attempt(async () => {
        await syncTurnOn();
        await this.manager.restart();
      }, problems);
      if (gen !== this.gen) return;
    }
    if (!this.sells) problems.forEach((e) => console.error(e));
    this.put({
      ...this.now,
      read: true,
      entitlement,
      claimable: status !== null ? status.claimable : this.now.claimable && !account,
      problems,
      unverified: status !== null ? status.unverified : this.now.unverified,
      pending: this.now.pending && account && !syncHeld(entitlement),
      dateUnread: this.now.dateUnread && entitlement === null,
    });
  }

  private stopped(): boolean {
    const joined = this.manager.joined();
    if (joined === null || joined.revoked || joined.space?.account === undefined) return false;
    return joined.space.syncOff === true || this.lapsed();
  }
}

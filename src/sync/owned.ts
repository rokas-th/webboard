import type * as Y from "yjs";
import { Refused } from "../actions/intents";
import type { PlanId } from "../domain/model";
import { AppError, shareAdopt, shareEnd, shareForget, shareStage, shareStart, shareTicket, syncTicket, type OwnerMembership } from "../services/ipc";
import { PlanGone, RegistryClosed, type Registry } from "../store/registry";
import { SHARE_TEXT } from "../ui/share/text";
import { backOffMs, rateWait, ticketOf, type Link } from "./link";
import type { Fault, OwnRooms } from "./manager";
import type { ProviderFactory } from "./provider";
import { readBack, type ReadBack } from "./readBack";
import { fillShare, HOLD_MS, stopShare, type Ended, type FlowClock } from "./shareFlow";

export interface OwnWork {
  doing: "share" | "stop";
  busy: boolean;
  error: string | null;
}

export interface OwnHost {
  factory: ProviderFactory;
  registry: Registry;
  own: OwnRooms;
  online(): boolean;
  now(): number;
  ready(): boolean;
  owned(): readonly OwnerMembership[];
  link(shareId: string): Link<Fault> | undefined;
  roomOf(m: OwnerMembership): string;
  parse(raw: unknown, cmd: string): OwnerMembership;
  inTurn<T>(keys: readonly string[], work: () => Promise<T>): Promise<T>;
  put(m: OwnerMembership): void;
  remove(shareId: string): void;
  changed(): void;
}

export const LIST = "list";

interface Try {
  running: boolean;
  tries: number;
  timer: ReturnType<typeof setTimeout> | null;
  plan: PlanId;
  error: string | null;
}

class Halted extends AppError {
  constructor() {
    super("share.halted", SHARE_TEXT.halted);
    this.name = "Halted";
  }
}

const SENTENCES: ReadonlyMap<string, string> = new Map([
  ["share.lapsed", SHARE_TEXT.ownLapsed],
  ["share.pending", SHARE_TEXT.pending],
]);

const LOUD: ReadonlySet<string> = new Set(["keychain", "unauthorized", "too-large", "rejected", "store-failed", "local-failed", "failed"]);

type Shown = AppError | Refused;

const shown = (e: unknown): e is Shown => e instanceof AppError || e instanceof Refused;

const sentenceOf = (e: Shown): string => (e instanceof AppError ? (SENTENCES.get(e.code) ?? e.message) : e.message);

const waitFor = (e: Shown, tries: number): number | null => {
  if (!(e instanceof AppError)) return null;
  if (e.code === "share.http" || e.code === "sync.http" || e.code === "share.pending") return backOffMs(tries);
  return e.code === "share.rate_limited" ? rateWait(e.message) : null;
};

export class OwnShares {
  private readonly jobs = new Map<string, OwnWork>();
  private readonly tries = new Map<string, Try>();
  private readonly readopted = new Set<string>();
  private readonly erasing = new Set<PlanId>();
  private readonly waiters = new Set<() => void>();
  private readonly halts = new Set<() => void>();
  private gen = 0;

  constructor(private readonly host: OwnHost) {}

  private get registry(): Registry {
    return this.host.registry;
  }

  reset(): void {
    this.gen += 1;
    [...this.halts].forEach((halt) => halt());
    this.tries.forEach((t) => {
      if (t.timer !== null) clearTimeout(t.timer);
    });
    this.tries.clear();
    this.jobs.clear();
    this.readopted.clear();
    this.erasing.clear();
  }

  tick(): void {
    [...this.waiters].forEach((check) => check());
    if (!this.host.ready() || this.registry.isClosed()) return;
    this.reconcile();
  }

  work(shareId: string): OwnWork | null {
    const job = this.jobs.get(shareId);
    if (job !== undefined) return job;
    const m = this.host.owned().find((s) => s.shareId === shareId);
    if (m === undefined || m.stage === "shared") return null;
    return { doing: m.stage === "ending" ? "stop" : "share", busy: false, error: null };
  }

  faults(): readonly string[] {
    const names = new Map(this.registry.plans().map((p) => [p.id, p.name]));
    const named = (plan: PlanId, text: string): string => SHARE_TEXT.ownFault(names.get(plan) ?? null, text);
    const owned = this.host.owned();
    return [
      ...[...this.tries.values()].flatMap((t) => (t.error === null ? [] : [named(t.plan, t.error)])),
      ...owned.flatMap((m) => {
        const job = this.jobs.get(m.shareId);
        return job === undefined || job.error === null ? [] : [named(m.plan, `${job.doing === "stop" ? SHARE_TEXT.stopUnfinished : SHARE_TEXT.shareUnfinished} ${job.error}`)];
      }),
      ...owned.flatMap((m) => {
        const fault = this.host.link(m.shareId)?.fault ?? null;
        return fault === null || !LOUD.has(fault.code) || fault.message === null ? [] : [named(m.plan, fault.message)];
      }),
      ...[...this.erasing].map((plan) => named(plan, SHARE_TEXT.erasing)),
    ];
  }

  async share(plan: PlanId, ownerName: string): Promise<void> {
    const gen = this.gen;
    const listing = this.registry.plans().find((p) => p.id === plan);
    if (listing === undefined || listing.trashed) throw new Refused(SHARE_TEXT.notListed);
    const failure = this.registry.failures().get(plan);
    if (failure !== undefined) throw failure;
    if (listing.space === null) this.registry.movePlanToSpace(plan);
    this.erasing.delete(plan);
    await this.ownSynced(plan, SHARE_TEXT.connectToShare);
    const m = await this.host.inTurn([LIST], async () => {
      this.alive(gen);
      const raw = await shareStart(plan, ownerName, this.registry.device.name).catch((e: unknown) => {
        throw e instanceof AppError ? new AppError(e.code, sentenceOf(e), e) : e;
      });
      const started = this.host.parse(raw, "share_start");
      this.alive(gen);
      this.jobs.set(started.shareId, { doing: "share", busy: true, error: null });
      this.host.put(started);
      return started;
    });
    this.runAlone(m, "share");
  }

  again(shareId: string): void {
    const m = this.find(shareId);
    this.runAlone(m, m.stage === "ending" ? "stop" : "share");
  }

  stop(shareId: string): Promise<Ended | null> {
    return this.run(this.find(shareId), "stop");
  }

  private find(shareId: string): OwnerMembership {
    const m = this.host.owned().find((s) => s.shareId === shareId);
    if (m === undefined) throw new Refused(SHARE_TEXT.notShared);
    return m;
  }

  private alive(gen: number): void {
    if (gen !== this.gen) throw new Halted();
  }

  private runAlone(m: OwnerMembership, doing: OwnWork["doing"]): void {
    void this.run(m, doing).then(
      (how) => {
        if (how !== "erasing") return;
        this.erasing.add(m.plan);
        this.host.changed();
      },
      (e: unknown) => {
        if (!shown(e)) throw e;
      },
    );
  }

  private async run(m: OwnerMembership, doing: OwnWork["doing"]): Promise<Ended | null> {
    const gen = this.gen;
    const id = m.shareId;
    this.jobs.set(id, { doing, busy: true, error: null });
    this.host.changed();
    try {
      const how = doing === "share" ? await this.fill(m, gen) : await this.end(m, gen);
      if (gen === this.gen) this.jobs.delete(id);
      return how;
    } catch (e) {
      if (gen === this.gen) {
        const begun = doing === "share" || this.host.owned().some((s) => s.shareId === id && s.stage === "ending");
        if (shown(e) && begun) this.jobs.set(id, { doing, busy: false, error: sentenceOf(e) });
        else this.jobs.delete(id);
      }
      throw e;
    } finally {
      if (gen === this.gen) this.host.changed();
    }
  }

  private async fill(m: OwnerMembership, gen: number): Promise<null> {
    const id = m.shareId;
    const local = await this.localDoc(m.plan, gen);
    await fillShare(local, {
      clock: this.clock,
      connected: () => this.shareSynced(id),
      readShare: (ms) => this.read(gen, new URL(m.server).host, this.host.roomOf(m), async () => ticketOf(await shareTicket(id), "share_ticket"), ms),
      mark: () => this.mark(m, gen),
      shared: () => this.setStage(m, "shared", gen),
    });
    return null;
  }

  private async end(m: OwnerMembership, gen: number): Promise<Ended> {
    const { shareId: id, plan } = m;
    const alone = m.stage === "filling" && this.registry.shareMarks().get(plan) !== id;
    const linked = alone || this.host.link(id)?.synced === true;
    if (!this.host.online() || this.host.own.ownRoom(plan)?.synced !== true || !linked) throw new Refused(SHARE_TEXT.connectToStop);
    const local = await this.localDoc(plan, gen);
    return stopShare(local, {
      clock: this.clock,
      readOwn: (ms) => {
        const own = this.host.own.ownRoom(plan);
        if (own === null) throw new Refused(SHARE_TEXT.connectToStop);
        return this.read(gen, own.host, own.room, async () => ticketOf(await syncTicket(plan), "sync_ticket"), ms);
      },
      ending: () => this.setStage(m, "ending", gen),
      end: () => this.endOnServer(id, gen),
      closed: () => this.until(() => this.host.link(id)?.status !== "connected", HOLD_MS, null),
      unmark: () => this.unmark(plan, id, gen),
      forget: () => this.forget(id, gen),
    });
  }

  private async endOnServer(id: string, gen: number): Promise<Ended> {
    this.alive(gen);
    try {
      await shareEnd(id);
      return "ended";
    } catch (e) {
      if (e instanceof AppError && e.code === "share.purge_pending") return "erasing";
      throw e;
    } finally {
      this.alive(gen);
    }
  }

  private async localDoc(plan: PlanId, gen: number): Promise<Y.Doc> {
    const doc = await this.registry.doc(plan).catch((e: unknown) => {
      if (e instanceof RegistryClosed) throw new Halted();
      if (e instanceof PlanGone) throw new Refused(SHARE_TEXT.notListed);
      throw e;
    });
    this.alive(gen);
    return doc.ydoc;
  }

  private async mark(m: OwnerMembership, gen: number): Promise<void> {
    this.alive(gen);
    if (this.registry.isGone(m.plan)) throw new Refused(SHARE_TEXT.notListed);
    await this.registry.markShared(m.plan, m.shareId);
    this.alive(gen);
  }

  private async unmark(plan: PlanId, id: string, gen: number): Promise<void> {
    this.alive(gen);
    await this.registry.unmarkShared(plan, id);
    this.alive(gen);
  }

  private setStage(m: OwnerMembership, stage: OwnerMembership["stage"], gen: number): Promise<void> {
    return this.host.inTurn([LIST, m.shareId], async () => {
      this.alive(gen);
      await shareStage(m.shareId, stage);
      this.alive(gen);
      const now = this.host.owned().find((s) => s.shareId === m.shareId);
      if (now !== undefined) this.host.put({ ...now, stage });
    });
  }

  private forget(id: string, gen: number): Promise<void> {
    return this.host.inTurn([LIST, id], async () => {
      this.alive(gen);
      await shareForget(id);
      this.alive(gen);
      this.host.remove(id);
    });
  }

  private async read(gen: number, host: string, room: string, ticket: () => Promise<string>, ms: number): Promise<Y.Doc> {
    this.alive(gen);
    const reading: ReadBack = readBack({ factory: this.host.factory, host, room, ticket, ms });
    const halt = (): void => reading.cancel();
    this.halts.add(halt);
    try {
      return await reading.done;
    } finally {
      this.halts.delete(halt);
      this.alive(gen);
    }
  }

  private readonly clock: FlowClock = {
    now: () => this.host.now(),
    wait: (ms) => this.until(() => false, ms, null),
  };

  private shareSynced(id: string): Promise<void> {
    return this.until(
      () => {
        const m = this.host.owned().find((s) => s.shareId === id);
        if (m === undefined || m.state !== "live") throw new Refused(SHARE_TEXT.notShared);
        const link = this.host.link(id);
        if (link === undefined) return false;
        if (link.fault !== null && (link.stopped || link.fault.code === "lapsed")) {
          throw new AppError(link.fault.cause ?? link.fault.code, link.fault.code === "lapsed" ? SHARE_TEXT.ownLapsed : (link.fault.message ?? SHARE_TEXT.connectToShare));
        }
        return link.synced;
      },
      HOLD_MS,
      () => new AppError("share.http", this.host.link(id)?.fault?.message ?? SHARE_TEXT.connectToShare),
    );
  }

  private ownSynced(plan: PlanId, late: string): Promise<void> {
    return this.until(
      () => {
        if (!this.host.online()) throw new Refused(late);
        return this.host.own.ownRoom(plan)?.synced === true;
      },
      HOLD_MS,
      () => new Refused(this.host.own.ownRoom(plan)?.message ?? late),
    );
  }

  private until(ok: () => boolean, ms: number, late: (() => Shown) | null): Promise<void> {
    return new Promise((resolve, reject) => {
      const settle = (run: () => void): void => {
        clearTimeout(timer);
        this.waiters.delete(check);
        this.halts.delete(halt);
        run();
      };
      const check = (): void => {
        let done: boolean;
        try {
          done = ok();
        } catch (e) {
          settle(() => reject(e));
          return;
        }
        if (done) settle(resolve);
      };
      const halt = (): void => settle(() => reject(new Halted()));
      const timer = setTimeout(() => settle(() => (late === null ? resolve() : reject(late()))), ms);
      this.waiters.add(check);
      this.halts.add(halt);
      check();
    });
  }

  private reconcile(): void {
    const space = this.registry.joinedSpace();
    if (space === null) return;
    const marks = this.registry.shareMarks();
    const owned = this.host.owned().filter((m) => m.space === space);
    owned.forEach((m) => this.settle(m, marks.get(m.plan) ?? null));
    marks.forEach((id, plan) => {
      if (!owned.some((m) => m.shareId === id)) this.attempt(id, plan, (gen) => this.adopt(id, plan, gen));
    });
    [...this.tries]
      .filter(([id, t]) => !t.running && !owned.some((m) => m.shareId === id) && marks.get(t.plan) !== id)
      .forEach(([id]) => this.forgetTry(id));
  }

  private forgetTry(id: string): void {
    const t = this.tries.get(id);
    if (t !== undefined && t.timer !== null) clearTimeout(t.timer);
    this.tries.delete(id);
  }

  private settle(m: OwnerMembership, mark: string | null): void {
    const { shareId: id, plan } = m;
    if (this.jobs.get(id)?.busy === true) return;
    if (m.state === "ended") {
      this.attempt(id, plan, (gen) => this.finish(plan, id, gen));
      return;
    }
    if (m.state !== "live") {
      this.attempt(id, plan, (gen) => this.reopen(m, gen));
      return;
    }
    if (this.registry.isGone(plan)) {
      this.attempt(id, plan, (gen) => this.endGone(plan, id, gen));
      return;
    }
    if (m.stage === "filling" && mark === id) {
      this.attempt(id, plan, async (gen) => {
        await this.setStage(m, "shared", gen);
        this.jobs.delete(id);
        return true;
      });
      return;
    }
    if (this.jobs.has(id) || !this.host.online()) return;
    if (m.stage === "filling") {
      this.runAlone(m, "share");
      return;
    }
    if (m.stage === "ending") {
      if (this.host.link(id)?.synced === true && this.host.own.ownRoom(plan)?.synced === true) this.runAlone(m, "stop");
      return;
    }
    if (mark !== id) this.attempt(id, plan, (gen) => this.check(m, gen));
    else if (this.tries.get(id)?.running === false) this.forgetTry(id);
  }

  private attempt(id: string, plan: PlanId, work: (gen: number) => Promise<boolean>): void {
    const held = this.tries.get(id);
    if (held !== undefined && (held.running || held.timer !== null || held.tries < 0)) return;
    if (!this.host.online()) return;
    const gen = this.gen;
    const t: Try = held ?? { running: false, tries: 0, timer: null, plan, error: null };
    t.running = true;
    this.tries.set(id, t);
    void work(gen).then(
      (settled) => {
        if (gen !== this.gen) return;
        t.running = false;
        if (settled) this.tries.delete(id);
        else t.tries = -1;
        this.host.changed();
      },
      (e: unknown) => {
        if (gen !== this.gen && shown(e)) return;
        if (!shown(e)) throw e;
        t.running = false;
        t.error = sentenceOf(e);
        const wait = waitFor(e, t.tries);
        t.tries = wait === null ? -1 : t.tries + 1;
        if (wait !== null) {
          t.timer = setTimeout(() => {
            t.timer = null;
            this.tick();
          }, wait);
        }
        this.host.changed();
      },
    );
  }

  private async finish(plan: PlanId, id: string, gen: number): Promise<boolean> {
    await this.unmark(plan, id, gen);
    await this.forget(id, gen);
    if (gen === this.gen) this.jobs.delete(id);
    return true;
  }

  private async endGone(plan: PlanId, id: string, gen: number): Promise<boolean> {
    await this.endOnServer(id, gen);
    return this.finish(plan, id, gen);
  }

  private async adopt(id: string, plan: PlanId, gen: number): Promise<boolean> {
    if (this.registry.isGone(plan) || !(await this.open(id, plan, gen))) await this.unmark(plan, id, gen);
    return true;
  }

  private async reopen(m: OwnerMembership, gen: number): Promise<boolean> {
    if (this.readopted.has(m.shareId)) throw new Refused(SHARE_TEXT.ownDeviceRemoved);
    if (!(await this.open(m.shareId, m.plan, gen))) return this.finish(m.plan, m.shareId, gen);
    this.readopted.add(m.shareId);
    return true;
  }

  private open(id: string, plan: PlanId, gen: number): Promise<boolean> {
    return this.host.inTurn([LIST, id], async () => {
      this.alive(gen);
      let raw: unknown;
      try {
        raw = await shareAdopt(id, plan, this.registry.device.name);
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== "share.ended") throw e;
        this.alive(gen);
        return false;
      }
      const m = this.host.parse(raw, "share_adopt");
      this.alive(gen);
      this.host.put(m);
      return true;
    });
  }

  private async check(m: OwnerMembership, gen: number): Promise<boolean> {
    try {
      ticketOf(await shareTicket(m.shareId), "share_ticket");
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== "share.ended") throw e;
      this.alive(gen);
      return this.finish(m.plan, m.shareId, gen);
    }
    this.alive(gen);
    const listed = this.registry.plans().some((p) => p.id === m.plan && p.space !== null);
    if (!listed || this.registry.shareMarks().has(m.plan)) return false;
    await this.mark(m, gen);
    return true;
  }
}

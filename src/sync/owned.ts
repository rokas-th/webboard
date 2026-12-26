import type * as Y from "yjs";
import { Refused } from "../actions/intents";
import type { PlanId } from "../domain/model";
import { WordedError, worded } from "../services/appError";
import { errorWhole } from "../services/errorSaid";
import { AppError, shareAdopt, shareEnd, shareForget, shareStage, shareStart, shareTicket, syncTicket, type OwnerMembership } from "../services/ipc";
import { PlanGone, RegistryClosed, type Registry } from "../store/registry";
import { SHARE_TEXT } from "../ui/share/text";
import { faultError, faultWhole, type FaultWords } from "./faultSaid";
import { ticketOf, type Link } from "./link";
import type { Fault, OwnRoom, OwnRooms } from "./manager";
import type { ProviderFactory } from "./provider";
import { LATER_MS, rateWait } from "./rateWait";
import { readBack, type ReadBack } from "./readBack";
import { fillShare, finishStop, HOLD_MS, readUntilThere, stopShare, type Ended, type FinishPorts, type FlowClock, type ReadRoom } from "./shareFlow";

export interface OwnWork {
  doing: "share" | "stop";
  busy: boolean;
  error: string | null;
}

export type StopRiskKind = "lapsed" | "unchecked" | "damaged" | "behind";

export interface StopRisk {
  kind: StopRiskKind;
  text: string;
}

export interface ShareFault {
  text: string;
  opens: PlanId | null;
  retries: PlanId | null;
}

export interface OwnStart {
  text: string;
  busy: boolean;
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
  settled(link: Link<Fault>): boolean;
  relink(shareId: string): void;
  roomOf(m: OwnerMembership): string;
  parse(raw: unknown, cmd: string): OwnerMembership;
  inTurn<T>(keys: readonly string[], work: () => Promise<T>): Promise<T>;
  put(m: OwnerMembership): void;
  remove(shareId: string): void;
  changed(): void;
}

export const LIST = "list";

const FIRST_MS = 1000;
const JOB_FIRST_MS = 5000;

type Timer = ReturnType<typeof setTimeout>;

class Halted extends WordedError {
  constructor() {
    super("share.halted", { text: SHARE_TEXT.halted, detail: null });
    this.name = "Halted";
  }
}

class Turn {
  over = false;
  readonly halts = new Set<() => void>();

  cancel(): void {
    this.over = true;
    [...this.halts].forEach((halt) => halt());
  }

  alive(): void {
    if (this.over) throw new Halted();
  }
}

interface Job extends OwnWork {
  turn: Turn;
  tries: number;
  timer: Timer | null;
  intent: boolean;
}

type Errand = "finish" | "reopen" | "gone" | "stage" | "key" | "check" | "adopt";

interface Try {
  errand: Errand;
  running: boolean;
  waited: boolean;
  tries: number;
  timer: Timer | null;
  plan: PlanId;
  error: string | null;
}

interface Start {
  ownerName: string;
  tries: number;
  timer: Timer | null;
  failed: boolean;
  text: string;
}

interface Erasing {
  tries: number;
  timer: Timer | null;
}

const SENTENCES: ReadonlyMap<string, string> = new Map([
  ["share.lapsed", SHARE_TEXT.ownLapsed],
  ["share.pending", SHARE_TEXT.pending],
  ["keychain.missing", SHARE_TEXT.ownKeyMissing],
]);

const LOUD: ReadonlySet<string> = new Set(["keychain", "unauthorized", "too-large", "account-full", "rejected", "store-failed", "local-failed", "failed"]);

type Shown = AppError | Refused;

const shown = (e: unknown): e is Shown => e instanceof AppError || e instanceof Refused;

const sayError = (e: AppError): AppError => {
  const own = SENTENCES.get(e.code);
  return own === undefined ? e : worded(e.code, own, e);
};

const notReady = (code: string, fault: FaultWords | null): AppError => (fault === null ? null : faultError(code, fault)) ?? worded(code, SHARE_TEXT.connectToShare);

const sentenceOf = (e: Shown): string => (e instanceof AppError ? (SENTENCES.get(e.code) ?? errorWhole(e)) : e.message);

const growing = (tries: number, first: number): number => Math.min(first * 2 ** tries, LATER_MS);

const waitFor = (e: Shown, tries: number, first: number): number => {
  const told = e instanceof AppError && (e.code === "share.pending" || e.code.endsWith(".rate_limited")) ? rateWait(e.message) : null;
  return told ?? growing(tries, first);
};

const clear = (held: { timer: Timer | null }): void => {
  if (held.timer !== null) clearTimeout(held.timer);
  held.timer = null;
};

export class OwnShares {
  private readonly jobs = new Map<string, Job>();
  private readonly tries = new Map<string, Try>();
  private readonly starts = new Map<PlanId, Start>();
  private readonly erasing = new Map<PlanId, Erasing>();
  private readonly reopened = new Map<string, number>();
  private readonly rekeyed = new Set<string>();
  private readonly waiters = new Set<() => void>();
  private readonly turns = new Set<Turn>();

  constructor(private readonly host: OwnHost) {}

  private get registry(): Registry {
    return this.host.registry;
  }

  reset(): void {
    [...this.turns].forEach((turn) => turn.cancel());
    this.turns.clear();
    [this.tries, this.jobs, this.starts, this.erasing].forEach((held) => {
      [...held.values()].forEach(clear);
      held.clear();
    });
    this.reopened.clear();
    this.rekeyed.clear();
  }

  tick(): void {
    [...this.waiters].forEach((check) => check());
    if (!this.host.ready() || this.registry.isClosed()) return;
    this.reconcile();
  }

  work(shareId: string): OwnWork | null {
    const job = this.jobs.get(shareId);
    if (job !== undefined) return { doing: job.doing, busy: job.busy, error: job.error };
    const m = this.held(shareId);
    if (m === undefined || m.stage === "shared") return null;
    return { doing: m.stage === "ending" ? "stop" : "share", busy: false, error: null };
  }

  starting(plan: PlanId): OwnStart | null {
    const start = this.starts.get(plan);
    return start === undefined ? null : { text: start.text, busy: start.timer === null };
  }

  cancelStart(plan: PlanId): void {
    const start = this.starts.get(plan);
    if (start === undefined || start.timer === null) return;
    this.dropStart(plan);
    this.host.changed();
  }

  trouble(plan: PlanId): readonly string[] {
    return [...this.tryFaults(), ...this.linkFaults()].filter((f) => f.plan === plan).map((f) => f.text);
  }

  faults(): readonly ShareFault[] {
    const listed = this.registry.plans();
    const names = new Map(listed.map((p) => [p.id, p.name]));
    const open = new Set(listed.filter((p) => !p.trashed).map((p) => p.id));
    const jobs = this.host.owned().flatMap((m) => {
      const job = this.jobs.get(m.shareId);
      return job === undefined || job.error === null ? [] : [{ plan: m.plan, text: `${job.doing === "stop" ? SHARE_TEXT.stopUnfinished : SHARE_TEXT.shareUnfinished} ${job.error}` }];
    });
    const starts = [...this.starts].flatMap(([plan, start]) => (start.failed ? [{ plan, text: `${SHARE_TEXT.shareUnfinished} ${start.text}` }] : []));
    const named = (plan: PlanId, text: string): string => SHARE_TEXT.ownFault(names.get(plan) ?? null, text);
    return [
      ...[...this.tryFaults(), ...jobs, ...starts, ...this.linkFaults()].map((f) => ({ text: named(f.plan, f.text), opens: open.has(f.plan) ? f.plan : null, retries: f.plan })),
      ...[...this.erasing.keys()].map((plan) => ({ text: named(plan, SHARE_TEXT.erasing), opens: null, retries: null })),
    ];
  }

  private tryFaults(): { plan: PlanId; text: string }[] {
    return [...this.tries.values()].flatMap((t) => (t.error === null ? [] : [{ plan: t.plan, text: t.error }]));
  }

  private linkFaults(): { plan: PlanId; text: string }[] {
    return this.host.owned().flatMap((m) => {
      const fault = this.host.link(m.shareId)?.fault ?? null;
      const told = (this.tries.get(m.shareId)?.error ?? this.jobs.get(m.shareId)?.error ?? null) !== null;
      if (told || fault === null || !LOUD.has(fault.code)) return [];
      const text = faultWhole(fault);
      return text === null ? [] : [{ plan: m.plan, text: fault.cause === "keychain.missing" ? SHARE_TEXT.ownKeyMissing : text }];
    });
  }

  stopRisks(shareId: string): readonly StopRisk[] {
    const m = this.held(shareId);
    if (m === undefined || m.stage === "ending" || this.unused(m) || this.jobs.get(shareId)?.intent === true) return [];
    const own = this.host.own.ownRoom(m.plan);
    return [
      ...(own?.fault === "lapsed" ? [{ kind: "lapsed" as const, text: SHARE_TEXT.stopLapsed }] : []),
      ...(own?.halted === true ? [{ kind: "unchecked" as const, text: SHARE_TEXT.stopUnchecked(own.message) }] : []),
      ...(this.damaged(m.plan) ? [{ kind: "damaged" as const, text: SHARE_TEXT.stopDamaged }] : []),
      ...(this.answers(shareId) ? [] : [{ kind: "behind" as const, text: SHARE_TEXT.stopBehind }]),
    ];
  }

  private answers(shareId: string): boolean {
    const link = this.host.link(shareId);
    return link !== undefined && this.host.settled(link);
  }

  async share(plan: PlanId, ownerName: string): Promise<void> {
    this.dropStart(plan);
    try {
      await this.begin(plan, ownerName);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (e.code === "share.pending") this.startLater(plan, ownerName, e, 0);
      throw sayError(e);
    }
  }

  private async begin(plan: PlanId, ownerName: string): Promise<void> {
    const listing = this.registry.plans().find((p) => p.id === plan);
    if (listing === undefined || listing.trashed) throw new Refused(SHARE_TEXT.notListed);
    const failure = this.registry.failures().get(plan);
    if (failure !== undefined) throw failure;
    const m = await this.inOwnTurn(async (turn) => {
      if (listing.space === null) this.registry.movePlanToSpace(plan);
      this.dropErasing(plan);
      await this.ownSynced(plan, SHARE_TEXT.connectToShare, turn);
      return this.host.inTurn([LIST], async () => {
        turn.alive();
        const raw = await shareStart(plan, ownerName, this.registry.device.name);
        const started = this.host.parse(raw, "share_start");
        turn.alive();
        this.jobs.set(started.shareId, { doing: "share", busy: true, error: null, turn, tries: 0, timer: null, intent: false });
        this.dropStart(plan);
        this.host.put(started);
        return started;
      });
    });
    this.runAlone(m, "share");
  }

  private startLater(plan: PlanId, ownerName: string, e: Shown, tries: number): void {
    const start: Start = {
      ownerName,
      tries: tries + 1,
      failed: !(e instanceof AppError && e.code === "share.pending"),
      text: sentenceOf(e),
      timer: setTimeout(() => {
        start.timer = null;
        this.startAgain(plan, start);
      }, waitFor(e, tries, JOB_FIRST_MS)),
    };
    this.starts.set(plan, start);
    this.host.changed();
  }

  private startAgain(plan: PlanId, start: Start): void {
    const listing = this.registry.plans().find((p) => p.id === plan);
    if (listing === undefined || listing.trashed) {
      this.dropStart(plan);
      this.host.changed();
      return;
    }
    this.host.changed();
    if (this.starts.get(plan) !== start) return;
    void this.begin(plan, start.ownerName).catch((e: unknown) => {
      if (!shown(e)) throw e;
      if (this.starts.get(plan) === start) this.startLater(plan, start.ownerName, e, start.tries);
    });
  }

  private dropStart(plan: PlanId): void {
    const start = this.starts.get(plan);
    if (start === undefined) return;
    clear(start);
    this.starts.delete(plan);
  }

  again(shareId: string): void {
    const m = this.find(shareId);
    const job = this.jobs.get(shareId);
    if (job?.busy === true) return;
    this.runAlone(m, job?.doing ?? (m.stage === "ending" ? "stop" : "share"));
  }

  retry(plan: PlanId): void {
    [...this.tries].filter(([, t]) => t.plan === plan && !t.running).forEach(([id]) => this.forgetTry(id));
    this.host
      .owned()
      .filter((m) => m.plan === plan)
      .forEach((m) => {
        this.reopened.delete(m.shareId);
        this.rekeyed.delete(m.shareId);
        this.host.relink(m.shareId);
        const job = this.jobs.get(m.shareId);
        if (job !== undefined && !job.busy) this.runAlone(m, job.doing);
      });
    const start = this.starts.get(plan);
    if (start !== undefined && start.timer !== null) {
      clear(start);
      this.startAgain(plan, start);
    }
    this.host.changed();
  }

  async stop(shareId: string, accepted: readonly StopRiskKind[]): Promise<Ended> {
    const m = this.find(shareId);
    const job = this.jobs.get(shareId);
    if (job?.busy === true && job.doing === "stop") throw new Refused(SHARE_TEXT.stopRunning);
    const how = await this.run(m, "stop", { accepted });
    if (how === null) throw new Error(`Stopping ${shareId} ended without an answer`);
    return how;
  }

  private held(shareId: string): OwnerMembership | undefined {
    return this.host.owned().find((s) => s.shareId === shareId);
  }

  private find(shareId: string): OwnerMembership {
    const m = this.held(shareId);
    if (m === undefined) throw new Refused(SHARE_TEXT.notShared);
    return m;
  }

  private unused(m: OwnerMembership): boolean {
    return m.stage === "filling" && this.registry.shareMarks().get(m.plan) !== m.shareId;
  }

  private damaged(plan: PlanId): boolean {
    return this.registry.failures().has(plan) && this.registry.plans().find((p) => p.id === plan)?.loaded !== true;
  }

  private async inOwnTurn<T>(work: (turn: Turn) => Promise<T>): Promise<T> {
    const turn = new Turn();
    this.turns.add(turn);
    try {
      return await work(turn);
    } finally {
      this.turns.delete(turn);
    }
  }

  private runAlone(m: OwnerMembership, doing: OwnWork["doing"], auto = false): void {
    void this.run(m, doing, { auto }).then(
      (how) => {
        if (how === "erasing") this.eraseLater(m.plan, m.shareId, 0);
      },
      (e: unknown) => {
        if (!shown(e)) throw e;
      },
    );
  }

  private run(m: OwnerMembership, doing: OwnWork["doing"], o: { auto?: boolean; accepted?: readonly StopRiskKind[] }): Promise<Ended | null> {
    const id = m.shareId;
    const before = this.jobs.get(id);
    if (before !== undefined) {
      clear(before);
      before.turn.cancel();
    }
    return this.inOwnTurn(async (turn) => {
      const same = before !== undefined && before.doing === doing ? before : null;
      const job: Job = {
        doing,
        busy: true,
        error: o.auto === true ? (same?.error ?? null) : null,
        turn,
        tries: o.auto === true ? (same?.tries ?? 0) : 0,
        timer: null,
        intent: same?.intent ?? false,
      };
      this.jobs.set(id, job);
      this.host.changed();
      try {
        const how = doing === "share" ? await this.fill(m, turn) : await this.end(m, job, o.accepted ?? []);
        if (this.jobs.get(id) === job) this.jobs.delete(id);
        return how;
      } catch (e) {
        if (this.jobs.get(id) === job) {
          const begun = doing === "share" || job.intent || this.held(id)?.stage === "ending";
          if (shown(e) && begun) this.runLater(job, e);
          else this.jobs.delete(id);
        }
        throw e;
      } finally {
        if (!turn.over) this.host.changed();
      }
    });
  }

  private runLater(job: Job, e: Shown): void {
    job.busy = false;
    job.error = sentenceOf(e);
    job.timer = setTimeout(() => {
      job.timer = null;
      this.tick();
    }, waitFor(e, job.tries, JOB_FIRST_MS));
    job.tries += 1;
  }

  private eraseLater(plan: PlanId, id: string, tries: number): void {
    this.dropErasing(plan);
    const held: Erasing = { tries, timer: null };
    held.timer = setTimeout(() => {
      held.timer = null;
      void this.inOwnTurn((turn) => this.endOnServer(id, turn)).then(
        (how) => {
          if (this.erasing.get(plan) !== held) return;
          if (how === "erasing") {
            this.eraseLater(plan, id, tries + 1);
            return;
          }
          this.erasing.delete(plan);
          this.host.changed();
        },
        (e: unknown) => {
          if (!shown(e)) throw e;
          if (this.erasing.get(plan) === held) this.eraseLater(plan, id, tries + 1);
        },
      );
    }, growing(tries, JOB_FIRST_MS));
    this.erasing.set(plan, held);
    this.host.changed();
  }

  private dropErasing(plan: PlanId): void {
    const held = this.erasing.get(plan);
    if (held === undefined) return;
    clear(held);
    this.erasing.delete(plan);
  }

  private async fill(m: OwnerMembership, turn: Turn): Promise<null> {
    const id = m.shareId;
    if (this.host.link(id)?.stopped === true) this.host.relink(id);
    const local = await this.localDoc(m.plan, turn);
    await fillShare(local, {
      clock: this.clock(turn),
      connected: () => this.shareSynced(id, turn),
      readShare: (ms) => this.read(turn, new URL(m.server).host, this.host.roomOf(m), async () => ticketOf(await shareTicket(id), "share_ticket"), ms),
      mark: () => this.mark(m, turn),
      shared: () => this.setStage(m, "shared", turn),
    });
    return null;
  }

  private async end(m: OwnerMembership, job: Job, accepted: readonly StopRiskKind[]): Promise<Ended> {
    const { shareId: id, plan } = m;
    const { turn } = job;
    const finish: FinishPorts = {
      end: () => this.endOnServer(id, turn),
      closed: () => this.until(() => this.host.link(id)?.status !== "connected", HOLD_MS, null, turn),
      unmark: () => this.unmark(plan, id, turn),
      forget: () => this.forget(id, turn),
    };
    const ending = (): Promise<void> => this.setStage(m, "ending", turn);
    if (m.stage === "ending") return finishStop(finish);
    if (job.intent || this.unused(m)) {
      job.intent = true;
      await ending();
      return finishStop(finish);
    }
    if (!this.host.online()) throw new Refused(SHARE_TEXT.connectToStop);
    const risks = this.stopRisks(id);
    const kinds = new Set(risks.map((r) => r.kind));
    if (kinds.has("lapsed") || kinds.has("unchecked")) {
      this.agreed(risks, accepted);
      await ending();
      return finishStop(finish);
    }
    const damaged = kinds.has("damaged");
    const own = this.host.own.ownRoom(plan);
    if (own === null || (damaged ? own.fault !== null : !own.synced)) throw new Refused(own?.message ?? SHARE_TEXT.connectToStop);
    this.agreed(risks, accepted);
    const readOwn = this.ownReader(plan, own, turn);
    if (damaged) {
      await readUntilThere(readOwn, this.clock(turn));
      await ending();
      return finishStop(finish);
    }
    return stopShare(await this.localDoc(plan, turn), { ...finish, clock: this.clock(turn), readOwn, ending });
  }

  private agreed(risks: readonly StopRisk[], accepted: readonly StopRiskKind[]): void {
    const fresh = risks.filter((r) => !accepted.includes(r.kind));
    if (fresh.length > 0) throw new Refused(fresh.map((r) => r.text).join(" "));
  }

  private ownReader(plan: PlanId, own: OwnRoom, turn: Turn): ReadRoom {
    return (ms) => this.read(turn, own.host, own.room, async () => ticketOf(await syncTicket(plan), "sync_ticket"), ms);
  }

  private async endOnServer(id: string, turn: Turn): Promise<Ended> {
    turn.alive();
    try {
      await shareEnd(id);
      return "ended";
    } catch (e) {
      if (e instanceof AppError && e.code === "share.purge_pending") return "erasing";
      if (e instanceof AppError && e.code === "share.wrong_share") return "ended";
      throw e;
    } finally {
      turn.alive();
    }
  }

  private async localDoc(plan: PlanId, turn: Turn): Promise<Y.Doc> {
    const doc = await this.registry.doc(plan).catch((e: unknown) => {
      if (e instanceof RegistryClosed) throw new Halted();
      if (e instanceof PlanGone) throw new Refused(SHARE_TEXT.notListed);
      throw e;
    });
    turn.alive();
    return doc.ydoc;
  }

  private async mark(m: OwnerMembership, turn: Turn): Promise<void> {
    turn.alive();
    if (this.registry.isGone(m.plan)) throw new Refused(SHARE_TEXT.notListed);
    await this.registry.markShared(m.plan, m.shareId);
    turn.alive();
  }

  private async unmark(plan: PlanId, id: string, turn: Turn): Promise<void> {
    turn.alive();
    await this.registry.unmarkShared(plan, id);
    turn.alive();
  }

  private setStage(m: OwnerMembership, stage: OwnerMembership["stage"], turn: Turn): Promise<void> {
    return this.host.inTurn([LIST, m.shareId], async () => {
      turn.alive();
      await shareStage(m.shareId, stage);
      turn.alive();
      const now = this.held(m.shareId);
      if (now !== undefined) this.host.put({ ...now, stage });
    });
  }

  private forget(id: string, turn: Turn): Promise<void> {
    return this.host.inTurn([LIST, id], async () => {
      turn.alive();
      await shareForget(id);
      turn.alive();
      this.host.remove(id);
    });
  }

  private async read(turn: Turn, host: string, room: string, ticket: () => Promise<string>, ms: number): Promise<Y.Doc> {
    turn.alive();
    const reading: ReadBack = readBack({ factory: this.host.factory, host, room, ticket, ms });
    const halt = (): void => reading.cancel();
    turn.halts.add(halt);
    try {
      return await reading.done;
    } finally {
      turn.halts.delete(halt);
      turn.alive();
    }
  }

  private clock(turn: Turn): FlowClock {
    return { now: () => this.host.now(), wait: (ms) => this.until(() => false, ms, null, turn) };
  }

  private shareSynced(id: string, turn: Turn): Promise<void> {
    return this.until(
      () => {
        const m = this.held(id);
        if (m === undefined || m.state !== "live") throw new Refused(SHARE_TEXT.notShared);
        const link = this.host.link(id);
        if (link === undefined) return false;
        if (link.fault !== null && (link.stopped || link.fault.code === "lapsed")) {
          const code = link.fault.cause ?? link.fault.code;
          throw link.fault.code === "lapsed" ? worded(code, SHARE_TEXT.ownLapsed) : notReady(code, link.fault);
        }
        return this.host.settled(link);
      },
      HOLD_MS,
      () => notReady("share.http", this.host.link(id)?.fault ?? null),
      turn,
    );
  }

  private ownSynced(plan: PlanId, late: string, turn: Turn): Promise<void> {
    return this.until(
      () => {
        if (!this.host.online()) throw new Refused(late);
        return this.host.own.ownRoom(plan)?.synced === true;
      },
      HOLD_MS,
      () => new Refused(this.host.own.ownRoom(plan)?.message ?? late),
      turn,
    );
  }

  private until(ok: () => boolean, ms: number, late: (() => Shown) | null, turn: Turn): Promise<void> {
    return new Promise((resolve, reject) => {
      const settle = (run: () => void): void => {
        clearTimeout(timer);
        this.waiters.delete(check);
        turn.halts.delete(halt);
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
      turn.halts.add(halt);
      if (turn.over) halt();
      else check();
    });
  }

  private reconcile(): void {
    const space = this.registry.joinedSpace();
    if (space === null) return;
    const marks = this.registry.shareMarks();
    const owned = this.host.owned().filter((m) => m.space === space);
    owned.filter((m) => m.state === "live").forEach((m) => this.dropStart(m.plan));
    owned.forEach((m) => this.settle(m, marks.get(m.plan) ?? null));
    marks.forEach((id, plan) => {
      if (!owned.some((m) => m.shareId === id)) this.attempt("adopt", id, plan, (turn) => this.adopt(id, plan, turn));
    });
    [...this.tries]
      .filter(([id, t]) => !t.running && !owned.some((m) => m.shareId === id) && marks.get(t.plan) !== id)
      .forEach(([id]) => this.forgetTry(id));
  }

  private forgetTry(id: string): void {
    const t = this.tries.get(id);
    if (t === undefined) return;
    clear(t);
    this.tries.delete(id);
  }

  private dropJob(id: string): void {
    const job = this.jobs.get(id);
    if (job === undefined) return;
    clear(job);
    this.jobs.delete(id);
  }

  private keyless(id: string): boolean {
    const link = this.host.link(id);
    return link?.stopped === true && link.fault?.cause === "keychain.missing" && !this.rekeyed.has(id);
  }

  private linkSettled(m: OwnerMembership): boolean {
    const link = this.host.link(m.shareId);
    return m.state !== "live" || this.damaged(m.plan) || (link !== undefined && (this.host.settled(link) || link.stopped || link.fault !== null));
  }

  private settle(m: OwnerMembership, mark: string | null): void {
    const { shareId: id, plan } = m;
    const job = this.jobs.get(id);
    if (job?.busy === true) return;
    if (m.state === "ended") {
      this.attempt("finish", id, plan, (turn) => this.finish(plan, id, turn));
      return;
    }
    if (this.registry.isGone(plan)) {
      this.attempt("gone", id, plan, (turn) => this.endGone(plan, id, turn));
      return;
    }
    const stopping = m.stage === "ending" || job?.doing === "stop";
    if (stopping) {
      this.forgetIdleTry(id);
      if (job?.timer == null && this.host.online() && (job !== undefined || this.linkSettled(m))) this.runAlone(m, "stop", true);
      return;
    }
    if (m.state !== "live") {
      this.attempt("reopen", id, plan, (turn, t) => this.reopen(m, turn, t));
      return;
    }
    if (m.stage === "filling" && mark === id) {
      this.attempt("stage", id, plan, async (turn) => {
        await this.setStage(m, "shared", turn);
        this.dropJob(id);
        return true;
      });
      return;
    }
    if (this.keyless(id)) {
      this.attempt("key", id, plan, (turn) => this.rekey(m, turn));
      return;
    }
    if (m.stage === "filling") {
      this.forgetIdleTry(id);
      if (job?.timer == null && this.host.online()) this.runAlone(m, "share", true);
      return;
    }
    if (mark !== id) this.attempt("check", id, plan, (turn) => this.check(m, turn));
    else this.forgetIdleTry(id);
  }

  private forgetIdleTry(id: string): void {
    if (this.tries.get(id)?.running === false) this.forgetTry(id);
  }

  private attempt(errand: Errand, id: string, plan: PlanId, work: (turn: Turn, t: Try) => Promise<boolean>): void {
    if (this.tries.get(id)?.errand !== errand) this.forgetIdleTry(id);
    const held = this.tries.get(id);
    if (held !== undefined && (held.running || held.timer !== null)) return;
    if (!this.host.online()) return;
    const t: Try = held ?? { errand, running: false, waited: false, tries: 0, timer: null, plan, error: null };
    t.running = true;
    this.tries.set(id, t);
    void this.inOwnTurn((turn) => work(turn, t)).then(
      (settled) => {
        if (this.tries.get(id) !== t) return;
        t.running = false;
        if (settled) {
          this.tries.delete(id);
        } else {
          t.error = null;
          this.attemptLater(t, growing(t.tries, FIRST_MS));
        }
        this.host.changed();
      },
      (e: unknown) => {
        if (!shown(e)) throw e;
        if (this.tries.get(id) !== t) return;
        t.running = false;
        t.error = sentenceOf(e);
        this.attemptLater(t, waitFor(e, t.tries, FIRST_MS));
        this.host.changed();
      },
    );
  }

  private attemptLater(t: Try, ms: number): void {
    t.tries += 1;
    t.timer = setTimeout(() => {
      t.timer = null;
      t.waited = true;
      this.tick();
    }, ms);
  }

  private async finish(plan: PlanId, id: string, turn: Turn): Promise<boolean> {
    await this.unmark(plan, id, turn);
    await this.forget(id, turn);
    this.dropJob(id);
    return true;
  }

  private async endGone(plan: PlanId, id: string, turn: Turn): Promise<boolean> {
    const how = await this.endOnServer(id, turn);
    await this.finish(plan, id, turn);
    if (how === "erasing") this.eraseLater(plan, id, 0);
    return true;
  }

  private async adopt(id: string, plan: PlanId, turn: Turn): Promise<boolean> {
    if (this.registry.isGone(plan) || !(await this.open(id, plan, turn))) await this.unmark(plan, id, turn);
    return true;
  }

  private async reopen(m: OwnerMembership, turn: Turn, t: Try): Promise<boolean> {
    const before = this.reopened.get(m.shareId) ?? 0;
    if (before > 0 && !t.waited) {
      t.tries = before - 1;
      throw new Refused(SHARE_TEXT.ownDeviceRemoved);
    }
    if (!(await this.open(m.shareId, m.plan, turn))) return this.finish(m.plan, m.shareId, turn);
    this.reopened.set(m.shareId, before + 1);
    return true;
  }

  private async rekey(m: OwnerMembership, turn: Turn): Promise<boolean> {
    if (!(await this.open(m.shareId, m.plan, turn))) return this.finish(m.plan, m.shareId, turn);
    this.rekeyed.add(m.shareId);
    this.host.relink(m.shareId);
    return true;
  }

  private open(id: string, plan: PlanId, turn: Turn): Promise<boolean> {
    return this.host.inTurn([LIST, id], async () => {
      turn.alive();
      let raw: unknown;
      try {
        raw = await shareAdopt(id, plan, this.registry.device.name);
      } catch (e) {
        if (!(e instanceof AppError) || e.code !== "share.ended") throw e;
        turn.alive();
        return false;
      }
      const m = this.host.parse(raw, "share_adopt");
      turn.alive();
      this.host.put(m);
      return true;
    });
  }

  private async check(m: OwnerMembership, turn: Turn): Promise<boolean> {
    try {
      ticketOf(await shareTicket(m.shareId), "share_ticket");
    } catch (e) {
      if (!(e instanceof AppError) || e.code !== "share.ended") throw e;
      turn.alive();
      return this.finish(m.plan, m.shareId, turn);
    }
    turn.alive();
    const listed = this.registry.plans().some((p) => p.id === m.plan && p.space !== null);
    if (!listed || this.registry.shareMarks().has(m.plan)) return false;
    await this.mark(m, turn);
    return true;
  }
}

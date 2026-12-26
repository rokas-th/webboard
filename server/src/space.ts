import { DurableObject } from 'cloudflare:workers';
import {
  appleSecrets,
  appleWrite,
  eventTime,
  PRODUCTION_APPLE,
  purchaseKey,
  RECHECK_MS,
  subscriptionStatus,
  type AppleDeps,
  type AppleSecrets,
  type AppleTransaction,
  type AppleWrite,
} from './apple';
import * as auth from './auth';
import type { Admission, DeviceEntry, DeviceInfo, EntitlementAnswer, Enrolled, Failure, Joined, JoinedBy, Linked, Result } from './auth';
import { directory, ORIGINAL_SPACE, roomOf, shareOfRoom, shareRoom, spaceOf } from './places';
import * as purchases from './purchases';
import type { AppleCheck, SourceInput } from './purchases';
import { dropRemoval, hasEnded, markOpened, markPending, pendingShares, removalsOf, sharesOf, unlistShare, type SharedPlan, type ShareRemoval } from './share-list';
import type { AuthorsPage, Erased } from './room';
import * as shares from './shares';
import type {
  InviteAsk,
  InviteIssued,
  MemberEdit,
  MemberState,
  NewShare,
  RoleChange,
  ShareAdmission,
  ShareAuthors,
  ShareEnd,
  ShareJoined,
  ShareOpened,
  ShareView,
  Standing,
} from './shares';
import { spansFrom } from './spans';
import { metaValue } from './sql';
import { isFull, noteBytes } from './usage';

const CLOSE_CHUNK = 50;
const PURGE_RETRY_MS = 60_000;
const AUTHOR_READS = 120;
const AUTHOR_READS_MS = 600_000;

function roomCloseFailed(untold: number): Failure {
  const plans = untold === 1 ? '1 plan was' : `${untold} plans were`;
  const those = untold === 1 ? 'that plan' : 'those plans';
  return {
    ok: false,
    status: 500,
    error: 'internal',
    message: `The device was removed, but ${plans} not told to close its connections. The server tries again in a minute, then less often, at least once an hour; until then the device keeps syncing ${those} while it stays connected.`,
  };
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  return Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
}

function roomRestoreFailed(untold: number): Failure {
  const plans = untold === 1 ? '1 plan was' : `${untold} plans were`;
  return {
    ok: false,
    status: 500,
    error: 'internal',
    message: `This device did not join: ${plans} not told to let it connect again. Join again.`,
  };
}

function eraseFailed(unerased: number): Failure {
  const plans = unerased === 1 ? '1 plan was' : `${unerased} plans were`;
  return {
    ok: false,
    status: 500,
    error: 'internal',
    message: `The account was not deleted: ${plans} not erased. Delete the account again.`,
  };
}

export interface RoomCalls {
  close(doc: string, deviceId: string): Promise<number>;
  restore(doc: string, deviceId: string): Promise<void>;
  purge(doc: string, erased: Erased): Promise<number>;
  lapse(doc: string): Promise<number>;
  role(doc: string, change: RoleChange): Promise<number>;
  authors(doc: string, after: number): Promise<AuthorsPage>;
}

export interface ShareCalls {
  standing(owner: string, shareId: string): Promise<Standing>;
  unlist(end: ShareEnd): Promise<void>;
  end(end: ShareEnd): Promise<boolean>;
  create(asked: NewShare): Promise<Result<ShareOpened>>;
  openDevice(shareId: string, owner: string, ownerDevice: string, deviceName: string): Promise<Result<ShareOpened>>;
  removeDevice(removal: ShareRemoval): Promise<{ closed: number; untold: number }>;
  endedFor(shareId: string, owner: string): Promise<boolean>;
  note(owner: string, doc: string, bytes: number): Promise<boolean>;
  forget(shareId: string): Promise<void>;
}

export class Space extends DurableObject<Env> {
  readonly rooms: RoomCalls = {
    close: (doc, deviceId) => roomOf(this.env, doc).closeDevice(deviceId),
    restore: (doc, deviceId) => roomOf(this.env, doc).restoreDevice(deviceId),
    purge: (doc, erased) => roomOf(this.env, doc).purge(erased),
    lapse: (doc) => roomOf(this.env, doc).lapse(),
    role: (doc, { member, change }) => roomOf(this.env, doc).changeRole(member, change),
    authors: async (doc, after) => {
      const { authors, from, next, more } = await roomOf(this.env, doc).authors(after);
      return { authors: authors.map(({ member, spans }) => ({ member, spans: spansFrom(spans) })), from, next, more };
    },
  };

  readonly shares: ShareCalls = {
    standing: (owner, shareId) => spaceOf(this.env, owner).shareStanding(shareId),
    unlist: ({ owner, shareId }) => spaceOf(this.env, owner).unlistShare(shareId),
    end: (end) => spaceOf(this.env, end.shareId).endShareFor(end),
    create: async (asked) => ({ ...(await spaceOf(this.env, asked.shareId).createShare(asked)) }),
    openDevice: async (shareId, owner, ownerDevice, deviceName) => ({
      ...(await spaceOf(this.env, shareId).openOwnerDevice(owner, ownerDevice, deviceName)),
    }),
    removeDevice: ({ share, device }) => spaceOf(this.env, share).removeOwnerDevice(device),
    endedFor: (shareId, owner) => spaceOf(this.env, shareId).isEndedFor(owner),
    note: (owner, doc, bytes) => spaceOf(this.env, owner).noteBytes(doc, bytes),
    forget: (shareId) => directory(this.env).forgetShare(shareId),
  };

  apple: AppleDeps = PRODUCTION_APPLE;

  appleKeys = (): Result<AppleSecrets> => appleSecrets(this.env);

  private readonly queues = new Map<string, Promise<void>>();

  private readonly authorReads = new Map<string, number[]>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    void ctx.blockConcurrencyWhile(async () => auth.schema(ctx.storage.sql));
  }

  async enrol(secret: string, deviceId: string, deviceName: string, ip: string): Promise<Result<Enrolled>> {
    return this.serialised(deviceId, async () =>
      this.readmit(await auth.enrol(this.ctx.storage, Date.now(), this.env.SETUP_SECRET, secret, deviceId, deviceName, ip)),
    );
  }

  async pairCode(token: string): Promise<Result<{ code: string; expiresAt: number }>> {
    return auth.pairCode(this.ctx.storage, Date.now(), token);
  }

  async claim(code: string, deviceId: string, deviceName: string, ip: string): Promise<Result<Enrolled>> {
    return this.serialised(deviceId, async () =>
      this.readmit(await auth.claim(this.ctx.storage, Date.now(), code, deviceId, deviceName, ip)),
    );
  }

  async ticket(token: string, doc: string): Promise<Result<{ ticket: string; expiresAt: number }>> {
    return auth.ticket(this.ctx.storage, Date.now(), token, doc);
  }

  async consumeTicket(ticket: string, doc: string): Promise<Result<{ deviceId: string; full?: true }>> {
    const consumed = await auth.consumeTicket(this.ctx.storage, Date.now(), ticket, doc);
    return consumed.ok && isFull(this.ctx.storage.sql) ? { ok: true, value: { ...consumed.value, full: true } } : consumed;
  }

  async noteBytes(doc: string, bytes: number): Promise<boolean> {
    return this.ctx.storage.transactionSync(() => {
      const { sql } = this.ctx.storage;
      if (!purchases.isAccount(sql) || auth.isErasing(sql)) {
        return false;
      }
      const share = shareOfRoom(doc);
      if (share === null ? !auth.isPurged(sql, doc) : this.listed(share) !== undefined) {
        noteBytes(sql, doc, bytes);
      }
      return isFull(sql);
    });
  }

  async noteShareBytes(doc: string, bytes: number): Promise<boolean> {
    const owner = shares.liveOwner(this.ctx.storage);
    return owner === null || owner === ORIGINAL_SPACE ? false : this.shares.note(owner, doc, bytes);
  }

  async devices(token: string): Promise<Result<{ devices: DeviceEntry[] }>> {
    return auth.devices(this.ctx.storage, Date.now(), token);
  }

  async removeDevice(token: string, id: string): Promise<Result<{ closed: number }>> {
    return this.serialised(id, async (): Promise<Result<{ closed: number }>> => {
      const removed = await auth.removeDevice(this.ctx.storage, Date.now(), token, id);
      if (!removed.ok) {
        return removed;
      }
      const own = await this.tell(id, removed.value.joins, true);
      const shared = await this.tellShares(id);
      await this.renewLink();
      await this.arm();
      const untold = own.untold + shared.untold;
      return untold > 0 ? roomCloseFailed(untold) : { ok: true, value: { closed: own.closed + shared.closed } };
    });
  }

  async purgePlan(token: string, doc: string): Promise<Result<{ closed: number }>> {
    const purged = await auth.purgePlan(this.ctx.storage, Date.now(), token, doc);
    if (!purged.ok) {
      return purged;
    }
    await this.arm();
    const erased = await this.erase(purged.value.device, doc);
    const unended = await this.endShares(this.account(), auth.purgedShares(this.ctx.storage.sql));
    if (erased === null || unended > 0) {
      return auth.PURGE_PENDING;
    }
    return { ok: true, value: { closed: erased } };
  }

  async isAccount(): Promise<boolean> {
    return purchases.isAccount(this.ctx.storage.sql);
  }

  async createAccount(accountId: string, linkId: string, device: DeviceInfo, openBy: number): Promise<Result<Linked>> {
    return this.serialised(device.id, async () => {
      if (Date.now() > openBy) {
        return auth.OPENED_LATE;
      }
      const created = await this.linked(await auth.createAccount(this.ctx.storage, Date.now(), accountId, linkId, device));
      await this.arm();
      return created;
    });
  }

  async entitlement(token: string, dated: boolean): Promise<Result<EntitlementAnswer>> {
    return auth.entitlementFor(this.ctx.storage, Date.now(), token, dated);
  }

  async recordSource(input: SourceInput, now: number): Promise<'stored' | 'stale'> {
    const outcome = this.ctx.storage.transactionSync(() => purchases.writeSource(this.ctx.storage.sql, now, input));
    await this.review(now);
    return outcome;
  }

  async applyApple(write: AppleWrite, now: number, by: purchases.WrittenBy): Promise<purchases.AppleOutcome> {
    const outcome = this.ctx.storage.transactionSync(() => purchases.writeApple(this.ctx.storage.sql, now, write, by));
    await this.review(now);
    return outcome;
  }

  async releasePurchase(id: string, deviceId: string, used: boolean, chosen: boolean): Promise<Result<null>> {
    const now = Date.now();
    const refusal = this.ctx.storage.transactionSync((): Failure | null => {
      const sql = this.ctx.storage.sql;
      const refused = auth.releasable(sql, now, deviceId, used, chosen);
      if (refused === null) {
        purchases.releaseSource(sql, now, id);
      }
      return refused;
    });
    if (refusal !== null) {
      return refusal;
    }
    await this.review(now);
    return { ok: true, value: null };
  }

  async recheckApple(transaction: AppleTransaction, now: number): Promise<purchases.RecheckOutcome> {
    const { originalTransactionId, environment, bundleId } = transaction;
    const outcome = this.ctx.storage.transactionSync(() =>
      purchases.recheckSoon(this.ctx.storage.sql, now, purchaseKey(originalTransactionId), environment, bundleId),
    );
    await this.arm(now);
    return outcome;
  }

  private async reconcile(now: number): Promise<void> {
    if (!purchases.isAccount(this.ctx.storage.sql) || metaValue(this.ctx.storage.sql, 'erasing') !== null) {
      return;
    }
    const due = purchases.appleChecks(this.ctx.storage.sql).filter((check) => check.due <= now);
    await due.reduce<Promise<void>>(async (done, check) => {
      await done;
      try {
        await this.reconcileOne(check, now);
      } catch (error) {
        console.error(`Space: Apple reconcile of ${check.id} failed`, error);
        this.postpone(check, now);
      }
    }, Promise.resolve());
  }

  private postpone(check: AppleCheck, now: number): void {
    if (purchases.isPlanned(this.ctx.storage.sql, check.id)) {
      purchases.scheduleCheck(this.ctx.storage.sql, check.id, check.environment, check.bundleId, now + RECHECK_MS);
    }
  }

  private async reconcileOne(check: AppleCheck, now: number): Promise<void> {
    const postpone = (): void => this.postpone(check, now);
    const secrets = this.appleKeys();
    if (!secrets.ok) {
      console.error(`Space: Apple reconcile of ${check.id} cannot ask the App Store: ${secrets.message}`);
      postpone();
      return;
    }
    const answered = await subscriptionStatus(this.apple, secrets.value, check.environment, check.bundleId, check.originalTransactionId, now);
    if (!answered.ok) {
      console.error(`Space: Apple reconcile of ${check.id} was refused: ${answered.error}: ${answered.message}`);
      postpone();
      return;
    }
    const pair = answered.value;
    if (pair === null) {
      postpone();
      return;
    }
    this.ctx.storage.transactionSync(() => {
      if (!purchases.isPlanned(this.ctx.storage.sql, check.id)) {
        return;
      }
      const outcome = purchases.writeApple(this.ctx.storage.sql, now, appleWrite(pair, now, eventTime(pair), null, true), 'holder');
      if (outcome !== 'stored') {
        postpone();
      }
    });
  }

  async review(now: number): Promise<void> {
    await this.reconcile(now);
    const step = this.ctx.storage.transactionSync(() => purchases.reviewStep(this.ctx.storage.sql, now));
    if (step.kind === 'erase') {
      if ((await this.finishErase(auth.beginLapseErase(this.ctx.storage, now))) === 0) {
        return;
      }
    }
    if (step.kind === 'close') {
      const settled = await this.inChunks(step.rooms, (doc) => this.rooms.lapse(doc));
      if (this.logFailures('lapse', step.account, step.rooms, settled) === 0) {
        purchases.markRoomsClosed(this.ctx.storage.sql, now);
      }
    }
    await this.arm(now);
  }

  async join(device: DeviceInfo, by: JoinedBy): Promise<Result<Linked>> {
    return this.serialised(device.id, async () => this.linked(await auth.join(this.ctx.storage, Date.now(), device, by)));
  }

  async whoIs(token: string): Promise<Result<{ deviceId: string }>> {
    return auth.whoIs(this.ctx.storage, Date.now(), token);
  }

  async eraseAccount(token: string): Promise<Result<{ account: string }>> {
    const begun = await auth.beginErase(this.ctx.storage, Date.now(), token);
    if (!begun.ok) {
      return begun;
    }
    const unerased = await this.finishErase(begun.value);
    if (unerased > 0) {
      await this.arm();
      return eraseFailed(unerased);
    }
    return { ok: true, value: { account: begun.value.account } };
  }

  private async renewLink(): Promise<void> {
    const next = auth.nextLink(this.ctx.storage.sql);
    if (next === null) {
      return;
    }
    const account = this.account();
    const settled = await Promise.allSettled([directory(this.env).addLink(next, account)]);
    if (settled[0].status === 'rejected') {
      console.error(`Space: the new link id of ${account} is not in the directory yet`, settled[0].reason);
      return;
    }
    auth.useLink(this.ctx.storage, next);
  }

  private account(): string {
    return metaValue(this.ctx.storage.sql, 'account') ?? ORIGINAL_SPACE;
  }

  async sharePlan(token: string, shareId: string, plan: string, ownerName: string, deviceName: string): Promise<Result<ShareOpened>> {
    const who = await this.whoIs(token);
    if (!who.ok) {
      return who;
    }
    return this.serialised(who.value.deviceId, async (): Promise<Result<ShareOpened>> => {
      const listed = await shares.openShare(this.ctx.storage, Date.now(), token, shareId, plan);
      if (!listed.ok) {
        return listed;
      }
      await this.arm();
      const owner = this.account();
      try {
        await directory(this.env).addShare(shareId);
        const created = await this.shares.create({ shareId, plan, owner, ownerDevice: listed.value.ownerDevice, ownerName, deviceName });
        if (!created.ok) {
          return created;
        }
        if (this.listed(shareId) === undefined) {
          return shares.SHARE_ENDED;
        }
        markOpened(this.ctx.storage.sql, shareId);
        return created;
      } catch (error) {
        await this.endShares(owner, [{ id: shareId, plan }]);
        throw error;
      }
    });
  }

  async openOwnShare(token: string, shareId: string, deviceName: string): Promise<Result<ShareOpened>> {
    const who = await this.whoIs(token);
    if (!who.ok) {
      return who;
    }
    return this.serialised(who.value.deviceId, async (): Promise<Result<ShareOpened>> => {
      const still = await this.whoIs(token);
      if (!still.ok) {
        return still;
      }
      if (this.listed(shareId) === undefined) {
        return this.unlisted(shareId);
      }
      const pending = pendingShares(this.ctx.storage.sql).find(({ id }) => id === shareId);
      if (pending !== undefined) {
        return pending.kind === 'ending' ? shares.SHARE_ENDED : shares.SHARE_PENDING;
      }
      const { deviceId } = still.value;
      const opened = await this.shares.openDevice(shareId, this.account(), deviceId, deviceName);
      if (opened.ok) {
        dropRemoval(this.ctx.storage.sql, { share: shareId, device: deviceId });
      }
      return opened;
    });
  }

  async endOwnShare(token: string, shareId: string): Promise<Result<{ shareId: string }>> {
    const who = await this.whoIs(token);
    if (!who.ok) {
      return who;
    }
    const shared = this.listed(shareId);
    if (shared === undefined) {
      return this.unlisted(shareId);
    }
    markPending(this.ctx.storage.sql, shareId, 'ending', who.value.deviceId);
    await this.arm();
    const unended = await this.endShares(this.account(), [shared]);
    return unended === 0 ? { ok: true, value: { shareId } } : shares.END_PENDING;
  }

  private listed(shareId: string): SharedPlan | undefined {
    return sharesOf(this.ctx.storage.sql).find(({ id }) => id === shareId);
  }

  private async unlisted(shareId: string): Promise<Failure> {
    if (hasEnded(this.ctx.storage.sql, shareId)) {
      return shares.SHARE_ENDED;
    }
    const known = await directory(this.env).knowsShare(shareId);
    return known && (await this.shares.endedFor(shareId, this.account())) ? shares.SHARE_ENDED : shares.WRONG_SHARE;
  }

  private async tellShares(device: string): Promise<{ closed: number; untold: number }> {
    const removals = removalsOf(this.ctx.storage.sql).filter((removal) => removal.device === device);
    const settled = await Promise.allSettled(removals.map((removal) => this.shares.removeDevice(removal)));
    this.logFailures('removeOwnerDevice', device, removals.map(({ share }) => share), settled);
    return settled.reduce(
      (sum, outcome, index) => {
        if (outcome.status === 'rejected') {
          return { ...sum, untold: sum.untold + 1 };
        }
        dropRemoval(this.ctx.storage.sql, removals[index]);
        return { closed: sum.closed + outcome.value.closed, untold: sum.untold + outcome.value.untold };
      },
      { closed: 0, untold: 0 },
    );
  }

  async openOwnerDevice(owner: string, ownerDevice: string, deviceName: string): Promise<Result<ShareOpened>> {
    const opened = await shares.openOwnerDevice(this.ctx.storage, Date.now(), owner, ownerDevice, deviceName);
    if (!opened.ok) {
      return opened;
    }
    await this.disconnect(opened.value.room, opened.value.replaced);
    return { ok: true, value: opened.value.opened };
  }

  async removeOwnerDevice(ownerDevice: string): Promise<{ closed: number; untold: number }> {
    const removed = shares.removeOwnerDevice(this.ctx.storage, Date.now(), ownerDevice);
    if (removed === null) {
      return { closed: 0, untold: 0 };
    }
    const { closed, untold } = await this.disconnect(removed.room, removed.devices);
    return { closed, untold: untold > 0 ? 1 : 0 };
  }

  async isEndedFor(owner: string): Promise<boolean> {
    return shares.isEndedFor(this.ctx.storage, owner);
  }

  async shareStanding(shareId: string): Promise<Standing> {
    return shares.standingOf(this.ctx.storage, Date.now(), shareId);
  }

  private async upheld(owner: string, shareId: string): Promise<Result<{ full: boolean }>> {
    const standing = await this.shares.standing(owner, shareId);
    if (standing === 'held' || standing === 'full') {
      return { ok: true, value: { full: standing === 'full' } };
    }
    return standing === 'ended' ? shares.SHARE_ENDED : shares.SHARE_LAPSED;
  }

  async unlistShare(shareId: string): Promise<void> {
    unlistShare(this.ctx.storage.sql, Date.now(), shareId);
  }

  async createShare(asked: NewShare): Promise<Result<ShareOpened>> {
    return shares.createShare(this.ctx.storage, Date.now(), asked);
  }

  async viewShare(token: string): Promise<Result<ShareView>> {
    return shares.viewShare(this.ctx.storage, Date.now(), token);
  }

  async shareAuthors(token: string, after: number): Promise<Result<ShareAuthors>> {
    const access = await shares.authorsAccess(this.ctx.storage, token);
    if (!access.ok) {
      return access;
    }
    const tooOften = this.countAuthorRead(access.value.device, Date.now());
    if (tooOften !== null) {
      return tooOften;
    }
    const page = await this.rooms.authors(access.value.room, after);
    const still = await shares.authorsAccess(this.ctx.storage, token);
    return still.ok ? { ok: true, value: { members: still.value.members, ...page } } : still;
  }

  private countAuthorRead(device: string, now: number): Failure | null {
    const recent = (this.authorReads.get(device) ?? []).filter((at) => at > now - AUTHOR_READS_MS);
    if (recent.length >= AUTHOR_READS) {
      return auth.limited('Names were read too often.', Math.ceil((recent[recent.length - AUTHOR_READS] + AUTHOR_READS_MS - now) / 1000));
    }
    this.authorReads.set(device, [...recent, now]);
    return null;
  }

  async issueInvite(token: string, ask: InviteAsk): Promise<Result<InviteIssued>> {
    const issued = await shares.issueInvite(this.ctx.storage, Date.now(), token, ask);
    if (!issued.ok) {
      return issued;
    }
    const { hash, shareId, issued: invite } = issued.value;
    try {
      await directory(this.env).addShareCode(hash, shareId, invite.expiresAt);
    } catch (error) {
      shares.dropInvite(this.ctx.storage, hash);
      throw error;
    }
    return { ok: true, value: invite };
  }

  async cancelInvite(token: string, id: string): Promise<Result<{ id: string }>> {
    return shares.cancelInvite(this.ctx.storage, Date.now(), token, id);
  }

  async claimInvite(hash: string, deviceName: string): Promise<Result<ShareJoined>> {
    return shares.claimInvite(this.ctx.storage, Date.now(), hash, deviceName);
  }

  async editShareMember(token: string, member: string, edit: MemberEdit): Promise<Result<MemberState & { closed: number }>> {
    const set = await shares.editMember(this.ctx.storage, token, member, edit);
    if (!set.ok) {
      return set;
    }
    const { room, change, state } = set.value;
    const closed = change === null ? 0 : await this.tellRole(room, change);
    await this.arm();
    return closed === null ? shares.ROLE_UNTOLD : { ok: true, value: { ...state, closed } };
  }

  async removeShareMember(token: string, member: string): Promise<Result<{ closed: number }>> {
    return this.shutOut(await shares.removeMember(this.ctx.storage, Date.now(), token, member));
  }

  async removeShareDevice(token: string, device: string): Promise<Result<{ closed: number }>> {
    return this.shutOut(await shares.removeShareDevice(this.ctx.storage, Date.now(), token, device));
  }

  async shareTicket(token: string): Promise<Result<{ ticket: string; expiresAt: number }>> {
    const who = await shares.shareOwner(this.ctx.storage, token);
    if (!who.ok) {
      return who;
    }
    const upheld = await this.upheld(who.value.owner, who.value.shareId);
    if (!upheld.ok) {
      return upheld;
    }
    return shares.shareTicket(this.ctx.storage, Date.now(), token);
  }

  async consumeShareTicket(ticket: string, doc: string): Promise<Result<ShareAdmission>> {
    const consumed = await shares.consumeShareTicket(this.ctx.storage, Date.now(), ticket, doc);
    if (!consumed.ok) {
      return consumed;
    }
    const { admission, owner, shareId } = consumed.value;
    const upheld = await this.upheld(owner, shareId);
    if (!upheld.ok) {
      return upheld;
    }
    return { ok: true, value: upheld.value.full ? { ...admission, full: true } : admission };
  }

  async endShare(token: string): Promise<Result<{ shareId: string }>> {
    const begun = await shares.beginEnd(this.ctx.storage, Date.now(), token);
    if (!begun.ok) {
      return begun;
    }
    await this.arm();
    return (await this.finishEnd()) ? { ok: true, value: { shareId: begun.value.shareId } } : shares.END_PENDING;
  }

  async endShareFor(end: ShareEnd): Promise<boolean> {
    shares.beginEndFor(this.ctx.storage, Date.now(), end);
    await this.arm();
    return this.finishEnd();
  }

  private async finishEnd(): Promise<boolean> {
    const end = shares.pendingEnd(this.ctx.storage);
    if (end === null) {
      return true;
    }
    const room = shareRoom(end.shareId, end.plan);
    const wipe = async (): Promise<void> => {
      await this.rooms.purge(room, 'plan');
      await this.shares.unlist(end);
    };
    if (this.logFailures('endShare', end.shareId, [room], await Promise.allSettled([wipe()])) > 0) {
      return false;
    }
    shares.finishEnd(this.ctx.storage);
    await this.ctx.storage.deleteAlarm();
    await this.arm();
    return true;
  }

  private async forgetEnded(now: number): Promise<boolean> {
    const ended = shares.endedShare(this.ctx.storage.sql);
    if (ended === null || ended.due > now) {
      return false;
    }
    const settled = await Promise.allSettled([this.shares.forget(ended.shareId)]);
    if (this.logFailures('forgetShare', ended.shareId, [ended.shareId], settled) > 0) {
      return false;
    }
    await this.wipe();
    return true;
  }

  private async wipe(): Promise<void> {
    await this.ctx.storage.deleteAlarm();
    await this.ctx.storage.deleteAll();
    auth.schema(this.ctx.storage.sql);
  }

  private async tellRole(room: string, change: RoleChange): Promise<number | null> {
    const settled = await Promise.allSettled([this.rooms.role(room, change)]);
    this.logFailures('changeRole', change.member, [room], settled);
    const [outcome] = settled;
    if (outcome.status === 'rejected') {
      return null;
    }
    shares.roleTold(this.ctx.storage, change);
    return outcome.value;
  }

  private async shutOut(removed: Result<{ room: string; devices: string[] }>): Promise<Result<{ closed: number }>> {
    if (!removed.ok) {
      return removed;
    }
    const { closed, untold } = await this.disconnect(removed.value.room, removed.value.devices);
    return untold > 0 ? shares.ACCESS_UNTOLD : { ok: true, value: { closed } };
  }

  private async disconnect(room: string, devices: readonly string[]): Promise<{ closed: number; untold: number }> {
    const told = await Promise.all(devices.map((device) => this.serialised(device, () => this.tell(device, [room], true))));
    await this.arm();
    return told.reduce((sum, { closed, untold }) => ({ closed: sum.closed + closed, untold: sum.untold + untold }), { closed: 0, untold: 0 });
  }

  private async endShares(owner: string, listed: readonly SharedPlan[]): Promise<number> {
    const settled = await Promise.allSettled(listed.map(({ id, plan }) => this.shares.end({ shareId: id, plan, owner })));
    this.logFailures('endShare', owner, listed.map(({ id, plan }) => shareRoom(id, plan)), settled);
    const ended = listed.filter((_share, index) => {
      const outcome = settled[index];
      return outcome.status === 'fulfilled' && outcome.value;
    });
    ended.forEach(({ id }) => unlistShare(this.ctx.storage.sql, Date.now(), id));
    return listed.length - ended.length;
  }

  private async finishErase({ account, rooms }: auth.AccountErase): Promise<number> {
    const settled = await this.inChunks(rooms, async ({ doc, erased }) => {
      await this.rooms.purge(doc, erased);
      if (erased === 'plan') {
        auth.markErased(this.ctx.storage, Date.now(), doc);
      }
    });
    const unended = await this.endShares(account, sharesOf(this.ctx.storage.sql));
    const unerased = this.logFailures('purge', account, rooms.map(({ doc }) => doc), settled) + unended;
    if (unerased > 0) {
      return unerased;
    }
    await directory(this.env).forget(account);
    await this.wipe();
    return 0;
  }

  private async linked(joined: Result<Joined>): Promise<Result<Linked>> {
    if (!joined.ok) {
      return joined;
    }
    const enrolled = await this.readmit({ ok: true, value: joined.value.admission });
    return enrolled.ok ? { ok: true, value: { ...enrolled.value, linkId: joined.value.linkId } } : enrolled;
  }

  async alarm(): Promise<void> {
    if (await this.forgetEnded(Date.now())) {
      return;
    }
    await auth.dueUntoldDevices(this.ctx.storage, Date.now()).reduce<Promise<void>>(async (done, device) => {
      await done;
      await this.serialised(device, async () => {
        await this.tell(device, auth.untoldOf(this.ctx.storage, device), false);
        if (auth.hasUntoldRetry(this.ctx.storage, device)) {
          auth.backOffUntold(this.ctx.storage, Date.now(), device);
        }
      });
    }, Promise.resolve());
    await auth.unerased(this.ctx.storage).reduce<Promise<void>>(async (done, { doc, device }) => {
      await done;
      await this.erase(device, doc);
    }, Promise.resolve());
    await shares.untoldRoles(this.ctx.storage).reduce<Promise<void>>(async (done, { room, change }) => {
      await done;
      await this.tellRole(room, change);
    }, Promise.resolve());
    await this.finishEnd();
    await this.renewLink();
    await [...new Set(removalsOf(this.ctx.storage.sql).map(({ device }) => device))].reduce<Promise<void>>(async (done, device) => {
      await done;
      await this.serialised(device, () => this.tellShares(device));
    }, Promise.resolve());
    const pending = pendingShares(this.ctx.storage.sql);
    const purged = auth.purgedShares(this.ctx.storage.sql);
    const ending = pending.filter(({ id, kind }) => kind === 'ending' && !purged.some((shared) => shared.id === id));
    await this.endShares(this.account(), [...purged, ...ending]);
    await pending
      .filter(({ kind }) => kind === 'opening')
      .reduce<Promise<void>>(async (done, { id, device }) => {
        await done;
        await this.serialised(device, async () => {
          const halfMade = pendingShares(this.ctx.storage.sql).filter((share) => share.id === id && share.kind === 'opening');
          await this.endShares(this.account(), halfMade);
        });
      }, Promise.resolve());
    await this.review(Date.now());
  }

  private async erase(device: string, doc: string): Promise<number | null> {
    const settled = await Promise.allSettled([this.rooms.purge(doc, 'plan')]);
    this.logFailures('purge', device, [doc], settled);
    const [outcome] = settled;
    if (outcome.status === 'rejected') {
      return null;
    }
    auth.markErased(this.ctx.storage, Date.now(), doc);
    return outcome.value;
  }

  private async arm(now: number = Date.now()): Promise<void> {
    const retry = auth.nextUntoldRetry(this.ctx.storage);
    const review = purchases.nextReview(this.ctx.storage.sql, now, PURGE_RETRY_MS);
    const ended = shares.endedShare(this.ctx.storage.sql);
    const sharePending =
      shares.untoldRoles(this.ctx.storage).length > 0 ||
      shares.pendingEnd(this.ctx.storage) !== null ||
      removalsOf(this.ctx.storage.sql).length > 0 ||
      pendingShares(this.ctx.storage.sql).length > 0 ||
      auth.purgedShares(this.ctx.storage.sql).length > 0;
    const wanted = [
      ...(retry === null ? [] : [retry]),
      ...(auth.unerased(this.ctx.storage).length > 0 ? [now + PURGE_RETRY_MS] : []),
      ...(review === null ? [] : [review]),
      ...(ended === null ? [] : [ended.due > now ? ended.due : now + PURGE_RETRY_MS]),
      ...(sharePending || auth.nextLink(this.ctx.storage.sql) !== null ? [now + PURGE_RETRY_MS] : []),
    ];
    if (wanted.length === 0) {
      return;
    }
    const current = await this.ctx.storage.getAlarm();
    const at = Math.min(...wanted, ...(current === null ? [] : [current]));
    if (at !== current) {
      await this.ctx.storage.setAlarm(at);
    }
  }

  private async inChunks<D, T>(docs: readonly D[], call: (doc: D) => Promise<T>): Promise<PromiseSettledResult<T>[]> {
    return chunked(docs, CLOSE_CHUNK).reduce<Promise<PromiseSettledResult<T>[]>>(
      async (done, chunk) => [...(await done), ...(await Promise.allSettled(chunk.map(call)))],
      Promise.resolve([]),
    );
  }

  private async tell(id: string, docs: readonly string[], fresh: boolean): Promise<{ untold: number; closed: number }> {
    const settled = await this.inChunks(docs, (doc) => this.rooms.close(doc, id));
    this.logFailures('closeDevice', id, docs, settled);
    const untold = docs.filter((_doc, index) => settled[index].status === 'rejected');
    auth.keepUntold(this.ctx.storage, Date.now(), id, untold, fresh);
    const closed = settled.reduce((sum, outcome) => (outcome.status === 'fulfilled' ? sum + outcome.value : sum), 0);
    return { untold: untold.length, closed };
  }

  private async readmit(admitted: Result<Admission>): Promise<Result<Enrolled>> {
    if (!admitted.ok) {
      return admitted;
    }
    const { enrolled, joins, prior } = admitted.value;
    const settled = await this.inChunks(joins, (doc) => this.rooms.restore(doc, enrolled.deviceId));
    const untold = this.logFailures('restoreDevice', enrolled.deviceId, joins, settled);
    if (untold === 0) {
      return { ok: true, value: enrolled };
    }
    const restored = joins.filter((_doc, index) => settled[index].status === 'fulfilled');
    auth.unadmit(this.ctx.storage, Date.now(), enrolled.deviceId, prior, restored);
    await this.arm();
    return roomRestoreFailed(untold);
  }

  private logFailures(call: string, deviceId: string, docs: readonly string[], settled: readonly PromiseSettledResult<unknown>[]): number {
    const failures = settled.flatMap((outcome, index) => (outcome.status === 'rejected' ? [{ doc: docs[index], reason: outcome.reason }] : []));
    failures.forEach(({ doc, reason }) => console.error(`Space: ${call}(${deviceId}) failed in room ${doc}`, reason));
    return failures.length;
  }

  private serialised<T>(deviceId: string, run: () => Promise<T>): Promise<T> {
    const current = (this.queues.get(deviceId) ?? Promise.resolve()).then(run);
    const settled = current.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(deviceId, settled);
    void settled.then(() => {
      if (this.queues.get(deviceId) === settled) {
        this.queues.delete(deviceId);
      }
    });
    return current;
  }
}

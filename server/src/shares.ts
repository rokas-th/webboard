import {
  BAD_DOC,
  BAD_TICKET,
  caller,
  ERASING,
  GONE,
  inTransaction,
  isErasing,
  isPurged,
  LAPSED,
  limited,
  newCode,
  ok,
  PLAN_DOC,
  prefixOf,
  purgedShares,
  randomBase64url,
  sha256Hex,
  spaceIdOf,
  TICKET_KEEP_MS,
  TICKET_TTL_MS,
  type Failure,
  type Result,
} from './auth';
import { shareRoom } from './places';
import { holdsSync } from './purchases';
import type { AuthorsPage } from './room';
import { ENDED_KEEP_MS, listShare, markPending, MAX_SHARES, pendingShares, sharesOf } from './share-list';
import { hasTable, int, metaValue, text } from './sql';
import { countShareStart, isFull, shareStartWait } from './usage';

const PERSON_INVITE_MS = 7 * 86_400_000;
const DEVICE_INVITE_MS = 600_000;
const INVITE_CODE_LENGTH = 12;
const INVITE_ID_LENGTH = 16;
const MAX_MEMBERS = 20;
const MAX_DEVICES_PER_MEMBER = 5;
const MAX_PERSON_INVITES = 5;
const MAX_DEVICE_INVITES = 2;

export type ShareRole = 'owner' | 'editor' | 'viewer';
export type GuestRole = Exclude<ShareRole, 'owner'>;

export type InviteAsk = { kind: 'person'; name: string; role: GuestRole } | { kind: 'device' };

export interface NewShare {
  shareId: string;
  plan: string;
  owner: string;
  ownerDevice: string;
  ownerName: string;
  deviceName: string;
}

export interface ShareOpened {
  shareId: string;
  memberId: string;
  deviceId: string;
  token: string;
}

export interface ShareJoined extends ShareOpened {
  plan: string;
  role: ShareRole;
}

export interface InviteIssued {
  id: string;
  code: string;
  expiresAt: number;
}

export interface ShareMember {
  id: string;
  name: string;
  role: ShareRole;
  devices: { id: string; name: string; lastSeenAt: number }[];
  removed: boolean;
}

export interface ShareInvite {
  id: string;
  kind: InviteAsk['kind'];
  role: ShareRole | null;
  name: string | null;
  member: string | null;
  expiresAt: number;
}

export interface ShareView {
  plan: string;
  role: ShareRole;
  members: ShareMember[];
  invites?: ShareInvite[];
}

export interface AuthorName {
  id: string;
  name: string;
  removed: boolean;
}

export interface AuthorsAccess {
  room: string;
  device: string;
  members: AuthorName[];
}

export interface ShareAuthors extends AuthorsPage {
  members: AuthorName[];
}

export interface ShareAdmission {
  deviceId: string;
  member: string;
  role: ShareRole;
  change: number;
  full?: true;
}

export interface MemberEdit {
  name?: string;
  role?: GuestRole;
}

export interface MemberState {
  memberId: string;
  name: string;
  role: ShareRole;
}

export type Standing = 'held' | 'full' | 'lapsed' | 'ended';

export interface RoleChange {
  member: string;
  change: number;
}

export interface ShareEnd {
  shareId: string;
  plan: string;
  owner: string;
}

interface ShareRow {
  plan: string;
  owner: string;
  endedAt: number | null;
}

interface ShareCaller {
  ok: true;
  share: ShareRow;
  shareId: string;
  device: string;
  member: string;
  role: ShareRole;
}

const UNKNOWN_DEVICE: Failure = {
  ok: false,
  status: 401,
  error: 'unauthorized',
  message: 'This device is not known to the shared plan. Ask its owner for a new invitation.',
};
const ACCESS_ENDED: Failure = {
  ok: false,
  status: 403,
  error: 'access_ended',
  message: 'Your access to this shared plan has ended.',
};
const REVOKED: Failure = { ok: false, status: 403, error: 'revoked', message: 'This device was removed from the shared plan.' };
export const SHARE_ENDED: Failure = { ok: false, status: 410, error: 'share_ended', message: 'The owner has ended this share.' };
export const WRONG_SHARE: Failure = {
  ok: false,
  status: 403,
  error: 'wrong_share',
  message: 'This device does not belong to this shared plan.',
};
const NOT_OWNER: Failure = { ok: false, status: 403, error: 'not_owner', message: 'Only the owner of the shared plan may do this.' };
const OWNER_ROLE: Failure = { ok: false, status: 400, error: 'bad_request', message: "The owner's role cannot be changed." };
const OWNER_STAYS: Failure = {
  ok: false,
  status: 400,
  error: 'bad_request',
  message: 'The owner cannot leave the shared plan. End the share instead.',
};
const LAST_OWNER_DEVICE: Failure = {
  ok: false,
  status: 400,
  error: 'bad_request',
  message: "This is the owner's last device in the shared plan. Add another device first, or end the share.",
};
const NO_SUCH_MEMBER: Failure = { ok: false, status: 404, error: 'not_found', message: 'This person is not in the shared plan.' };
const NO_SUCH_DEVICE: Failure = { ok: false, status: 404, error: 'not_found', message: 'This device is not in the shared plan.' };
const NO_SUCH_INVITE: Failure = { ok: false, status: 404, error: 'not_found', message: 'There is no open invitation with this id.' };
const ACCOUNT_FULL: Failure = {
  ok: false,
  status: 409,
  error: 'account_full',
  message: 'This sync account has no space left for another shared plan. Delete plans you no longer need forever, then share again.',
};
const SHARE_LIMIT: Failure = {
  ok: false,
  status: 409,
  error: 'share_limit',
  message: `You already share ${MAX_SHARES} plans. End one share first.`,
};
const MEMBER_LIMIT: Failure = {
  ok: false,
  status: 409,
  error: 'member_limit',
  message: `This shared plan already has ${MAX_MEMBERS} people. The owner has to remove one first.`,
};
const DEVICE_LIMIT: Failure = {
  ok: false,
  status: 409,
  error: 'device_limit',
  message: `This person already has ${MAX_DEVICES_PER_MEMBER} devices in the shared plan. Remove one first.`,
};
const DEVICE_INVITE_LIMIT: Failure = {
  ok: false,
  status: 409,
  error: 'invite_limit',
  message: `You already have ${MAX_DEVICE_INVITES} open device codes. Use one or wait until one expires.`,
};
const OWNER_DEVICE: Failure = {
  ok: false,
  status: 403,
  error: 'owner_device',
  message: 'The owner opens the shared plan on every device in their own sync space. No code is needed.',
};
export const SHARE_PENDING: Failure = {
  ok: false,
  status: 503,
  error: 'share_pending',
  message: 'An earlier share of this plan is still being cleaned up. Try again shortly.',
  retryAfter: 60,
};
const INVITE_LIMIT: Failure = {
  ok: false,
  status: 409,
  error: 'invite_limit',
  message: `This shared plan already has ${MAX_PERSON_INVITES} open invitations. Use one, cancel one or wait until one expires.`,
};
const ALREADY_SHARED: Failure = {
  ok: false,
  status: 409,
  error: 'already_shared',
  message: 'This plan is already shared.',
};
export const BAD_INVITE: Failure = {
  ok: false,
  status: 404,
  error: 'bad_code',
  message: 'The invitation code is wrong, used, cancelled or expired. Ask for a new one.',
};
export const SHARE_LAPSED: Failure = {
  ok: false,
  status: 402,
  error: 'lapsed',
  message: "The owner's WebBoard Sync has lapsed, so this shared plan does not sync.",
};
export const ACCESS_UNTOLD: Failure = {
  ok: false,
  status: 500,
  error: 'internal',
  message:
    'The access was removed, but the open connections were not closed. The server tries again in a minute, then less often, at least once an hour; until then a connected device keeps syncing.',
};
export const ROLE_UNTOLD: Failure = {
  ok: false,
  status: 500,
  error: 'internal',
  message:
    'The role was changed, but the open connections were not closed. The server tries again every minute; until then a connected device keeps its old role.',
};
export const END_PENDING: Failure = {
  ok: false,
  status: 500,
  error: 'purge_pending',
  message: 'The share has ended, but the server has not erased it yet. It tries again every minute.',
};

function shareTables(sql: SqlStorage): void {
  sql.exec('CREATE TABLE IF NOT EXISTS share (plan TEXT NOT NULL, owner_space TEXT NOT NULL, created_at INTEGER NOT NULL, ended_at INTEGER)');
  sql.exec(
    'CREATE TABLE IF NOT EXISTS members (id TEXT PRIMARY KEY, name TEXT NOT NULL, role TEXT NOT NULL, created_at INTEGER NOT NULL, removed_at INTEGER)',
  );
  sql.exec(
    'CREATE TABLE IF NOT EXISTS invites (hash TEXT PRIMARY KEY, kind TEXT NOT NULL, role TEXT, name TEXT, member TEXT, issuer TEXT NOT NULL, expires_at INTEGER NOT NULL, used_at INTEGER, cancelled_at INTEGER)',
  );
  sql.exec('CREATE TABLE IF NOT EXISTS role_changes (member TEXT PRIMARY KEY, change INTEGER NOT NULL, told INTEGER NOT NULL)');
  if (sql.exec("SELECT 1 FROM pragma_table_info('devices') WHERE name = 'member'").toArray().length === 0) {
    sql.exec('ALTER TABLE devices ADD COLUMN member TEXT NOT NULL');
    sql.exec('ALTER TABLE devices ADD COLUMN owner_device TEXT');
  }
}

function roleFrom(row: Record<string, SqlStorageValue>): ShareRole {
  const role = text(row, 'role');
  if (role !== 'owner' && role !== 'editor' && role !== 'viewer') {
    throw new Error(`Storage holds ${role} where a share role belongs`);
  }
  return role;
}

function kindFrom(row: Record<string, SqlStorageValue>): InviteAsk['kind'] {
  const kind = text(row, 'kind');
  if (kind !== 'person' && kind !== 'device') {
    throw new Error(`Storage holds ${kind} where an invitation kind belongs`);
  }
  return kind;
}

function shareRow(sql: SqlStorage): ShareRow | null {
  if (!hasTable(sql, 'share')) {
    return null;
  }
  const rows = sql.exec('SELECT plan, owner_space, ended_at FROM share').toArray();
  if (rows.length === 0) {
    return null;
  }
  return {
    plan: text(rows[0], 'plan'),
    owner: text(rows[0], 'owner_space'),
    endedAt: rows[0].ended_at === null ? null : int(rows[0], 'ended_at'),
  };
}

function shareIdOf(sql: SqlStorage): string {
  const id = metaValue(sql, 'share');
  if (id === null) {
    throw new Error('Space: the share does not know its own id');
  }
  return id;
}

function shareCaller(sql: SqlStorage, tokenHash: string): ShareCaller | Failure {
  const share = shareRow(sql);
  if (share === null) {
    return UNKNOWN_DEVICE;
  }
  if (share.endedAt !== null) {
    return SHARE_ENDED;
  }
  const rows = sql
    .exec(
      'SELECT devices.id AS device, devices.revoked_at IS NOT NULL AS revoked, members.id AS member, members.role AS role, members.removed_at IS NOT NULL AS removed FROM devices JOIN members ON members.id = devices.member WHERE devices.token_hash = ?',
      tokenHash,
    )
    .toArray();
  if (rows.length === 0) {
    return UNKNOWN_DEVICE;
  }
  if (int(rows[0], 'removed') === 1) {
    return ACCESS_ENDED;
  }
  if (int(rows[0], 'revoked') === 1) {
    return REVOKED;
  }
  return { ok: true, share, shareId: shareIdOf(sql), device: text(rows[0], 'device'), member: text(rows[0], 'member'), role: roleFrom(rows[0]) };
}

function ownerCaller(sql: SqlStorage, tokenHash: string): ShareCaller | Failure {
  const who = shareCaller(sql, tokenHash);
  return who.ok && who.role !== 'owner' ? NOT_OWNER : who;
}

function addMember(sql: SqlStorage, now: number, name: string, role: ShareRole): string {
  const id = randomBase64url(8);
  sql.exec('INSERT INTO members (id, name, role, created_at, removed_at) VALUES (?, ?, ?, ?, NULL)', id, name, role, now);
  return id;
}

function addDevice(
  sql: SqlStorage,
  now: number,
  member: string,
  name: string,
  tokenHash: string,
  ownerDevice: string | null,
): string {
  const id = randomBase64url(8);
  sql.exec(
    'INSERT INTO devices (id, name, token_hash, created_at, last_seen_at, revoked_at, member, owner_device) VALUES (?, ?, ?, ?, ?, NULL, ?, ?)',
    id,
    name,
    tokenHash,
    now,
    now,
    member,
    ownerDevice,
  );
  return id;
}

function liveMembers(sql: SqlStorage): number {
  return int(sql.exec('SELECT COUNT(*) AS n FROM members WHERE removed_at IS NULL').one(), 'n');
}

function liveDevices(sql: SqlStorage, member: string): number {
  return int(sql.exec('SELECT COUNT(*) AS n FROM devices WHERE member = ? AND revoked_at IS NULL', member).one(), 'n');
}

function memberRole(sql: SqlStorage, member: string): { role: ShareRole; removed: boolean } | null {
  const rows = sql.exec('SELECT role, removed_at IS NOT NULL AS removed FROM members WHERE id = ?', member).toArray();
  return rows.length === 0 ? null : { role: roleFrom(rows[0]), removed: int(rows[0], 'removed') === 1 };
}

function changeOf(sql: SqlStorage, member: string): { change: number; told: number } {
  const rows = sql.exec('SELECT change, told FROM role_changes WHERE member = ?', member).toArray();
  return rows.length === 0 ? { change: 0, told: 0 } : { change: int(rows[0], 'change'), told: int(rows[0], 'told') };
}

function joinedDevices(sql: SqlStorage, member: string): string[] {
  return sql
    .exec('SELECT DISTINCT devices.id AS id FROM devices JOIN joins ON joins.device = devices.id WHERE devices.member = ? ORDER BY devices.id', member)
    .toArray()
    .map((row) => text(row, 'id'));
}

function cancelIssuedBy(sql: SqlStorage, now: number, device: string): void {
  sql.exec('UPDATE invites SET cancelled_at = ? WHERE issuer = ? AND used_at IS NULL AND cancelled_at IS NULL', now, device);
}

export async function openShare(
  storage: DurableObjectStorage,
  now: number,
  token: string,
  shareId: string,
  plan: string,
): Promise<Result<{ ownerDevice: string }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ ownerDevice: string }> => {
    const who = caller(sql, tokenHash, now);
    if (!who.ok) {
      return who;
    }
    if (isErasing(sql)) {
      return ERASING;
    }
    if (!PLAN_DOC.test(plan)) {
      return BAD_DOC;
    }
    if (!holdsSync(sql, now)) {
      return LAPSED;
    }
    if (isPurged(sql, prefixOf(sql) + plan)) {
      return GONE;
    }
    if (pendingShares(sql).some((pending) => pending.plan === plan)) {
      return SHARE_PENDING;
    }
    const existing = sharesOf(sql).find((shared) => shared.plan === plan);
    if (existing !== undefined) {
      return { ...ALREADY_SHARED, shareId: existing.id };
    }
    if (sharesOf(sql).length >= MAX_SHARES) {
      return SHARE_LIMIT;
    }
    if (isFull(sql)) {
      return ACCOUNT_FULL;
    }
    const wait = shareStartWait(sql, now);
    if (wait !== null) {
      return limited('You started to share plans too often in the last 24 hours.', wait);
    }
    countShareStart(sql, now);
    listShare(sql, now, { id: shareId, plan });
    markPending(sql, shareId, 'opening', who.id);
    return ok({ ownerDevice: who.id });
  });
}

export function standingOf(storage: DurableObjectStorage, now: number, shareId: string): Standing {
  const { sql } = storage;
  if (spaceIdOf(sql) === null || isErasing(sql) || !holdsSync(sql, now)) {
    return 'lapsed';
  }
  const named = ({ id }: { id: string }): boolean => id === shareId;
  const ending = pendingShares(sql).some((pending) => named(pending) && pending.kind === 'ending');
  if (!sharesOf(sql).some(named) || ending || purgedShares(sql).some(named)) {
    return 'ended';
  }
  return isFull(sql) ? 'full' : 'held';
}

export async function createShare(storage: DurableObjectStorage, now: number, asked: NewShare): Promise<Result<ShareOpened>> {
  const secret = randomBase64url(32);
  const tokenHash = await sha256Hex(secret);
  return inTransaction(storage, (sql): Result<ShareOpened> => {
    const existing = shareRow(sql);
    if (existing !== null && existing.endedAt !== null) {
      return SHARE_ENDED;
    }
    if (existing !== null || spaceIdOf(sql) !== null) {
      throw new Error('Space: share ' + asked.shareId + ' already exists');
    }
    shareTables(sql);
    sql.exec("INSERT INTO meta (key, value) VALUES ('share', ?)", asked.shareId);
    sql.exec('INSERT INTO share (plan, owner_space, created_at, ended_at) VALUES (?, ?, ?, NULL)', asked.plan, asked.owner, now);
    const memberId = addMember(sql, now, asked.ownerName, 'owner');
    const deviceId = addDevice(sql, now, memberId, asked.deviceName, tokenHash, asked.ownerDevice);
    return ok({ shareId: asked.shareId, memberId, deviceId, token: asked.shareId + '.' + secret });
  });
}

function ownedDevices(sql: SqlStorage, ownerDevice: string): string[] {
  return sql
    .exec('SELECT id FROM devices WHERE owner_device = ? ORDER BY created_at, id', ownerDevice)
    .toArray()
    .map((row) => text(row, 'id'));
}

function revokeOwned(sql: SqlStorage, now: number, ownerDevice: string): void {
  sql.exec('UPDATE devices SET revoked_at = COALESCE(revoked_at, ?) WHERE owner_device = ?', now, ownerDevice);
}

export async function openOwnerDevice(
  storage: DurableObjectStorage,
  now: number,
  owner: string,
  ownerDevice: string,
  deviceName: string,
): Promise<Result<{ opened: ShareOpened; room: string; replaced: string[] }>> {
  const secret = randomBase64url(32);
  const tokenHash = await sha256Hex(secret);
  return inTransaction(storage, (sql): Result<{ opened: ShareOpened; room: string; replaced: string[] }> => {
    const share = shareRow(sql);
    if (share === null || share.owner !== owner) {
      return WRONG_SHARE;
    }
    if (share.endedAt !== null) {
      return SHARE_ENDED;
    }
    const shareId = shareIdOf(sql);
    const memberId = text(sql.exec("SELECT id FROM members WHERE role = 'owner'").one(), 'id');
    const earlier = ownedDevices(sql, ownerDevice);
    const joined = joinedDevices(sql, memberId);
    revokeOwned(sql, now, ownerDevice);
    const deviceId = addDevice(sql, now, memberId, deviceName, tokenHash, ownerDevice);
    earlier.forEach((id) => sql.exec('UPDATE invites SET issuer = ? WHERE issuer = ?', deviceId, id));
    return ok({
      opened: { shareId, memberId, deviceId, token: shareId + '.' + secret },
      room: shareRoom(shareId, share.plan),
      replaced: earlier.filter((id) => joined.includes(id)),
    });
  });
}

export function removeOwnerDevice(
  storage: DurableObjectStorage,
  now: number,
  ownerDevice: string,
): { room: string; devices: string[] } | null {
  return inTransaction(storage, (sql) => {
    const share = shareRow(sql);
    if (share === null || share.endedAt !== null) {
      return null;
    }
    const owned = ownedDevices(sql, ownerDevice);
    revokeOwned(sql, now, ownerDevice);
    owned.forEach((id) => cancelIssuedBy(sql, now, id));
    const joined = owned.filter((id) => sql.exec('SELECT 1 FROM joins WHERE device = ? LIMIT 1', id).toArray().length > 0);
    return { room: shareRoom(shareIdOf(sql), share.plan), devices: joined };
  });
}

export function liveOwner(storage: DurableObjectStorage): string | null {
  const share = shareRow(storage.sql);
  return share === null || share.endedAt !== null ? null : share.owner;
}

export function isEndedFor(storage: DurableObjectStorage, owner: string): boolean {
  const share = shareRow(storage.sql);
  return share !== null && share.owner === owner && share.endedAt !== null;
}

export async function shareOwner(storage: DurableObjectStorage, token: string): Promise<Result<{ owner: string; shareId: string }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ owner: string; shareId: string }> => {
    const who = shareCaller(sql, tokenHash);
    return who.ok ? ok({ owner: who.share.owner, shareId: who.shareId }) : who;
  });
}

function membersOf(sql: SqlStorage): ShareMember[] {
  const devices = sql
    .exec('SELECT id, name, last_seen_at, member FROM devices WHERE revoked_at IS NULL ORDER BY created_at, id')
    .toArray()
    .map((row) => ({ member: text(row, 'member'), device: { id: text(row, 'id'), name: text(row, 'name'), lastSeenAt: int(row, 'last_seen_at') } }));
  return sql
    .exec("SELECT id, name, role, removed_at IS NOT NULL AS removed FROM members ORDER BY role != 'owner', created_at, id")
    .toArray()
    .map((row) => ({
      id: text(row, 'id'),
      name: text(row, 'name'),
      role: roleFrom(row),
      devices: devices.filter(({ member }) => member === text(row, 'id')).map(({ device }) => device),
      removed: int(row, 'removed') === 1,
    }));
}

function invitesOf(sql: SqlStorage, now: number): ShareInvite[] {
  return sql
    .exec(
      'SELECT hash, kind, role, name, member, expires_at FROM invites WHERE used_at IS NULL AND cancelled_at IS NULL AND expires_at > ? ORDER BY expires_at, hash',
      now,
    )
    .toArray()
    .map((row) => ({
      id: text(row, 'hash').slice(0, INVITE_ID_LENGTH),
      kind: kindFrom(row),
      role: row.role === null ? null : roleFrom(row),
      name: row.name === null ? null : text(row, 'name'),
      member: row.member === null ? null : text(row, 'member'),
      expiresAt: int(row, 'expires_at'),
    }));
}

export async function viewShare(storage: DurableObjectStorage, now: number, token: string): Promise<Result<ShareView>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<ShareView> => {
    const who = shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    const view = { plan: who.share.plan, role: who.role, members: membersOf(sql) };
    return ok(who.role === 'owner' ? { ...view, invites: invitesOf(sql, now) } : view);
  });
}

export async function authorsAccess(storage: DurableObjectStorage, token: string): Promise<Result<AuthorsAccess>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<AuthorsAccess> => {
    const who = shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    return ok({
      room: shareRoom(who.shareId, who.share.plan),
      device: who.device,
      members: membersOf(sql).map(({ id, name, removed }) => ({ id, name, removed })),
    });
  });
}

export async function issueInvite(
  storage: DurableObjectStorage,
  now: number,
  token: string,
  ask: InviteAsk,
): Promise<Result<{ issued: InviteIssued; hash: string; shareId: string }>> {
  const tokenHash = await sha256Hex(token);
  const code = newCode(INVITE_CODE_LENGTH);
  const hash = await sha256Hex(code);
  return inTransaction(storage, (sql): Result<{ issued: InviteIssued; hash: string; shareId: string }> => {
    const who = ask.kind === 'person' ? ownerCaller(sql, tokenHash) : shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    if (ask.kind === 'device' && who.role === 'owner') {
      return OWNER_DEVICE;
    }
    const live = invitesOf(sql, now);
    if (ask.kind === 'person' && live.filter(({ kind }) => kind === 'person').length >= MAX_PERSON_INVITES) {
      return INVITE_LIMIT;
    }
    if (ask.kind === 'device' && live.filter(({ member }) => member === who.member).length >= MAX_DEVICE_INVITES) {
      return DEVICE_INVITE_LIMIT;
    }
    if (ask.kind === 'person' && liveMembers(sql) >= MAX_MEMBERS) {
      return MEMBER_LIMIT;
    }
    if (ask.kind === 'device' && liveDevices(sql, who.member) >= MAX_DEVICES_PER_MEMBER) {
      return DEVICE_LIMIT;
    }
    const expiresAt = now + (ask.kind === 'person' ? PERSON_INVITE_MS : DEVICE_INVITE_MS);
    sql.exec('DELETE FROM invites WHERE expires_at <= ?', now);
    sql.exec(
      'INSERT INTO invites (hash, kind, role, name, member, issuer, expires_at, used_at, cancelled_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL)',
      hash,
      ask.kind,
      ask.kind === 'person' ? ask.role : null,
      ask.kind === 'person' ? ask.name : null,
      ask.kind === 'person' ? null : who.member,
      who.device,
      expiresAt,
    );
    const shown = [code.slice(0, 4), code.slice(4, 8), code.slice(8)].join('-');
    return ok({ issued: { id: hash.slice(0, INVITE_ID_LENGTH), code: shown, expiresAt }, hash, shareId: who.shareId });
  });
}

export function dropInvite(storage: DurableObjectStorage, hash: string): void {
  storage.sql.exec('DELETE FROM invites WHERE hash = ?', hash);
}

export async function cancelInvite(storage: DurableObjectStorage, now: number, token: string, id: string): Promise<Result<{ id: string }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ id: string }> => {
    const who = ownerCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    const cancelled = sql
      .exec(
        'UPDATE invites SET cancelled_at = ? WHERE substr(hash, 1, ?) = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ? RETURNING hash',
        now,
        INVITE_ID_LENGTH,
        id,
        now,
      )
      .toArray();
    return cancelled.length === 0 ? NO_SUCH_INVITE : ok({ id });
  });
}

export async function claimInvite(
  storage: DurableObjectStorage,
  now: number,
  hash: string,
  deviceName: string,
): Promise<Result<ShareJoined>> {
  const secret = randomBase64url(32);
  const tokenHash = await sha256Hex(secret);
  return inTransaction(storage, (sql): Result<ShareJoined> => {
    const share = shareRow(sql);
    if (share === null) {
      return BAD_INVITE;
    }
    if (share.endedAt !== null) {
      return SHARE_ENDED;
    }
    const rows = sql
      .exec(
        'SELECT kind, role, name, member FROM invites WHERE hash = ? AND used_at IS NULL AND cancelled_at IS NULL AND expires_at > ?',
        hash,
        now,
      )
      .toArray();
    if (rows.length === 0) {
      return BAD_INVITE;
    }
    const [invite] = rows;
    const person = kindFrom(invite) === 'person';
    if (person && liveMembers(sql) >= MAX_MEMBERS) {
      return MEMBER_LIMIT;
    }
    if (!person && liveDevices(sql, text(invite, 'member')) >= MAX_DEVICES_PER_MEMBER) {
      return DEVICE_LIMIT;
    }
    sql.exec('UPDATE invites SET used_at = ? WHERE hash = ?', now, hash);
    const memberId = person ? addMember(sql, now, text(invite, 'name'), roleFrom(invite)) : text(invite, 'member');
    const member = memberRole(sql, memberId);
    if (member === null || member.removed) {
      throw new Error(`Space: an open invitation names member ${memberId}, who is not in the share`);
    }
    const deviceId = addDevice(sql, now, memberId, deviceName, tokenHash, null);
    const shareId = shareIdOf(sql);
    return ok({ shareId, plan: share.plan, memberId, deviceId, token: shareId + '.' + secret, role: member.role });
  });
}

export async function editMember(
  storage: DurableObjectStorage,
  token: string,
  member: string,
  edit: MemberEdit,
): Promise<Result<{ room: string; change: RoleChange | null; state: MemberState }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ room: string; change: RoleChange | null; state: MemberState }> => {
    const who = ownerCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    const target = memberRole(sql, member);
    if (target === null || target.removed) {
      return NO_SUCH_MEMBER;
    }
    if (target.role === 'owner' && edit.role !== undefined) {
      return OWNER_ROLE;
    }
    if (edit.name !== undefined) {
      sql.exec('UPDATE members SET name = ? WHERE id = ?', edit.name, member);
    }
    const role = edit.role ?? target.role;
    const name = text(sql.exec('SELECT name FROM members WHERE id = ?', member).one(), 'name');
    const state = { memberId: member, name, role };
    const room = shareRoom(who.shareId, who.share.plan);
    const last = changeOf(sql, member);
    if (target.role === role) {
      return ok({ room, change: last.told < last.change ? { member, change: last.change } : null, state });
    }
    const change = last.change + 1;
    sql.exec('UPDATE members SET role = ? WHERE id = ?', role, member);
    sql.exec(
      'INSERT INTO role_changes (member, change, told) VALUES (?, ?, 0) ON CONFLICT (member) DO UPDATE SET change = excluded.change',
      member,
      change,
    );
    return ok({ room, change: { member, change }, state });
  });
}

export function roleTold(storage: DurableObjectStorage, { member, change }: RoleChange): void {
  storage.sql.exec('UPDATE role_changes SET told = ? WHERE member = ? AND told < ?', change, member, change);
}

export function untoldRoles(storage: DurableObjectStorage): { room: string; change: RoleChange }[] {
  const share = shareRow(storage.sql);
  if (share === null || share.endedAt !== null) {
    return [];
  }
  const room = shareRoom(shareIdOf(storage.sql), share.plan);
  return storage.sql
    .exec('SELECT member, change FROM role_changes WHERE told < change ORDER BY member')
    .toArray()
    .map((row) => ({ room, change: { member: text(row, 'member'), change: int(row, 'change') } }));
}

export async function removeMember(
  storage: DurableObjectStorage,
  now: number,
  token: string,
  member: string,
): Promise<Result<{ room: string; devices: string[] }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ room: string; devices: string[] }> => {
    const who = shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    if (who.role !== 'owner' && who.member !== member) {
      return NOT_OWNER;
    }
    const target = memberRole(sql, member);
    if (target === null) {
      return NO_SUCH_MEMBER;
    }
    if (target.role === 'owner') {
      return OWNER_STAYS;
    }
    sql
      .exec('SELECT id FROM devices WHERE member = ?', member)
      .toArray()
      .forEach((row) => cancelIssuedBy(sql, now, text(row, 'id')));
    sql.exec('UPDATE members SET removed_at = COALESCE(removed_at, ?) WHERE id = ?', now, member);
    sql.exec('UPDATE devices SET revoked_at = COALESCE(revoked_at, ?) WHERE member = ?', now, member);
    return ok({ room: shareRoom(who.shareId, who.share.plan), devices: joinedDevices(sql, member) });
  });
}

export async function removeShareDevice(
  storage: DurableObjectStorage,
  now: number,
  token: string,
  device: string,
): Promise<Result<{ room: string; devices: string[] }>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<{ room: string; devices: string[] }> => {
    const who = shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    const rows = sql.exec('SELECT member, revoked_at IS NOT NULL AS revoked FROM devices WHERE id = ?', device).toArray();
    if (rows.length === 0) {
      return who.role === 'owner' ? NO_SUCH_DEVICE : NOT_OWNER;
    }
    const member = text(rows[0], 'member');
    if (who.role !== 'owner' && who.member !== member) {
      return NOT_OWNER;
    }
    if (who.role === 'owner' && who.member === member && int(rows[0], 'revoked') === 0 && liveDevices(sql, member) === 1) {
      return LAST_OWNER_DEVICE;
    }
    sql.exec('UPDATE devices SET revoked_at = COALESCE(revoked_at, ?) WHERE id = ?', now, device);
    cancelIssuedBy(sql, now, device);
    return ok({ room: shareRoom(who.shareId, who.share.plan), devices: joinedDevices(sql, member).filter((id) => id === device) });
  });
}

export async function shareTicket(
  storage: DurableObjectStorage,
  now: number,
  token: string,
): Promise<Result<{ ticket: string; expiresAt: number }>> {
  const tokenHash = await sha256Hex(token);
  const issued = randomBase64url(32);
  const ticketHash = await sha256Hex(issued);
  return inTransaction(storage, (sql): Result<{ ticket: string; expiresAt: number }> => {
    const who = shareCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    const doc = shareRoom(who.shareId, who.share.plan);
    const expiresAt = now + TICKET_TTL_MS;
    sql.exec('DELETE FROM tickets WHERE expires_at - ? <= ?', TICKET_TTL_MS, now - TICKET_KEEP_MS);
    sql.exec('INSERT INTO joins (device, doc) VALUES (?, ?) ON CONFLICT (device, doc) DO NOTHING', who.device, doc);
    sql.exec('UPDATE devices SET last_seen_at = ? WHERE id = ?', now, who.device);
    sql.exec(
      'INSERT INTO tickets (hash, doc, device, expires_at, used_at) VALUES (?, ?, ?, ?, NULL)',
      ticketHash,
      doc,
      who.device,
      expiresAt,
    );
    return ok({ ticket: issued, expiresAt });
  });
}

export async function consumeShareTicket(
  storage: DurableObjectStorage,
  now: number,
  presented: string,
  doc: string,
): Promise<Result<{ admission: ShareAdmission; owner: string; shareId: string }>> {
  const ticketHash = await sha256Hex(presented);
  return inTransaction(storage, (sql): Result<{ admission: ShareAdmission; owner: string; shareId: string }> => {
    const share = shareRow(sql);
    if (share === null) {
      return BAD_TICKET;
    }
    if (share.endedAt !== null) {
      return SHARE_ENDED;
    }
    const rows = sql
      .exec('SELECT device FROM tickets WHERE hash = ? AND doc = ? AND used_at IS NULL AND expires_at > ?', ticketHash, doc, now)
      .toArray();
    if (rows.length === 0) {
      return BAD_TICKET;
    }
    const deviceId = text(rows[0], 'device');
    sql.exec('UPDATE tickets SET used_at = ? WHERE hash = ?', now, ticketHash);
    const device = sql.exec('SELECT member, revoked_at IS NOT NULL AS revoked FROM devices WHERE id = ?', deviceId).one();
    const member = text(device, 'member');
    const holder = memberRole(sql, member);
    if (holder === null) {
      throw new Error(`Space: device ${deviceId} belongs to unknown member ${member}`);
    }
    if (holder.removed) {
      return ACCESS_ENDED;
    }
    if (int(device, 'revoked') === 1) {
      return REVOKED;
    }
    return ok({ admission: { deviceId, member, role: holder.role, change: changeOf(sql, member).change }, owner: share.owner, shareId: shareIdOf(sql) });
  });
}

export async function beginEnd(storage: DurableObjectStorage, now: number, token: string): Promise<Result<ShareEnd>> {
  const tokenHash = await sha256Hex(token);
  return inTransaction(storage, (sql): Result<ShareEnd> => {
    const who = ownerCaller(sql, tokenHash);
    if (!who.ok) {
      return who;
    }
    sql.exec('UPDATE share SET ended_at = ?', now);
    return ok({ shareId: who.shareId, plan: who.share.plan, owner: who.share.owner });
  });
}

export function beginEndFor(storage: DurableObjectStorage, now: number, end: ShareEnd): void {
  inTransaction(storage, (sql) => {
    if (shareRow(sql) !== null) {
      sql.exec('UPDATE share SET ended_at = COALESCE(ended_at, ?)', now);
      return;
    }
    shareTables(sql);
    sql.exec("INSERT INTO meta (key, value) VALUES ('share', ?)", end.shareId);
    sql.exec('INSERT INTO share (plan, owner_space, created_at, ended_at) VALUES (?, ?, ?, ?)', end.plan, end.owner, now, now);
  });
}

export function pendingEnd(storage: DurableObjectStorage): ShareEnd | null {
  const share = shareRow(storage.sql);
  const shareId = metaValue(storage.sql, 'share');
  return share === null || share.endedAt === null || shareId === null ? null : { shareId, plan: share.plan, owner: share.owner };
}

export function finishEnd(storage: DurableObjectStorage): void {
  inTransaction(storage, (sql) => {
    const shareId = metaValue(sql, 'share');
    if (shareId === null) {
      throw new Error('Space: a share without an id cannot end');
    }
    ['members', 'devices', 'invites', 'role_changes', 'tickets', 'joins', 'untold', 'retry', 'meta'].forEach((table) =>
      sql.exec(`DELETE FROM ${table}`),
    );
    sql.exec("UPDATE share SET plan = '', owner_space = ''");
    sql.exec("INSERT INTO meta (key, value) VALUES ('ended_share', ?)", shareId);
  });
}

export function endedShare(sql: SqlStorage): { shareId: string; due: number } | null {
  const shareId = metaValue(sql, 'ended_share');
  if (shareId === null) {
    return null;
  }
  const share = shareRow(sql);
  if (share === null || share.endedAt === null) {
    throw new Error('Space: share ' + shareId + ' is kept as ended without its end');
  }
  return { shareId, due: share.endedAt + ENDED_KEEP_MS };
}

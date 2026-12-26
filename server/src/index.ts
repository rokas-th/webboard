import { routePartykitRequest, type Lobby } from 'partyserver';
import { addressKey } from './address';
import {
  appleSecrets,
  asksFirst,
  ofThisPeriod,
  appleWrite,
  eventTime,
  HANDLED_NOTIFICATIONS,
  PRODUCTION_APPLE,
  purchaseKey,
  subscriptionStatus,
  verifyNotification,
  verifyPair,
  verifyTransaction,
  type AppleDeps,
  type AppleNotification,
  type ApplePair,
  type AppleSecrets,
  type AppleTransaction,
  type AppleWrite,
} from './apple';
import type { ProofReason } from './x509';
import { BAD_DOC as BAD_PLAN, configuredSecret, DEVICE_ID, ERASING, LINK_NEEDED, PLAN_DOC, PURCHASE_BUSY, randomBase64url, type DeviceInfo, type ErrorCode, type Failure, type Linked, type Result } from './auth';
import { OPENING_MS } from './directory';
import { ERASE_DATE_PROTOCOL, LOWEST_PROTOCOL, protocolOf } from './protocol';
import { directory, isShareId, ORIGINAL_SPACE, roomJurisdiction, shareIdFrom, shareOfRoom, spaceOf } from './places';
import { WRONG_SHARE, type InviteAsk, type MemberEdit, type ShareAdmission } from './shares';
import type { Space } from './space';
import { DEVICE_HEADER, FULL_HEADER, MEMBER_HEADER, ROLE_CHANGE_HEADER, ROLE_HEADER } from './limits';

export { Directory } from './directory';
export { Room } from './room';
export { Space } from './space';

type Config = Omit<Env, 'SETUP_SECRET'> & { SETUP_SECRET?: string };

interface Call {
  env: Env;
  req: Request;
  match: RegExpExecArray;
  body: Uint8Array;
  apple: AppleDeps;
  dated: boolean;
}

interface Route {
  path: RegExp;
  method: string;
  anyClient?: true;
  maxBody?: number;
  run(call: Call): Promise<Response>;
}

const MAX_BODY_BYTES = 4096;
const SIGNED_BODY_BYTES = 16_384;
const CALLBACK_BODY_BYTES = 65_536;
const ROOM_PATH = /^\/parties\/room\/([^/]+)$/;
const JSON_TYPE = 'application/json';
const BEARER = /^Bearer (.+)$/i;
const PROPS_HEADER = 'x-partykit-props';
const CONNECTION_PARAM = '_pk';
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const ACCOUNT_ID = /^[A-Za-z0-9_-]{11}$/;
const TOKEN_SECRET = /^[A-Za-z0-9_-]{43}$/;
const AFTER_ROW = /^\d{1,15}$/;
const HOLDER_ROUNDS = 4;
const ACCOUNT_ROOM = /^([A-Za-z0-9_-]{11})\.(?:[A-Za-z0-9_-]{11}|ix-[A-Za-z0-9_-]{11})$/;
const APPS = ['webboard', 'webhub', 'websync'];
const PLATFORMS = ['ios', 'macos', 'linux', 'windows'];
const CHANNELS = ['store', 'direct'];

const BAD_CLIENT = 'The request does not name its version the way this server expects. Update WebBoard on this device.';
const UPDATE_REQUIRED = 'This WebBoard is too old for the sync server. Update WebBoard on this device.';
const NOT_FOUND = 'There is nothing at this address on the WebBoard server.';
const WRONG_METHOD = 'This address does not take that method.';
const NOT_AN_ACCOUNT = 'The original sync space holds every product and takes no purchase.';
const HELD_ELSEWHERE = 'Another sync account holds this purchase. Restore Purchases moves this device there.';
const FOREIGN_PURCHASE = 'This purchase was made for a sync account that is not this one. Use Restore Purchases.';
const STALE_PROOF = 'This copy of the purchase is from an earlier period. Restore the purchase again to get a current one from the App Store.';
const PROOF_MESSAGES: Readonly<Record<ProofReason, string>> = {
  malformed: 'The signed transaction is not in the form the App Store signs. Update the app on this device.',
  wrong_algorithm: 'The signed transaction is not signed with ES256.',
  wrong_chain: 'The signed transaction does not carry three certificates.',
  wrong_root: "The signed transaction does not chain to Apple's root certificate.",
  bad_chain: 'A certificate of the signed transaction is not signed by the one above it.',
  expired: 'A certificate of the signed transaction was not valid when the transaction was signed.',
  not_apple: "The certificates of the signed transaction are not the App Store's.",
  bad_signature: 'The signature of the signed transaction does not verify.',
  wrong_bundle: 'The purchase was made in an app this server does not serve.',
  unknown_product: 'The purchase is for a product this server does not sell.',
  not_subscription: 'The purchase is not an auto-renewable subscription.',
  wrong_environment: 'The purchase comes from a store environment this server does not accept.',
  wrong_transaction: 'The renewal information belongs to another subscription.',
};

function tooLarge(limit: number): string {
  return `The request body is larger than ${limit / 1024} KB.`;
}
const NO_ADDRESS = 'The request carries no client address.';
const MALFORMED = 'The request body is not what this server expects. Update WebBoard on this device.';
const EMPTY_NAME = 'The name is empty. Type at least one character.';
const BAD_SECRET = 'The setup secret is not correct.';
const UNKNOWN_DEVICE = 'This device is not known to the space. Set up sync again.';
const NO_TICKET = 'The connection has no ticket. Connect again.';
const BAD_DOC = 'The document id is not valid. Update WebBoard on this device.';
const WRONG_ACCOUNT = 'This plan belongs to another sync account.';
const BAD_DEVICE_ID = 'The device id is not valid. Update WebBoard on this device.';
const MOVE_NOT_BUILT = 'This device is already in a sync account. Moving it to another account is not available yet.';
const FAILED = 'The sync server could not finish this request. Try again later.';
const BAD_ROLE = 'The role is not editor or viewer.';
const BAD_TICKET = 'The connection ticket is unknown, used or expired. Connect again.';

const UNKNOWN: Failure = { ok: false, status: 401, error: 'unauthorized', message: UNKNOWN_DEVICE };

interface Parsed {
  ok: true;
  account: string;
  secret: string;
}

interface Located extends Parsed {
  stub: DurableObjectStub<Space>;
}

function refuse(status: number, error: ErrorCode, message: string, retryAfter?: number, shareId?: string): Response {
  const headers = new Headers({ 'Content-Type': JSON_TYPE });
  if (retryAfter !== undefined) {
    headers.set('Retry-After', String(retryAfter));
  }
  return new Response(JSON.stringify(shareId === undefined ? { error, message } : { error, message, shareId }), { status, headers });
}

function answer<T>(result: Result<T>): Response {
  if (!result.ok) {
    return refuse(result.status, result.error, result.message, result.retryAfter, result.shareId);
  }
  return new Response(JSON.stringify(result.value), { status: 200, headers: { 'Content-Type': JSON_TYPE } });
}

function hasSecret(env: Config): env is Env {
  return env.SETUP_SECRET !== undefined;
}

function space(env: Env): DurableObjectStub<Space> {
  return spaceOf(env, ORIGINAL_SPACE);
}

function parseToken(token: string): Parsed | Failure {
  const dot = token.indexOf('.');
  if (dot === -1) {
    return { ok: true, account: ORIGINAL_SPACE, secret: token };
  }
  const account = token.slice(0, dot);
  const secret = token.slice(dot + 1);
  if (!ACCOUNT_ID.test(account) || !TOKEN_SECRET.test(secret)) {
    return UNKNOWN;
  }
  return { ok: true, account, secret };
}

async function reach(env: Env, parsed: Parsed): Promise<Located | Failure> {
  if (parsed.account === ORIGINAL_SPACE) {
    return { ...parsed, stub: space(env) };
  }
  if (!(await directory(env).knows(parsed.account))) {
    return UNKNOWN;
  }
  return { ...parsed, stub: spaceOf(env, parsed.account) };
}

async function locate(env: Env, token: string): Promise<Located | Failure> {
  const parsed = parseToken(token);
  return parsed.ok ? reach(env, parsed) : parsed;
}

function tokenOf(account: string, secret: string): string {
  return account === ORIGINAL_SPACE ? secret : account + '.' + secret;
}

function docRefusal(account: string, doc: string): Response | null {
  if (!doc.includes('.')) {
    return account === ORIGINAL_SPACE ? null : refuse(403, 'wrong_account', WRONG_ACCOUNT);
  }
  const match = ACCOUNT_ROOM.exec(doc);
  if (match === null) {
    return refuse(400, 'bad_request', BAD_DOC);
  }
  return match[1] === account ? null : refuse(403, 'wrong_account', WRONG_ACCOUNT);
}

async function roomOwner(env: Env, name: string): Promise<DurableObjectStub<Space> | Response> {
  if (!name.includes('.')) {
    return space(env);
  }
  const match = ACCOUNT_ROOM.exec(name);
  if (match === null) {
    return refuse(400, 'bad_request', BAD_DOC);
  }
  if (!(await directory(env).knows(match[1]))) {
    return refuse(401, 'unauthorized', BAD_TICKET);
  }
  return spaceOf(env, match[1]);
}

function joined(account: string, linked: Result<Linked>): Response {
  if (!linked.ok) {
    return answer(linked);
  }
  const { deviceId, token, linkId, spaceId } = linked.value;
  return answer({ ok: true, value: { account, linkId, deviceId, token: tokenOf(account, token), spaceId } });
}

async function ownerDevice(env: Env, req: Request): Promise<Located | Response> {
  const token = bearer(req);
  if (token === null) {
    return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
  }
  const located = await locate(env, token);
  return located.ok ? located : answer(located);
}

function holdsShareToken(req: Request): boolean {
  const token = bearer(req);
  return token !== null && isShareId(token.split('.')[0]);
}

async function shareDevice(env: Env, req: Request, shareId: string): Promise<Located | Response> {
  const token = bearer(req);
  if (token === null) {
    return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
  }
  const dot = token.indexOf('.');
  const account = token.slice(0, dot);
  if (dot === -1 || !isShareId(account)) {
    const parsed = parseToken(token);
    return answer(parsed.ok ? WRONG_SHARE : parsed);
  }
  const secret = token.slice(dot + 1);
  if (!TOKEN_SECRET.test(secret)) {
    return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
  }
  if (account !== shareId) {
    return answer(WRONG_SHARE);
  }
  if (!(await directory(env).knowsShare(shareId))) {
    return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
  }
  return { ok: true, account, secret, stub: spaceOf(env, shareId) };
}

function editFrom(fields: Record<string, unknown> | null): MemberEdit | Response {
  if (fields === null || (fields.name === undefined && fields.role === undefined)) {
    return refuse(400, 'bad_request', MALFORMED);
  }
  const { name, role } = fields;
  if (name !== undefined && typeof name !== 'string') {
    return refuse(400, 'bad_request', MALFORMED);
  }
  if (name !== undefined && !named(name)) {
    return refuse(400, 'bad_request', EMPTY_NAME);
  }
  if (role !== undefined && role !== 'editor' && role !== 'viewer') {
    return refuse(400, 'bad_request', BAD_ROLE);
  }
  return { name, role };
}

function inviteFrom(fields: Record<string, unknown> | null): InviteAsk | Response {
  if (fields !== null && fields.kind === 'device') {
    return { kind: 'device' };
  }
  if (fields === null || fields.kind !== 'person' || typeof fields.name !== 'string') {
    return refuse(400, 'bad_request', MALFORMED);
  }
  if (!named(fields.name)) {
    return refuse(400, 'bad_request', EMPTY_NAME);
  }
  if (fields.role !== 'editor' && fields.role !== 'viewer') {
    return refuse(400, 'bad_request', BAD_ROLE);
  }
  return { kind: 'person', name: fields.name, role: fields.role };
}

function oneOf(value: unknown, allowed: readonly string[]): value is string {
  return typeof value === 'string' && allowed.includes(value);
}

function bearer(req: Request): string | null {
  const header = req.headers.get('Authorization');
  const match = header === null ? null : BEARER.exec(header);
  return match === null ? null : match[1];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parse(body: Uint8Array): Record<string, unknown> | null {
  let value: unknown;
  try {
    value = JSON.parse(UTF8.decode(body));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      return null;
    }
    throw error;
  }
  return isRecord(value) ? value : null;
}

async function readBody(req: Request, limit: number): Promise<Uint8Array | null> {
  if (req.body === null) {
    return new Uint8Array(0);
  }
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of req.body) {
    size += chunk.byteLength;
    if (size > limit) {
      return null;
    }
    parts.push(chunk);
  }
  const bytes = new Uint8Array(size);
  parts.reduce((offset, part) => {
    bytes.set(part, offset);
    return offset + part.byteLength;
  }, 0);
  return bytes;
}

function address(req: Request): string | null {
  const ip = req.headers.get('CF-Connecting-IP');
  return ip === null || ip === '' ? null : addressKey(ip);
}

function named(name: string): boolean {
  return name.trim().length > 0;
}

function deviceFrom(value: unknown): DeviceInfo | Response {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.name !== 'string') {
    return refuse(400, 'bad_request', MALFORMED);
  }
  const { id, name, app, platform, channel } = value;
  if (!oneOf(app, APPS) || !oneOf(platform, PLATFORMS) || !oneOf(channel, CHANNELS)) {
    return refuse(400, 'bad_request', MALFORMED);
  }
  if (!named(name)) {
    return refuse(400, 'bad_request', EMPTY_NAME);
  }
  if (!DEVICE_ID.test(id)) {
    return refuse(400, 'bad_request', BAD_DEVICE_ID);
  }
  return { id, name, app, platform, channel };
}

function proofRefused(reason: ProofReason): Response {
  return refuse(400, 'bad_proof', PROOF_MESSAGES[reason]);
}

interface ProvenPurchase {
  secrets: AppleSecrets;
  transaction: AppleTransaction;
}

async function provenPurchase(env: Env, apple: AppleDeps, jws: string, ip: string, route: 'claim' | 'post'): Promise<ProvenPurchase | Response> {
  const secrets = appleSecrets(env);
  if (!secrets.ok) {
    return answer(secrets);
  }
  const proof = await verifyTransaction(jws, apple.rootSha256);
  if (!proof.ok) {
    return proofRefused(proof.reason);
  }
  const { originalTransactionId, transactionId, signedDate } = proof.value;
  const copy = [route, purchaseKey(originalTransactionId), transactionId, signedDate].join(':');
  const admitted = await directory(env).admitProof(copy, ip);
  if (!admitted.ok) {
    return answer(admitted);
  }
  return { secrets: secrets.value, transaction: proof.value };
}

function currentState(apple: AppleDeps, { secrets, transaction }: ProvenPurchase, now: number): Promise<Result<ApplePair | null>> {
  return subscriptionStatus(apple, secrets, transaction.environment, transaction.bundleId, transaction.originalTransactionId, now);
}

interface FreshWrite {
  write: AppleWrite;
  current: AppleTransaction | null;
}

async function freshWrite(apple: AppleDeps, purchase: ProvenPurchase, now: number): Promise<Result<FreshWrite>> {
  const { transaction } = purchase;
  const answered = await currentState(apple, purchase, now);
  if (!answered.ok) {
    return answered;
  }
  if (answered.value === null) {
    return { ok: true, value: { write: appleWrite({ transaction, renewal: null }, now, transaction.signedDate, null, false), current: null } };
  }
  const write = appleWrite(answered.value, now, eventTime(answered.value), null, true);
  return { ok: true, value: { write, current: answered.value.transaction } };
}

async function askedWrite(env: Env, apple: AppleDeps, transaction: AppleTransaction, event: AppleNotification, now: number): Promise<AppleWrite | null> {
  const secrets = appleSecrets(env);
  const answered = secrets.ok ? await currentState(apple, { secrets: secrets.value, transaction }, now) : secrets;
  if (!answered.ok || answered.value === null) {
    return null;
  }
  return appleWrite(answered.value, now, Math.max(event.signedDate, eventTime(answered.value)), event.notificationUUID, true);
}

async function openedAccount(env: Env, account: string, linkId: string, device: DeviceInfo, openBy: number): Promise<Result<Linked>> {
  let linked: Result<Linked>;
  try {
    linked = await spaceOf(env, account).createAccount(account, linkId, device, openBy);
  } catch (error) {
    console.error(`Worker: account ${account} could not be opened`, error);
    await directory(env).forget(account);
    throw error;
  }
  if (!linked.ok) {
    await directory(env).forget(account);
  }
  return linked;
}

function purchaseHolder(env: Env, account: string): DurableObjectStub<Space> {
  if (account === ORIGINAL_SPACE) {
    throw new Error('The directory names the original space as the holder of a purchase');
  }
  return spaceOf(env, account);
}

type Told = Awaited<ReturnType<Space['applyApple']>> | Awaited<ReturnType<Space['recheckApple']>>;

function noticedOwner(env: Env, { originalTransactionId, appAccountToken }: AppleTransaction): Promise<string | null> {
  return directory(env).notifiedPurchase(purchaseKey(originalTransactionId), appAccountToken);
}

async function tellHolder(
  env: Env,
  owner: string | null,
  transaction: AppleTransaction,
  tell: (holder: DurableObjectStub<Space>) => Promise<Told>,
  rounds: number = HOLDER_ROUNDS,
): Promise<Response> {
  if (owner === null) {
    return new Response(null, { status: 200 });
  }
  const told = await tell(purchaseHolder(env, owner));
  if (told === 'absent' && !(await directory(env).forgetUnopened(owner))) {
    return answer(PURCHASE_BUSY);
  }
  if (told !== 'released' && told !== 'absent') {
    return new Response(null, { status: 200 });
  }
  return rounds > 1 ? tellHolder(env, await noticedOwner(env, transaction), transaction, tell, rounds - 1) : answer(PURCHASE_BUSY);
}

interface Claim {
  key: string;
  linkId: string | null;
  write: AppleWrite;
  device: DeviceInfo;
  chosen: boolean;
  ip: string;
  now: number;
}

async function claimPurchase(env: Env, claim: Claim, released: string | null = null, rounds: number = HOLDER_ROUNDS): Promise<Response> {
  if (rounds === 0) {
    return answer(PURCHASE_BUSY);
  }
  const { key, linkId, write, device, chosen, ip, now } = claim;
  const fresh = { account: randomBase64url(8), linkId: crypto.randomUUID() };
  const openBy = Date.now() + OPENING_MS;
  const found = await directory(env).restorePurchase(key, linkId, fresh, released, ip);
  if (!found.ok) {
    return answer(found);
  }
  const { account } = found.value;
  const stub = purchaseHolder(env, account);
  if (found.value.kind === 'named') {
    const refused = await stub.releasePurchase(key, device.id, found.value.used, chosen);
    return refused.ok ? claimPurchase(env, claim, account, rounds - 1) : answer(refused);
  }
  if (found.value.kind === 'created') {
    const linked = await openedAccount(env, account, fresh.linkId, device, openBy);
    if (linked.ok) {
      await stub.applyApple(write, now, 'holder');
    }
    return joined(account, linked);
  }
  const applied = await stub.applyApple(write, now, 'holder');
  if (applied === 'absent') {
    return (await directory(env).forgetUnopened(account)) ? claimPurchase(env, claim, null, rounds - 1) : answer(PURCHASE_BUSY);
  }
  return applied === 'erasing' ? answer(ERASING) : joined(account, await stub.join(device, 'purchase'));
}

interface Post {
  key: string;
  linkId: string | null;
  account: string;
  deviceId: string;
}

async function attachPurchase(env: Env, post: Post, released: string | null = null, rounds: number = HOLDER_ROUNDS): Promise<Response | null> {
  if (rounds === 0) {
    return answer(PURCHASE_BUSY);
  }
  const { key, linkId, account, deviceId } = post;
  const attached = await directory(env).attachPurchase(key, account, linkId, released);
  if (attached.kind === 'attached') {
    return null;
  }
  if (attached.kind === 'wrong_account') {
    return refuse(403, 'wrong_account', FOREIGN_PURCHASE);
  }
  const holder = purchaseHolder(env, attached.account);
  if (attached.kind === 'named') {
    const given = await holder.releasePurchase(key, deviceId, attached.used, false);
    if (given.ok) {
      return attachPurchase(env, post, attached.account, rounds - 1);
    }
    return answer(given.error === 'link_choice' ? LINK_NEEDED : given);
  }
  if (await holder.isAccount()) {
    return refuse(409, 'held_elsewhere', HELD_ELSEWHERE);
  }
  return (await directory(env).forgetUnopened(attached.account)) ? attachPurchase(env, post, null, rounds - 1) : answer(PURCHASE_BUSY);
}

const ROUTES: readonly Route[] = [
  {
    path: /^\/space$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      const secret = bearer(req);
      if (secret === null) {
        return refuse(401, 'unauthorized', BAD_SECRET);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.deviceId !== 'string' || typeof fields.deviceName !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      if (!named(fields.deviceName)) {
        return refuse(400, 'bad_request', EMPTY_NAME);
      }
      return answer(await space(env).enrol(secret, fields.deviceId, fields.deviceName, ip));
    },
  },
  {
    path: /^\/pair$/,
    method: 'POST',
    run: async ({ env, req }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      return answer(await space(env).pairCode(token));
    },
  },
  {
    path: /^\/pair\/claim$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      const fields = parse(body);
      if (
        fields === null ||
        typeof fields.code !== 'string' ||
        typeof fields.deviceId !== 'string' ||
        typeof fields.deviceName !== 'string'
      ) {
        return refuse(400, 'bad_request', MALFORMED);
      }
      if (!named(fields.deviceName)) {
        return refuse(400, 'bad_request', EMPTY_NAME);
      }
      return answer(await space(env).claim(fields.code, fields.deviceId, fields.deviceName, ip));
    },
  },
  {
    path: /^\/ticket$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.doc !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const parsed = parseToken(token);
      if (!parsed.ok) {
        return answer(parsed);
      }
      const refusal = docRefusal(parsed.account, fields.doc);
      if (refusal !== null) {
        return refusal;
      }
      const located = await reach(env, parsed);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.ticket(located.secret, fields.doc));
    },
  },
  {
    path: /^\/devices$/,
    method: 'GET',
    run: async ({ env, req }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.devices(located.secret));
    },
  },
  {
    path: /^\/devices\/([^/]+)$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.removeDevice(located.secret, match[1]));
    },
  },
  {
    path: /^\/plans\/([^/]+)$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const parsed = parseToken(token);
      if (!parsed.ok) {
        return answer(parsed);
      }
      const refusal = docRefusal(parsed.account, match[1]);
      if (refusal !== null) {
        return refusal;
      }
      const located = await reach(env, parsed);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.purgePlan(located.secret, match[1]));
    },
  },
  {
    path: /^\/v1\/accounts$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      const fields = parse(body);
      if (fields === null) {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const device = deviceFrom(fields.device);
      if (device instanceof Response) {
        return device;
      }
      const accountId = randomBase64url(8);
      const linkId = crypto.randomUUID();
      const openBy = Date.now() + OPENING_MS;
      const opened = await directory(env).openAccount(accountId, linkId, ip);
      if (!opened.ok) {
        return answer(opened);
      }
      return joined(accountId, await openedAccount(env, accountId, linkId, device, openBy));
    },
  },
  {
    path: /^\/v1\/entitlement$/,
    method: 'GET',
    run: async ({ env, req, dated }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.entitlement(located.secret, dated));
    },
  },
  {
    path: /^\/v1\/link\/code$/,
    method: 'POST',
    run: async ({ env, req }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      const who = await located.stub.whoIs(located.secret);
      if (!who.ok) {
        return answer(who);
      }
      return answer(await directory(env).issueCode(located.account));
    },
  },
  {
    path: /^\/v1\/link\/claim$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      if (req.headers.has('Authorization')) {
        return refuse(400, 'bad_request', MOVE_NOT_BUILT);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.code !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const device = deviceFrom(fields.device);
      if (device instanceof Response) {
        return device;
      }
      const claimed = await directory(env).claimCode(fields.code, ip);
      if (!claimed.ok) {
        return answer(claimed);
      }
      const { account } = claimed.value;
      return joined(account, await spaceOf(env, account).join(device, 'code'));
    },
  },
  {
    path: /^\/v1\/apple\/claim$/,
    method: 'POST',
    maxBody: SIGNED_BODY_BYTES,
    run: async ({ env, req, body, apple }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      if (req.headers.has('Authorization')) {
        return refuse(400, 'bad_request', MOVE_NOT_BUILT);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.jws !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const { newAccount } = fields;
      if (newAccount !== undefined && typeof newAccount !== 'boolean') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const device = deviceFrom(fields.device);
      if (device instanceof Response) {
        return device;
      }
      const purchase = await provenPurchase(env, apple, fields.jws, ip, 'claim');
      if (purchase instanceof Response) {
        return purchase;
      }
      const now = Date.now();
      const written = await freshWrite(apple, purchase, now);
      if (!written.ok) {
        return answer(written);
      }
      const { write, current } = written.value;
      if (!ofThisPeriod(purchase.transaction, current, now)) {
        return refuse(409, 'stale_proof', STALE_PROOF);
      }
      return claimPurchase(env, { key: write.input.id, linkId: purchase.transaction.appAccountToken, write, device, chosen: newAccount === true, ip, now });
    },
  },
  {
    path: /^\/v1\/apple\/transactions$/,
    method: 'POST',
    maxBody: SIGNED_BODY_BYTES,
    run: async ({ env, req, body, apple, dated }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      if (located.account === ORIGINAL_SPACE) {
        return refuse(400, 'bad_request', NOT_AN_ACCOUNT);
      }
      const who = await located.stub.whoIs(located.secret);
      if (!who.ok) {
        return answer(who);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.jws !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const purchase = await provenPurchase(env, apple, fields.jws, ip, 'post');
      if (purchase instanceof Response) {
        return purchase;
      }
      const now = Date.now();
      const written = await freshWrite(apple, purchase, now);
      if (!written.ok) {
        return answer(written);
      }
      const { write } = written.value;
      const refusal = await attachPurchase(env, {
        key: write.input.id,
        linkId: purchase.transaction.appAccountToken,
        account: located.account,
        deviceId: who.value.deviceId,
      });
      if (refusal !== null) {
        return refusal;
      }
      if ((await located.stub.applyApple(write, now, 'holder')) === 'erasing') {
        return answer(ERASING);
      }
      return answer(await located.stub.entitlement(located.secret, dated));
    },
  },
  {
    path: /^\/v1\/apple\/notifications$/,
    method: 'POST',
    anyClient: true,
    maxBody: CALLBACK_BODY_BYTES,
    run: async ({ env, body, apple }) => {
      const fields = parse(body);
      if (fields === null || typeof fields.signedPayload !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const now = Date.now();
      const notification = await verifyNotification(fields.signedPayload, apple.rootSha256, now);
      if (!notification.ok) {
        return proofRefused(notification.reason);
      }
      const { notificationType, subtype, summary, signedTransactionInfo, signedRenewalInfo } = notification.value;
      const named = `${notificationType}${subtype === null ? '' : '/' + subtype}`;
      if (summary) {
        console.info(`Apple: notification ${named} ignored: it carries a summary`);
        return new Response(null, { status: 200 });
      }
      console.info(`Apple: notification ${named}`);
      if (!(HANDLED_NOTIFICATIONS as readonly string[]).includes(notificationType)) {
        return new Response(null, { status: 200 });
      }
      if (signedTransactionInfo === null) {
        return proofRefused('malformed');
      }
      const pair = await verifyPair(signedTransactionInfo, signedRenewalInfo, apple.rootSha256, now);
      if (!pair.ok) {
        return proofRefused(pair.reason);
      }
      if (pair.value.transaction.environment !== notification.value.environment) {
        return proofRefused('wrong_environment');
      }
      const { transaction, renewal } = pair.value;
      const owner = await noticedOwner(env, transaction);
      if (owner === null) {
        return new Response(null, { status: 200 });
      }
      if (asksFirst(notificationType, transaction)) {
        const asked = await askedWrite(env, apple, transaction, notification.value, now);
        if (asked === null) {
          console.error(`Apple: notification ${named} for ${transaction.originalTransactionId} waits: the current state is not known and is asked again`);
          return tellHolder(env, owner, transaction, (holder) => holder.recheckApple(transaction, now));
        }
        return tellHolder(env, owner, transaction, (holder) => holder.applyApple(asked, now, 'notice'));
      }
      const write = appleWrite(pair.value, now, notification.value.signedDate, notification.value.notificationUUID, renewal !== null);
      return tellHolder(env, owner, transaction, (holder) => holder.applyApple(write, now, 'notice'));
    },
  },
  {
    path: /^\/v1\/account$/,
    method: 'DELETE',
    run: async ({ env, req }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      const erased = await located.stub.eraseAccount(located.secret);
      if (!erased.ok) {
        return answer(erased);
      }
      return new Response(null, { status: 204 });
    },
  },
  {
    path: /^\/v1\/shares$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const token = bearer(req);
      if (token === null) {
        return refuse(401, 'unauthorized', UNKNOWN_DEVICE);
      }
      const fields = parse(body);
      if (
        fields === null ||
        typeof fields.plan !== 'string' ||
        typeof fields.ownerName !== 'string' ||
        typeof fields.deviceName !== 'string'
      ) {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const { plan, ownerName, deviceName } = fields;
      if (!named(ownerName) || !named(deviceName)) {
        return refuse(400, 'bad_request', EMPTY_NAME);
      }
      if (!PLAN_DOC.test(plan)) {
        return answer(BAD_PLAN);
      }
      const located = await locate(env, token);
      if (!located.ok) {
        return answer(located);
      }
      return answer(await located.stub.sharePlan(located.secret, shareIdFrom(randomBase64url(8)), plan, ownerName, deviceName));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/owner-device$/,
    method: 'POST',
    run: async ({ env, req, match, body }) => {
      const fields = parse(body);
      if (fields === null || typeof fields.deviceName !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      if (!named(fields.deviceName)) {
        return refuse(400, 'bad_request', EMPTY_NAME);
      }
      const owner = await ownerDevice(env, req);
      return owner instanceof Response ? owner : answer(await owner.stub.openOwnShare(owner.secret, match[1], fields.deviceName));
    },
  },
  {
    path: /^\/v1\/shares\/claim$/,
    method: 'POST',
    run: async ({ env, req, body }) => {
      const ip = address(req);
      if (ip === null) {
        return refuse(400, 'bad_request', NO_ADDRESS);
      }
      const fields = parse(body);
      if (fields === null || typeof fields.code !== 'string' || typeof fields.deviceName !== 'string') {
        return refuse(400, 'bad_request', MALFORMED);
      }
      const { code, deviceName } = fields;
      if (!named(deviceName)) {
        return refuse(400, 'bad_request', EMPTY_NAME);
      }
      const found = await directory(env).findShareCode(code, ip);
      if (!found.ok) {
        return answer(found);
      }
      const { shareId, hash } = found.value;
      return answer(await spaceOf(env, shareId).claimInvite(hash, deviceName));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})$/,
    method: 'GET',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      return device instanceof Response ? device : answer(await device.stub.viewShare(device.secret));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const byMember = holdsShareToken(req);
      const device = byMember ? await shareDevice(env, req, match[1]) : await ownerDevice(env, req);
      if (device instanceof Response) {
        return device;
      }
      const ended = byMember ? await device.stub.endShare(device.secret) : await device.stub.endOwnShare(device.secret, match[1]);
      return ended.ok ? new Response(null, { status: 204 }) : answer(ended);
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/authors$/,
    method: 'GET',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      if (device instanceof Response) {
        return device;
      }
      const after = new URL(req.url).searchParams.get('after');
      if (after === null || !AFTER_ROW.test(after)) {
        return refuse(400, 'bad_request', MALFORMED);
      }
      return answer(await device.stub.shareAuthors(device.secret, Number(after)));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/invites$/,
    method: 'POST',
    run: async ({ env, req, match, body }) => {
      const device = await shareDevice(env, req, match[1]);
      if (device instanceof Response) {
        return device;
      }
      const ask = inviteFrom(parse(body));
      return ask instanceof Response ? ask : answer(await device.stub.issueInvite(device.secret, ask));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/invites\/([0-9a-f]{16})$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      return device instanceof Response ? device : answer(await device.stub.cancelInvite(device.secret, match[2]));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/members\/([A-Za-z0-9_-]{11})$/,
    method: 'PATCH',
    run: async ({ env, req, match, body }) => {
      const device = await shareDevice(env, req, match[1]);
      if (device instanceof Response) {
        return device;
      }
      const edit = editFrom(parse(body));
      return edit instanceof Response ? edit : answer(await device.stub.editShareMember(device.secret, match[2], edit));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/members\/([A-Za-z0-9_-]{11})$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      return device instanceof Response ? device : answer(await device.stub.removeShareMember(device.secret, match[2]));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/devices\/([A-Za-z0-9_-]{11})$/,
    method: 'DELETE',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      return device instanceof Response ? device : answer(await device.stub.removeShareDevice(device.secret, match[2]));
    },
  },
  {
    path: /^\/v1\/shares\/(s-[A-Za-z0-9_-]{11})\/ticket$/,
    method: 'POST',
    run: async ({ env, req, match }) => {
      const device = await shareDevice(env, req, match[1]);
      return device instanceof Response ? device : answer(await device.stub.shareTicket(device.secret));
    },
  },
];

async function api(req: Request, env: Env, pathname: string, apple: AppleDeps, lowest: number): Promise<Response> {
  const matching = ROUTES.flatMap((route) => {
    const match = route.path.exec(pathname);
    return match === null ? [] : [{ route, match }];
  });
  if (matching.length === 0) {
    return refuse(404, 'not_found', NOT_FOUND);
  }
  const chosen = matching.find(({ route }) => route.method === req.method);
  if (chosen === undefined) {
    return refuse(405, 'not_found', WRONG_METHOD);
  }
  const protocol = protocolOf(req);
  if (protocol === null) {
    return refuse(400, 'bad_request', BAD_CLIENT);
  }
  if (protocol < lowest && chosen.route.anyClient !== true) {
    return refuse(403, 'update_required', UPDATE_REQUIRED);
  }
  const limit = chosen.route.maxBody ?? MAX_BODY_BYTES;
  const body = await readBody(req, limit);
  if (body === null) {
    return refuse(413, 'too_large', tooLarge(limit));
  }
  return chosen.route.run({ env, req, match: chosen.match, body, apple, dated: protocol >= ERASE_DATE_PROTOCOL });
}

async function admitted(env: Env, ticket: string, name: string): Promise<{ deviceId: string; full: boolean; share: ShareAdmission | null } | Response> {
  const shareId = shareOfRoom(name);
  if (shareId !== null) {
    if (!(await directory(env).knowsShare(shareId))) {
      return refuse(401, 'unauthorized', BAD_TICKET);
    }
    const consumed = await spaceOf(env, shareId).consumeShareTicket(ticket, name);
    return consumed.ok ? { deviceId: consumed.value.deviceId, full: consumed.value.full === true, share: consumed.value } : answer(consumed);
  }
  const owner = await roomOwner(env, name);
  if (owner instanceof Response) {
    return owner;
  }
  const consumed = await owner.consumeTicket(ticket, name);
  return consumed.ok ? { deviceId: consumed.value.deviceId, full: consumed.value.full === true, share: null } : answer(consumed);
}

async function admit(req: Request, lobby: Lobby<Env>, env: Env): Promise<Request | Response> {
  if (lobby.className !== 'Room') {
    return refuse(404, 'not_found', NOT_FOUND);
  }
  const url = new URL(req.url);
  const ticket = url.searchParams.get('ticket');
  if (ticket === null) {
    return refuse(401, 'unauthorized', NO_TICKET);
  }
  const socket = await admitted(env, ticket, lobby.name);
  if (socket instanceof Response) {
    return socket;
  }
  url.searchParams.delete('ticket');
  url.searchParams.delete(CONNECTION_PARAM);
  const forwarded = new Request(url.toString(), req);
  forwarded.headers.set(DEVICE_HEADER, socket.deviceId);
  [MEMBER_HEADER, ROLE_HEADER, ROLE_CHANGE_HEADER, FULL_HEADER].forEach((header) => forwarded.headers.delete(header));
  if (socket.full) {
    forwarded.headers.set(FULL_HEADER, '1');
  }
  if (socket.share !== null) {
    forwarded.headers.set(MEMBER_HEADER, socket.share.member);
    forwarded.headers.set(ROLE_HEADER, socket.share.role);
    forwarded.headers.set(ROLE_CHANGE_HEADER, String(socket.share.change));
  }
  forwarded.headers.delete(PROPS_HEADER);
  return forwarded;
}

async function room(req: Request, env: Env, pathname: string, name: string): Promise<Response> {
  const routed = await routePartykitRequest(req, env, {
    jurisdiction: roomJurisdiction(name),
    onBeforeConnect: (incoming, lobby) => admit(incoming, lobby, env),
    onBeforeRequest: () => refuse(404, 'not_found', NOT_FOUND),
  });
  if (routed === null) {
    throw new Error(`partyserver did not route ${pathname}`);
  }
  return routed;
}

async function dispatch(req: Request, env: Config, pathname: string, apple: AppleDeps, lowest: number): Promise<Response> {
  const secret = configuredSecret(env.SETUP_SECRET);
  if (!secret.ok) {
    return answer(secret);
  }
  if (!hasSecret(env)) {
    throw new Error('The setup secret passed its check but is missing from the environment.');
  }
  const roomPath = ROOM_PATH.exec(pathname);
  return roomPath === null ? api(req, env, pathname, apple, lowest) : room(req, env, pathname, roomPath[1]);
}

export async function handle(req: Request, env: Config, apple: AppleDeps = PRODUCTION_APPLE, lowest: number = LOWEST_PROTOCOL): Promise<Response> {
  const { pathname } = new URL(req.url);
  try {
    return await dispatch(req, env, pathname, apple, lowest);
  } catch (error) {
    console.error(`Worker: ${req.method} ${pathname} failed`, error);
    return refuse(500, 'internal', FAILED);
  }
}

export default { fetch: (req: Request, env: Config): Promise<Response> => handle(req, env) };

import { routePartykitRequest, type Lobby } from 'partyserver';
import {
  appleSecrets,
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
  type AppleSecrets,
  type AppleTransaction,
  type AppleWrite,
} from './apple';
import type { ProofReason } from './x509';
import { configuredSecret, DEVICE_ID, randomBase64url, type DeviceInfo, type ErrorCode, type Failure, type Linked, type Result } from './auth';
import { directory, ORIGINAL_SPACE } from './directory';
import type { Space } from './space';
import { DEVICE_HEADER } from './limits';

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
}

interface Route {
  path: RegExp;
  method: string;
  maxBody?: number;
  run(call: Call): Promise<Response>;
}

const MAX_BODY_BYTES = 4096;
const SIGNED_BODY_BYTES = 16_384;
const CALLBACK_BODY_BYTES = 65_536;
const SPACE_NAME = 'space';
const ROOM_PATH = /^\/parties\/room\/[^/]+$/;
const JSON_TYPE = 'application/json';
const BEARER = /^Bearer (.+)$/i;
const PROPS_HEADER = 'x-partykit-props';
const CONNECTION_PARAM = '_pk';
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const ACCOUNT_ID = /^[A-Za-z0-9_-]{11}$/;
const TOKEN_SECRET = /^[A-Za-z0-9_-]{43}$/;
const ACCOUNT_ROOM = /^([A-Za-z0-9_-]{11})\.(?:[A-Za-z0-9_-]{11}|ix-[A-Za-z0-9_-]{11})$/;
const APPS = ['webboard', 'webhub', 'websync'];
const PLATFORMS = ['ios', 'macos', 'linux', 'windows'];
const CHANNELS = ['store', 'direct'];

const NOT_FOUND = 'There is nothing at this address on the WebBoard server.';
const WRONG_METHOD = 'This address does not take that method.';
const NOT_AN_ACCOUNT = 'The original sync space holds every product and takes no purchase.';
const HELD_ELSEWHERE = 'Another sync account holds this purchase. Restore Purchases moves this device there.';
const FOREIGN_PURCHASE = 'This purchase was made for a sync account that is not this one. Use Restore Purchases.';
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

function refuse(status: number, error: ErrorCode, message: string, retryAfter?: number): Response {
  const headers = new Headers({ 'Content-Type': JSON_TYPE });
  if (retryAfter !== undefined) {
    headers.set('Retry-After', String(retryAfter));
  }
  return new Response(JSON.stringify({ error, message }), { status, headers });
}

function answer<T>(result: Result<T>): Response {
  if (!result.ok) {
    return refuse(result.status, result.error, result.message, result.retryAfter);
  }
  return new Response(JSON.stringify(result.value), { status: 200, headers: { 'Content-Type': JSON_TYPE } });
}

function hasSecret(env: Config): env is Env {
  return env.SETUP_SECRET !== undefined;
}

function space(env: Env): DurableObjectStub<Space> {
  return env.Space.getByName(SPACE_NAME);
}

function accountSpace(env: Env, account: string): DurableObjectStub<Space> {
  return account === ORIGINAL_SPACE ? space(env) : env.Space.getByName(account);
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
  return { ...parsed, stub: env.Space.getByName(parsed.account) };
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
  return env.Space.getByName(match[1]);
}

function joined(account: string, linked: Result<Linked>): Response {
  if (!linked.ok) {
    return answer(linked);
  }
  const { deviceId, token, linkId, spaceId } = linked.value;
  return answer({ ok: true, value: { account, linkId, deviceId, token: tokenOf(account, token), spaceId } });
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
  return ip === null || ip === '' ? null : ip;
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

async function provenPurchase(env: Env, apple: AppleDeps, jws: string): Promise<ProvenPurchase | Response> {
  const secrets = appleSecrets(env);
  if (!secrets.ok) {
    return answer(secrets);
  }
  const proof = await verifyTransaction(jws, apple.rootSha256);
  if (!proof.ok) {
    return proofRefused(proof.reason);
  }
  return { secrets: secrets.value, transaction: proof.value };
}

async function freshWrite(apple: AppleDeps, purchase: ProvenPurchase, now: number): Promise<Result<AppleWrite>> {
  const { transaction } = purchase;
  const answered = await subscriptionStatus(
    apple,
    purchase.secrets,
    transaction.environment,
    transaction.bundleId,
    transaction.originalTransactionId,
    now,
  );
  if (!answered.ok) {
    return answered;
  }
  if (answered.value === null) {
    return { ok: true, value: appleWrite({ transaction, renewal: null }, now, transaction.signedDate, null, false) };
  }
  return { ok: true, value: appleWrite(answered.value, now, eventTime(answered.value), null, true) };
}

async function openedAccount(env: Env, account: string, linkId: string, device: DeviceInfo): Promise<Result<Linked>> {
  let linked: Result<Linked>;
  try {
    linked = await env.Space.getByName(account).createAccount(account, linkId, device);
  } catch (error) {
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
  return env.Space.getByName(account);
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
      const opened = await directory(env).openAccount(accountId, linkId, ip);
      if (!opened.ok) {
        return answer(opened);
      }
      return joined(accountId, await openedAccount(env, accountId, linkId, device));
    },
  },
  {
    path: /^\/v1\/entitlement$/,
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
      return answer(await located.stub.entitlement(located.secret));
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
      return joined(account, await accountSpace(env, account).join(device));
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
      const device = deviceFrom(fields.device);
      if (device instanceof Response) {
        return device;
      }
      const purchase = await provenPurchase(env, apple, fields.jws);
      if (purchase instanceof Response) {
        return purchase;
      }
      const now = Date.now();
      const written = await freshWrite(apple, purchase, now);
      if (!written.ok) {
        return answer(written);
      }
      const write = written.value;
      const fresh = { account: randomBase64url(8), linkId: crypto.randomUUID() };
      const restored = await directory(env).restorePurchase(write.input.id, purchase.transaction.appAccountToken, fresh, ip);
      if (!restored.ok) {
        return answer(restored);
      }
      const { account, created } = restored.value;
      const stub = purchaseHolder(env, account);
      if (created) {
        const linked = await openedAccount(env, account, fresh.linkId, device);
        if (linked.ok) {
          await stub.applyApple(write, now);
        }
        return joined(account, linked);
      }
      await stub.applyApple(write, now);
      return joined(account, await stub.join(device));
    },
  },
  {
    path: /^\/v1\/apple\/transactions$/,
    method: 'POST',
    maxBody: SIGNED_BODY_BYTES,
    run: async ({ env, req, body, apple }) => {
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
      const purchase = await provenPurchase(env, apple, fields.jws);
      if (purchase instanceof Response) {
        return purchase;
      }
      const now = Date.now();
      const written = await freshWrite(apple, purchase, now);
      if (!written.ok) {
        return answer(written);
      }
      const write = written.value;
      const attached = await directory(env).attachPurchase(write.input.id, located.account, purchase.transaction.appAccountToken);
      if (attached === 'held_elsewhere') {
        return refuse(409, 'held_elsewhere', HELD_ELSEWHERE);
      }
      if (attached === 'wrong_account') {
        return refuse(403, 'wrong_account', FOREIGN_PURCHASE);
      }
      await located.stub.applyApple(write, now);
      return answer(await located.stub.entitlement(located.secret));
    },
  },
  {
    path: /^\/v1\/apple\/notifications$/,
    method: 'POST',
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
      const { originalTransactionId, appAccountToken } = pair.value.transaction;
      const owner = await directory(env).notifiedPurchase(purchaseKey(originalTransactionId), appAccountToken);
      if (owner === null) {
        return new Response(null, { status: 200 });
      }
      const write = appleWrite(pair.value, now, notification.value.signedDate, notification.value.notificationUUID, pair.value.renewal !== null);
      await purchaseHolder(env, owner).applyApple(write, now);
      return new Response(null, { status: 200 });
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
];

async function api(req: Request, env: Env, pathname: string, apple: AppleDeps): Promise<Response> {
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
  const limit = chosen.route.maxBody ?? MAX_BODY_BYTES;
  const body = await readBody(req, limit);
  if (body === null) {
    return refuse(413, 'too_large', tooLarge(limit));
  }
  return chosen.route.run({ env, req, match: chosen.match, body, apple });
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
  const owner = await roomOwner(env, lobby.name);
  if (owner instanceof Response) {
    return owner;
  }
  const consumed = await owner.consumeTicket(ticket, lobby.name);
  if (!consumed.ok) {
    return answer(consumed);
  }
  url.searchParams.delete('ticket');
  url.searchParams.delete(CONNECTION_PARAM);
  const forwarded = new Request(url.toString(), req);
  forwarded.headers.set(DEVICE_HEADER, consumed.value.deviceId);
  forwarded.headers.delete(PROPS_HEADER);
  return forwarded;
}

async function room(req: Request, env: Env, pathname: string): Promise<Response> {
  const routed = await routePartykitRequest(req, env, {
    onBeforeConnect: (incoming, lobby) => admit(incoming, lobby, env),
    onBeforeRequest: () => refuse(404, 'not_found', NOT_FOUND),
  });
  if (routed === null) {
    throw new Error(`partyserver did not route ${pathname}`);
  }
  return routed;
}

export async function handle(req: Request, env: Config, apple: AppleDeps = PRODUCTION_APPLE): Promise<Response> {
  const secret = configuredSecret(env.SETUP_SECRET);
  if (!secret.ok) {
    return answer(secret);
  }
  if (!hasSecret(env)) {
    throw new Error('The setup secret passed its check but is missing from the environment.');
  }
  const pathname = new URL(req.url).pathname;
  return ROOM_PATH.test(pathname) ? room(req, env, pathname) : api(req, env, pathname, apple);
}

export default { fetch: (req: Request, env: Config): Promise<Response> => handle(req, env) };

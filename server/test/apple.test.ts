import { env, runInDurableObject } from 'cloudflare:test';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import {
  appleSecrets,
  fromApple,
  GRACE_CHECK_MS,
  HANDLED_NOTIFICATIONS,
  RECHECK_MS,
  verifyNotification,
  verifyPair,
  verifyTransaction,
  type AppleDeps,
  type AppleRenewal,
  type AppleSecrets,
  type AppleTransaction,
} from '../src/apple';
import { randomBase64url } from '../src/auth';
import { applePlanOf } from '../src/catalogue';
import { Directory, DIRECTORY_NAME, directorySchema } from '../src/directory';
import { handle } from '../src/index';
import { Space } from '../src/space';
import { base64url, makeChain, sequence, signJws, type Chain } from './apple-chain';

const ORIGIN = 'https://webboard.rokass.org';
const DAY = 86_400_000;
const HOUR = 3_600_000;
const BUNDLE = 'org.rokass.webboard';
const YEARLY = 'org.rokass.webboard.sync.year';
const CANNOT_ASK = 'The sync server cannot ask the App Store at the moment, so the purchase is not applied yet. The App Store keeps it.';
const FAILED = { error: 'internal', message: 'The sync server could not finish this request. Try again later.' };
const SUITE = 'org.rokass.webboard.suite.year';

let chain: Chain;
let secrets: AppleSecrets;
let signer: CryptoKeyPair;
let addresses = 0;
let transactions = 0;

interface Account {
  account: string;
  linkId: string;
  deviceId: string;
  token: string;
}

interface SourceRow {
  plan: string;
  environment: string;
  state: string;
  until: number;
  renews: number;
  event_at: number;
}

type Answer = (request: Request) => Response | Promise<Response>;

function pem(der: ArrayBuffer): string {
  const body = btoa(String.fromCharCode(...new Uint8Array(der)));
  return `-----BEGIN PRIVATE KEY-----\n${body.match(/.{1,64}/g)?.join('\n')}\n-----END PRIVATE KEY-----\n`;
}

beforeAll(async () => {
  chain = await makeChain();
  signer = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  secrets = {
    key: pem((await crypto.subtle.exportKey('pkcs8', signer.privateKey)) as ArrayBuffer),
    keyId: 'TESTKEY001',
    issuerId: crypto.randomUUID(),
  };
});

function configured(): Env {
  return { ...env, APPLE_IAP_KEY: secrets.key, APPLE_IAP_KEY_ID: secrets.keyId, APPLE_ISSUER_ID: secrets.issuerId };
}

function newTransactionId(): string {
  transactions += 1;
  return String(2_000_000_000_000 + Date.now() * 10 + transactions).slice(-15);
}

function transaction(partial: Record<string, unknown> = {}): Record<string, unknown> {
  const now = Date.now();
  return {
    transactionId: newTransactionId(),
    originalTransactionId: '100000000000001',
    bundleId: BUNDLE,
    productId: YEARLY,
    type: 'Auto-Renewable Subscription',
    environment: 'Sandbox',
    purchaseDate: now - DAY,
    expiresDate: now + 30 * DAY,
    signedDate: now,
    ...partial,
  };
}

function renewal(partial: Record<string, unknown> = {}): Record<string, unknown> {
  return { originalTransactionId: '100000000000001', autoRenewStatus: 1, environment: 'Sandbox', signedDate: Date.now(), ...partial };
}

function apple(answer: Answer = () => new Response('down', { status: 503 })): { deps: AppleDeps; calls: Request[] } {
  const calls: Request[] = [];
  return {
    calls,
    deps: {
      rootSha256: chain.rootSha256,
      fetch: async (request) => {
        calls.push(request);
        return answer(request);
      },
    },
  };
}

async function statusAnswer(otid: string, tx: Record<string, unknown>, renewalInfo: Record<string, unknown> | null): Promise<Response> {
  const item = {
    originalTransactionId: otid,
    status: 1,
    signedTransactionInfo: await signJws(chain, tx),
    ...(renewalInfo === null ? {} : { signedRenewalInfo: await signJws(chain, renewalInfo) }),
  };
  return Response.json({ environment: 'Sandbox', bundleId: BUNDLE, appAppleId: 1, data: [{ subscriptionGroupIdentifier: '1', lastTransactions: [item] }] });
}

function request(path: string, init: { method?: string; token?: string; body?: unknown } = {}): Request {
  addresses += 1;
  const headers = new Headers({ 'CF-Connecting-IP': 'apple-client-' + addresses });
  if (init.token !== undefined) {
    headers.set('Authorization', 'Bearer ' + init.token);
  }
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  return new Request(ORIGIN + path, { method: init.method ?? 'GET', headers, body });
}

function device(): Record<string, string> {
  const id = randomBase64url(8);
  return { id, name: 'Device ' + id, app: 'webboard', platform: 'ios', channel: 'store' };
}

async function newAccount(): Promise<Account> {
  const response = await handle(request('/v1/accounts', { method: 'POST', body: { device: device() } }), env);
  expect(response.status).toBe(200);
  const body: Record<string, unknown> = await response.json();
  return { account: String(body.account), linkId: String(body.linkId), deviceId: String(body.deviceId), token: String(body.token) };
}

function claim(jws: string, deps: AppleDeps, environment: Env = configured(), dev: Record<string, string> = device()): Promise<Response> {
  return handle(request('/v1/apple/claim', { method: 'POST', body: { jws, device: dev } }), environment, deps);
}

function attach(token: string, jws: string, deps: AppleDeps): Promise<Response> {
  return handle(request('/v1/apple/transactions', { method: 'POST', token, body: { jws } }), configured(), deps);
}

function notify(signedPayload: string, deps: AppleDeps): Promise<Response> {
  return handle(request('/v1/apple/notifications', { method: 'POST', body: { signedPayload } }), configured(), deps);
}

async function notification(type: string, subtype: string | null, tx: Record<string, unknown>, renewalInfo: Record<string, unknown> | null, partial: Record<string, unknown> = {}): Promise<string> {
  return signJws(chain, {
    notificationType: type,
    ...(subtype === null ? {} : { subtype }),
    notificationUUID: crypto.randomUUID(),
    version: '2.0',
    signedDate: Date.now(),
    data: {
      bundleId: BUNDLE,
      environment: 'Sandbox',
      signedTransactionInfo: await signJws(chain, tx),
      ...(renewalInfo === null ? {} : { signedRenewalInfo: await signJws(chain, renewalInfo) }),
    },
    ...partial,
  });
}

function sourceRows(account: string): Promise<SourceRow[]> {
  return runInDurableObject(env.Space.getByName(account), (_space, state) => {
    const exists = state.storage.sql.exec("SELECT 1 FROM sqlite_master WHERE name = 'sources'").toArray().length > 0;
    return exists
      ? state.storage.sql.exec('SELECT plan, environment, state, until, renews, event_at FROM sources ORDER BY id').toArray().map((row) => row as unknown as SourceRow)
      : [];
  });
}

function checksOf(account: string): Promise<{ id: string; due: number }[]> {
  return runInDurableObject(env.Space.getByName(account), (_space, state) =>
    state.storage.sql
      .exec('SELECT id, due FROM apple_checks ORDER BY id')
      .toArray()
      .map((row) => ({ id: String(row.id), due: Number(row.due) })),
  );
}

function holderOf(key: string): Promise<string | null> {
  return runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
    const rows = state.storage.sql.exec('SELECT account FROM purchases WHERE key = ?', key).toArray();
    return rows.length === 0 ? null : String(rows[0].account);
  });
}

async function json(response: Response): Promise<Record<string, unknown>> {
  return response.json();
}

async function decodeJwt(token: string): Promise<{ header: Record<string, unknown>; claims: Record<string, unknown>; valid: boolean }> {
  const [head, body, signature] = token.split('.');
  const bytes = (part: string): Uint8Array => Uint8Array.from(atob(part.replaceAll('-', '+').replaceAll('_', '/')), (char) => char.charCodeAt(0));
  const valid = await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, signer.publicKey, bytes(signature), new TextEncoder().encode(head + '.' + body));
  return { header: JSON.parse(new TextDecoder().decode(bytes(head))), claims: JSON.parse(new TextDecoder().decode(bytes(body))), valid };
}

describe('Apple signed transactions (spike S1)', () => {
  it('accepts a transaction signed through a three-certificate chain to the pinned root', async () => {
    const proof = await verifyTransaction(await signJws(chain, transaction({ appAccountToken: 'ABCDEF12-0000-4000-8000-000000000001' })), chain.rootSha256);
    expect(proof).toEqual({
      ok: true,
      value: expect.objectContaining({
        originalTransactionId: '100000000000001',
        bundleId: BUNDLE,
        productId: YEARLY,
        plan: 'webboard.year',
        environment: 'sandbox',
        revocationDate: null,
        appAccountToken: 'abcdef12-0000-4000-8000-000000000001',
      }),
    });
  });

  it('refuses each fault in the chain, the signature or the payload with its own reason', async () => {
    const now = Date.now();
    const other = await makeChain();
    const expiredLeaf = await makeChain({ leafValidity: [now - 20 * DAY, now - 10 * DAY] });
    const youngLeaf = await makeChain({ leafValidity: [now + DAY, now + 20 * DAY] });
    const stranger = await makeChain({ intermediateSigner: 'stranger' });
    const unmarkedLeaf = await makeChain({ leafMarker: false });
    const unmarkedIntermediate = await makeChain({ intermediateMarker: false });
    const good = await signJws(chain, transaction());
    const [head, , signature] = good.split('.');
    const altered = [head, base64url(new TextEncoder().encode(JSON.stringify(transaction({ expiresDate: now + 900 * DAY })))), signature].join('.');
    const cases: [string, Promise<string>, Chain, string][] = [
      ['wrong root', signJws(other, transaction()), chain, 'wrong_root'],
      ['expired leaf', signJws(expiredLeaf, transaction()), expiredLeaf, 'expired'],
      ['leaf not yet valid', signJws(youngLeaf, transaction()), youngLeaf, 'expired'],
      ['broken signature', Promise.resolve(altered), chain, 'bad_signature'],
      ['wrong bundle', signJws(chain, transaction({ bundleId: 'org.example.elsewhere' })), chain, 'wrong_bundle'],
      ['unknown product', signJws(chain, transaction({ productId: 'org.rokass.webboard.lifetime' })), chain, 'unknown_product'],
      ['wrong environment', signJws(chain, transaction({ environment: 'Xcode' })), chain, 'wrong_environment'],
      ['not a subscription', signJws(chain, transaction({ type: 'Non-Consumable' })), chain, 'not_subscription'],
      ['alg other than ES256', signJws(chain, transaction(), { alg: 'ES384' }), chain, 'wrong_algorithm'],
      ['two certificates', signJws(chain, transaction(), { x5c: chain.x5c.slice(0, 2) }), chain, 'wrong_chain'],
      ['intermediate signed by another root', signJws(stranger, transaction()), stranger, 'bad_chain'],
      ['leaf without the App Store marker', signJws(unmarkedLeaf, transaction()), unmarkedLeaf, 'not_apple'],
      ['intermediate without the App Store marker', signJws(unmarkedIntermediate, transaction()), unmarkedIntermediate, 'not_apple'],
      ['not a JWS', Promise.resolve('not.a.jws!'), chain, 'malformed'],
      ['letters in the transaction id', signJws(chain, transaction({ originalTransactionId: '../../admin' })), chain, 'malformed'],
    ];
    const refusals = await Promise.all(
      cases.map(async ([label, jws, trusted, reason]) => [label, await verifyTransaction(await jws, trusted.rootSha256), reason] as const),
    );
    refusals.forEach(([label, proof, reason]) => expect({ label, proof }).toEqual({ label, proof: { ok: false, reason } }));
    expect(await verifyTransaction(good, other.rootSha256)).toEqual({ ok: false, reason: 'wrong_root' });
  });

  it('refuses renewal information of another subscription or environment', async () => {
    const tx = await signJws(chain, transaction());
    expect(await verifyPair(tx, await signJws(chain, renewal({ originalTransactionId: '100000000000002' })), chain.rootSha256, Date.now())).toEqual({
      ok: false,
      reason: 'wrong_transaction',
    });
    expect(await verifyPair(tx, await signJws(chain, renewal({ environment: 'Production' })), chain.rootSha256, Date.now())).toEqual({
      ok: false,
      reason: 'wrong_environment',
    });
  });

  it('checks a notification the same way and refuses one for another app', async () => {
    const good = await notification('SUBSCRIBED', 'INITIAL_BUY', transaction(), renewal());
    expect(await verifyNotification(good, chain.rootSha256, Date.now())).toEqual({ ok: true, value: expect.objectContaining({ notificationType: 'SUBSCRIBED', subtype: 'INITIAL_BUY' }) });
    const elsewhere = await notification('SUBSCRIBED', null, transaction(), null, { data: { bundleId: 'org.example.elsewhere', environment: 'Sandbox' } });
    expect(await verifyNotification(elsewhere, chain.rootSha256, Date.now())).toEqual({ ok: false, reason: 'wrong_bundle' });
    const xcode = await notification('SUBSCRIBED', null, transaction(), null, { data: { bundleId: BUNDLE, environment: 'Xcode' } });
    expect(await verifyNotification(xcode, chain.rootSha256, Date.now())).toEqual({ ok: false, reason: 'wrong_environment' });
  });

  it('maps every Apple product id to a plan in the catalogue', () => {
    expect(
      [
        'org.rokass.webboard.sync.month',
        'org.rokass.webboard.sync.year',
        'org.rokass.webhub.plus.month',
        'org.rokass.webhub.plus.year',
        'org.rokass.webboard.suite.month',
        'org.rokass.webboard.suite.year',
        'org.rokass.webhub.suite.month',
        'org.rokass.webhub.suite.year',
        'toString',
      ].map(applePlanOf),
    ).toEqual(['webboard.month', 'webboard.year', 'webhub.month', 'webhub.year', 'suite.month', 'suite.year', 'suite.month', 'suite.year', null]);
  });
});

describe('fromApple(transaction, renewal, now)', () => {
  const T = 1_800_000_000_000;
  const tx = (partial: Partial<AppleTransaction> = {}): AppleTransaction => ({
    transactionId: '1',
    originalTransactionId: '1',
    bundleId: BUNDLE,
    productId: YEARLY,
    plan: 'webboard.year',
    environment: 'production',
    purchaseDate: T - DAY,
    expiresDate: T + DAY,
    revocationDate: null,
    appAccountToken: null,
    signedDate: T,
    ...partial,
  });
  const info = (partial: Partial<AppleRenewal> = {}): AppleRenewal => ({
    originalTransactionId: '1',
    autoRenews: true,
    gracePeriodExpiresDate: null,
    environment: 'production',
    signedDate: T,
    ...partial,
  });

  it('takes the first matching row of the design table', () => {
    expect(fromApple(tx({ revocationDate: T - 1 }), info({ gracePeriodExpiresDate: T + 9 * DAY }), T)).toEqual({ state: 'revoked', until: T, renews: false });
    expect(fromApple(tx({ expiresDate: T - DAY }), info({ gracePeriodExpiresDate: T + 9 * DAY }), T)).toEqual({ state: 'grace', until: T + 9 * DAY, renews: false });
    expect(fromApple(tx(), info({ gracePeriodExpiresDate: T - 1 }), T)).toEqual({ state: 'active', until: T + DAY, renews: true });
    expect(fromApple(tx(), info({ autoRenews: false }), T)).toEqual({ state: 'active', until: T + DAY, renews: false });
    expect(fromApple(tx(), null, T)).toEqual({ state: 'active', until: T + DAY, renews: false });
    expect(fromApple(tx({ expiresDate: T }), info(), T)).toEqual({ state: 'lapsed', until: T, renews: false });
  });
});

describe('POST /v1/apple/claim', () => {
  it('refuses with apple_not_configured and stores nothing while a secret of the App Store Server API is missing', async () => {
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    const api = apple();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const missing = [
      [{ ...env }, 'APPLE_IAP_KEY, APPLE_IAP_KEY_ID, APPLE_ISSUER_ID are'],
      [{ ...configured(), APPLE_IAP_KEY_ID: undefined }, 'APPLE_IAP_KEY_ID is'],
      [{ ...configured(), APPLE_ISSUER_ID: '' }, 'APPLE_ISSUER_ID is'],
    ] as const;
    await missing.reduce<Promise<void>>(async (done, [environment, named]) => {
      await done;
      const response = await claim(jws, api.deps, environment);
      expect(response.status).toBe(500);
      expect(await json(response)).toEqual({ error: 'apple_not_configured', message: CANNOT_ASK });
      expect(logged).toHaveBeenLastCalledWith(`Apple: ${named} not set. Run wrangler secret put for each.`);
    }, Promise.resolve());
    logged.mockRestore();
    expect(api.calls).toEqual([]);
    expect(await holderOf('apple:' + otid)).toBeNull();
    expect(appleSecrets(configured())).toEqual({ ok: true, value: secrets });
  });

  it('refuses a bad proof with 400 bad_proof and its own message, before any account exists', async () => {
    const otid = newTransactionId();
    const other = await makeChain();
    const api = apple();
    const wrongRoot = await claim(await signJws(other, transaction({ originalTransactionId: otid })), api.deps);
    expect(wrongRoot.status).toBe(400);
    expect(await json(wrongRoot)).toEqual({ error: 'bad_proof', message: "The signed transaction does not chain to Apple's root certificate." });
    const product = await claim(await signJws(chain, transaction({ originalTransactionId: otid, productId: 'org.example.thing' })), api.deps);
    expect(await json(product)).toEqual({ error: 'bad_proof', message: 'The purchase is for a product this server does not sell.' });
    expect(api.calls).toEqual([]);
    expect(await holderOf('apple:' + otid)).toBeNull();
  });

  it('creates an account for a first restore, asks the App Store, and joins a second device to the same account', async () => {
    const otid = newTransactionId();
    const expires = Date.now() + 300 * DAY;
    const jws = await signJws(chain, transaction({ originalTransactionId: otid, expiresDate: expires }));
    const api = apple(() => statusAnswer(otid, transaction({ originalTransactionId: otid, expiresDate: expires }), renewal({ originalTransactionId: otid })));
    const first = await claim(jws, api.deps);
    expect(first.status).toBe(200);
    const joined = await json(first);
    expect(Object.keys(joined).sort()).toEqual(['account', 'deviceId', 'linkId', 'spaceId', 'token']);
    const account = String(joined.account);
    expect(joined.spaceId).toBe(account);
    expect(String(joined.token).startsWith(account + '.')).toBe(true);
    expect(await holderOf('apple:' + otid)).toBe(account);
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ plan: 'webboard.year', environment: 'sandbox', state: 'active', until: expires, renews: 1 })]);
    const second = await json(await claim(jws, api.deps));
    expect(second.account).toBe(account);
    expect(second.linkId).toBe(joined.linkId);
    expect(second.deviceId).not.toBe(joined.deviceId);
    const answer = await json(await handle(request('/v1/entitlement', { token: String(second.token) }), env));
    expect(answer).toEqual(
      expect.objectContaining({ products: { webboard: { state: 'active', until: expires, renews: true, via: 'apple' } }, devices: 2 }),
    );
    expect(api.calls.map((call) => new URL(call.url).toString())).toEqual([
      `https://api.storekit-sandbox.apple.com/inApps/v1/subscriptions/${otid}`,
      `https://api.storekit-sandbox.apple.com/inApps/v1/subscriptions/${otid}`,
    ]);
    const jwt = await decodeJwt(String(api.calls[0].headers.get('Authorization')).slice('Bearer '.length));
    expect(jwt.valid).toBe(true);
    expect(jwt.header).toEqual({ alg: 'ES256', kid: 'TESTKEY001', typ: 'JWT' });
    expect(jwt.claims).toEqual(expect.objectContaining({ iss: secrets.issuerId, aud: 'appstoreconnect-v1', bid: BUNDLE }));
    expect(Number(jwt.claims.exp) - Number(jwt.claims.iat)).toBe(300);
  });

  const LINK_NEEDED = {
    error: 'link_needed',
    message: 'This purchase was made for a sync account that is in use on another device. Enter a link code from a device in that account.',
  };
  const LINK_CHOICE = {
    error: 'link_choice',
    message: 'This purchase was made for a sync account that is in use on another device. Enter a link code from a device in that account, or open a new account with this purchase.',
  };
  const syncs = async (owner: Account): Promise<void> => {
    await runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
      state.storage.sql.exec('INSERT INTO joins (device, doc) VALUES (?, ?)', owner.deviceId, owner.account + '.' + randomBase64url(8));
    });
  };

  it('never joins the account a purchase only names: it asks for a link code while that account is in use', async () => {
    const owner = await newAccount();
    await syncs(owner);
    const otid = newTransactionId();
    const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId.toUpperCase() });
    const refused = await claim(await signJws(chain, tx), apple().deps);
    expect([refused.status, await json(refused)]).toEqual([409, LINK_CHOICE]);
    expect(await holderOf('apple:' + otid)).toBeNull();
    expect(await sourceRows(owner.account)).toEqual([]);
    expect((await notify(await notification('SUBSCRIBED', 'INITIAL_BUY', tx, renewal({ originalTransactionId: otid })), apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toHaveLength(1);
    const afterNotice = await claim(await signJws(chain, tx), apple().deps);
    expect([afterNotice.status, await json(afterNotice)]).toEqual([409, LINK_CHOICE]);
    expect(await sourceRows(owner.account)).toHaveLength(1);
    expect((await attach(owner.token, await signJws(chain, tx), apple().deps)).status).toBe(200);
    const second = await claim(await signJws(chain, tx), apple().deps);
    expect([second.status, (await json(second)).account]).toEqual([200, owner.account]);
  });

  const claimNew = (jws: string, dev: Record<string, string>, newAccount: unknown = true): Promise<Response> =>
    handle(request('/v1/apple/claim', { method: 'POST', body: { jws, device: dev, newAccount } }), configured(), apple().deps);

  it('opens a new account on request for a purchase that only names an account in use, also for a device removed from it', async () => {
    const owner = await newAccount();
    await syncs(owner);
    const phone = device();
    const { code } = await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env));
    expect((await handle(request('/v1/link/claim', { method: 'POST', body: { code, device: phone } }), env)).status).toBe(200);
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    const otid = newTransactionId();
    const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
    const jws = await signJws(chain, tx);
    expect((await notify(await notification('SUBSCRIBED', 'INITIAL_BUY', tx, renewal({ originalTransactionId: otid })), apple().deps)).status).toBe(200);
    const asked = await claim(jws, apple().deps, configured(), phone);
    expect([asked.status, await json(asked)]).toEqual([409, LINK_CHOICE]);
    const declined = await claimNew(jws, phone, false);
    expect([declined.status, await json(declined)]).toEqual([409, LINK_CHOICE]);
    const opened = await claimNew(jws, phone);
    const { account } = await json(opened);
    expect([opened.status, account === owner.account, await holderOf('apple:' + otid)]).toEqual([200, false, account]);
    expect([await sourceRows(owner.account), (await sourceRows(String(account))).length]).toEqual([[], 1]);
    expect((await json(await handle(request('/devices', { token: owner.token }), env))).devices).toHaveLength(1);
  });

  it('gives no new account for a purchase an account has proven, and refuses a choice that is not true or false', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    const phone = device();
    expect((await claim(jws, apple().deps, configured(), phone)).status).toBe(200);
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    const refused = await claimNew(jws, device());
    expect([refused.status, await json(refused)]).toEqual([409, LINK_NEEDED]);
    expect((await json(await claimNew(jws, phone))).error).toBe('device_removed');
    expect(await holderOf('apple:' + otid)).toBe(owner.account);
    const malformed = await claimNew(jws, device(), 'yes');
    expect([malformed.status, (await json(malformed)).error]).toEqual([400, 'bad_request']);
  });

  it('opens a new account for a buyer whose app lost its token before the purchase was attached, and takes the purchase off the old one', async () => {
    const buyers: [string, (owner: Account) => Promise<Record<string, string>>][] = [
      ['a new device id, the old account never used', async () => device()],
      [
        'the same device id, the old account used by it alone',
        async (owner) => {
          await syncs(owner);
          return { ...device(), id: owner.deviceId };
        },
      ],
    ];
    for (const [name, buyer] of buyers) {
      const owner = await newAccount();
      const dev = await buyer(owner);
      const otid = newTransactionId();
      const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
      expect((await notify(await notification('SUBSCRIBED', 'INITIAL_BUY', tx, renewal({ originalTransactionId: otid })), apple().deps)).status).toBe(200);
      const opened = await claim(await signJws(chain, tx), apple().deps, configured(), dev);
      const { account } = await json(opened);
      expect([name, opened.status, account === owner.account]).toEqual([name, 200, false]);
      expect([name, await holderOf('apple:' + otid)]).toEqual([name, account]);
      expect([name, await sourceRows(owner.account), await checksOf(owner.account)]).toEqual([name, [], []]);
      expect([name, await sourceRows(String(account))]).toEqual([name, [expect.objectContaining({ state: 'active' })]]);
      const again = await json(await claim(await signJws(chain, tx), apple().deps));
      expect([name, again.account]).toEqual([name, account]);
    }
  });

  it('a purchase stored before the server told proven ones apart still lets a device join', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
      const { sql } = state.storage;
      sql.exec('ALTER TABLE purchases DROP COLUMN proven');
      sql.exec('INSERT INTO purchases (key, account) VALUES (?, ?)', 'apple:' + otid, owner.account);
      directorySchema(sql);
      directorySchema(sql);
    });
    const joined = await claim(await signJws(chain, transaction({ originalTransactionId: otid })), apple().deps);
    expect([joined.status, (await json(joined)).account]).toEqual([200, owner.account]);
  });

  it('keeps a removed device out until a link code from the account lets it back in', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    const phone = device();
    expect((await claim(jws, apple().deps, configured(), phone)).status).toBe(200);
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    const refused = await claim(jws, apple().deps, configured(), phone);
    expect([refused.status, await json(refused)]).toEqual([
      403,
      {
        error: 'device_removed',
        message: 'This device was removed from the sync account that holds this purchase. Enter a link code from a device in that account.',
      },
    ]);
    expect((await json(await handle(request('/v1/entitlement', { token: owner.token }), env))).devices).toBe(1);
    const { code } = await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env));
    const linked = await handle(request('/v1/link/claim', { method: 'POST', body: { code, device: phone } }), env);
    expect([linked.status, (await json(linked)).account]).toEqual([200, owner.account]);
    expect((await claim(jws, apple().deps, configured(), phone)).status).toBe(200);
  });

  const unseen = (account: string, days: number): Promise<void> =>
    runInDurableObject(env.Space.getByName(account), (_space, state) => {
      state.storage.sql.exec('UPDATE devices SET last_seen_at = ?', Date.now() - days * DAY);
    });
  const entitlement = (token: string): Promise<Response> => handle(request('/v1/entitlement', { token }), env);

  it('a removed device that comes back under a new id needs a link code while another device is in use', async () => {
    const owner = await newAccount();
    const jws = await signJws(chain, transaction({ originalTransactionId: newTransactionId() }));
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    const phone = device();
    expect((await claim(jws, apple().deps, configured(), phone)).status).toBe(200);
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    const reinstalled = device();
    const refused = await claim(jws, apple().deps, configured(), reinstalled);
    expect([refused.status, await json(refused)]).toEqual([409, LINK_NEEDED]);
    expect((await json(await entitlement(owner.token))).devices).toBe(1);
    const { code } = await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env));
    const linked = await handle(request('/v1/link/claim', { method: 'POST', body: { code, device: reinstalled } }), env);
    expect([linked.status, (await json(linked)).account]).toEqual([200, owner.account]);
  });

  it('after 30 days without a sign of the other devices the purchase opens the account again, for a new id and for the removed one', async () => {
    const owner = await newAccount();
    const jws = await signJws(chain, transaction({ originalTransactionId: newTransactionId() }));
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    const phone = device();
    expect((await claim(jws, apple().deps, configured(), phone)).status).toBe(200);
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    const back = async (dev: Record<string, string>): Promise<unknown[]> => {
      const answered = await claim(jws, apple().deps, configured(), dev);
      const body = await json(answered);
      return [answered.status, body.error ?? body.account];
    };
    await unseen(owner.account, 29);
    expect([await back(device()), await back(phone)]).toEqual([
      [409, 'link_needed'],
      [403, 'device_removed'],
    ]);
    await unseen(owner.account, 31);
    expect((await entitlement(owner.token)).status).toBe(200);
    expect(await back(device())).toEqual([409, 'link_needed']);
    await unseen(owner.account, 31);
    expect(await back(phone)).toEqual([200, owner.account]);
    const second = await newAccount();
    const other = await signJws(chain, transaction({ originalTransactionId: newTransactionId() }));
    expect((await attach(second.token, other, apple().deps)).status).toBe(200);
    const tablet = device();
    expect((await claim(other, apple().deps, configured(), tablet)).status).toBe(200);
    expect((await handle(request('/devices/' + tablet.id, { method: 'DELETE', token: second.token }), env)).status).toBe(200);
    await unseen(second.account, 31);
    const reopened = await claim(other, apple().deps);
    expect([reopened.status, (await json(reopened)).account]).toEqual([200, second.account]);
  });

  it('a purchase that only names an account whose other devices were not seen for 30 days opens a new one', async () => {
    const owner = await newAccount();
    await syncs(owner);
    const jws = await signJws(chain, transaction({ originalTransactionId: newTransactionId(), appAccountToken: owner.linkId }));
    await unseen(owner.account, 29);
    expect((await claim(jws, apple().deps)).status).toBe(409);
    await unseen(owner.account, 31);
    const opened = await claim(jws, apple().deps);
    expect([opened.status, (await json(opened)).account === owner.account]).toEqual([200, false]);
  });

  it('refuses a copy of the purchase from an earlier period, and takes one of the current period however old it is', async () => {
    const now = Date.now();
    const otid = newTransactionId();
    const current = transaction({ originalTransactionId: otid, transactionId: '800000000000002', purchaseDate: now - 20 * DAY, expiresDate: now + 345 * DAY });
    const api = apple(() => statusAnswer(otid, current, renewal({ originalTransactionId: otid })));
    const earlier = { originalTransactionId: otid, transactionId: '800000000000001', purchaseDate: now - 385 * DAY, expiresDate: now - 20 * DAY };
    const stale = await claim(await signJws(chain, transaction({ ...earlier, signedDate: now - 380 * DAY })), api.deps);
    expect([stale.status, await json(stale)]).toEqual([
      409,
      { error: 'stale_proof', message: 'This copy of the purchase is from an earlier period. Restore the purchase again to get a current one from the App Store.' },
    ]);
    expect(await holderOf('apple:' + otid)).toBeNull();
    const beforeRenewal = await claim(await signJws(chain, transaction({ ...earlier, signedDate: now - 22 * DAY })), api.deps);
    expect(beforeRenewal.status).toBe(409);
    const signedEarly = await claim(await signJws(chain, transaction({ ...earlier, signedDate: now - 20 * DAY - 8 * HOUR })), api.deps);
    expect(signedEarly.status).toBe(200);
    const sameTransaction = await claim(await signJws(chain, { ...current, signedDate: now - 200 * DAY }), api.deps);
    expect(sameTransaction.status).toBe(200);
    const signedAgain = await claim(await signJws(chain, transaction({ ...earlier, signedDate: now })), api.deps);
    expect(signedAgain.status).toBe(200);
  });

  it('while the App Store does not answer, refuses a copy whose period is over by more than the longest grace period', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const ended = async (days: number): Promise<Response> =>
      claim(
        await signJws(chain, transaction({ originalTransactionId: newTransactionId(), purchaseDate: Date.now() - 100 * DAY, expiresDate: Date.now() - days * DAY })),
        apple().deps,
      );
    const [over, within] = [await ended(29), await ended(27)];
    logged.mockRestore();
    expect([over.status, (await json(over)).error]).toEqual([409, 'stale_proof']);
    expect(within.status).toBe(200);
  });

  it('refuses the last purchase of a subscription that ended longer ago than the longest grace period, also while the App Store answers', async () => {
    const ended = async (days: number): Promise<Response> => {
      const otid = newTransactionId();
      const last = transaction({ originalTransactionId: otid, purchaseDate: Date.now() - 100 * DAY, expiresDate: Date.now() - days * DAY });
      const api = apple(() => statusAnswer(otid, last, renewal({ originalTransactionId: otid, autoRenewStatus: 0 })));
      return claim(await signJws(chain, last), api.deps);
    };
    const [over, within] = [await ended(29), await ended(27)];
    expect([over.status, (await json(over)).error]).toEqual([409, 'stale_proof']);
    expect(within.status).toBe(200);
    const entitled = await json(await handle(request('/v1/entitlement', { token: String((await json(within)).token) }), env));
    expect(entitled.sources).toEqual([expect.objectContaining({ state: 'lapsed' })]);
  });

  it('refuses a device that already holds a token: moving between accounts is not built', async () => {
    const owner = await newAccount();
    const response = await handle(
      request('/v1/apple/claim', { method: 'POST', token: owner.token, body: { jws: await signJws(chain, transaction()), device: device() } }),
      configured(),
      apple().deps,
    );
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({
      error: 'bad_request',
      message: 'This device is already in a sync account. Moving it to another account is not available yet.',
    });
  });

  it('stores the transaction alone when the App Store does not answer, rechecks within the hour, and the reconcile applies the answer', async () => {
    const otid = newTransactionId();
    const expires = Date.now() + 20 * DAY;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const before = Date.now();
    const joined = await json(await claim(await signJws(chain, transaction({ originalTransactionId: otid, expiresDate: expires })), apple().deps));
    const account = String(joined.account);
    expect(logged).toHaveBeenCalledWith(`Apple: the App Store Server API answered 503 for ${otid}`);
    logged.mockRestore();
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ state: 'active', until: expires, renews: 0 })]);
    const [check] = await checksOf(account);
    expect(check.id).toBe('apple:' + otid);
    expect(check.due).toBeGreaterThanOrEqual(before + RECHECK_MS);
    expect(check.due).toBeLessThanOrEqual(Date.now() + RECHECK_MS);
    const graceEnd = expires + 16 * DAY;
    const api = apple(() =>
      statusAnswer(
        otid,
        transaction({ originalTransactionId: otid, expiresDate: expires, signedDate: Date.now() }),
        renewal({ originalTransactionId: otid, autoRenewStatus: 1, ...(api.calls.length > 1 ? { gracePeriodExpiresDate: graceEnd } : {}) }),
      ),
    );
    await runInDurableObject(env.Space.getByName(account), async (space: Space, state) => {
      space.apple = api.deps;
      space.appleKeys = () => ({ ok: true, value: secrets });
      await space.review(check.due - 1);
      expect(api.calls).toEqual([]);
      await space.review(check.due);
      expect(api.calls.length).toBe(1);
      expect(await state.storage.getAlarm()).not.toBeNull();
    });
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ state: 'active', until: expires, renews: 1 })]);
    expect(await checksOf(account)).toEqual([{ id: 'apple:' + otid, due: expires + RECHECK_MS }]);
    await runInDurableObject(env.Space.getByName(account), async (space: Space) => {
      space.apple = api.deps;
      space.appleKeys = () => ({ ok: true, value: secrets });
      await space.review(expires + RECHECK_MS);
    });
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ state: 'grace', until: graceEnd, renews: 0 })]);
    expect(await checksOf(account)).toEqual([{ id: 'apple:' + otid, due: expires + RECHECK_MS + GRACE_CHECK_MS }]);
  });

  it('keeps rechecking, loudly, while the reconcile has no App Store key', async () => {
    const otid = newTransactionId();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const account = String((await json(await claim(await signJws(chain, transaction({ originalTransactionId: otid })), apple().deps))).account);
    const [check] = await checksOf(account);
    const api = apple();
    await runInDurableObject(env.Space.getByName(account), async (space: Space) => {
      space.apple = api.deps;
      await space.review(check.due);
    });
    expect(api.calls).toEqual([]);
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(`Space: Apple reconcile of apple:${otid} cannot ask the App Store: `));
    logged.mockRestore();
    expect(await checksOf(account)).toEqual([{ id: 'apple:' + otid, due: check.due + RECHECK_MS }]);
  });
});

describe('POST /v1/apple/transactions', () => {
  it('attaches a purchase carrying the account link id, and the account then gets sync tickets', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const before = await handle(request('/ticket', { method: 'POST', token: owner.token, body: { doc: owner.account + '.' + randomBase64url(8) } }), env);
    expect(before.status).toBe(402);
    const response = await attach(owner.token, await signJws(chain, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId })), apple().deps);
    expect(response.status).toBe(200);
    expect((await json(response)).products).toEqual({ webboard: expect.objectContaining({ state: 'ending', via: 'apple' }) });
    expect(await holderOf('apple:' + otid)).toBe(owner.account);
    const after = await handle(request('/ticket', { method: 'POST', token: owner.token, body: { doc: owner.account + '.' + randomBase64url(8) } }), env);
    expect(after.status).toBe(200);
  });

  it('takes a purchase that only names another account from it by the same rule as a claim', async () => {
    const joins = (owner: Account): Promise<void> =>
      runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
        state.storage.sql.exec('INSERT INTO joins (device, doc) VALUES (?, ?)', owner.deviceId, owner.account + '.' + randomBase64url(8));
      });
    const purchase = async (noticed: boolean): Promise<{ owner: Account; key: string; jws: string }> => {
      const owner = await newAccount();
      const otid = newTransactionId();
      const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
      if (noticed) {
        expect((await notify(await notification('SUBSCRIBED', 'INITIAL_BUY', tx, renewal({ originalTransactionId: otid })), apple().deps)).status).toBe(200);
      }
      return { owner, key: 'apple:' + otid, jws: await signJws(chain, tx) };
    };
    for (const noticed of [false, true]) {
      const caller = await newAccount();
      const unused = await purchase(noticed);
      expect((await attach(caller.token, unused.jws, apple().deps)).status).toBe(200);
      expect(await holderOf(unused.key)).toBe(caller.account);
      expect([(await sourceRows(unused.owner.account)).length, (await sourceRows(caller.account)).length]).toEqual([0, 1]);
      const inUse = await purchase(noticed);
      await joins(inUse.owner);
      const refused = await attach(caller.token, inUse.jws, apple().deps);
      expect([refused.status, await json(refused)]).toEqual([
        409,
        { error: 'link_needed', message: 'This purchase was made for a sync account that is in use on another device. Enter a link code from a device in that account.' },
      ]);
      expect(await holderOf(inUse.key)).toBe(noticed ? inUse.owner.account : null);
      expect((await sourceRows(caller.account)).length).toBe(1);
      expect((await attach(inUse.owner.token, inUse.jws, apple().deps)).status).toBe(200);
      expect((await json(await attach(caller.token, inUse.jws, apple().deps))).error).toBe('held_elsewhere');
    }
  });

  it('refuses a purchase made for an account that no longer exists, and moves nothing', async () => {
    const caller = await newAccount();
    const orphan = newTransactionId();
    const foreign = await attach(caller.token, await signJws(chain, transaction({ originalTransactionId: orphan, appAccountToken: crypto.randomUUID() })), apple().deps);
    expect(foreign.status).toBe(403);
    expect(await json(foreign)).toEqual({
      error: 'wrong_account',
      message: 'This purchase was made for a sync account that is not this one. Use Restore Purchases.',
    });
    expect(await holderOf('apple:' + orphan)).toBeNull();
    expect(await sourceRows(caller.account)).toEqual([]);
  });

  it('answers held_elsewhere for a purchase another account holds, and a restore moves a new device there', async () => {
    const holder = await newAccount();
    const caller = await newAccount();
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    expect((await attach(holder.token, jws, apple().deps)).status).toBe(200);
    const refused = await attach(caller.token, jws, apple().deps);
    expect(refused.status).toBe(409);
    expect(await holderOf('apple:' + otid)).toBe(holder.account);
    expect((await json(await claim(jws, apple().deps))).account).toBe(holder.account);
  });

  it('gives the account a new link id when a device is removed, tells the others, and keeps purchases under the old one working', async () => {
    const owner = await newAccount();
    const phone = device();
    const { code } = await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env));
    expect((await handle(request('/v1/link/claim', { method: 'POST', body: { code, device: phone } }), env)).status).toBe(200);
    const linkId = async (): Promise<unknown> => (await json(await handle(request('/v1/entitlement', { token: owner.token }), env))).linkId;
    const remove = (): Promise<Response> => handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env);
    expect(await linkId()).toBe(owner.linkId);
    expect((await remove()).status).toBe(200);
    const renewed = String(await linkId());
    expect(renewed).toMatch(/^[0-9a-f]{8}-[0-9a-f-]{27}$/);
    expect(renewed).not.toBe(owner.linkId);
    expect((await remove()).status).toBe(200);
    expect(await linkId()).toBe(renewed);
    for (const named of [owner.linkId, renewed]) {
      const jws = await signJws(chain, transaction({ originalTransactionId: newTransactionId(), appAccountToken: named }));
      const attached = await attach(owner.token, jws, apple().deps);
      expect([attached.status, (await json(attached)).linkId]).toEqual([200, renewed]);
    }
  });

  it('keeps the old link id while the directory does not take the new one, and the alarm finishes the change', async () => {
    const owner = await newAccount();
    const phone = device();
    const { code } = await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env));
    expect((await handle(request('/v1/link/claim', { method: 'POST', body: { code, device: phone } }), env)).status).toBe(200);
    const linkId = async (): Promise<unknown> => (await json(await handle(request('/v1/entitlement', { token: owner.token }), env))).linkId;
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const down = vi.spyOn(Directory.prototype, 'addLink').mockRejectedValue(new Error('directory down'));
    expect((await handle(request('/devices/' + phone.id, { method: 'DELETE', token: owner.token }), env)).status).toBe(200);
    expect(logged).toHaveBeenCalledWith(`Space: the new link id of ${owner.account} is not in the directory yet`, expect.objectContaining({ message: 'directory down' }));
    down.mockRestore();
    logged.mockRestore();
    expect(await linkId()).toBe(owner.linkId);
    await runInDurableObject(env.Space.getByName(owner.account), async (space: Space, state) => {
      expect(await state.storage.getAlarm()).toBeLessThanOrEqual(Date.now() + 60_000);
      await space.alarm();
    });
    expect(await linkId()).not.toBe(owner.linkId);
  });

  const issue = async (owner: Account): Promise<string> => String((await json(await handle(request('/v1/link/code', { method: 'POST', token: owner.token }), env))).code);
  const link = (code: string, dev: Record<string, string>): Promise<Response> => handle(request('/v1/link/claim', { method: 'POST', body: { code, device: dev } }), env);
  const drop = (owner: Account, id: string): Promise<Response> => handle(request('/devices/' + id, { method: 'DELETE', token: owner.token }), env);
  const linksOf = (account: string): Promise<string[]> =>
    runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
      state.storage.sql.exec('SELECT link_id FROM links WHERE account = ? ORDER BY rowid', account).toArray().map((row) => String(row.link_id)),
    );

  it('keeps the newest ten link ids of an account, and a purchase that names any of them still attaches', async () => {
    const owner = await newAccount();
    const names = await Array.from({ length: 12 }).reduce<Promise<string[]>>(async (done) => {
      const known = await done;
      const phone = device();
      expect((await link(await issue(owner), phone)).status).toBe(200);
      expect((await drop(owner, phone.id)).status).toBe(200);
      const { linkId } = await json(await handle(request('/v1/entitlement', { token: owner.token }), env));
      return [...known, String(linkId)];
    }, Promise.resolve([owner.linkId]));
    expect(new Set(names).size).toBe(13);
    expect(await linksOf(owner.account)).toEqual(names.slice(-10));
    const attached = await attach(owner.token, await signJws(chain, transaction({ originalTransactionId: newTransactionId(), appAccountToken: names[3] })), apple().deps);
    expect(attached.status).toBe(200);
  });

  it('keeps the link ids stored before the server knew their age, and drops the oldest of them first', async () => {
    const owner = await newAccount();
    const older = Array.from({ length: 10 }, () => crypto.randomUUID());
    await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
      const { sql } = state.storage;
      sql.exec('DROP TABLE links');
      sql.exec('CREATE TABLE links (link_id TEXT PRIMARY KEY, account TEXT NOT NULL)');
      older.forEach((id) => sql.exec('INSERT INTO links (link_id, account) VALUES (?, ?)', id, owner.account));
      directorySchema(sql);
      directorySchema(sql);
    });
    const phone = device();
    expect((await link(await issue(owner), phone)).status).toBe(200);
    expect((await drop(owner, phone.id)).status).toBe(200);
    const { linkId } = await json(await handle(request('/v1/entitlement', { token: owner.token }), env));
    expect(await linksOf(owner.account)).toEqual([...older.slice(1), linkId]);
  });

  it('takes twenty devices by link code into one account in an hour, and leaves the next code unused', async () => {
    const owner = await newAccount();
    const phone = device();
    const answers = await Array.from({ length: 20 }).reduce<Promise<number[]>>(async (done) => [...(await done), (await link(await issue(owner), phone)).status], Promise.resolve([]));
    expect(answers).toEqual(Array<number>(20).fill(200));
    const code = await issue(owner);
    const refused = await link(code, phone);
    expect([refused.status, await json(refused)]).toEqual([429, { error: 'rate_limited', message: 'Too many devices joined this account by a link code.' }]);
    expect(Number(refused.headers.get('Retry-After'))).toBeGreaterThan(3000);
    await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
      state.storage.sql.exec('UPDATE attempts SET at = at - ? WHERE scope = ?', HOUR, 'linked:' + owner.account);
    });
    expect((await link(code, phone)).status).toBe(200);
    const other = await newAccount();
    expect((await link(await issue(other), device())).status).toBe(200);
  });

  it('refuses the original space, which takes no purchase', async () => {
    const enrolled = await handle(
      request('/space', { method: 'POST', token: env.SETUP_SECRET, body: { deviceId: randomBase64url(8), deviceName: 'Mac' } }),
      env,
    );
    const token = String((await json(enrolled)).token);
    const response = await attach(token, await signJws(chain, transaction()), apple().deps);
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ error: 'bad_request', message: 'The original sync space holds every product and takes no purchase.' });
  });
});

describe('limits on purchases sent by a device', () => {
  const from = (ip: string, path: string, body: unknown, token?: string): Request => {
    const sent = request(path, { method: 'POST', body, token });
    sent.headers.set('CF-Connecting-IP', ip);
    return sent;
  };
  const asked = (otid: string): { deps: AppleDeps; calls: Request[] } =>
    apple(() => statusAnswer(otid, transaction({ originalTransactionId: otid }), renewal({ originalTransactionId: otid })));

  async function repeated(count: number, call: () => Promise<Response>): Promise<Response[]> {
    return Array.from({ length: count }).reduce<Promise<Response[]>>(async (done) => [...(await done), await call()], Promise.resolve([]));
  }

  it('stops asking the App Store about one purchase after 30 tries in ten minutes, from any address, while its notifications still arrive', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId }));
    const api = asked(otid);
    const answers = await repeated(31, () => attach(owner.token, jws, api.deps));
    expect(answers.map(({ status }) => status)).toEqual([...Array<number>(30).fill(200), 429]);
    expect(Number(answers[30].headers.get('Retry-After'))).toBeGreaterThan(0);
    expect(await json(answers[30])).toEqual({ error: 'rate_limited', message: 'This purchase was sent too often.' });
    expect(api.calls).toHaveLength(30);
    expect((await claim(jws, api.deps)).status).toBe(200);
    const refunded = transaction({ originalTransactionId: otid, revocationDate: Date.now() });
    const refund = apple(() => statusAnswer(otid, refunded, renewal({ originalTransactionId: otid })));
    expect((await notify(await notification('REFUND', null, refunded, renewal({ originalTransactionId: otid })), refund.deps)).status).toBe(200);
    expect(refund.calls).toHaveLength(1);
    expect(await sourceRows(owner.account)).toEqual([expect.objectContaining({ state: 'revoked' })]);
  });

  it('an old copy of a purchase that is sent again and again leaves the owner able to restore and to post', async () => {
    const owner = await newAccount();
    const stranger = await newAccount();
    const otid = newTransactionId();
    const now = Date.now();
    const current = transaction({ originalTransactionId: otid, purchaseDate: now - 5 * DAY });
    const api = apple(() => statusAnswer(otid, current, renewal({ originalTransactionId: otid })));
    expect((await attach(owner.token, await signJws(chain, current), api.deps)).status).toBe(200);
    const old = await signJws(chain, transaction({ originalTransactionId: otid, purchaseDate: now - 370 * DAY, expiresDate: now - 5 * DAY, signedDate: now - 300 * DAY }));
    const claims = await repeated(31, () => claim(old, api.deps));
    expect(claims.map(({ status }) => status)).toEqual([...Array<number>(30).fill(409), 429]);
    const posts = await repeated(31, () => attach(stranger.token, old, api.deps));
    expect(posts.map(({ status }) => status)).toEqual([...Array<number>(30).fill(409), 429]);
    const restored = await claim(await signJws(chain, current), api.deps);
    expect([restored.status, (await json(restored)).account]).toEqual([200, owner.account]);
    expect((await attach(owner.token, await signJws(chain, current), api.deps)).status).toBe(200);
  });

  it('stops asking after 60 purchases from one address, and never counts notifications against it', async () => {
    const owner = await newAccount();
    const ip = '2001:db8:c:1::1';
    const api = apple(() => new Response('', { status: 404 }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const send = async (): Promise<Response> =>
      handle(from(ip, '/v1/apple/transactions', { jws: await signJws(chain, transaction({ originalTransactionId: newTransactionId() })) }, owner.token), configured(), api.deps);
    const answers = await repeated(61, send);
    logged.mockRestore();
    expect(answers.map(({ status }) => status)).toEqual([...Array<number>(60).fill(400), 429]);
    expect(api.calls).toHaveLength(60);
    const otid = newTransactionId();
    const signedPayload = await notification('SUBSCRIBED', null, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId }), renewal({ originalTransactionId: otid }));
    expect((await handle(from(ip, '/v1/apple/notifications', { signedPayload }), configured(), apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toHaveLength(1);
  });
});

describe('POST /v1/apple/notifications', () => {
  async function subscribed(): Promise<{ owner: Account; otid: string }> {
    const owner = await newAccount();
    return { owner, otid: newTransactionId() };
  }

  it('writes the row fromApple gives for every notification type in the design, whatever its name', async () => {
    const now = Date.now();
    const cases: { type: (typeof HANDLED_NOTIFICATIONS)[number]; subtype: string | null; tx: Record<string, unknown>; info: Record<string, unknown> | null; row: Partial<SourceRow> }[] = [
      { type: 'SUBSCRIBED', subtype: 'INITIAL_BUY', tx: { expiresDate: now + 30 * DAY }, info: {}, row: { state: 'active', until: now + 30 * DAY, renews: 1 } },
      { type: 'DID_RENEW', subtype: null, tx: { expiresDate: now + 60 * DAY }, info: {}, row: { state: 'active', until: now + 60 * DAY, renews: 1 } },
      { type: 'DID_CHANGE_RENEWAL_STATUS', subtype: 'AUTO_RENEW_DISABLED', tx: { expiresDate: now + 9 * DAY }, info: { autoRenewStatus: 0 }, row: { state: 'active', until: now + 9 * DAY, renews: 0 } },
      { type: 'DID_CHANGE_RENEWAL_PREF', subtype: 'UPGRADE', tx: { productId: SUITE, expiresDate: now + 365 * DAY }, info: {}, row: { plan: 'suite.year', state: 'active', renews: 1 } },
      { type: 'DID_FAIL_TO_RENEW', subtype: 'GRACE_PERIOD', tx: { expiresDate: now - HOUR }, info: { gracePeriodExpiresDate: now + 16 * DAY }, row: { state: 'grace', until: now + 16 * DAY, renews: 0 } },
      { type: 'GRACE_PERIOD_EXPIRED', subtype: null, tx: { expiresDate: now - 17 * DAY }, info: { gracePeriodExpiresDate: now - DAY, autoRenewStatus: 0 }, row: { state: 'lapsed', until: now - 17 * DAY, renews: 0 } },
      { type: 'EXPIRED', subtype: 'VOLUNTARY', tx: { expiresDate: now - DAY }, info: { autoRenewStatus: 0 }, row: { state: 'lapsed', until: now - DAY, renews: 0 } },
      { type: 'REFUND', subtype: null, tx: { revocationDate: now - 60_000 }, info: {}, row: { state: 'revoked', renews: 0 } },
      { type: 'REFUND_REVERSED', subtype: null, tx: { expiresDate: now + 5 * DAY }, info: {}, row: { state: 'active', until: now + 5 * DAY, renews: 1 } },
      { type: 'REVOKE', subtype: null, tx: { revocationDate: now - 60_000 }, info: { autoRenewStatus: 0 }, row: { state: 'revoked', renews: 0 } },
      { type: 'OFFER_REDEEMED', subtype: 'UPGRADE', tx: { expiresDate: now + 40 * DAY }, info: {}, row: { state: 'active', until: now + 40 * DAY, renews: 1 } },
      { type: 'RENEWAL_EXTENDED', subtype: null, tx: { expiresDate: now + 90 * DAY }, info: {}, row: { state: 'active', until: now + 90 * DAY, renews: 1 } },
    ];
    expect(cases.map(({ type }) => type)).toEqual([...HANDLED_NOTIFICATIONS]);
    const outcomes = await Promise.all(
      cases.map(async ({ type, subtype, tx, info, row }) => {
        const { owner, otid } = await subscribed();
        const current = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, ...tx });
        const renewing = info === null ? null : renewal({ originalTransactionId: otid, ...info });
        const signed = await notification(type, subtype, current, renewing);
        const api = apple(() => statusAnswer(otid, current, renewing));
        const before = Date.now();
        const response = await notify(signed, api.deps);
        const after = Date.now();
        const rows = await sourceRows(owner.account);
        const untilInRange = row.state === 'revoked' ? rows[0].until >= before && rows[0].until <= after : true;
        return { type, asked: api.calls.length, status: response.status, body: await response.text(), rows, row, untilInRange, holder: await holderOf('apple:' + otid), account: owner.account };
      }),
    );
    expect(outcomes.filter(({ asked }) => asked > 0).map(({ type }) => type)).toEqual(['REFUND', 'REFUND_REVERSED', 'REVOKE']);
    outcomes.forEach(({ type, status, body, rows, row, untilInRange, holder, account }) => {
      expect({ type, status, body, untilInRange, holder }).toEqual({ type, status: 200, body: '', untilInRange: true, holder: account });
      expect({ type, rows }).toEqual({ type, rows: [expect.objectContaining({ plan: 'webboard.year', environment: 'sandbox', ...row })] });
    });
  });

  async function paidAccount(): Promise<{ owner: Account; otid: string; paid: Record<string, unknown>; rows: SourceRow[] }> {
    const { owner, otid } = await subscribed();
    const paid = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, expiresDate: Date.now() + 200 * DAY });
    const api = apple(() => statusAnswer(otid, paid, renewal({ originalTransactionId: otid })));
    expect((await attach(owner.token, await signJws(chain, paid), api.deps)).status).toBe(200);
    return { owner, otid, paid, rows: await sourceRows(owner.account) };
  }

  const lastYear = (otid: string): Record<string, unknown> =>
    transaction({ originalTransactionId: otid, purchaseDate: Date.now() - 500 * DAY, expiresDate: Date.now() - 135 * DAY, revocationDate: Date.now() - 60_000 });

  it.each(['REFUND', 'REVOKE', 'DID_CHANGE_RENEWAL_STATUS'])('a %s that carries an older refunded period leaves the paid current period on', async (type) => {
    const { owner, otid, paid, rows } = await paidAccount();
    const api = apple(() => statusAnswer(otid, { ...paid, signedDate: Date.now() }, renewal({ originalTransactionId: otid })));
    const signed = await notification(type, null, lastYear(otid), renewal({ originalTransactionId: otid }));
    expect((await notify(signed, api.deps)).status).toBe(200);
    expect(api.calls.map(({ url }) => url)).toEqual([`https://api.storekit-sandbox.apple.com/inApps/v1/subscriptions/${otid}`]);
    expect(rows).toEqual([expect.objectContaining({ state: 'active', renews: 1 })]);
    expect(await sourceRows(owner.account)).toEqual([{ ...rows[0], event_at: expect.any(Number) }]);
  });

  it('keeps the paid state while the App Store cannot be asked about a refund, and the recheck then writes what is true', async () => {
    const answers: [string, Answer][] = [
      ['503', () => new Response('', { status: 503 })],
      ['429', () => new Response('', { status: 429 })],
      ['401', () => new Response('', { status: 401 })],
      ['404', () => new Response('', { status: 404 })],
    ];
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const [name, answer] of answers) {
      const { owner, otid, paid, rows } = await paidAccount();
      const before = Date.now();
      const signed = await notification('REFUND', null, { ...paid, revocationDate: before }, renewal({ originalTransactionId: otid }));
      expect([name, (await notify(signed, apple(answer).deps)).status]).toEqual([name, 200]);
      expect([name, await sourceRows(owner.account)]).toEqual([name, rows]);
      const [check] = await checksOf(owner.account);
      expect(check.due).toBeGreaterThanOrEqual(before + RECHECK_MS);
      expect(check.due).toBeLessThanOrEqual(Date.now() + RECHECK_MS);
      const refunded = apple(() => statusAnswer(otid, { ...paid, revocationDate: before, signedDate: Date.now() }, renewal({ originalTransactionId: otid })));
      await runInDurableObject(env.Space.getByName(owner.account), async (space: Space, state) => {
        expect(await state.storage.getAlarm()).toBeLessThanOrEqual(check.due);
        space.apple = refunded.deps;
        space.appleKeys = () => ({ ok: true, value: secrets });
        await space.review(check.due);
      });
      expect([name, await sourceRows(owner.account)]).toEqual([name, [expect.objectContaining({ state: 'revoked' })]]);
    }
    logged.mockRestore();
  });

  it('keeps the paid state on a refund while the server has no App Store key', async () => {
    const { owner, otid, paid, rows } = await paidAccount();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const signedPayload = await notification('REFUND', null, { ...paid, revocationDate: Date.now() }, null);
    const response = await handle(request('/v1/apple/notifications', { method: 'POST', body: { signedPayload } }), env, apple().deps);
    expect(logged).toHaveBeenLastCalledWith(`Apple: notification REFUND for ${otid} waits: the current state is not known and is asked again`);
    logged.mockRestore();
    expect(response.status).toBe(200);
    expect(await sourceRows(owner.account)).toEqual(rows);
    expect((await checksOf(owner.account))[0].due).toBeLessThanOrEqual(Date.now() + RECHECK_MS);
  });

  it('answers 200 and changes nothing for a type outside the table', async () => {
    const { owner, otid } = await subscribed();
    const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
    const response = await notify(await notification('PRICE_INCREASE', 'PENDING', tx, renewal({ originalTransactionId: otid })), apple().deps);
    expect(response.status).toBe(200);
    expect(await sourceRows(owner.account)).toEqual([]);
    expect(await holderOf('apple:' + otid)).toBeNull();
  });

  it('applies a repeated notificationUUID once', async () => {
    const { owner, otid } = await subscribed();
    const uuid = crypto.randomUUID();
    const first = await notification('DID_RENEW', null, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, expiresDate: Date.now() + 30 * DAY }), renewal({ originalTransactionId: otid }), {
      notificationUUID: uuid,
    });
    const replay = await notification('EXPIRED', null, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, expiresDate: Date.now() - DAY }), renewal({ originalTransactionId: otid }), {
      notificationUUID: uuid,
      signedDate: Date.now() + 1000,
    });
    expect((await notify(first, apple().deps)).status).toBe(200);
    const stored = await sourceRows(owner.account);
    expect((await notify(replay, apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toEqual(stored);
    expect(stored).toEqual([expect.objectContaining({ state: 'active' })]);
  });

  it('ignores a notification signed earlier than the newest one applied', async () => {
    const { owner, otid } = await subscribed();
    const now = Date.now();
    const newer = await notification('EXPIRED', 'VOLUNTARY', transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, expiresDate: now - DAY }), renewal({ originalTransactionId: otid, autoRenewStatus: 0 }), {
      signedDate: now,
    });
    const older = await notification('DID_RENEW', null, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, expiresDate: now + 30 * DAY }), renewal({ originalTransactionId: otid }), {
      signedDate: now - 60_000,
    });
    expect((await notify(newer, apple().deps)).status).toBe(200);
    expect((await notify(older, apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toEqual([expect.objectContaining({ state: 'lapsed', event_at: now })]);
  });

  it('drops a notification for a purchase no account holds, and creates nothing', async () => {
    const otid = newTransactionId();
    const unknown = await notification('SUBSCRIBED', 'INITIAL_BUY', transaction({ originalTransactionId: otid, appAccountToken: crypto.randomUUID() }), renewal({ originalTransactionId: otid }));
    const response = await notify(unknown, apple().deps);
    expect(response.status).toBe(200);
    expect(await holderOf('apple:' + otid)).toBeNull();
  });

  it('refuses a notification that does not verify with 400 bad_proof', async () => {
    const { owner, otid } = await subscribed();
    const other = await makeChain();
    const forged = await signJws(other, {
      notificationType: 'SUBSCRIBED',
      notificationUUID: crypto.randomUUID(),
      signedDate: Date.now(),
      data: { bundleId: BUNDLE, environment: 'Sandbox', signedTransactionInfo: await signJws(other, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId })) },
    });
    const response = await notify(forged, apple().deps);
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ error: 'bad_proof', message: "The signed transaction does not chain to Apple's root certificate." });
    const mixed = await notification('SUBSCRIBED', null, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId, environment: 'Production' }), null);
    expect(await json(await notify(mixed, apple().deps))).toEqual({
      error: 'bad_proof',
      message: 'The purchase comes from a store environment this server does not accept.',
    });
    expect(await sourceRows(owner.account)).toEqual([]);
  });

  it('takes a signed payload up to 64 KB and refuses a larger one', async () => {
    const padding = 'x'.repeat(70_000);
    const response = await notify(padding, apple().deps);
    expect(response.status).toBe(413);
    expect(await json(response)).toEqual({ error: 'too_large', message: 'The request body is larger than 64 KB.' });
    const fits = await notify('y'.repeat(60_000), apple().deps);
    expect(fits.status).toBe(400);
    expect((await json(fits)).error).toBe('bad_proof');
  });
});

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}

function toBase64(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}

function join(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => {
    out.set(part, offset);
    return offset + part.length;
  }, 0);
  return out;
}

function headerLength(bytes: Uint8Array, offset: number): number {
  const first = bytes[offset + 1];
  return first < 0x80 ? 2 : 2 + (first & 0x7f);
}

function elementEnd(bytes: Uint8Array, offset: number): number {
  const header = headerLength(bytes, offset);
  const length = header === 2 ? bytes[offset + 1] : bytes.subarray(offset + 2, offset + header).reduce((total, byte) => total * 256 + byte, 0);
  return offset + header + length;
}

function signatureField(der: Uint8Array): { value: Uint8Array; start: number } {
  expect(der[1]).toBe(0x82);
  const value = der.subarray(4);
  const algorithmEnd = elementEnd(value, elementEnd(value, 0));
  expect(value[algorithmEnd]).toBe(0x03);
  expect(value[algorithmEnd + 1]).toBeLessThan(0x7a);
  return { value, start: algorithmEnd };
}

function withLeaf(leaf: Uint8Array): Promise<string> {
  return signJws(chain, transaction(), { x5c: [toBase64(leaf), chain.x5c[1], chain.x5c[2]] });
}

describe('fix round: hostile and malformed signed data', () => {
  it('refuses a certificate of many siblings at once, without recursion', async () => {
    const pairs = new Uint8Array(36_000).map((_, index) => (index % 2 === 0 ? 0x05 : 0x00));
    const leaf = join(Uint8Array.of(0x30, 0x82, 36_000 >> 8, 36_000 & 0xff), pairs);
    const started = Date.now();
    expect(await verifyTransaction(await withLeaf(leaf), chain.rootSha256)).toEqual({ ok: false, reason: 'malformed' });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it('refuses a deeply nested certificate', async () => {
    const leaf = Array.from({ length: 3000 }).reduce<Uint8Array>((inner) => sequence(inner), Uint8Array.of(0x05, 0x00));
    expect(await verifyTransaction(await withLeaf(leaf), chain.rootSha256)).toEqual({ ok: false, reason: 'malformed' });
  });

  it('refuses a certificate with more children than any real one has', async () => {
    const crowded = await makeChain({ leafExtensions: 40 });
    expect(await verifyTransaction(await signJws(crowded, transaction()), crowded.rootSha256)).toEqual({ ok: false, reason: 'malformed' });
    const roomy = await makeChain({ leafExtensions: 20 });
    expect((await verifyTransaction(await signJws(roomy, transaction()), roomy.rootSha256)).ok).toBe(true);
  });

  it('compares the root hash before parsing any certificate', async () => {
    const garbage = toBase64(crypto.getRandomValues(new Uint8Array(64)));
    const jws = await signJws(chain, transaction(), { x5c: [garbage, garbage, garbage] });
    expect(await verifyTransaction(jws, chain.rootSha256)).toEqual({ ok: false, reason: 'wrong_root' });
  });

  it('refuses each malformed DER encoding of an otherwise valid leaf', async () => {
    const leaf = fromBase64(chain.x5c[0]);
    expect((await verifyTransaction(await withLeaf(leaf), chain.rootSha256)).ok).toBe(true);
    const { value, start } = signatureField(leaf);
    const longer = value.slice();
    longer[start + 1] += 5;
    const indefinite = value.slice();
    indefinite[start + 1] = 0x80;
    const field = value.subarray(start);
    const nonMinimal = join(value.subarray(0, start), Uint8Array.of(0x03, 0x81, field[1]), field.subarray(2));
    const cases: [string, Uint8Array][] = [
      ['length past the buffer', join(leaf.subarray(0, 4), longer)],
      ['indefinite length', join(leaf.subarray(0, 4), indefinite)],
      ['non-minimal long-form length', sequence(nonMinimal)],
      ['trailing bytes after the certificate', join(leaf, Uint8Array.of(0x00, 0x00))],
      ['an element after the signature', sequence(join(value, Uint8Array.of(0x05, 0x00)))],
    ];
    const outcomes = await Promise.all(cases.map(async ([label, der]) => ({ label, proof: await verifyTransaction(await withLeaf(der), chain.rootSha256) })));
    outcomes.forEach(({ label, proof }) => expect({ label, proof }).toEqual({ label, proof: { ok: false, reason: 'malformed' } }));
  });

  it('refuses base64url parts that carry +, / or = padding', async () => {
    const good = await signJws(chain, transaction());
    const [head, body, signature] = good.split('.');
    const padded = signature + '='.repeat((4 - (signature.length % 4)) % 4);
    expect(padded).not.toBe(signature);
    const standard = signature.replaceAll('-', '+').replaceAll('_', '/');
    const variants = [padded, ...(standard === signature ? [] : [standard])];
    const proofs = await Promise.all(variants.map((part) => verifyTransaction([head, body, part].join('.'), chain.rootSha256)));
    proofs.forEach((proof) => expect(proof).toEqual({ ok: false, reason: 'malformed' }));
  });

  it('refuses alg none and HS256, an intermediate that is not a CA, a P-384 leaf, and a signature that is not 64 bytes', async () => {
    const notCa = await makeChain({ intermediateAuthority: false });
    const wideLeaf = await makeChain({ leafCurve: 'P-384' });
    const good = await signJws(chain, transaction());
    const [head, body, signature] = good.split('.');
    const long = base64url(join(fromBase64(signature.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (signature.length % 4)) % 4)), Uint8Array.of(0)));
    const cases: [string, Promise<string>, Chain, string][] = [
      ['alg none', signJws(chain, transaction(), { alg: 'none' }), chain, 'wrong_algorithm'],
      ['alg HS256', signJws(chain, transaction(), { alg: 'HS256' }), chain, 'wrong_algorithm'],
      ['intermediate without the CA flag', signJws(notCa, transaction()), notCa, 'not_apple'],
      ['P-384 leaf', signJws(wideLeaf, transaction()), wideLeaf, 'wrong_algorithm'],
      ['65-byte signature', Promise.resolve([head, body, long].join('.')), chain, 'bad_signature'],
    ];
    const outcomes = await Promise.all(cases.map(async ([label, jws, trusted, reason]) => ({ label, proof: await verifyTransaction(await jws, trusted.rootSha256), reason })));
    outcomes.forEach(({ label, proof, reason }) => expect({ label, proof }).toEqual({ label, proof: { ok: false, reason } }));
  });

  it('checks a notification and a Status API answer at the time of checking, but a posted transaction at its signedDate', async () => {
    const now = Date.now();
    const stale = await makeChain({ leafValidity: [now - 20 * DAY, now - 10 * DAY] });
    const otid = newTransactionId();
    const old = transaction({ originalTransactionId: otid, signedDate: now - 15 * DAY, expiresDate: now + 30 * DAY });
    const posted = await verifyTransaction(await signJws(stale, old), stale.rootSha256);
    expect(posted.ok).toBe(true);
    const signedPayload = await signJws(stale, {
      notificationType: 'DID_RENEW',
      notificationUUID: crypto.randomUUID(),
      signedDate: now - 15 * DAY,
      data: { bundleId: BUNDLE, environment: 'Sandbox', signedTransactionInfo: await signJws(stale, old) },
    });
    expect(await verifyNotification(signedPayload, stale.rootSha256, now)).toEqual({ ok: false, reason: 'expired' });
    const response = await notify(signedPayload, { rootSha256: stale.rootSha256, fetch: apple().deps.fetch });
    expect(response.status).toBe(400);
    expect(await json(response)).toEqual({ error: 'bad_proof', message: 'A certificate of the signed transaction was not valid when the transaction was signed.' });
    const staleAnswer: AppleDeps = {
      rootSha256: stale.rootSha256,
      fetch: async () =>
        Response.json({ data: [{ lastTransactions: [{ originalTransactionId: otid, signedTransactionInfo: await signJws(stale, old) }] }] }),
    };
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const refused = await claim(await signJws(stale, old), staleAnswer);
    logged.mockRestore();
    expect(refused.status).toBe(400);
    expect(await json(refused)).toEqual({ error: 'bad_proof', message: 'The App Store does not confirm this purchase: the answer was refused (expired).' });
    expect(await holderOf('apple:' + otid)).toBeNull();
  });
});

describe('fix round: Status API outcomes', () => {
  async function claimAgainst(answer: Answer): Promise<{ response: Response; otid: string; lines: unknown[][] }> {
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      return { response: await claim(jws, apple(answer).deps), otid, lines: [...logged.mock.calls] };
    } finally {
      logged.mockRestore();
    }
  }

  it('falls back to the posted transaction on a network error, with a recheck within the hour', async () => {
    const { response, otid } = await claimAgainst(() => {
      throw new TypeError('Network connection lost.');
    });
    expect(response.status).toBe(200);
    const account = String((await json(response)).account);
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ state: 'active', renews: 0 })]);
    const [check] = await checksOf(account);
    expect(check.id).toBe('apple:' + otid);
    expect(check.due).toBeLessThanOrEqual(Date.now() + RECHECK_MS);
  });

  it('takes the posted transaction when the App Store asks to slow down, with a recheck within the hour', async () => {
    const { response, otid, lines } = await claimAgainst(() => new Response('', { status: 429 }));
    expect(response.status).toBe(200);
    expect(lines).toEqual([[`Apple: the App Store Server API answered 429 for ${otid}`]]);
    const account = String((await json(response)).account);
    expect(await sourceRows(account)).toEqual([expect.objectContaining({ state: 'active' })]);
    const [check] = await checksOf(account);
    expect(check.due).toBeLessThanOrEqual(Date.now() + RECHECK_MS);
  });

  it('answers any other error of the call with a plain 500, logs it and writes nothing', async () => {
    const bug = new RangeError('a bug in the caller');
    const { response, otid, lines } = await claimAgainst(() => {
      throw bug;
    });
    expect([response.status, await json(response)]).toEqual([500, FAILED]);
    expect(lines).toEqual([['Worker: POST /v1/apple/claim failed', bug]]);
    expect(await holderOf('apple:' + otid)).toBeNull();
  });

  it('answers 500 apple_key_refused for 401 and 403 and writes nothing', async () => {
    for (const code of [401, 403]) {
      const { response, otid, lines } = await claimAgainst(() => new Response('', { status: code }));
      expect([response.status, await json(response)]).toEqual([500, { error: 'apple_key_refused', message: CANNOT_ASK }]);
      expect(await holderOf('apple:' + otid)).toBeNull();
      expect(lines).toEqual([
        [`Apple: the App Store Server API refused the In-App Purchase key with ${code}. Check APPLE_IAP_KEY, APPLE_IAP_KEY_ID and APPLE_ISSUER_ID.`],
      ]);
    }
  });

  it('refuses with bad_proof and writes nothing for 404, another 4xx, a body without the transaction, an unreadable body, a body that fails verification, and a mismatched transaction', async () => {
    const other = await makeChain();
    const cases: [string, (otid: string) => Answer, string][] = [
      ['404', () => () => new Response('', { status: 404 }), 'the App Store answered 404'],
      ['400', () => () => new Response('', { status: 400 }), 'the App Store answered 400'],
      ['no transaction', () => () => Response.json({ data: [] }), 'the answer holds no such subscription'],
      ['not JSON', () => () => new Response('<html>', { status: 200 }), 'the answer is not JSON'],
      [
        'fails verification',
        (otid) => async () => Response.json({ data: [{ lastTransactions: [{ originalTransactionId: otid, signedTransactionInfo: await signJws(other, transaction({ originalTransactionId: otid })) }] }] }),
        'the answer was refused (wrong_root)',
      ],
      [
        'another transaction',
        (otid) => async () =>
          Response.json({ data: [{ lastTransactions: [{ originalTransactionId: otid, signedTransactionInfo: await signJws(chain, transaction({ originalTransactionId: '999999999999999' })) }] }] }),
        'the answer is for another subscription',
      ],
    ];
    const outcomes = await Promise.all(
      cases.map(async ([label, answer, detail]) => {
        const otid = newTransactionId();
        const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
        const response = await claim(await signJws(chain, transaction({ originalTransactionId: otid })), apple(answer(otid)).deps);
        logged.mockRestore();
        return { label, status: response.status, body: await json(response), holder: await holderOf('apple:' + otid), detail };
      }),
    );
    outcomes.forEach(({ label, status, body, holder, detail }) =>
      expect({ label, status, body, holder }).toEqual({
        label,
        status: 400,
        body: { error: 'bad_proof', message: `The App Store does not confirm this purchase: ${detail}.` },
        holder: null,
      }),
    );
  });
});

describe('fix round: reconcile, account creation and summaries', () => {
  it('logs a failing reconcile, keeps its check, and still lapses the account in the same review', async () => {
    const otid = newTransactionId();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const expires = Date.now() + HOUR;
    const account = String((await json(await claim(await signJws(chain, transaction({ originalTransactionId: otid, expiresDate: expires })), apple().deps))).account);
    const later = expires + 10 * DAY;
    await runInDurableObject(env.Space.getByName(account), async (space: Space) => {
      space.apple = apple().deps;
      space.appleKeys = () => ({ ok: true, value: { ...secrets, key: 'not a key' } });
      await space.review(later);
    });
    expect(logged).toHaveBeenCalledWith(`Space: Apple reconcile of apple:${otid} failed`, expect.any(Error));
    logged.mockRestore();
    expect(await checksOf(account)).toEqual([{ id: 'apple:' + otid, due: later + RECHECK_MS }]);
    const lapsed = await runInDurableObject(env.Space.getByName(account), (_space, state) =>
      state.storage.sql.exec("SELECT value FROM meta WHERE key = 'lapsed_at'").toArray(),
    );
    expect(lapsed).toEqual([{ value: String(later) }]);
  });

  it('logs a reconcile the App Store refuses and checks again in an hour, changing nothing', async () => {
    const otid = newTransactionId();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const account = String((await json(await claim(await signJws(chain, transaction({ originalTransactionId: otid })), apple().deps))).account);
    const rows = await sourceRows(account);
    const [check] = await checksOf(account);
    await runInDurableObject(env.Space.getByName(account), async (space: Space) => {
      space.apple = apple(() => new Response('', { status: 404 })).deps;
      space.appleKeys = () => ({ ok: true, value: secrets });
      await space.review(check.due);
    });
    expect(logged).toHaveBeenCalledWith(expect.stringContaining(`Space: Apple reconcile of apple:${otid} was refused: bad_proof: `));
    logged.mockRestore();
    expect(await sourceRows(account)).toEqual(rows);
    expect(await checksOf(account)).toEqual([{ id: 'apple:' + otid, due: check.due + RECHECK_MS }]);
  });

  it('leaves no directory row behind when creating the account fails or throws', async () => {
    const linkCount = (): Promise<number> =>
      runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => Number(state.storage.sql.exec('SELECT COUNT(*) AS n FROM links').one().n));
    const before = await linkCount();
    const failing = vi.spyOn(Space.prototype, 'createAccount').mockResolvedValue({ ok: false, status: 500, error: 'internal', message: 'The account could not be created.' });
    const otid = newTransactionId();
    const refused = await claim(await signJws(chain, transaction({ originalTransactionId: otid })), apple().deps);
    expect(refused.status).toBe(500);
    expect(await json(refused)).toEqual({ error: 'internal', message: 'The account could not be created.' });
    expect(await holderOf('apple:' + otid)).toBeNull();
    failing.mockRejectedValue(new Error('create failed'));
    const thrown = newTransactionId();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unexpected = await claim(await signJws(chain, transaction({ originalTransactionId: thrown })), apple().deps);
    expect([unexpected.status, await json(unexpected)]).toEqual([500, FAILED]);
    expect(logged).toHaveBeenCalledWith('Worker: POST /v1/apple/claim failed', expect.objectContaining({ message: 'create failed' }));
    logged.mockRestore();
    expect(await holderOf('apple:' + thrown)).toBeNull();
    failing.mockRestore();
    expect(await linkCount()).toBe(before);
  });

  it('answers a claim and a notification while the account is being erased, without a 500', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid, appAccountToken: owner.linkId }));
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    await runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
      state.storage.sql.exec("INSERT INTO meta (key, value) VALUES ('erasing', '1')");
    });
    const refused = await claim(jws, apple().deps);
    expect([refused.status, await json(refused)]).toEqual([410, { error: 'gone', message: 'This account is being deleted.' }]);
    expect(await holderOf('apple:' + otid)).toBeNull();
    const renewed = await notification('DID_RENEW', null, transaction({ originalTransactionId: otid }), renewal({ originalTransactionId: otid }));
    expect((await notify(renewed, apple().deps)).status).toBe(200);
    const opened = await claim(jws, apple().deps);
    expect([opened.status, (await json(opened)).account === owner.account]).toEqual([200, false]);
  });

  it('answers a notification while the account is being erased, and a post whose account is erased meanwhile, without a 500', async () => {
    const owner = await newAccount();
    const otid = newTransactionId();
    const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
    const erasing = (): Promise<void> =>
      runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
        state.storage.sql.exec("INSERT INTO meta (key, value) VALUES ('erasing', '1')");
      });
    const api = apple(async () => {
      await erasing();
      return statusAnswer(otid, tx, renewal({ originalTransactionId: otid }));
    });
    const posted = await attach(owner.token, await signJws(chain, tx), api.deps);
    expect([posted.status, await json(posted)]).toEqual([410, { error: 'gone', message: 'This account is being deleted.' }]);
    expect(await holderOf('apple:' + otid)).toBeNull();
    const second = await newAccount();
    const bought = transaction({ originalTransactionId: newTransactionId(), appAccountToken: second.linkId });
    await runInDurableObject(env.Space.getByName(second.account), (_space, state) => {
      state.storage.sql.exec("INSERT INTO meta (key, value) VALUES ('erasing', '1')");
    });
    expect((await notify(await notification('SUBSCRIBED', null, bought, renewal({ originalTransactionId: bought.originalTransactionId })), apple().deps)).status).toBe(200);
  });

  const BUSY = { error: 'purchase_busy', message: 'This purchase is being set up by another request. Try again in a minute.' };

  async function cutOff(partial: Record<string, unknown> = {}): Promise<{ otid: string; tx: Record<string, unknown>; jws: string; dead: string; age: (ms: number) => Promise<void> }> {
    const otid = newTransactionId();
    const tx = transaction({ originalTransactionId: otid, ...partial });
    const jws = await signJws(chain, tx);
    const creating = vi.spyOn(Space.prototype, 'createAccount').mockRejectedValue(new Error('create failed'));
    const cleaning = vi.spyOn(Directory.prototype, 'forget').mockRejectedValue(new Error('forget failed'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await claim(jws, apple().deps)).status).toBe(500);
    [creating, cleaning, logged].forEach((spy) => spy.mockRestore());
    const dead = String(await holderOf('apple:' + otid));
    expect(dead).toMatch(/^[A-Za-z0-9_-]{11}$/);
    const age = (ms: number): Promise<void> =>
      runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
        state.storage.sql.exec('UPDATE links SET created_at = created_at - ? WHERE account = ?', ms, dead);
      });
    return { otid, tx, jws, dead, age };
  }

  const renewedNotice = async (tx: Record<string, unknown>): Promise<Response> =>
    notify(await notification('DID_RENEW', null, { ...tx, signedDate: Date.now() }, renewal({ originalTransactionId: tx.originalTransactionId })), apple().deps);

  it('a claim cut off before its account exists is recovered by the next claim', async () => {
    const { otid, jws, dead, age } = await cutOff();
    await age(60_000);
    const opened = await claim(jws, apple().deps);
    const { account } = await json(opened);
    expect([opened.status, account === dead, await holderOf('apple:' + otid)]).toEqual([200, false, account]);
    expect(await sourceRows(String(account))).toHaveLength(1);
    expect((await json(await claim(jws, apple().deps))).account).toBe(account);
  });

  it('a claim cut off before its account exists is recovered by a post with a token', async () => {
    const owner = await newAccount();
    const { otid, jws, age } = await cutOff({ appAccountToken: owner.linkId });
    await age(60_000);
    expect((await attach(owner.token, jws, apple().deps)).status).toBe(200);
    expect(await holderOf('apple:' + otid)).toBe(owner.account);
    expect(await sourceRows(owner.account)).toHaveLength(1);
  });

  it("a claim cut off before its account exists is recovered by Apple's notices", async () => {
    const owner = await newAccount();
    const naming = await cutOff({ appAccountToken: owner.linkId });
    await naming.age(60_000);
    expect((await renewedNotice(naming.tx)).status).toBe(503);
    await runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
      state.storage.sql.exec('UPDATE released SET at = at - 600000');
    });
    expect((await renewedNotice(naming.tx)).status).toBe(200);
    expect([await holderOf('apple:' + naming.otid), (await sourceRows(owner.account)).length]).toEqual([owner.account, 1]);
    const alone = await cutOff();
    await alone.age(60_000);
    const refunded = apple(() => new Response('', { status: 503 }));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const signed = await notification('REFUND', null, { ...alone.tx, revocationDate: Date.now() }, renewal({ originalTransactionId: alone.otid }));
    expect((await notify(signed, refunded.deps)).status).toBe(200);
    logged.mockRestore();
    expect(await holderOf('apple:' + alone.otid)).toBeNull();
  });

  it('an account that is only being opened is not taken for a dead one, by a claim, a post or a notice', async () => {
    const owner = await newAccount();
    const { otid, tx, jws, dead, age } = await cutOff();
    await age(55_000);
    const answers = [await claim(jws, apple().deps), await attach(owner.token, jws, apple().deps), await renewedNotice(tx)];
    expect(await Promise.all(answers.map(async (answered) => [answered.status, await json(answered)]))).toEqual([
      [503, BUSY],
      [503, BUSY],
      [503, BUSY],
    ]);
    expect(answers[0].headers.get('Retry-After')).toBe('60');
    expect(await holderOf('apple:' + otid)).toBe(dead);
  });

  it('two claims at once end in one account', async () => {
    const otid = newTransactionId();
    const jws = await signJws(chain, transaction({ originalTransactionId: otid }));
    const { createAccount } = Space.prototype;
    let second: Response | null = null;
    const slow = vi.spyOn(Space.prototype, 'createAccount').mockImplementation(async function (this: Space, ...given) {
      slow.mockRestore();
      second = await claim(jws, apple().deps);
      return createAccount.apply(this, given);
    });
    const first = await claim(jws, apple().deps);
    const { account } = await json(first);
    expect([first.status, (second as Response | null)?.status, await holderOf('apple:' + otid)]).toEqual([200, 503, account]);
    expect((await json(await claim(jws, apple().deps))).account).toBe(account);
  });

  it('an account is not created once its opening may be taken for dead', async () => {
    const account = randomBase64url(8);
    const late = await env.Space.getByName(account).createAccount(account, crypto.randomUUID(), { id: randomBase64url(8), name: 'Mac', app: 'webboard', platform: 'macos', channel: 'store' }, Date.now() - 1);
    expect(late).toEqual(expect.objectContaining({ ok: false, status: 503, error: 'internal', message: 'The account could not be opened in time. Try again.' }));
    expect(await env.Space.getByName(account).isAccount()).toBe(false);
  });

  async function named(): Promise<{ owner: Account; otid: string; tx: Record<string, unknown>; key: string }> {
    const owner = await newAccount();
    const otid = newTransactionId();
    const tx = transaction({ originalTransactionId: otid, appAccountToken: owner.linkId });
    expect((await notify(await notification('SUBSCRIBED', 'INITIAL_BUY', tx, renewal({ originalTransactionId: otid })), apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toHaveLength(1);
    return { owner, otid, tx, key: 'apple:' + otid };
  }

  it.each([
    ['answers', 200],
    ['is down', 503],
    ['refuses', 404],
  ])('a reconcile whose purchase moves to another account meanwhile writes nothing back when the App Store %s', async (_name, status) => {
    const { owner, otid, tx, key } = await named();
    const jws = await signJws(chain, tx);
    let taken = '';
    const api = apple(async () => {
      taken = String((await json(await claim(jws, apple().deps))).account);
      return status === 200 ? statusAnswer(otid, { ...tx, signedDate: Date.now() }, renewal({ originalTransactionId: otid })) : new Response('', { status });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await runInDurableObject(env.Space.getByName(owner.account), async (space: Space, state) => {
      state.storage.sql.exec('UPDATE apple_checks SET due = 1');
      space.apple = api.deps;
      space.appleKeys = () => ({ ok: true, value: secrets });
      await space.review(Date.now());
    });
    logged.mockRestore();
    expect([api.calls.length, taken === owner.account, await holderOf(key)]).toEqual([1, false, taken]);
    expect([await sourceRows(owner.account), await checksOf(owner.account)]).toEqual([[], []]);
    expect(await sourceRows(taken)).toHaveLength(1);
  });

  it.each([
    ['answers', 200, 'revoked'],
    ['is down', 503, 'active'],
  ])('a refund notice whose purchase moves to another account meanwhile reaches that account when the App Store %s', async (_name, status, state) => {
    const { owner, otid, tx, key } = await named();
    const jws = await signJws(chain, tx);
    const refunded = { ...tx, revocationDate: Date.now(), signedDate: Date.now() + 1000 };
    let taken = '';
    const api = apple(async () => {
      taken = String((await json(await claim(jws, apple().deps))).account);
      return status === 200 ? statusAnswer(otid, refunded, renewal({ originalTransactionId: otid })) : new Response('', { status });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await notify(await notification('REFUND', null, refunded, renewal({ originalTransactionId: otid })), api.deps)).status).toBe(200);
    logged.mockRestore();
    expect([api.calls.length, await holderOf(key)]).toEqual([1, taken]);
    expect([await sourceRows(owner.account), await checksOf(owner.account)]).toEqual([[], []]);
    expect(await sourceRows(taken)).toEqual([expect.objectContaining({ state })]);
  });

  it('a notice between the release and the move is sent again by Apple, and an account that proves the purchase takes notices again', async () => {
    const { owner, otid, tx, key } = await named();
    const renewed = (): Promise<string> => notification('DID_RENEW', null, { ...tx, signedDate: Date.now() }, renewal({ originalTransactionId: otid }));
    const release = (): Promise<unknown> => env.Space.getByName(owner.account).releasePurchase(key, randomBase64url(8), false, false);
    await release();
    const early = await notify(await renewed(), apple().deps);
    expect([early.status, await json(early)]).toEqual([503, BUSY]);
    expect(await sourceRows(owner.account)).toEqual([]);
    await runInDurableObject(env.Space.getByName(owner.account), (_space, state) => {
      state.storage.sql.exec('UPDATE released SET at = at - 600000');
    });
    expect((await notify(await renewed(), apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toHaveLength(1);
    await release();
    expect((await attach(owner.token, await signJws(chain, tx), apple().deps)).status).toBe(200);
    expect((await notify(await renewed(), apple().deps)).status).toBe(200);
    expect(await sourceRows(owner.account)).toEqual([expect.objectContaining({ renews: 1 })]);
  });

  it('answers a summary notification 200 and records it as ignored', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    const signedPayload = await signJws(chain, {
      notificationType: 'RENEWAL_EXTENSION',
      subtype: 'SUMMARY',
      notificationUUID: crypto.randomUUID(),
      signedDate: Date.now(),
      summary: { bundleId: BUNDLE, environment: 'Sandbox', requestIdentifier: crypto.randomUUID(), succeededCount: 1, failedCount: 0 },
    });
    const response = await notify(signedPayload, apple().deps);
    expect(response.status).toBe(200);
    expect(info).toHaveBeenCalledWith('Apple: notification RENEWAL_EXTENSION/SUMMARY ignored: it carries a summary');
    info.mockRestore();
  });
});

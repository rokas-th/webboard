import { env, listDurableObjectIds, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { AppleDeps } from '../src/apple';
import { randomBase64url } from '../src/auth';
import { handle } from '../src/index';
import { ORIGINAL_SPACE, roomOf, spaceOf } from '../src/places';
import type { Space } from '../src/space';
import { makeChain, signJws, type Chain } from './apple-chain';
import { connectDoc, type TestClient } from './client';
import { newDoc } from './helpers';
import { installJurisdictionDouble, removeJurisdictionDouble, takeRecorded } from './jurisdiction';

const ORIGIN = 'https://webboard.rokass.org';
const DAY = 86_400_000;
const FIRST_SPACE_ID = '7806a15379052ef3439c432119ca653ba8ea6eff13a73f22dea13202749fe08c';
const FIRST_SPACE_ROOM = 'AAAAAAAAAAA';
const FIRST_SPACE_ROOM_ID = 'a828ef42f9f7cb50402f3f337f748fdde198cdb009ec17d553da6f1bc1ad7d6b';
const IN_EU = { room: 'Room eu', space: 'Space eu', directory: 'Directory eu' };
const NOT_IMPLEMENTED = 'Jurisdiction restrictions are not implemented in workerd.';

const BYPASSES: readonly RegExp[] = [
  /\benv\s*\??\.\s*(?:Room|Space|Directory)\b/,
  /\benv\s*\[\s*['"`](?:Room|Space|Directory)\b/,
  /\}\s*=\s*(?:this\.)?env\b/,
  /\b(?:getByName|idFromName|idFromString|newUniqueId|getServerByName)\b/,
  /\.jurisdiction\(/,
];
const ROUTER_CALL = /routePartykitRequest\(/g;
const ROUTER_CALL_WITH_JURISDICTION = /routePartykitRequest\(req, env, \{\s*jurisdiction: roomJurisdiction\(name\),/g;

const SOURCES = (
  import.meta as unknown as { glob(pattern: string, options: { query: string; import: string; eager: true }): Record<string, string> }
).glob('../src/*.ts', { query: '?raw', import: 'default', eager: true });

interface Call {
  method?: string;
  token?: string;
  body?: unknown;
}

interface Member {
  account: string;
  spaceId: string;
  deviceId: string;
  token: string;
}

let chain: Chain;
let addresses = 0;
const clients: TestClient[] = [];

function bypasses(source: string): string[] {
  return BYPASSES.filter((pattern) => pattern.test(source)).map(String);
}

function device(id: string = randomBase64url(8)): Record<string, string> {
  return { id, name: 'Device ' + id, app: 'webboard', platform: 'ios', channel: 'store' };
}

function request(path: string, call: Call): Request {
  addresses += 1;
  const headers = new Headers({ 'CF-Connecting-IP': 'places-client-' + addresses, 'Content-Type': 'application/json' });
  if (call.token !== undefined) {
    headers.set('Authorization', 'Bearer ' + call.token);
  }
  return new Request(ORIGIN + path, { method: call.method ?? 'POST', headers, body: call.body === undefined ? undefined : JSON.stringify(call.body) });
}

async function send(path: string, call: Call, status = 200): Promise<Record<string, unknown>> {
  const response = await exports.default.fetch(request(path, call));
  expect(response.status).toBe(status);
  return status === 204 ? {} : response.json();
}

async function recordedBy<T>(run: () => Promise<T>): Promise<{ result: T; asked: string[] }> {
  takeRecorded();
  const result = await run();
  return { result, asked: takeRecorded() };
}

async function member(path: string, body: unknown, token?: string): Promise<Member> {
  const answer = await send(path, { token, body });
  return { account: String(answer.account), spaceId: String(answer.spaceId), deviceId: String(answer.deviceId), token: String(answer.token) };
}

function firstSpaceDevice(id: string = randomBase64url(8)): Promise<Member> {
  return member('/space', { deviceId: id, deviceName: 'Mac' }, env.SETUP_SECRET);
}

function hold(account: string, until: number, eventAt: number): Promise<'stored' | 'stale'> {
  return runInDurableObject(env.Space.getByName(account), (space: Space) =>
    space.recordSource(
      {
        id: 'manual:tester',
        provider: 'manual',
        environment: 'production',
        plan: 'webboard.year',
        state: 'active',
        until,
        renews: false,
        providerRef: null,
        eventAt,
      },
      Date.now(),
    ),
  );
}

async function subscribed(): Promise<Member> {
  const owner = await member('/v1/accounts', { device: device() });
  await hold(owner.account, Date.now() + 300 * DAY, Date.now() - 1000);
  return owner;
}

async function ticket(token: string, doc: string): Promise<string> {
  return String((await send('/ticket', { token, body: { doc } })).ticket);
}

async function open(doc: string, ticketed: string): Promise<TestClient> {
  const client = await connectDoc(() =>
    exports.default.fetch(new Request(`${ORIGIN}/parties/room/${doc}?ticket=${encodeURIComponent(ticketed)}`, { headers: { Upgrade: 'websocket' } })),
  );
  clients.push(client);
  await client.synced;
  return client;
}

async function ids<T extends Rpc.DurableObjectBranded>(namespace: DurableObjectNamespace<T>): Promise<string[]> {
  return (await listDurableObjectIds(namespace)).map(String);
}

beforeAll(async () => {
  chain = await makeChain();
});

beforeEach(() => {
  takeRecorded();
});

afterAll(async () => {
  clients.forEach((client) => client.close());
  await Promise.all(clients.map((client) => client.closed));
});

describe('store accounts are addressed in the EU', () => {
  it('asks for eu on every route of an account', async () => {
    const created = await recordedBy(() => member('/v1/accounts', { device: device() }));
    expect(created.asked).toEqual([IN_EU.directory, IN_EU.space]);
    const { account, token } = created.result;
    await hold(account, Date.now() + 300 * DAY, Date.now());
    const doc = account + '.' + newDoc();
    expect((await recordedBy(() => ticket(token, doc))).asked).toEqual([IN_EU.directory, IN_EU.space]);
    expect((await recordedBy(() => send('/devices', { method: 'GET', token }))).asked).toEqual([IN_EU.directory, IN_EU.space]);
    expect((await recordedBy(() => send('/v1/entitlement', { method: 'GET', token }))).asked).toEqual([IN_EU.directory, IN_EU.space]);
    const code = await recordedBy(() => send('/v1/link/code', { token }));
    expect(code.asked).toEqual([IN_EU.directory, IN_EU.space, IN_EU.directory]);
    const claimed = await recordedBy(() => member('/v1/link/claim', { code: code.result.code, device: device() }));
    expect(claimed.result.account).toBe(account);
    expect(claimed.asked).toEqual([IN_EU.directory, IN_EU.space]);
  });

  it('asks for eu when an account space closes, restores, purges and erases its rooms', async () => {
    const owner = await subscribed();
    const doc = owner.account + '.' + newDoc();
    const kept = owner.account + '.' + newDoc();
    const other = device();
    const joinOther = async (): Promise<Member> => member('/v1/link/claim', { code: (await send('/v1/link/code', { token: owner.token })).code, device: other });
    const second = await joinOther();
    await open(doc, await ticket(second.token, doc));
    const removed = await recordedBy(() => send('/devices/' + second.deviceId, { method: 'DELETE', token: owner.token }));
    expect(removed.asked).toEqual([IN_EU.directory, IN_EU.space, IN_EU.room, IN_EU.directory]);
    const back = await recordedBy(joinOther);
    expect(back.asked).toEqual([IN_EU.directory, IN_EU.space, IN_EU.directory, IN_EU.directory, IN_EU.space, IN_EU.room]);
    const purged = await recordedBy(() => send('/plans/' + doc, { method: 'DELETE', token: owner.token }));
    expect(purged.asked).toEqual([IN_EU.directory, IN_EU.space, IN_EU.room]);
    await open(kept, await ticket(owner.token, kept));
    const erased = await recordedBy(() => send('/v1/account', { method: 'DELETE', token: owner.token }, 204));
    expect(erased.asked).toEqual([IN_EU.directory, IN_EU.space, IN_EU.room, IN_EU.room, IN_EU.directory]);
  });

  it('asks for eu when a lapse closes the rooms of an account', async () => {
    const owner = await subscribed();
    const doc = owner.account + '.' + newDoc();
    const client = await open(doc, await ticket(owner.token, doc));
    const lapsed = await recordedBy(() => hold(owner.account, Date.now() - 2 * DAY, Date.now()));
    expect(await client.closed).toEqual({ code: 4402, reason: 'Sync lapsed' });
    expect(lapsed.asked).toEqual([IN_EU.room]);
  });

  it('asks for eu on every Apple route', async () => {
    const configured: Env = { ...env, APPLE_IAP_KEY: await signingKey(), APPLE_IAP_KEY_ID: 'TESTKEY001', APPLE_ISSUER_ID: crypto.randomUUID() };
    const deps: AppleDeps = { rootSha256: chain.rootSha256, fetch: async () => new Response('down', { status: 503 }) };
    const now = Date.now();
    const signed = (originalTransactionId: string, signedDate = now): Promise<string> =>
      signJws(chain, {
        transactionId: originalTransactionId,
        originalTransactionId,
        bundleId: 'org.rokass.webboard',
        productId: 'org.rokass.webboard.sync.year',
        type: 'Auto-Renewable Subscription',
        environment: 'Sandbox',
        purchaseDate: now - DAY,
        expiresDate: now + 30 * DAY,
        signedDate,
      });
    const apple = async (path: string, call: Call): Promise<string[]> => {
      const { result, asked } = await recordedBy(() => handle(request(path, call), configured, deps));
      expect(result.status).toBe(200);
      return asked;
    };
    const restored = await signed('700000000000001');
    expect(await apple('/v1/apple/claim', { body: { jws: restored, device: device() } })).toEqual([IN_EU.directory, IN_EU.directory, IN_EU.space, IN_EU.space]);
    expect(await apple('/v1/apple/claim', { body: { jws: restored, device: device() } })).toEqual([IN_EU.directory, IN_EU.directory, IN_EU.space]);
    const owner = await member('/v1/accounts', { device: device() });
    const attached = await apple('/v1/apple/transactions', { token: owner.token, body: { jws: await signed('700000000000002') } });
    expect(attached).toEqual([IN_EU.directory, IN_EU.space, IN_EU.directory, IN_EU.directory]);
    const signedPayload = await signJws(chain, {
      notificationType: 'DID_RENEW',
      notificationUUID: crypto.randomUUID(),
      version: '2.0',
      signedDate: now + 1,
      data: { bundleId: 'org.rokass.webboard', environment: 'Sandbox', signedTransactionInfo: await signed('700000000000002', now + 1) },
    });
    expect(await apple('/v1/apple/notifications', { body: { signedPayload } })).toEqual([IN_EU.directory, IN_EU.space]);
  });

  it('routes a socket to an account room in eu and to a room of the first space without a jurisdiction', async () => {
    const owner = await subscribed();
    const rooms = [owner.account + '.' + newDoc(), owner.account + '.ix-' + owner.account];
    const tickets = await Promise.all(rooms.map((doc) => ticket(owner.token, doc)));
    const first = await recordedBy(() => open(rooms[0], tickets[0]));
    expect(first.asked).toEqual([IN_EU.room, IN_EU.directory, IN_EU.space]);
    const index = await recordedBy(() => open(rooms[1], tickets[1]));
    expect(index.asked).toEqual([IN_EU.room, IN_EU.directory, IN_EU.space]);
    const mac = await firstSpaceDevice();
    const bare = [newDoc(), 'ix-' + mac.spaceId];
    const bareTickets = await Promise.all(bare.map((doc) => ticket(mac.token, doc)));
    const opened = await recordedBy(async () => [await open(bare[0], bareTickets[0]), await open(bare[1], bareTickets[1])]);
    expect(opened.asked).toEqual([]);
  });
});

describe('the first space stays where it is', () => {
  it('keeps the ids it had before accounts moved to the EU, in the helpers and in the objects its routes create', async () => {
    expect(String(spaceOf(env, ORIGINAL_SPACE).id)).toBe(FIRST_SPACE_ID);
    expect(String(roomOf(env, FIRST_SPACE_ROOM).id)).toBe(FIRST_SPACE_ROOM_ID);
    const mac = await firstSpaceDevice();
    await open(FIRST_SPACE_ROOM, await ticket(mac.token, FIRST_SPACE_ROOM));
    expect(await ids(env.Space)).toContain(FIRST_SPACE_ID);
    expect(await ids(env.Room)).toContain(FIRST_SPACE_ROOM_ID);
    expect(takeRecorded()).toEqual([]);
  });

  it('asks for no jurisdiction on its routes, and reaches only the directory for link codes', async () => {
    const doc = newDoc();
    const other = randomBase64url(8);
    const { result: mac, asked } = await recordedBy(async () => {
      const enrolled = await firstSpaceDevice();
      const pairing = await send('/pair', { token: enrolled.token });
      const paired = await member('/pair/claim', { code: pairing.code, deviceId: other, deviceName: 'iPad' });
      await open(doc, await ticket(paired.token, doc));
      await send('/devices', { method: 'GET', token: enrolled.token });
      await send('/v1/entitlement', { method: 'GET', token: enrolled.token });
      await send('/devices/' + other, { method: 'DELETE', token: enrolled.token });
      await firstSpaceDevice(other);
      await send('/plans/' + doc, { method: 'DELETE', token: enrolled.token });
      return enrolled;
    });
    expect(asked).toEqual([]);
    const code = await recordedBy(() => send('/v1/link/code', { token: mac.token }));
    expect(code.asked).toEqual([IN_EU.directory]);
    const linked = await recordedBy(() => member('/v1/link/claim', { code: code.result.code, device: device() }));
    expect(linked.result.account).toBe(ORIGINAL_SPACE);
    expect(linked.asked).toEqual([IN_EU.directory]);
  });
});

describe('source check', () => {
  it('addresses the namespaces only in places.ts, and routes sockets with the jurisdiction of the room', () => {
    expect(Object.keys(SOURCES)).toEqual(expect.arrayContaining(['../src/index.ts', '../src/space.ts', '../src/directory.ts', '../src/places.ts']));
    expect(bypasses(SOURCES['../src/places.ts'])).not.toEqual([]);
    const elsewhere = Object.entries(SOURCES).filter(([path]) => path !== '../src/places.ts');
    expect(elsewhere.flatMap(([path, source]) => bypasses(source).map((pattern) => `${path}: ${pattern}`))).toEqual([]);
    const all = elsewhere.map(([, source]) => source).join('\n');
    expect(all.match(ROUTER_CALL)).toHaveLength(1);
    expect(all.match(ROUTER_CALL_WITH_JURISDICTION)).toHaveLength(1);
  });

  it.each([
    'env.Space.getByName(account)',
    'this.env.Room.get(id)',
    "env['Room']",
    'const { Room } = this.env;',
    'getServerByName(rooms, doc)',
    "rooms.jurisdiction('us')",
  ])('catches a call that goes around the helpers: %s', (source) => {
    expect(bypasses(source)).not.toEqual([]);
  });
});

describe('the local runtime', () => {
  it('still has no jurisdictions of its own: when this fails, drop the double and test against the runtime', () => {
    removeJurisdictionDouble();
    try {
      expect(() => env.Room.jurisdiction('eu')).toThrow(new Error(NOT_IMPLEMENTED));
      expect(() => roomOf(env, 'AAAAAAAAAAA.AAAAAAAAAAA')).toThrow(new Error(NOT_IMPLEMENTED));
    } finally {
      installJurisdictionDouble();
    }
  });
});

async function signingKey(): Promise<string> {
  const pair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const der = (await crypto.subtle.exportKey('pkcs8', pair.privateKey)) as ArrayBuffer;
  return `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`;
}

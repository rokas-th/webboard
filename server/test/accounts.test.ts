import { env, listDurableObjectIds, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createAccount, purgePlan, randomBase64url, schema, ticket } from '../src/auth';
import { DIRECTORY_NAME } from '../src/directory';
import type { SourceInput } from '../src/purchases';
import type { Space } from '../src/space';
import { connectDoc, type TestClient } from './client';
import { newDoc, roomExists } from './helpers';

const ORIGIN = 'https://webboard.rokass.org';
const SECRET = env.SETUP_SECRET;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ACCOUNT = /^[A-Za-z0-9_-]{11}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const LINK_CODE = /^[0-9A-HJKMNP-TV-Z]{5}-[0-9A-HJKMNP-TV-Z]{5}$/;
const UNKNOWN_DEVICE = { error: 'unauthorized', message: 'This device is not known to the space. Set up sync again.' };
const BAD_TICKET = { error: 'unauthorized', message: 'The connection ticket is unknown, used or expired. Connect again.' };
const BAD_DOC = { error: 'bad_request', message: 'The document id is not valid. Update WebBoard on this device.' };
const WRONG_ACCOUNT = { error: 'wrong_account', message: 'This plan belongs to another sync account.' };
const BAD_LINK_CODE = {
  error: 'bad_code',
  message: 'The link code is wrong, used or expired. Show a new code on a device in the account.',
};
const DEVICE_LIMIT = { error: 'device_limit', message: 'This account already has 10 devices. Remove one first.' };
const MALFORMED = { error: 'bad_request', message: 'The request body is not what this server expects. Update WebBoard on this device.' };
const EMPTY_NAME = { error: 'bad_request', message: 'The name is empty. Type at least one character.' };
const BAD_DEVICE_ID = { error: 'bad_request', message: 'The device id is not valid. Update WebBoard on this device.' };
const NOT_AN_ACCOUNT = { error: 'bad_request', message: 'The original sync space cannot be deleted.' };
const MOVE_NOT_BUILT = {
  error: 'bad_request',
  message: 'This device is already in a sync account. Moving it to another account is not available yet.',
};
const PLAN_DELETED = { code: 4410, reason: 'Plan deleted' };
const SYNC_LAPSED = { code: 4402, reason: 'Sync lapsed' };
const ERASING_SYNC = { error: 'lapsed', message: 'This account is being deleted.' };
const PLAN_GONE = { error: 'gone', message: 'This plan was deleted forever on another device.' };

let addresses = 0;
let address = '';

interface Call {
  method?: string;
  token?: string;
  body?: unknown;
  ip?: string | null;
}

interface Account {
  account: string;
  spaceId: string;
  linkId: string | null;
  deviceId: string;
  token: string;
}

function newDevice(): string {
  return randomBase64url(8);
}

function device(id: string = newDevice(), app = 'webboard', platform = 'macos'): Record<string, string> {
  return { id, name: 'Device ' + id, app, platform, channel: 'direct' };
}

function request(path: string, call: Call = {}): Request {
  const headers = new Headers();
  if (call.token !== undefined) {
    headers.set('Authorization', 'Bearer ' + call.token);
  }
  const ip = call.ip === undefined ? address : call.ip;
  if (ip !== null) {
    headers.set('CF-Connecting-IP', ip);
  }
  const body = call.body === undefined ? undefined : JSON.stringify(call.body);
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  return new Request(ORIGIN + path, { method: call.method ?? 'GET', headers, body });
}

function send(path: string, call: Call = {}): Promise<Response> {
  return exports.default.fetch(request(path, call));
}

function upgrade(room: string, ticket: string): Promise<Response> {
  return exports.default.fetch(
    new Request(ORIGIN + '/parties/room/' + room + '?ticket=' + encodeURIComponent(ticket), { headers: { Upgrade: 'websocket' } }),
  );
}

async function json(response: Response): Promise<Record<string, unknown>> {
  expect(response.headers.get('Content-Type')).toBe('application/json');
  return response.json();
}

async function refused(response: Response, status: number, body: unknown): Promise<void> {
  expect(response.status).toBe(status);
  expect(response.webSocket).toBeNull();
  expect(await json(response)).toEqual(body);
}

function asAccount(body: Record<string, unknown>): Account {
  const { account, spaceId, linkId, deviceId, token } = body;
  if (typeof account !== 'string' || typeof spaceId !== 'string' || typeof deviceId !== 'string' || typeof token !== 'string') {
    throw new Error('Not a joined answer: ' + JSON.stringify(body));
  }
  if (linkId !== null && typeof linkId !== 'string') {
    throw new Error('Not a link id: ' + JSON.stringify(body));
  }
  return { account, spaceId, linkId, deviceId, token };
}

async function newAccount(id: string = newDevice()): Promise<Account> {
  const response = await send('/v1/accounts', { method: 'POST', body: { device: device(id) } });
  expect(response.status).toBe(200);
  return asAccount(await json(response));
}

async function linkCode(token: string): Promise<string> {
  const response = await send('/v1/link/code', { method: 'POST', token });
  expect(response.status).toBe(200);
  const body = await json(response);
  expect(Object.keys(body).sort()).toEqual(['code', 'expiresAt']);
  return String(body.code);
}

async function linked(code: string, id: string = newDevice()): Promise<Account> {
  const response = await send('/v1/link/claim', { method: 'POST', body: { code, device: device(id, 'webhub', 'linux') } });
  expect(response.status).toBe(200);
  return asAccount(await json(response));
}

async function enrol(id: string): Promise<{ body: Record<string, unknown>; token: string }> {
  const response = await send('/space', { method: 'POST', token: SECRET, body: { deviceId: id, deviceName: 'Mac' } });
  expect(response.status).toBe(200);
  const body = await json(response);
  return { body, token: String(body.token) };
}

async function ticketFor(token: string, doc: string): Promise<string> {
  const response = await send('/ticket', { method: 'POST', token, body: { doc } });
  expect(response.status).toBe(200);
  const body = await json(response);
  expect(Object.keys(body).sort()).toEqual(['expiresAt', 'ticket']);
  expect(body.ticket).toMatch(TOKEN);
  return String(body.ticket);
}

async function spaceIds(): Promise<number> {
  return (await listDurableObjectIds(env.Space)).length;
}

function entitle(space: Space): Promise<'stored' | 'stale'> {
  const now = Date.now();
  const purchase: SourceInput = {
    id: 'manual:tester',
    provider: 'manual',
    environment: 'production',
    plan: 'webboard.year',
    state: 'active',
    until: now + 365 * 86_400_000,
    renews: false,
    providerRef: null,
    eventAt: now,
  };
  return space.recordSource(purchase, now);
}

function entitled(account: string): Promise<'stored' | 'stale'> {
  return runInDurableObject(env.Space.getByName(account), (space: Space) => entitle(space));
}

function directoryRows(table: string, account: string): Promise<number> {
  return runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
    Number(state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table} WHERE account = ?`, account).one().n),
  );
}

function storedRows(stub: DurableObjectStub<Space>): Promise<number> {
  return runInDurableObject(stub, (_space, state) => {
    const tables = state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'")
      .toArray()
      .map((row) => String(row.name));
    return tables.reduce((sum, table) => sum + Number(state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one().n), 0);
  });
}

function updatesIn(doc: string): Promise<number> {
  return runInDurableObject(env.Room.getByName(doc), (_room, state) =>
    Number(state.storage.sql.exec('SELECT COUNT(*) AS n FROM updates').one().n),
  );
}

function roomTables(doc: string): Promise<string[]> {
  return runInDurableObject(env.Room.getByName(doc), (_room, state) =>
    state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name")
      .toArray()
      .map((row) => String(row.name)),
  );
}

describe('accounts', () => {
  const clients: TestClient[] = [];

  beforeEach(() => {
    addresses += 1;
    address = '198.51.100.' + addresses;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    clients.forEach((client) => client.close());
    await Promise.all(clients.map((client) => client.closed));
  });

  async function open(room: string, ticket: string): Promise<TestClient> {
    const client = await connectDoc(() => upgrade(room, ticket));
    clients.push(client);
    await client.synced;
    return client;
  }

  async function syncs(room: string, first: string, second: string): Promise<void> {
    const a = await open(room, await ticketFor(first, room));
    const b = await open(room, await ticketFor(second, room));
    a.ydoc.getMap('plan').set('title', 'MESA 1.0');
    await vi.waitFor(() => expect(b.ydoc.getMap('plan').get('title')).toBe('MESA 1.0'));
  }

  it('the old space keeps undotted tokens, its answer shapes and bare room names', async () => {
    const devA = newDevice();
    const devB = newDevice();
    const a = await enrol(devA);
    const b = await enrol(devB);
    expect(Object.keys(a.body).sort()).toEqual(['deviceId', 'spaceId', 'token']);
    expect(a.body.spaceId).toMatch(ACCOUNT);
    expect(a.token).toMatch(TOKEN);
    const listed = await json(await send('/devices', { token: a.token }));
    expect(Object.keys(listed)).toEqual(['devices']);
    const entries = listed.devices as Record<string, unknown>[];
    expect(entries.map((entry) => Object.keys(entry).sort())).toEqual(
      entries.map(() => ['createdAt', 'current', 'id', 'lastSeenAt', 'name']),
    );
    const doc = newDoc();
    await syncs(doc, a.token, b.token);
    expect(await ticketFor(a.token, 'ix-' + String(a.body.spaceId))).toMatch(TOKEN);
    const meta = await runInDurableObject(env.Space.getByName('space'), (_space, state) =>
      state.storage.sql
        .exec('SELECT key FROM meta ORDER BY key')
        .toArray()
        .map((row) => String(row.key)),
    );
    expect(meta).toEqual(['spaceId']);
  });

  it('a new account gets a ticket for its own rooms and syncs a plan between two of its devices', async () => {
    const created = await send('/v1/accounts', { method: 'POST', body: { device: device() } });
    expect(created.status).toBe(200);
    const body = await json(created);
    expect(Object.keys(body).sort()).toEqual(['account', 'deviceId', 'linkId', 'spaceId', 'token']);
    const first = asAccount(body);
    expect(first.account).toMatch(ACCOUNT);
    expect(first.spaceId).toBe(first.account);
    expect(first.linkId).toMatch(UUID);
    expect(first.token.startsWith(first.account + '.')).toBe(true);
    expect(first.token.slice(first.account.length + 1)).toMatch(TOKEN);
    const code = await linkCode(first.token);
    expect(code).toMatch(LINK_CODE);
    const second = await linked(code.toLowerCase().replace('-', ' '));
    expect(second.account).toBe(first.account);
    expect(second.spaceId).toBe(first.account);
    expect(second.linkId).toBe(first.linkId);
    expect(second.token.startsWith(first.account + '.')).toBe(true);
    await entitled(first.account);
    await syncs(first.account + '.' + newDoc(), first.token, second.token);
    expect(await ticketFor(second.token, `${first.account}.ix-${first.account}`)).toMatch(TOKEN);
    const listed = await json(await send('/devices', { token: second.token }));
    expect((listed.devices as Record<string, unknown>[]).map((entry) => [entry.id, entry.current])).toEqual([
      [first.deviceId, false],
      [second.deviceId, true],
    ]);
    const stored = await runInDurableObject(env.Space.getByName(first.account), (_space, state) =>
      state.storage.sql
        .exec('SELECT id, app, platform, channel FROM devices ORDER BY created_at, id')
        .toArray()
        .map((row) => [row.id, row.app, row.platform, row.channel]),
    );
    expect(stored).toEqual([
      [first.deviceId, 'webboard', 'macos', 'direct'],
      [second.deviceId, 'webhub', 'linux', 'direct'],
    ]);
    expect(await directoryRows('links', first.account)).toBe(1);
  });

  it('an account cannot reach another account or the old space, and the old space cannot reach an account', async () => {
    const a = await newAccount();
    const b = await newAccount();
    const owner = (await enrol(newDevice())).token;
    const planA = a.account + '.' + newDoc();
    const planB = b.account + '.' + newDoc();
    const bare = newDoc();
    await refused(await send('/ticket', { method: 'POST', token: a.token, body: { doc: planB } }), 403, WRONG_ACCOUNT);
    await refused(await send('/ticket', { method: 'POST', token: a.token, body: { doc: bare } }), 403, WRONG_ACCOUNT);
    await refused(await send('/ticket', { method: 'POST', token: owner, body: { doc: planA } }), 403, WRONG_ACCOUNT);
    await refused(await send('/plans/' + planB, { method: 'DELETE', token: a.token }), 403, WRONG_ACCOUNT);
    await entitled(a.account);
    const ticketA = await ticketFor(a.token, planA);
    await refused(await upgrade(planB, ticketA), 401, BAD_TICKET);
    await refused(await upgrade(bare, ticketA), 401, BAD_TICKET);
    const ticketOwner = await ticketFor(owner, bare);
    await refused(await upgrade(a.account + '.' + bare, ticketOwner), 401, BAD_TICKET);
    expect(await roomExists(planB)).toBe(false);
    expect(await roomExists(bare)).toBe(false);
    expect(await roomExists(a.account + '.' + bare)).toBe(false);
    const secretA = a.token.slice(a.account.length + 1);
    await refused(await send('/devices', { token: b.account + '.' + secretA }), 401, UNKNOWN_DEVICE);
    await refused(await send('/devices', { token: secretA }), 401, UNKNOWN_DEVICE);
    await refused(await send('/v1/link/code', { method: 'POST', token: b.account + '.' + secretA }), 401, UNKNOWN_DEVICE);
  });

  it('a link code is single use, expires, refuses a wrong code and stops at the device cap', async () => {
    const first = await newAccount();
    const used = await linkCode(first.token);
    await linked(used);
    await refused(await send('/v1/link/claim', { method: 'POST', body: { code: used, device: device() } }), 404, BAD_LINK_CODE);
    await refused(await send('/v1/link/claim', { method: 'POST', body: { code: 'ZZZZZ-ZZZZZ', device: device() } }), 404, BAD_LINK_CODE);
    const expiring = await linkCode(first.token);
    await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
      state.storage.sql.exec('UPDATE codes SET expires_at = ? WHERE account = ? AND used_at IS NULL', Date.now() - 1, first.account);
    });
    await refused(await send('/v1/link/claim', { method: 'POST', body: { code: expiring, device: device() } }), 404, BAD_LINK_CODE);
    const raced = await linkCode(first.token);
    const both = await Promise.all(
      [device(), device()].map((body) => send('/v1/link/claim', { method: 'POST', body: { code: raced, device: body } })),
    );
    expect(both.map((response) => response.status).sort()).toEqual([200, 404]);
    await Promise.all(both.map((response) => response.body?.cancel()));
    for (const _joining of [4, 5, 6, 7, 8, 9, 10]) {
      await linked(await linkCode(first.token));
    }
    const full = await linkCode(first.token);
    await refused(await send('/v1/link/claim', { method: 'POST', body: { code: full, device: device() } }), 409, DEVICE_LIMIT);
    await refused(await send('/v1/link/claim', { method: 'POST', body: { code: full, device: device() } }), 404, BAD_LINK_CODE);
    expect(await linked(await linkCode(first.token), first.deviceId)).toMatchObject({ deviceId: first.deviceId });
  });

  it('a fourth live link code is 429 and wrong codes are limited per address', async () => {
    const first = await newAccount();
    await Promise.all([1, 2, 3].map(() => linkCode(first.token)));
    const fourth = await send('/v1/link/code', { method: 'POST', token: first.token });
    expect(Number(fourth.headers.get('Retry-After'))).toBeGreaterThan(590);
    await refused(fourth, 429, { error: 'rate_limited', message: 'Three link codes are already live. Use one or wait until one expires.' });
    for (const _attempt of [1, 2, 3, 4, 5]) {
      await refused(await send('/v1/link/claim', { method: 'POST', body: { code: 'ZZZZZ-ZZZZZ', device: device() } }), 404, BAD_LINK_CODE);
    }
    const limited = await send('/v1/link/claim', { method: 'POST', body: { code: 'ZZZZZ-ZZZZZ', device: device() } });
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(590);
    await refused(limited, 429, { error: 'rate_limited', message: 'Too many wrong link codes.' });
  });

  it('new accounts are limited to five an hour per address', async () => {
    for (const _created of [1, 2, 3, 4, 5]) {
      await newAccount();
    }
    const before = await spaceIds();
    const sixth = await send('/v1/accounts', { method: 'POST', body: { device: device() } });
    expect(Number(sixth.headers.get('Retry-After'))).toBeGreaterThan(3590);
    await refused(sixth, 429, { error: 'rate_limited', message: 'Too many new accounts from this address.' });
    expect(await spaceIds()).toBe(before);
  });

  it('a link code from the old space joins a new device with an undotted token', async () => {
    const owner = await enrol(newDevice());
    const joined = await linked(await linkCode(owner.token));
    expect(joined.account).toBe('space');
    expect(joined.spaceId).toBe(owner.body.spaceId);
    expect(joined.spaceId).toMatch(ACCOUNT);
    expect(joined.linkId).toBeNull();
    expect(joined.token).toMatch(TOKEN);
    expect(await ticketFor(joined.token, `ix-${joined.spaceId}`)).toMatch(TOKEN);
    await syncs(newDoc(), owner.token, joined.token);
  });

  it('a link claim that carries a token is refused before the directory', async () => {
    const first = await newAccount();
    const code = await linkCode(first.token);
    await refused(
      await send('/v1/link/claim', { method: 'POST', token: first.token, body: { code, device: device() } }),
      400,
      MOVE_NOT_BUILT,
    );
    await linked(code);
  });

  it('DELETE /v1/account erases the account, its directory rows and its rooms', async () => {
    const first = await newAccount();
    const second = await linked(await linkCode(first.token));
    await linkCode(first.token);
    const plan = first.account + '.' + newDoc();
    const index = `${first.account}.ix-${first.account}`;
    await entitled(first.account);
    const client = await connectDoc(async () => upgrade(plan, await ticketFor(first.token, plan)));
    await client.synced;
    client.ydoc.getMap('plan').set('title', 'MESA 1.0');
    await vi.waitFor(async () => expect(await updatesIn(plan)).toBeGreaterThan(0));
    await ticketFor(second.token, index);
    const erased = await send('/v1/account', { method: 'DELETE', token: second.token });
    expect(erased.status).toBe(204);
    expect(await erased.text()).toBe('');
    expect(await client.closed).toEqual(SYNC_LAPSED);
    await refused(await send('/devices', { token: first.token }), 401, UNKNOWN_DEVICE);
    await refused(await send('/ticket', { method: 'POST', token: second.token, body: { doc: plan } }), 401, UNKNOWN_DEVICE);
    await refused(await send('/v1/account', { method: 'DELETE', token: first.token }), 401, UNKNOWN_DEVICE);
    expect(await roomTables(plan)).toEqual(['gone']);
    expect(await storedRows(env.Space.getByName(first.account))).toBe(0);
    expect(await Promise.all(['links', 'codes', 'purchases', 'recovery'].map((table) => directoryRows(table, first.account)))).toEqual([
      0, 0, 0, 0,
    ]);
    const attempts = await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
      state.storage.sql.exec('SELECT scope FROM attempts WHERE instr(scope, ?) > 0', first.account).toArray(),
    );
    expect(attempts).toEqual([]);
  });

  it('DELETE /v1/account keeps the account when a room cannot be erased, and a retry finishes it', async () => {
    const first = await newAccount();
    const plan = first.account + '.' + newDoc();
    await entitled(first.account);
    await ticketFor(first.token, plan);
    let failing = true;
    await runInDurableObject(env.Space.getByName(first.account), (instance: Space) => {
      const real = instance.rooms.purge;
      vi.spyOn(instance.rooms, 'purge').mockImplementation(async (doc, erased) => {
        if (failing) {
          throw new Error('room down');
        }
        return real(doc, erased);
      });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await refused(await send('/v1/account', { method: 'DELETE', token: first.token }), 500, {
      error: 'internal',
      message: 'The account was not deleted: 1 plan was not erased. Delete the account again.',
    });
    expect(logged.mock.calls).toEqual([
      [`Space: purge(${first.account}) failed in room ${plan}`, expect.objectContaining({ message: 'room down' })],
    ]);
    await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc: plan } }), 402, ERASING_SYNC);
    await refused(await send('/v1/link/code', { method: 'POST', token: first.token }), 410, {
      error: 'gone',
      message: 'This account is being deleted.',
    });
    expect(await directoryRows('links', first.account)).toBe(1);
    failing = false;
    expect((await send('/v1/account', { method: 'DELETE', token: first.token })).status).toBe(204);
    expect(await directoryRows('links', first.account)).toBe(0);
  });

  it('an account erase tells no device that a plan was deleted, also when it stops half way and is repeated', async () => {
    const first = await newAccount();
    const second = await linked(await linkCode(first.token));
    const [plan, stuck, deleted] = [newDoc(), newDoc(), newDoc()].map((doc) => first.account + '.' + doc);
    const index = `${first.account}.ix-${first.account}`;
    await entitled(first.account);
    const open = await Promise.all([plan, stuck, deleted, index].map(async (doc) => connectDoc(async () => upgrade(doc, await ticketFor(second.token, doc)))));
    await Promise.all(open.map((client) => client.synced));
    expect((await send('/plans/' + deleted, { method: 'DELETE', token: first.token })).status).toBe(200);
    expect(await open[2].closed).toEqual(PLAN_DELETED);
    const early = await ticketFor(second.token, plan);
    await runInDurableObject(env.Space.getByName(first.account), (instance: Space) => {
      const real = instance.rooms.purge;
      let failing = true;
      vi.spyOn(instance.rooms, 'purge').mockImplementation(async (doc, erased) => {
        if (failing && doc === stuck) {
          failing = false;
          throw new Error('room down');
        }
        return real(doc, erased);
      });
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await send('/v1/account', { method: 'DELETE', token: first.token })).status).toBe(500);
    expect(await open[0].closed).toEqual(SYNC_LAPSED);
    expect(await open[3].closed).toEqual(SYNC_LAPSED);
    for (const doc of [plan, stuck, index]) {
      await refused(await send('/ticket', { method: 'POST', token: second.token, body: { doc } }), 402, ERASING_SYNC);
    }
    await refused(await send('/ticket', { method: 'POST', token: second.token, body: { doc: deleted } }), 410, PLAN_GONE);
    await refused(await upgrade(plan, early), 402, ERASING_SYNC);
    expect((await send('/v1/account', { method: 'DELETE', token: first.token })).status).toBe(204);
    expect(await open[1].closed).toEqual(SYNC_LAPSED);
    for (const doc of [plan, stuck, deleted, index]) {
      await refused(await send('/ticket', { method: 'POST', token: second.token, body: { doc } }), 401, UNKNOWN_DEVICE);
    }
  });

  it('an account erase calls no room of a plan that is erased already, but once a room an earlier server erased', async () => {
    const first = await newAccount();
    const [now, before, waiting, live] = [newDoc(), newDoc(), newDoc(), newDoc()].map((doc) => first.account + '.' + doc);
    await entitled(first.account);
    for (const doc of [now, before, waiting, live]) {
      await ticketFor(first.token, doc);
    }
    for (const doc of [now, before, waiting]) {
      expect((await send('/plans/' + doc, { method: 'DELETE', token: first.token })).status).toBe(200);
    }
    const called: string[] = [];
    let failing = true;
    await runInDurableObject(env.Space.getByName(first.account), (instance: Space, state) => {
      state.storage.sql.exec('UPDATE purged SET clears = 0 WHERE doc = ?', before);
      state.storage.sql.exec('UPDATE purged SET erased_at = NULL, clears = 0 WHERE doc = ?', waiting);
      const real = instance.rooms.purge;
      vi.spyOn(instance.rooms, 'purge').mockImplementation(async (doc, erased) => {
        called.push(`${erased} ${doc}`);
        if (failing && doc === live) {
          throw new Error('room down');
        }
        return real(doc, erased);
      });
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect((await send('/v1/account', { method: 'DELETE', token: first.token })).status).toBe(500);
    expect(called.sort()).toEqual([`account ${live}`, `plan ${before}`, `plan ${waiting}`].sort());
    called.length = 0;
    failing = false;
    expect((await send('/v1/account', { method: 'DELETE', token: first.token })).status).toBe(204);
    expect(called).toEqual([`account ${live}`]);
  });

  it('a space from an earlier server keeps its deleted plans and learns the new column', async () => {
    const first = await newAccount();
    const rows = await runInDurableObject(env.Space.getByName(first.account), (_space, state) => {
      const { sql } = state.storage;
      sql.exec('ALTER TABLE purged DROP COLUMN clears');
      sql.exec("INSERT INTO purged (doc, device, at, erased_at) VALUES ('a', 'b', 1, 2)");
      schema(sql);
      schema(sql);
      return sql.exec('SELECT doc, device, at, erased_at, clears FROM purged').toArray();
    });
    expect(rows).toEqual([{ doc: 'a', device: 'b', at: 1, erased_at: 2, clears: 0 }]);
  });

  it('DELETE /v1/account refuses the old space', async () => {
    const owner = await enrol(newDevice());
    await refused(await send('/v1/account', { method: 'DELETE', token: owner.token }), 400, NOT_AN_ACCOUNT);
    expect(await ticketFor(owner.token, newDoc())).toMatch(TOKEN);
  });

  it('an account space itself refuses plans without its own prefix, and the old space refuses to be erased', async () => {
    const accountId = randomBase64url(8);
    const other = randomBase64url(8);
    const results = await runInDurableObject(env.Space.getByName('t-own-prefix'), async (_space, state) => {
      schema(state.storage.sql);
      const created = await createAccount(state.storage, Date.now(), accountId, crypto.randomUUID(), {
        id: newDevice(),
        name: 'Mac',
        app: 'webboard',
        platform: 'macos',
        channel: 'direct',
      });
      if (!created.ok) {
        throw new Error(created.message);
      }
      const token = created.value.admission.enrolled.token;
      await entitle(_space);
      const plan = newDoc();
      return {
        own: (await ticket(state.storage, Date.now(), token, accountId + '.' + plan)).ok,
        bare: await ticket(state.storage, Date.now(), token, plan),
        other: await ticket(state.storage, Date.now(), token, other + '.' + plan),
        purge: await purgePlan(state.storage, Date.now(), token, other + '.' + plan),
      };
    });
    const badDoc = { ok: false, status: 400, ...BAD_DOC };
    expect(results).toEqual({ own: true, bare: badDoc, other: badDoc, purge: badDoc });
    const owner = await enrol(newDevice());
    await refused(await send('/v1/account', { method: 'DELETE', token: owner.token }), 400, NOT_AN_ACCOUNT);
    const erasing = await runInDurableObject(env.Space.getByName('space'), (_space, state) =>
      state.storage.sql.exec("SELECT COUNT(*) AS n FROM meta WHERE key = 'erasing'").one().n,
    );
    expect(erasing).toBe(0);
  });

  it('malformed account ids in tokens and room names are refused before any object is addressed', async () => {
    const id = randomBase64url(8);
    const secret = randomBase64url(32);
    const tokens = [
      '.' + secret,
      id + '.',
      id + '.' + secret + '.x',
      id + 'x.' + secret,
      id.slice(1) + '.' + secret,
      id.slice(0, 10) + '/.' + secret,
      id + '.' + secret + 'x',
      'a.b',
    ];
    const rooms = ['ab.cd', id + '.', '.' + newDoc(), id + '.' + newDoc() + '.x', id + 'x.' + newDoc(), id + '.ix-short', id + '.ix-' + id + 'x'];
    const before = await spaceIds();
    for (const token of tokens) {
      await refused(await send('/devices', { token }), 401, UNKNOWN_DEVICE);
      await refused(await send('/ticket', { method: 'POST', token, body: { doc: id + '.' + newDoc() } }), 401, UNKNOWN_DEVICE);
      await refused(await send('/v1/link/code', { method: 'POST', token }), 401, UNKNOWN_DEVICE);
      await refused(await send('/v1/account', { method: 'DELETE', token }), 401, UNKNOWN_DEVICE);
    }
    for (const room of rooms) {
      await refused(await upgrade(room, 'ticket'), 400, BAD_DOC);
      expect(await roomExists(room)).toBe(false);
    }
    expect(await spaceIds()).toBe(before);
  });

  it('malformed plan and device ids are refused before any object is addressed', async () => {
    const first = await newAccount();
    for (const doc of [first.account + '.', first.account + '.' + newDoc() + '.x', first.account + '.ix-short', 'x.y']) {
      await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc } }), 400, BAD_DOC);
      await refused(await send('/plans/' + doc, { method: 'DELETE', token: first.token }), 400, BAD_DOC);
    }
    const stranger = randomBase64url(8) + '.' + randomBase64url(32);
    const unseen = await spaceIds();
    for (const doc of [first.account + '.', 'x.y', first.account + '.ix-short']) {
      await refused(await send('/ticket', { method: 'POST', token: stranger, body: { doc } }), 400, BAD_DOC);
      await refused(await send('/plans/' + doc, { method: 'DELETE', token: stranger }), 400, BAD_DOC);
    }
    expect(await spaceIds()).toBe(unseen);
    const before = await spaceIds();
    for (const id of ['', 'a/b', 'a.b', newDevice() + 'x', newDevice().slice(1)]) {
      await refused(await send('/v1/accounts', { method: 'POST', body: { device: device(id) } }), 400, BAD_DEVICE_ID);
      await refused(await send('/v1/link/claim', { method: 'POST', body: { code: 'ZZZZZ-ZZZZZ', device: device(id) } }), 400, BAD_DEVICE_ID);
    }
    await refused(await send('/v1/accounts', { method: 'POST', body: { device: { ...device(), name: ' ' } } }), 400, EMPTY_NAME);
    await refused(await send('/v1/accounts', { method: 'POST', body: { device: { ...device(), app: 'other' } } }), 400, MALFORMED);
    await refused(await send('/v1/accounts', { method: 'POST', body: { device: { ...device(), platform: 'beos' } } }), 400, MALFORMED);
    await refused(await send('/v1/accounts', { method: 'POST', body: { device: { ...device(), channel: 'web' } } }), 400, MALFORMED);
    await refused(await send('/v1/accounts', { method: 'POST', body: {} }), 400, MALFORMED);
    await refused(await send('/v1/accounts', { method: 'POST', ip: null, body: { device: device() } }), 400, {
      error: 'bad_request',
      message: 'The request carries no client address.',
    });
    expect(await spaceIds()).toBe(before);
    const attempts = await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
      Number(state.storage.sql.exec("SELECT COUNT(*) AS n FROM attempts WHERE scope IN (?, ?)", 'account:' + address, 'claim:' + address).one().n),
    );
    expect(attempts).toBe(1);
  });
});

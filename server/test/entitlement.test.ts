import { env, listDurableObjectIds, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { CATALOGUE, grantsOf } from '../src/catalogue';
import { DIRECTORY_NAME } from '../src/directory';
import { ALLOWANCE_MS, entitlement, type Source } from '../src/entitlement';
import { EMPTY_ACCOUNT_MS, RETENTION_MS, type SourceInput } from '../src/purchases';
import { randomBase64url } from '../src/auth';
import type { Space } from '../src/space';
import { connectDoc, type TestClient } from './client';
import { newDoc, roomExists } from './helpers';

const ORIGIN = 'https://webboard.rokass.org';
const DAY = 86_400_000;
const T = 1_800_000_000_000;
const UNKNOWN_DEVICE = { error: 'unauthorized', message: 'This device is not known to the space. Set up sync again.' };
const BAD_TICKET = { error: 'unauthorized', message: 'The connection ticket is unknown, used or expired. Connect again.' };
const LAPSED = {
  error: 'lapsed',
  message: 'This account does not hold WebBoard Sync. Subscribe or restore a purchase to sync again.',
};
const SYNC_LAPSED = { code: 4402, reason: 'Sync lapsed' };

let addresses = 0;

interface Account {
  account: string;
  deviceId: string;
  token: string;
}

function source(partial: Partial<Source> & Pick<Source, 'plan'>): Source {
  const grants = grantsOf(partial.plan);
  if (grants === null) {
    throw new Error('Not a plan: ' + partial.plan);
  }
  return { provider: 'apple', grants, state: 'active', until: T, renews: true, ...partial };
}

function purchase(partial: Partial<SourceInput> = {}): SourceInput {
  const now = Date.now();
  return {
    id: 'manual:tester',
    provider: 'manual',
    environment: 'production',
    plan: 'webboard.year',
    state: 'active',
    until: now + 365 * DAY,
    renews: true,
    providerRef: null,
    eventAt: now,
    ...partial,
  };
}

function request(path: string, init: { method?: string; token?: string; body?: unknown; client?: string } = {}): Request {
  addresses += 1;
  const headers = new Headers({ 'CF-Connecting-IP': 'client-' + addresses });
  if (init.token !== undefined) {
    headers.set('Authorization', 'Bearer ' + init.token);
  }
  if (init.client !== undefined) {
    headers.set('x-webboard-client', init.client);
  }
  const body = init.body === undefined ? undefined : JSON.stringify(init.body);
  if (body !== undefined) {
    headers.set('Content-Type', 'application/json');
  }
  return new Request(ORIGIN + path, { method: init.method ?? 'GET', headers, body });
}

function send(path: string, init: { method?: string; token?: string; body?: unknown; client?: string } = {}): Promise<Response> {
  return exports.default.fetch(request(path, init));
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

async function newAccount(): Promise<Account> {
  const id = randomBase64url(8);
  const response = await send('/v1/accounts', {
    method: 'POST',
    body: { device: { id, name: 'Device ' + id, app: 'webboard', platform: 'macos', channel: 'direct' } },
  });
  expect(response.status).toBe(200);
  const body = await json(response);
  return { account: String(body.account), deviceId: String(body.deviceId), token: String(body.token) };
}

async function enrol(): Promise<string> {
  const response = await send('/space', { method: 'POST', token: env.SETUP_SECRET, body: { deviceId: randomBase64url(8), deviceName: 'Mac' } });
  expect(response.status).toBe(200);
  return String((await json(response)).token);
}

async function ticketFor(token: string, doc: string): Promise<string> {
  const response = await send('/ticket', { method: 'POST', token, body: { doc } });
  expect(response.status).toBe(200);
  return String((await json(response)).ticket);
}

function stubOf(account: string): DurableObjectStub<Space> {
  return env.Space.getByName(account);
}

function record(account: string, input: SourceInput, now: number = Date.now()): Promise<'stored' | 'stale'> {
  return runInDurableObject(stubOf(account), (space: Space) => space.recordSource(input, now));
}

function review(account: string, now: number): Promise<void> {
  return runInDurableObject(stubOf(account), (space: Space) => space.review(now));
}

function fire(account: string, now: number): Promise<void> {
  return runInDurableObject(stubOf(account), async (space: Space, state) => {
    await state.storage.deleteAlarm();
    await space.review(now);
  });
}

function alarmOf(account: string): Promise<number | null> {
  return runInDurableObject(stubOf(account), (_space, state) => state.storage.getAlarm());
}

function metaOf(account: string): Promise<Record<string, string>> {
  return runInDurableObject(stubOf(account), (_space, state) =>
    Object.fromEntries(
      state.storage.sql
        .exec('SELECT key, value FROM meta ORDER BY key')
        .toArray()
        .map((row) => [String(row.key), String(row.value)]),
    ),
  );
}

function storedRows(account: string): Promise<number> {
  return runInDurableObject(stubOf(account), (_space, state) => {
    const tables = state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\'")
      .toArray()
      .map((row) => String(row.name));
    return tables.reduce((sum, table) => sum + Number(state.storage.sql.exec(`SELECT COUNT(*) AS n FROM ${table}`).one().n), 0);
  });
}

function lastSeenOf(account: string): Promise<number> {
  return runInDurableObject(stubOf(account), (_space, state) => Number(state.storage.sql.exec('SELECT MAX(last_seen_at) AS n FROM devices').one().n));
}

function links(account: string): Promise<number> {
  return runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
    Number(state.storage.sql.exec('SELECT COUNT(*) AS n FROM links WHERE account = ?', account).one().n),
  );
}

function roomState(doc: string): Promise<{ tables: string[]; updates: number }> {
  return runInDurableObject(env.Room.getByName(doc), (_room, state) => {
    const tables = state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name")
      .toArray()
      .map((row) => String(row.name));
    const updates = tables.includes('updates') ? Number(state.storage.sql.exec('SELECT COUNT(*) AS n FROM updates').one().n) : 0;
    return { tables, updates };
  });
}

async function spaceIds(): Promise<number> {
  return (await listDurableObjectIds(env.Space)).length;
}

describe('entitlement(sources, now)', () => {
  it('derives each product from the active or grace source with the latest until, within the 24-hour allowance', () => {
    expect(entitlement([], T)).toEqual({});
    expect(entitlement([source({ plan: 'webboard.month' })], T)).toEqual({
      webboard: { state: 'active', until: T, renews: true, via: 'apple' },
    });
    expect(entitlement([source({ plan: 'webboard.month', renews: false })], T)).toEqual({
      webboard: { state: 'ending', until: T, renews: false, via: 'apple' },
    });
    expect(entitlement([source({ plan: 'webboard.year', state: 'grace', provider: 'paddle' })], T)).toEqual({
      webboard: { state: 'grace', until: T, renews: false, via: 'paddle' },
    });
    expect(entitlement([source({ plan: 'webboard.year', state: 'lapsed', until: T + DAY })], T)).toEqual({});
    expect(entitlement([source({ plan: 'suite.year', state: 'revoked', until: T + 365 * DAY })], T)).toEqual({});
    expect(
      entitlement(
        [source({ plan: 'webboard.month', until: T + DAY }), source({ plan: 'webboard.year', until: T + 300 * DAY, renews: false, provider: 'manual' })],
        T,
      ),
    ).toEqual({ webboard: { state: 'ending', until: T + 300 * DAY, renews: false, via: 'manual' } });
    expect(entitlement([source({ plan: 'webboard.year', until: T + 30 * DAY }), source({ plan: 'suite.month', until: T + 10 * DAY, provider: 'paddle' })], T)).toEqual({
      webboard: { state: 'active', until: T + 30 * DAY, renews: true, via: 'apple' },
      webhub: { state: 'active', until: T + 10 * DAY, renews: true, via: 'paddle' },
      websync: { state: 'active', until: T + 10 * DAY, renews: true, via: 'paddle' },
    });
    expect(entitlement([source({ plan: 'webboard.year', state: 'revoked', until: T + 99 * DAY }), source({ plan: 'webboard.month' })], T)).toEqual({
      webboard: { state: 'active', until: T, renews: true, via: 'apple' },
    });
    expect(Object.keys(entitlement([source({ plan: 'webhub.year' })], T))).toEqual(['webhub']);
    expect(Object.keys(entitlement([source({ plan: 'websync.month' })], T))).toEqual(['websync']);
  });

  it('holds a product through the last millisecond of the allowance and not one after', () => {
    const sources = [source({ plan: 'webboard.year', renews: false })];
    expect(entitlement(sources, T + ALLOWANCE_MS)).toHaveProperty('webboard');
    expect(entitlement(sources, T + ALLOWANCE_MS + 1)).toEqual({});
    const grace = [source({ plan: 'webboard.year', state: 'grace' })];
    expect(entitlement(grace, T + ALLOWANCE_MS)).toHaveProperty('webboard');
    expect(entitlement(grace, T + ALLOWANCE_MS + 1)).toEqual({});
  });

  it('the catalogue maps every plan key to what it unlocks and nothing else', () => {
    expect(CATALOGUE).toEqual({
      'webboard.month': ['webboard'],
      'webboard.year': ['webboard'],
      'webhub.month': ['webhub'],
      'webhub.year': ['webhub'],
      'websync.month': ['websync'],
      'websync.year': ['websync'],
      'suite.month': ['webboard', 'webhub', 'websync'],
      'suite.year': ['webboard', 'webhub', 'websync'],
    });
    expect(['owner', 'suite', 'toString', 'constructor', ''].map(grantsOf)).toEqual([null, null, null, null, null]);
  });
});

describe('the sync gate', () => {
  const clients: TestClient[] = [];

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

  it('a fresh account without a purchase gets 402 lapsed, and a purchase lets the same device in', async () => {
    const first = await newAccount();
    const plan = first.account + '.' + newDoc();
    await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc: plan } }), 402, LAPSED);
    await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc: `${first.account}.ix-${first.account}` } }), 402, LAPSED);
    expect(await roomExists(plan)).toBe(false);
    expect(await record(first.account, purchase())).toBe('stored');
    await open(plan, await ticketFor(first.token, plan));
  });

  it('a grace source and an active source inside the allowance still sync', async () => {
    const graced = await newAccount();
    await record(graced.account, purchase({ state: 'grace', until: Date.now() + DAY }));
    expect(await ticketFor(graced.token, graced.account + '.' + newDoc())).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const late = await newAccount();
    await record(late.account, purchase({ until: Date.now() - ALLOWANCE_MS + 60_000 }));
    expect(await ticketFor(late.token, late.account + '.' + newDoc())).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const ended = await newAccount();
    await record(ended.account, purchase({ until: Date.now() - ALLOWANCE_MS - 1 }));
    await refused(await send('/ticket', { method: 'POST', token: ended.token, body: { doc: ended.account + '.' + newDoc() } }), 402, LAPSED);
  });

  it('a lapse closes live sockets with 4402, writes nothing, refuses a ticket issued before it, and a new purchase reconnects', async () => {
    const first = await newAccount();
    await record(first.account, purchase());
    const plan = first.account + '.' + newDoc();
    const client = await open(plan, await ticketFor(first.token, plan));
    client.ydoc.getMap('plan').set('title', 'MESA 1.0');
    await vi.waitFor(async () => expect((await roomState(plan)).updates).toBe(1));
    const before = await roomState(plan);
    const early = await ticketFor(first.token, plan);
    expect(await record(first.account, purchase({ state: 'revoked', eventAt: Date.now() + 1 }))).toBe('stored');
    expect(await client.closed).toEqual(SYNC_LAPSED);
    client.ydoc.getMap('plan').set('title', 'MESA 2.0');
    expect(await roomState(plan)).toEqual(before);
    expect(before.tables).not.toContain('gone');
    const revoked = await runInDurableObject(env.Room.getByName(plan), (_room, state) =>
      Number(state.storage.sql.exec('SELECT COUNT(*) AS n FROM revoked').one().n),
    );
    expect(revoked).toBe(0);
    await refused(await upgrade(plan, early), 402, LAPSED);
    await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc: plan } }), 402, LAPSED);
    expect((await metaOf(first.account)).rooms_closed_at).toBeDefined();
    expect(await record(first.account, purchase({ id: 'manual:again', eventAt: Date.now() + 2 }))).toBe('stored');
    expect((await metaOf(first.account)).rooms_closed_at).toBeUndefined();
    const back = await open(plan, await ticketFor(first.token, plan));
    expect(back.ydoc.getMap('plan').get('title')).toBe('MESA 1.0');
  });

  it('the alarm closes the rooms when the allowance ends, once, and sets the 90-day erase', async () => {
    const first = await newAccount();
    const until = Date.now() + 60_000;
    await record(first.account, purchase({ until, renews: false }));
    expect(await alarmOf(first.account)).toBe(until + ALLOWANCE_MS + 1);
    const plan = first.account + '.' + newDoc();
    const client = await open(plan, await ticketFor(first.token, plan));
    await fire(first.account, until + ALLOWANCE_MS);
    expect(await alarmOf(first.account)).toBe(until + ALLOWANCE_MS + 1);
    const second = await open(plan, await ticketFor(first.token, plan));
    await fire(first.account, until + ALLOWANCE_MS + 1);
    expect(await client.closed).toEqual(SYNC_LAPSED);
    expect(await second.closed).toEqual(SYNC_LAPSED);
    const meta = await metaOf(first.account);
    expect(Number(meta.lapsed_at)).toBe(until + ALLOWANCE_MS + 1);
    expect(Number(meta.rooms_closed_at)).toBe(until + ALLOWANCE_MS + 1);
    const lapse = vi.fn(async () => 0);
    await runInDurableObject(stubOf(first.account), (space: Space) => {
      vi.spyOn(space.rooms, 'lapse').mockImplementation(lapse);
    });
    await fire(first.account, until + ALLOWANCE_MS + 2);
    expect(lapse).not.toHaveBeenCalled();
    expect(await alarmOf(first.account)).toBe(until + ALLOWANCE_MS + 1 + RETENTION_MS);
  });

  it('a room that cannot be closed is logged and retried by the next review', async () => {
    const first = await newAccount();
    await record(first.account, purchase());
    const plan = first.account + '.' + newDoc();
    await ticketFor(first.token, plan);
    let failing = true;
    await runInDurableObject(stubOf(first.account), (space: Space) => {
      const real = space.rooms.lapse;
      vi.spyOn(space.rooms, 'lapse').mockImplementation(async (doc) => {
        if (failing) {
          throw new Error('room down');
        }
        return real(doc);
      });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const now = Date.now();
    await record(first.account, purchase({ state: 'lapsed', eventAt: now + 1 }), now);
    expect(logged.mock.calls).toEqual([[`Space: lapse(${first.account}) failed in room ${plan}`, expect.objectContaining({ message: 'room down' })]]);
    expect((await metaOf(first.account)).rooms_closed_at).toBeUndefined();
    expect(await alarmOf(first.account)).toBe(now + 60_000);
    failing = false;
    await fire(first.account, now + 60_000);
    expect(Number((await metaOf(first.account)).rooms_closed_at)).toBe(now + 60_000);
  });
});

describe('GET /v1/entitlement', () => {
  it('answers what the account holds, its sources and its devices, with no token field', async () => {
    const first = await newAccount();
    const fresh = await json(await send('/v1/entitlement', { token: first.token }));
    expect(fresh).toEqual({ products: {}, sources: [], devices: 1, deviceLimit: 10, linkId: expect.any(String) });
    const until = Date.now() + 30 * DAY;
    await record(first.account, purchase({ id: 'apple:1000000001', provider: 'apple', plan: 'suite.year', until }));
    await record(first.account, purchase({ id: 'manual:old', plan: 'webhub.month', state: 'lapsed', until: until - 60 * DAY, renews: false }));
    const response = await send('/v1/entitlement', { token: first.token });
    expect(response.status).toBe(200);
    const body = await json(response);
    expect(Object.keys(body).sort()).toEqual(['deviceLimit', 'devices', 'linkId', 'products', 'sources']);
    expect(body).not.toHaveProperty('token');
    const held = { state: 'active', until, renews: true, via: 'apple' };
    expect(body).toEqual({
      products: { webboard: held, webhub: held, websync: held },
      sources: [
        { provider: 'apple', plan: 'suite.year', state: 'active', until, renews: true },
        { provider: 'manual', plan: 'webhub.month', state: 'lapsed', until: until - 60 * DAY, renews: false },
      ],
      devices: 1,
      deviceLimit: 10,
      linkId: fresh.linkId,
    });
  });

  it('answers the original space as plan owner, and refuses unknown tokens', async () => {
    const owner = await enrol();
    const owned = { state: 'active', until: null, renews: false, via: 'owner' };
    const body = await json(await send('/v1/entitlement', { token: owner }));
    expect(body.products).toEqual({ webboard: owned, webhub: owned, websync: owned });
    expect(body.sources).toEqual([{ provider: 'owner', plan: 'owner', state: 'active', until: null, renews: false }]);
    expect(body).not.toHaveProperty('token');
    await refused(await send('/v1/entitlement', { token: randomBase64url(32) }), 401, UNKNOWN_DEVICE);
    await refused(await send('/v1/entitlement'), 401, UNKNOWN_DEVICE);
  });
});

describe('the writer seam', () => {
  it('copies grants from the catalogue, ignores an older event and refuses what it cannot store', async () => {
    const first = await newAccount();
    const now = Date.now();
    expect(await record(first.account, purchase({ plan: 'suite.month', eventAt: now }))).toBe('stored');
    expect(await record(first.account, purchase({ plan: 'webboard.month', eventAt: now - 1 }))).toBe('stale');
    const rows = await runInDurableObject(stubOf(first.account), (_space, state) =>
      state.storage.sql
        .exec('SELECT id, plan, grants, event_at FROM sources')
        .toArray()
        .map((row) => [row.id, row.plan, row.grants, row.event_at]),
    );
    expect(rows).toEqual([['manual:tester', 'suite.month', '["webboard","webhub","websync"]', now]]);
    await expect(record(first.account, purchase({ plan: 'suite' }))).rejects.toThrow('not in the catalogue');
    await expect(record(first.account, purchase({ id: 'apple:1' }))).rejects.toThrow('does not name its provider');
    await expect(record(first.account, purchase({ id: 'manual:' }))).rejects.toThrow('does not name its provider');
    await expect(record(first.account, purchase({ until: 1.5 }))).rejects.toThrow('not a whole number');
    await expect(
      runInDurableObject(env.Space.getByName('space'), (space: Space) => space.recordSource(purchase(), Date.now())),
    ).rejects.toThrow('the original space holds no purchases');
  });
});

describe('retention', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('a lapsed account is kept until 90 days after the lapse, then erased with its rooms and directory rows', async () => {
    const first = await newAccount();
    await record(first.account, purchase());
    const plan = first.account + '.' + newDoc();
    const client = await connectDoc(async () => upgrade(plan, await ticketFor(first.token, plan)));
    await client.synced;
    client.ydoc.getMap('plan').set('title', 'MESA 1.0');
    await vi.waitFor(async () => expect((await roomState(plan)).updates).toBe(1));
    const lapsedAt = Date.now();
    await record(first.account, purchase({ state: 'lapsed', until: lapsedAt - DAY, eventAt: lapsedAt + 1 }), lapsedAt);
    expect(await client.closed).toEqual(SYNC_LAPSED);
    expect(Number((await metaOf(first.account)).lapsed_at)).toBe(lapsedAt);
    await fire(first.account, lapsedAt + RETENTION_MS - 1);
    expect(await alarmOf(first.account)).toBe(lapsedAt + RETENTION_MS);
    expect(await links(first.account)).toBe(1);
    expect((await roomState(plan)).updates).toBe(1);
    const held = await connectDoc(() =>
      env.Room.getByName(plan).fetch(
        new Request(ORIGIN + '/parties/room/' + plan, { headers: { Upgrade: 'websocket', 'x-partykit-namespace': 'room', 'x-webboard-device': first.deviceId } }),
      ),
    );
    await held.synced;
    await fire(first.account, lapsedAt + RETENTION_MS);
    expect(await held.closed).toEqual(SYNC_LAPSED);
    expect(await storedRows(first.account)).toBe(0);
    expect(await alarmOf(first.account)).toBeNull();
    expect(await links(first.account)).toBe(0);
    expect((await roomState(plan)).tables).toEqual(['gone']);
    await refused(await send('/v1/entitlement', { token: first.token }), 401, UNKNOWN_DEVICE);
  });

  it('tells a client of protocol 1 when the server copy is erased, also without a purchase, only while the account holds nothing, and older clients nothing new', async () => {
    const first = await newAccount();
    const answered = async (client?: string): Promise<Record<string, unknown>> => json(await send('/v1/entitlement', { token: first.token, client }));
    const PROTOCOL_1 = '1.2.0; protocol=1';
    const empty = (await answered(PROTOCOL_1)).eraseAt;
    expect(empty).toBe((await lastSeenOf(first.account)) + EMPTY_ACCOUNT_MS);
    expect(await answered()).not.toHaveProperty('eraseAt');
    await record(first.account, purchase());
    expect(await answered(PROTOCOL_1)).not.toHaveProperty('eraseAt');
    const lapsedAt = Date.now();
    await record(first.account, purchase({ state: 'lapsed', until: lapsedAt - DAY, eventAt: lapsedAt + 1 }), lapsedAt);
    expect((await answered(PROTOCOL_1)).eraseAt).toBe(lapsedAt + RETENTION_MS);
    expect(Object.keys(await answered()).sort()).toEqual(['deviceLimit', 'devices', 'linkId', 'products', 'sources']);
    await runInDurableObject(stubOf(first.account), (_space, state) => {
      state.storage.sql.exec("DELETE FROM meta WHERE key = 'lapsed_at'");
    });
    expect((await answered(PROTOCOL_1)).eraseAt).toBeGreaterThanOrEqual(lapsedAt + RETENTION_MS);
    await record(first.account, purchase({ id: 'manual:back', eventAt: Date.now() + 1 }));
    expect(await answered(PROTOCOL_1)).not.toHaveProperty('eraseAt');
    expect(await json(await send('/v1/entitlement', { token: await enrol(), client: PROTOCOL_1 }))).not.toHaveProperty('eraseAt');
  });

  it('a lapse from a purchase that went to another account shortens no later period', async () => {
    const first = await newAccount();
    const now = Date.now();
    const old = now - RETENTION_MS + DAY;
    await record(first.account, purchase({ state: 'lapsed', until: old - DAY, eventAt: old }), old);
    expect((await metaOf(first.account)).lapsed_at).toBe(String(old));
    await runInDurableObject(stubOf(first.account), (_space, state) => {
      state.storage.sql.exec('DELETE FROM sources');
    });
    const answer = await json(await send('/v1/entitlement', { token: first.token, client: '1.2.0; protocol=1' }));
    const seen = await lastSeenOf(first.account);
    expect(answer.eraseAt).toBe(seen + EMPTY_ACCOUNT_MS);
    await fire(first.account, old + RETENTION_MS);
    expect([await links(first.account), await alarmOf(first.account)]).toEqual([1, seen + EMPTY_ACCOUNT_MS]);
    await record(first.account, purchase({ id: 'manual:next', state: 'lapsed', until: now - 1, eventAt: now }), now);
    expect((await metaOf(first.account)).lapsed_at).toBe(String(now));
    await fire(first.account, seen + EMPTY_ACCOUNT_MS);
    expect([await links(first.account), await alarmOf(first.account)]).toEqual([1, now + RETENTION_MS]);
  });

  it('a purchase that comes back before 90 days clears the lapse', async () => {
    const first = await newAccount();
    const now = Date.now();
    await record(first.account, purchase({ state: 'lapsed', until: now - DAY }), now);
    expect((await metaOf(first.account)).lapsed_at).toBe(String(now));
    await record(first.account, purchase({ id: 'manual:back', eventAt: now + 1 }), now + 1);
    expect((await metaOf(first.account)).lapsed_at).toBeUndefined();
    await fire(first.account, now + RETENTION_MS);
    expect(await links(first.account)).toBe(1);
  });

  it('an account with no purchase and no device seen for 7 days is erased', async () => {
    const first = await newAccount();
    const seen = await lastSeenOf(first.account);
    expect(await alarmOf(first.account)).toBe(seen + EMPTY_ACCOUNT_MS);
    await fire(first.account, seen + EMPTY_ACCOUNT_MS - 1);
    expect(await alarmOf(first.account)).toBe(seen + EMPTY_ACCOUNT_MS);
    expect(await links(first.account)).toBe(1);
    await fire(first.account, seen + EMPTY_ACCOUNT_MS);
    expect(await links(first.account)).toBe(0);
    expect(await storedRows(first.account)).toBe(0);
    const kept = await newAccount();
    await record(kept.account, purchase());
    await fire(kept.account, (await lastSeenOf(kept.account)) + EMPTY_ACCOUNT_MS);
    expect(await links(kept.account)).toBe(1);
  });

  it('any call with the token counts as seen, also one that is refused as lapsed', async () => {
    const calls: [string, (account: Account) => Promise<Response>, number][] = [
      ['ticket', ({ account, token }) => send('/ticket', { method: 'POST', token, body: { doc: account + '.' + newDoc() } }), 402],
      ['entitlement', ({ token }) => send('/v1/entitlement', { token }), 200],
      ['devices', ({ token }) => send('/devices', { token }), 200],
      ['link code', ({ token }) => send('/v1/link/code', { method: 'POST', token }), 200],
    ];
    for (const [name, call, status] of calls) {
      const account = await newAccount();
      const old = Date.now() - EMPTY_ACCOUNT_MS + 60_000;
      await runInDurableObject(stubOf(account.account), (_space, state) => {
        state.storage.sql.exec('UPDATE devices SET last_seen_at = ?', old);
      });
      const before = Date.now();
      expect([name, (await call(account)).status]).toEqual([name, status]);
      expect(await lastSeenOf(account.account)).toBeGreaterThanOrEqual(before);
      await fire(account.account, old + EMPTY_ACCOUNT_MS);
      expect([name, await links(account.account)]).toEqual([name, 1]);
    }
  });

  it('an erase that fails is logged, keeps the account and is retried by the next alarm', async () => {
    const first = await newAccount();
    await record(first.account, purchase());
    const plan = first.account + '.' + newDoc();
    await ticketFor(first.token, plan);
    const now = Date.now();
    await record(first.account, purchase({ state: 'lapsed', eventAt: now + 1 }), now);
    let failing = true;
    await runInDurableObject(stubOf(first.account), (space: Space) => {
      const real = space.rooms.purge;
      vi.spyOn(space.rooms, 'purge').mockImplementation(async (doc, erased) => {
        if (failing) {
          throw new Error('room down');
        }
        return real(doc, erased);
      });
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const due = now + RETENTION_MS;
    await fire(first.account, due);
    expect(logged.mock.calls).toEqual([[`Space: purge(${first.account}) failed in room ${plan}`, expect.objectContaining({ message: 'room down' })]]);
    expect(await links(first.account)).toBe(1);
    expect((await metaOf(first.account)).erasing).toBe(String(due));
    expect(await alarmOf(first.account)).toBe(due + 60_000);
    await refused(await send('/ticket', { method: 'POST', token: first.token, body: { doc: plan } }), 402, {
      error: 'lapsed',
      message: 'This account is being deleted.',
    });
    failing = false;
    await fire(first.account, due + 60_000);
    expect(await links(first.account)).toBe(0);
    expect(await storedRows(first.account)).toBe(0);
  });

  it('the original space is never erased, keeps its meta and its alarm, and syncs as before', async () => {
    const owner = await enrol();
    const second = await enrol();
    const before = await alarmOf('space');
    const meta = await metaOf('space');
    await review('space', Date.now() + 1000 * DAY);
    expect(await alarmOf('space')).toBe(before);
    expect(await metaOf('space')).toEqual(meta);
    expect(Object.keys(meta)).toEqual(['spaceId']);
    const tables = await runInDurableObject(env.Space.getByName('space'), (_space, state) =>
      state.storage.sql.exec("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'sources'").one().n,
    );
    expect(tables).toBe(0);
    const doc = newDoc();
    const a = await connectDoc(async () => upgrade(doc, await ticketFor(owner, doc)));
    const b = await connectDoc(async () => upgrade(doc, await ticketFor(second, doc)));
    await Promise.all([a.synced, b.synced]);
    a.ydoc.getMap('plan').set('title', 'MESA 1.0');
    await vi.waitFor(() => expect(b.ydoc.getMap('plan').get('title')).toBe('MESA 1.0'));
    const listed = await json(await send('/devices', { token: owner }));
    expect((listed.devices as Record<string, unknown>[]).map((entry) => Object.keys(entry).sort())).toContainEqual([
      'createdAt',
      'current',
      'id',
      'lastSeenAt',
      'name',
    ]);
    a.close();
    b.close();
    await Promise.all([a.closed, b.closed]);
  });
});

describe('unknown accounts', () => {
  it('a well-formed token of an unknown account is refused before its space is addressed', async () => {
    const stranger = randomBase64url(8);
    const token = stranger + '.' + randomBase64url(32);
    const before = await spaceIds();
    await refused(await send('/devices', { token }), 401, UNKNOWN_DEVICE);
    await refused(await send('/ticket', { method: 'POST', token, body: { doc: stranger + '.' + newDoc() } }), 401, UNKNOWN_DEVICE);
    await refused(await send('/v1/entitlement', { token }), 401, UNKNOWN_DEVICE);
    expect(await spaceIds()).toBe(before);
  });

  it('a room of an unknown account is refused before its space or room is addressed', async () => {
    const room = randomBase64url(8) + '.' + newDoc();
    const before = await spaceIds();
    await refused(await upgrade(room, randomBase64url(32)), 401, BAD_TICKET);
    expect(await spaceIds()).toBe(before);
    expect(await roomExists(room)).toBe(false);
  });
});

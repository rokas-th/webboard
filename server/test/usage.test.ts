import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_ACCOUNT_BYTES } from '../src/limits';
import type { Room } from '../src/room';
import { MAX_SHARE_STARTS } from '../src/usage';
import { connectDoc, type TestClient } from './client';
import { newDoc } from './helpers';
import { answered, at, clients, closeClients, connect, DAY, type Json, originalSpace, type Owner, rows, send, share, subscriber, title, upgrade, write } from './sharing';

const ACCOUNT_FULL = { code: 4413, reason: 'Account full' };

function roomOf(doc: string): DurableObjectStub<Room> {
  return env.Room.getByName(doc);
}

async function open(owner: Owner, doc: string): Promise<TestClient> {
  const { ticket } = await answered('/ticket', { token: owner.token, body: { doc } });
  const client = await connectDoc(() => upgrade(doc, String(ticket)));
  clients.push(client);
  await client.synced;
  return client;
}

async function stored(doc: string): Promise<void> {
  await vi.waitFor(async () =>
    expect(await runInDurableObject(roomOf(doc), (_room, state) => state.storage.getAlarm())).not.toBeNull(),
  );
}

async function fill(account: string, bytes: number): Promise<void> {
  await runInDurableObject(env.Space.getByName(account), (_space, state) => {
    state.storage.sql.exec('CREATE TABLE IF NOT EXISTS room_bytes (doc TEXT PRIMARY KEY, bytes INTEGER NOT NULL)');
    state.storage.sql.exec("INSERT INTO room_bytes (doc, bytes) VALUES ('filler', ?) ON CONFLICT (doc) DO UPDATE SET bytes = excluded.bytes", bytes);
  });
}

function bytesOf(account: string): Promise<Json[]> {
  return rows(account, "SELECT doc, bytes FROM room_bytes WHERE doc != 'filler' ORDER BY doc");
}

describe('the bytes of an account', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeClients();
  });

  it('counts each room of the account and each room it shares, and forgets a room with its plan or share', async () => {
    const owner = await subscriber();
    const plan = newDoc();
    const doc = owner.account + '.' + plan;
    const client = await open(owner, doc);
    write(client, 'MESA 1.0');
    const shared = await share(owner.token, plan);
    const sharing = await connect(shared, shared.room);
    write(sharing, 'MESA 1.0');
    for (const room of [doc, shared.room]) {
      await stored(room);
      expect(await runDurableObjectAlarm(roomOf(room))).toBe(true);
    }
    const counted = await bytesOf(owner.account);
    expect(counted.map((row) => row.doc).sort()).toEqual([doc, shared.room].sort());
    const [own, other] = [doc, shared.room].map((room) => Number(counted.find((row) => row.doc === room)?.bytes));
    expect(own).toBeGreaterThan(20);
    expect(other).toBeGreaterThan(own);
    expect((await send(at(shared), { method: 'DELETE', token: shared.token })).status).toBe(204);
    expect((await bytesOf(owner.account)).map((row) => row.doc)).toEqual([doc]);
    await answered('/plans/' + doc, { method: 'DELETE', token: owner.token });
    expect(await bytesOf(owner.account)).toEqual([]);
  });

  it('refuses writes with 4413 once the account is full, in its plans and in what it shares, but not in its plan list', async () => {
    const owner = await subscriber();
    const doc = owner.account + '.' + newDoc();
    const live = await open(owner, doc);
    write(live, 'before');
    await stored(doc);
    const shared = await share(owner.token);
    await fill(owner.account, MAX_ACCOUNT_BYTES);
    expect(await runDurableObjectAlarm(roomOf(doc))).toBe(true);
    write(live, 'after');
    expect(await live.closed).toEqual(ACCOUNT_FULL);
    const another = await send('/v1/shares', { token: owner.token, body: { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' } });
    expect([another.status, await another.json()]).toMatchObject([409, { error: 'account_full' }]);
    const sharing = await connect(shared, shared.room);
    write(sharing, 'late');
    expect(await sharing.closed).toEqual(ACCOUNT_FULL);
    const again = await open(owner, doc);
    expect(title(again)).toBe('before');
    write(again, 'late');
    expect(await again.closed).toEqual(ACCOUNT_FULL);
    const list = owner.account + '.ix-' + owner.account;
    write(await open(owner, list), 'one plan less');
    await stored(list);
  });

  it('takes writes again on the next connection after space was freed', async () => {
    const owner = await subscriber();
    const doc = owner.account + '.' + newDoc();
    await fill(owner.account, MAX_ACCOUNT_BYTES);
    const refused = await open(owner, doc);
    write(refused, 'late');
    expect(await refused.closed).toEqual(ACCOUNT_FULL);
    await fill(owner.account, MAX_ACCOUNT_BYTES - 1_000_000);
    write(await open(owner, doc), 'fits');
    await stored(doc);
  });

  it('has no limit in the original space, whose rooms ask nobody, and ignores a header the client sends', async () => {
    const owner = await originalSpace();
    const doc = newDoc();
    const { ticket } = await answered('/ticket', { token: owner.token, body: { doc } });
    const client = await connectDoc(() => upgrade(doc, String(ticket), { 'x-webboard-full': '1' }));
    clients.push(client);
    await client.synced;
    write(client, 'MESA 1.0');
    await stored(doc);
    expect(await runDurableObjectAlarm(roomOf(doc))).toBe(true);
    const shared = await share(owner.token);
    write(await connect(shared, shared.room), 'MESA 1.0');
    await stored(shared.room);
    expect(await runDurableObjectAlarm(roomOf(shared.room))).toBe(true);
    expect(await rows('space', "SELECT name FROM sqlite_master WHERE name IN ('room_bytes', 'share_starts')")).toEqual([]);
  });

  it('a count that cannot be told fails the alarm, which the platform repeats', async () => {
    const owner = await subscriber();
    const doc = owner.account + '.' + newDoc();
    write(await open(owner, doc), 'MESA 1.0');
    await stored(doc);
    const outcome = await runInDurableObject(roomOf(doc), async (room: Room) => {
      vi.spyOn(room.account, 'note').mockRejectedValueOnce(new Error('space down'));
      return room.onAlarm().then(
        () => 'done',
        (error: unknown) => String(error),
      );
    });
    expect(outcome).toBe('Error: space down');
    await evictDurableObject(roomOf(doc), { webSockets: 'close' });
  });
});

describe('starting shares', () => {
  it('stops after the daily number for an account, counts one day back, and never for the original space', async () => {
    const owner = await subscriber();
    const now = Date.now();
    const start = (token: string): Promise<Response> => send('/v1/shares', { token, body: { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' } });
    const starts = (account: string, count: number, when: number): Promise<void> =>
      runInDurableObject(env.Space.getByName(account), (_space, state) => {
        state.storage.sql.exec('CREATE TABLE IF NOT EXISTS share_starts (at INTEGER NOT NULL)');
        Array.from({ length: count }, () => state.storage.sql.exec('INSERT INTO share_starts (at) VALUES (?)', when));
      });
    await starts(owner.account, MAX_SHARE_STARTS, now - DAY - 1);
    await starts(owner.account, MAX_SHARE_STARTS - 1, now - DAY / 2);
    expect((await start(owner.token)).status).toBe(200);
    const refused = await start(owner.token);
    expect(refused.status).toBe(429);
    expect(await refused.json()).toMatchObject({ error: 'rate_limited' });
    const wait = Number(refused.headers.get('Retry-After'));
    expect(wait).toBeGreaterThan(43_000);
    expect(wait).toBeLessThanOrEqual(43_200);
    const original = await originalSpace();
    await starts('space', MAX_SHARE_STARTS, now);
    expect((await start(original.token)).status).toBe(200);
  });
});

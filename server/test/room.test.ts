import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { getServerByName } from 'partyserver';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { describe, expect, it, vi } from 'vitest';
import * as syncProtocol from 'y-protocols/sync';
import * as Y from 'yjs';
import { CHUNK_BYTES, DEVICE_HEADER, MAX_MESSAGE_BYTES, MAX_PLAN_BYTES, WARN_SHARE } from '../src/limits';
import { TOMBSTONE_KEEP_MS, type Room } from '../src/room';
import { growthOf } from '../src/size';
import { blob, int } from '../src/sql';
import { connectDoc, type TestClient } from './client';

const DEV_A = 'devA0000000';
const DEV_B = 'devB0000000';
const DEV_C = 'devC0000000';
const MIB = 1024 * 1024;

function opener(doc: string, device: string | null): () => Promise<Response> {
  const headers: Record<string, string> = { Upgrade: 'websocket' };
  if (device !== null) {
    headers[DEVICE_HEADER] = device;
  }
  return async () => (await getServerByName(env.Room, doc)).fetch(new Request('https://x/parties/room/' + doc, { headers }));
}

function stubOf(doc: string): DurableObjectStub<Room> {
  return env.Room.get(env.Room.idFromName(doc));
}

function routed(doc: string, device: string): () => Promise<Response> {
  return () =>
    stubOf(doc).fetch(
      new Request('https://x/parties/room/' + doc, { headers: { Upgrade: 'websocket', 'x-partykit-namespace': 'room', [DEVICE_HEADER]: device } }),
    );
}

interface RawSocket {
  ws: WebSocket;
  greeted: Promise<void>;
  closed: Promise<{ code: number; reason: string }>;
}

async function raw(doc: string, device: string): Promise<RawSocket> {
  const response = await opener(doc, device)();
  const ws = response.webSocket;
  if (ws === null) {
    throw new Error(`The server answered ${response.status} instead of a WebSocket`);
  }
  ws.accept();
  const greeted = new Promise<void>((resolve) => ws.addEventListener('message', () => resolve()));
  const closed = new Promise<{ code: number; reason: string }>((resolve) =>
    ws.addEventListener('close', (event) => resolve({ code: event.code, reason: event.reason })),
  );
  return { ws, greeted, closed };
}

async function join(doc: string, device: string, ydoc?: Y.Doc): Promise<TestClient> {
  const client = await connectDoc(opener(doc, device), ydoc);
  await client.synced;
  return client;
}

async function closeAll(...clients: TestClient[]): Promise<void> {
  clients.forEach((client) => client.close());
  await Promise.all(clients.map((client) => client.closed));
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function within<T>(promise: Promise<T>, ms: number, what: string): Promise<T> {
  const { promise: timeout, reject } = Promise.withResolvers<never>();
  const timer = setTimeout(() => reject(new Error(`${what} took over ${ms} ms`)), ms);
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

function emptyStep1(): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeSyncStep1(encoder, new Y.Doc());
  return encoding.toUint8Array(encoder);
}

function isStep2(frame: Uint8Array): boolean {
  return frame[0] === 0 && frame[1] === syncProtocol.messageYjsSyncStep2;
}

function updateFrame(update: Uint8Array): Uint8Array {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  syncProtocol.writeUpdate(encoder, update);
  return encoding.toUint8Array(encoder);
}

function nextStep2(ws: WebSocket): Promise<Uint8Array> {
  ws.binaryType = 'arraybuffer';
  return new Promise((resolve) => {
    const read = (event: MessageEvent): void => {
      if (typeof event.data === 'string') {
        return;
      }
      const frame = new Uint8Array(event.data);
      if (!isStep2(frame)) {
        return;
      }
      ws.removeEventListener('message', read);
      const decoder = decoding.createDecoder(frame);
      decoding.readVarUint(decoder);
      decoding.readVarUint(decoder);
      resolve(decoding.readVarUint8Array(decoder));
    };
    ws.addEventListener('message', read);
  });
}

async function storedActions(doc: string): Promise<Record<string, unknown>> {
  return runInDurableObject(stubOf(doc), (_room, state) => {
    const stored = new Y.Doc();
    state.storage.sql
      .exec('SELECT data FROM updates ORDER BY id, part')
      .toArray()
      .forEach((row) => Y.applyUpdate(stored, blob(row.data)));
    return stored.getMap('actions').toJSON();
  });
}

function isEmptyStep2(frame: Uint8Array): boolean {
  return frame.length === 5 && [0, 1, 2, 0, 0].every((byte, i) => frame[i] === byte);
}

async function until(check: () => boolean | Promise<boolean>, what: string, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) {
      throw new Error(`Timed out waiting for ${what}`);
    }
    await sleep(10);
  }
}

function randomText(length: number): string {
  const bytes = new Uint8Array(Math.ceil(length / 2));
  Array.from({ length: Math.ceil(bytes.length / 65_536) }, (_, i) =>
    crypto.getRandomValues(bytes.subarray(i * 65_536, (i + 1) * 65_536)),
  );
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('').slice(0, length);
}

function actions(client: TestClient): Y.Map<unknown> {
  return client.ydoc.getMap('actions');
}

function writeMany(client: TestClient, prefix: string, count: number, labelBytes: number): void {
  client.ydoc.transact(() => {
    Array.from({ length: count }, (_, i) => actions(client).set(`${prefix}${i}`, { lbl: randomText(labelBytes) }));
  });
}

async function count(doc: string, table: 'updates' | 'snapshot'): Promise<number> {
  return runInDurableObject(stubOf(doc), (_room, state) =>
    int(state.storage.sql.exec(`SELECT COUNT(DISTINCT ${table === 'updates' ? 'id' : 'part'}) AS n FROM ${table}`).one(), 'n'),
  );
}

async function stateBytes(doc: string): Promise<number> {
  return runInDurableObject(stubOf(doc), (room: Room) => room.stateBytes);
}

const PLAN_FULL = { code: 4413, reason: 'Plan full' };

async function seed(doc: string, updates: readonly Uint8Array[]): Promise<void> {
  await closeAll(await join(doc, DEV_A));
  await runInDurableObject(stubOf(doc), (_room, state) => {
    updates.forEach((update, id) =>
      Array.from({ length: Math.ceil(update.length / CHUNK_BYTES) }, (_, part) =>
        state.storage.sql.exec(
          'INSERT INTO updates (id, part, data) VALUES (?, ?, ?)',
          id + 1,
          part,
          update.slice(part * CHUNK_BYTES, (part + 1) * CHUNK_BYTES).buffer,
        ),
      ),
    );
  });
  await evictDurableObject(stubOf(doc), { webSockets: 'close' });
}

function updatesOf(write: (map: Y.Map<unknown>, i: number) => void, length: number): Uint8Array[] {
  const ydoc = new Y.Doc();
  const updates: Uint8Array[] = [];
  ydoc.on('update', (update: Uint8Array) => updates.push(update));
  Array.from({ length }, (_, i) => write(ydoc.getMap('actions'), i));
  return updates;
}

async function countCompactions(doc: string): Promise<() => number> {
  let compactions = 0;
  await runInDurableObject(stubOf(doc), (room: Room) => {
    const counted = room as unknown as { compact(): void };
    const compact = counted.compact.bind(room);
    counted.compact = () => {
      compactions += 1;
      compact();
    };
  });
  return () => compactions;
}

function toldOf(client: TestClient): unknown[] {
  return client.errors.map((message): unknown => JSON.parse(message.slice('__YPS:'.length)));
}

const PLAN_DELETED = { code: 4410, reason: 'Plan deleted' };
const SYNC_LAPSED = { code: 4402, reason: 'Sync lapsed' };

async function tablesOf(doc: string): Promise<string[]> {
  return runInDurableObject(stubOf(doc), (_room, state) =>
    state.storage.sql
      .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name")
      .toArray()
      .map((row) => String(row.name)),
  );
}

async function goneRows(doc: string): Promise<number> {
  return runInDurableObject(stubOf(doc), (_room, state) => int(state.storage.sql.exec('SELECT COUNT(*) AS n FROM gone').one(), 'n'));
}

async function alarmIn(doc: string): Promise<number | null> {
  return runInDurableObject(stubOf(doc), (_room, state) => state.storage.getAlarm());
}

async function keysIn(doc: string): Promise<string[]> {
  return runInDurableObject(stubOf(doc), async (_room, state) => [...(await state.storage.list()).keys()]);
}

describe('Room', () => {
  it('persists every update across a restarted object', async () => {
    const doc = 'persist';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    actions(a).set('a1', { lbl: 'one' });
    await until(() => actions(b).has('a1'), 'B to receive a1');
    await closeAll(a, b);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const c = await join(doc, DEV_C);
    expect(actions(c).get('a1')).toEqual({ lbl: 'one' });
    await closeAll(c);
  });

  it('wakes from hibernation with tags intact', async () => {
    const doc = 'hibernate';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    await evictDurableObject(stubOf(doc));
    actions(a).set('a2', { lbl: 'two' });
    await until(() => actions(b).has('a2'), 'B to receive a2 after hibernation');
    expect(await stubOf(doc).closeDevice(DEV_A)).toBe(1);
    expect(await a.closed).toEqual({ code: 4403, reason: 'Device removed' });
    await closeAll(b);
  });

  it('schedules no alarm while a connected room is idle', async () => {
    const doc = 'idle';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    await sleep(200);
    expect(await runInDurableObject(stubOf(doc), (_room, state) => state.storage.getAlarm())).toBeNull();
    actions(a).set('a1', { lbl: 'one' });
    await until(() => actions(b).has('a1'), 'B to receive a1');
    expect(await runInDurableObject(stubOf(doc), (_room, state) => state.storage.getAlarm())).not.toBeNull();
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    await sleep(200);
    expect(await runInDurableObject(stubOf(doc), (_room, state) => state.storage.getAlarm())).toBeNull();
    await closeAll(a, b);
  });

  it('closes with 4500 when the update cannot be stored', async () => {
    const doc = 'unstored';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    await runInDurableObject(stubOf(doc), (_room, state) => {
      state.storage.sql.exec('DROP TABLE updates');
    });
    actions(a).set('a1', { lbl: 'one' });
    expect(await a.closed).toEqual({ code: 4500, reason: 'Server could not store the update' });
    await sleep(200);
    expect(actions(b).size).toBe(0);
    await closeAll(b);
  });

  it('refuses a malformed update with 1007', async () => {
    const doc = 'malformed';
    const socket = await raw(doc, DEV_A);
    socket.ws.send(new Uint8Array([0, 2, 3, 255, 255, 255]));
    expect(await socket.closed).toEqual({ code: 1007, reason: 'Malformed update' });
    expect(await count(doc, 'updates')).toBe(0);
  });

  it.each([
    ['open', 'answer-open', false],
    ['just woken from hibernation', 'answer-woken', true],
  ])('answers a question only after storing the update sent before it, %s', async (_what, doc, evicted) => {
    const socket = await raw(doc, DEV_A);
    await socket.greeted;
    if (evicted) {
      await evictDurableObject(stubOf(doc));
    }
    const edit = new Y.Doc();
    edit.getMap('actions').set('a1', { lbl: 'one' });
    const answered = nextStep2(socket.ws);
    socket.ws.send(updateFrame(Y.encodeStateAsUpdate(edit)));
    socket.ws.send(emptyStep1());
    const answer = new Y.Doc();
    Y.applyUpdate(answer, await within(answered, 5000, 'the answer to the question'));
    expect(answer.getMap('actions').get('a1')).toEqual({ lbl: 'one' });
    expect(await storedActions(doc)).toEqual({ a1: { lbl: 'one' } });
    expect(await runInDurableObject(stubOf(doc), (room: Room) => room.document.getMap('actions').toJSON())).toEqual({ a1: { lbl: 'one' } });
    socket.ws.close(1000, 'done');
    await socket.closed;
  });

  it('does not answer a question that follows a refused update', async () => {
    const socket = await raw('answer-refused', DEV_A);
    await socket.greeted;
    const answers: Uint8Array[] = [];
    void nextStep2(socket.ws).then((update) => answers.push(update));
    socket.ws.send(new Uint8Array([0, 2, 3, 255, 255, 255]));
    socket.ws.send(emptyStep1());
    expect(await socket.closed).toEqual({ code: 1007, reason: 'Malformed update' });
    await sleep(200);
    expect(answers).toEqual([]);
  });

  it.each([
    ['an unknown sync subtype', [0, 7]],
    ['a truncated sync step 1', [0, 0, 5]],
    ['an unknown message type', [9]],
    ['a truncated awareness frame', [1, 5]],
  ])('refuses %s with 1007', async (_what, bytes) => {
    const doc = 'refuse-' + bytes.join('-');
    const socket = await raw(doc, DEV_A);
    socket.ws.send(new Uint8Array(bytes));
    expect(await socket.closed).toEqual({ code: 1007, reason: 'Malformed message' });
    expect(await count(doc, 'updates')).toBe(0);
  });

  it('refuses a string frame with 1007', async () => {
    const socket = await raw('refuse-string', DEV_A);
    socket.ws.send('__YPS:hello');
    expect(await socket.closed).toEqual({ code: 1007, reason: 'Malformed message' });
  });

  it('closes with 4500 and logs when the server cannot answer', async () => {
    const doc = 'send-failure';
    const logged = vi.spyOn(console, 'error');
    const socket = await raw(doc, DEV_A);
    await socket.greeted;
    await runInDurableObject(stubOf(doc), (room: Room) => {
      [...room.getConnections('d:' + DEV_A)].forEach((conn) => {
        conn.send = () => {
          throw new Error('forced send failure');
        };
      });
    });
    socket.ws.send(emptyStep1());
    expect(await socket.closed).toEqual({ code: 4500, reason: 'Server error' });
    expect(
      logged.mock.calls.some(
        (call) =>
          String(call[0]).includes(doc) && call.some((arg) => arg instanceof Error && arg.message === 'forced send failure'),
      ),
    ).toBe(true);
    logged.mockRestore();
  });

  it.each([
    [
      'the revoked read',
      (_room: Room, state: DurableObjectState): void => {
        state.storage.sql.exec('DROP TABLE revoked');
      },
    ],
    [
      'the compaction',
      (room: Room, state: DurableObjectState): void => {
        room.stateBytes = MAX_MESSAGE_BYTES + 1;
        state.storage.sql.exec('DROP TABLE snapshot');
      },
    ],
  ])('closes with 4500 and logs when %s fails at connect', async (what, breakRoom) => {
    const doc = 'connect-fault-' + what.replaceAll(' ', '-');
    const a = await join(doc, DEV_A);
    await runInDurableObject(stubOf(doc), breakRoom);
    const logged = vi.spyOn(console, 'error');
    const c = await connectDoc(opener(doc, DEV_C));
    expect(await c.closed).toEqual({ code: 4500, reason: 'Server error' });
    expect(c.errors).toEqual([]);
    expect(
      logged.mock.calls.some(
        (call) => String(call[0]).startsWith(`Room ${doc} failed while opening a connection`) && call.some((arg) => arg instanceof Error),
      ),
    ).toBe(true);
    logged.mockRestore();
    await closeAll(a);
  });

  it('drops the stored row and refuses with 1007 when an update cannot be applied', async () => {
    const doc = 'unapplied';
    const a = await join(doc, DEV_A);
    await runInDurableObject(stubOf(doc), (room: Room) => {
      const map = room.document.getMap('actions');
      const fail = (): void => {
        map.unobserve(fail);
        throw new Error('forced integration failure');
      };
      map.observe(fail);
    });
    actions(a).set('a1', { lbl: 'one' });
    expect(await a.closed).toEqual({ code: 1007, reason: 'Malformed update' });
    expect(await count(doc, 'updates')).toBe(0);
    const c = await join(doc, DEV_C);
    await closeAll(c);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const d = await join(doc, DEV_C);
    expect(await count(doc, 'updates')).toBe(0);
    await closeAll(d);
  });

  it('closes a message over MAX_MESSAGE_BYTES with 4413', async () => {
    const doc = 'oversized-message';
    const a = await join(doc, DEV_A);
    const socket = await raw(doc, DEV_B);
    socket.ws.send(new Uint8Array(MAX_MESSAGE_BYTES + 1));
    expect(await socket.closed).toEqual({ code: 4413, reason: 'Message too large' });
    expect(await count(doc, 'updates')).toBe(0);
    await closeAll(a);
  });

  it('stores offline edits sent in sync step 2', async () => {
    const doc = 'offline';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    actions(a).set('a1', { lbl: 'one' });
    await until(() => actions(b).has('a1'), 'B to receive a1');
    await closeAll(b);
    actions(b).set('b1', { lbl: 'offline' });
    const rows = await count(doc, 'updates');
    const back = await join(doc, DEV_B, b.ydoc);
    await until(() => actions(a).has('b1'), 'A to receive the offline edit');
    expect(await count(doc, 'updates')).toBe(rows + 1);
    const copy = new Y.Doc();
    Y.applyUpdate(copy, Y.encodeStateAsUpdate(a.ydoc));
    const again = await join(doc, DEV_C, copy);
    await until(() => again.sent.some(isEmptyStep2), 'C to send an empty sync step 2');
    await sleep(200);
    expect(await count(doc, 'updates')).toBe(rows + 1);
    await closeAll(a, back, again);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const c = await join(doc, DEV_C);
    expect(actions(c).get('b1')).toEqual({ lbl: 'offline' });
    await closeAll(c);
  });

  it('stores nothing and schedules no alarm for a sync step 2 the room already holds', async () => {
    const doc = 'up-to-date';
    const a = await join(doc, DEV_A);
    actions(a).set('k', { lbl: 'one' });
    actions(a).set('k', { lbl: 'two' });
    await until(async () => (await count(doc, 'updates')) === 2, 'both writes to be stored');
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    expect(await count(doc, 'updates')).toBe(0);
    await closeAll(a);
    const back = await join(doc, DEV_A, a.ydoc);
    await until(() => back.sent.some(isStep2), 'A to send its sync step 2');
    expect(back.sent.filter(isStep2).some((frame) => !isEmptyStep2(frame))).toBe(true);
    await sleep(200);
    expect(await count(doc, 'updates')).toBe(0);
    expect(await runInDurableObject(stubOf(doc), (_room, state) => state.storage.getAlarm())).toBeNull();
    await closeAll(back);
  });

  it('stores a sync step 2 that only deletes', async () => {
    const doc = 'offline-delete';
    const a = await join(doc, DEV_A);
    actions(a).set('k', { lbl: 'one' });
    await until(async () => (await count(doc, 'updates')) === 1, 'the write to be stored');
    await closeAll(a);
    actions(a).delete('k');
    const back = await join(doc, DEV_A, a.ydoc);
    await until(async () => (await count(doc, 'updates')) === 2, 'the offline delete to be stored');
    await closeAll(back);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const c = await join(doc, DEV_C);
    expect(actions(c).has('k')).toBe(false);
    await closeAll(c);
  });

  it('stores an update larger than one row', async () => {
    const doc = 'large-update';
    const a = await join(doc, DEV_A);
    writeMany(a, 'big', 2_500, 1_000);
    await until(async () => (await count(doc, 'updates')) > 0, 'the update to be stored');
    const parts = await runInDurableObject(stubOf(doc), (_room, state) =>
      state.storage.sql
        .exec('SELECT id, part FROM updates ORDER BY id, part')
        .toArray()
        .map((row) => ({ id: int(row, 'id'), part: int(row, 'part') })),
    );
    expect(parts).toEqual([
      { id: 1, part: 0 },
      { id: 1, part: 1 },
      { id: 1, part: 2 },
    ]);
    await closeAll(a);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const c = await join(doc, DEV_C);
    expect(actions(c).toJSON()).toEqual(actions(a).toJSON());
    await closeAll(c);
  });

  it('compacts a document over 2 MB and round-trips', async () => {
    const doc = 'compact';
    const a = await join(doc, DEV_A);
    Array.from({ length: 26 }, (_, t) => writeMany(a, `t${t}-`, 100, 1_000));
    await until(async () => (await count(doc, 'updates')) === 26, 'all 26 updates to be stored');
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    expect(await count(doc, 'updates')).toBe(0);
    const { encoded, sizes } = await runInDurableObject(stubOf(doc), (room: Room, state) => ({
      encoded: Y.encodeStateAsUpdate(room.document).length,
      sizes: state.storage.sql
        .exec('SELECT length(data) AS size FROM snapshot ORDER BY part')
        .toArray()
        .map((row) => int(row, 'size')),
    }));
    expect(encoded).toBeGreaterThan(2_000_000);
    expect(sizes.length).toBe(Math.ceil(encoded / CHUNK_BYTES));
    expect(sizes.every((size) => size <= 1_000_000)).toBe(true);
    expect(await stateBytes(doc)).toBe(encoded);
    await closeAll(a);
    await evictDurableObject(stubOf(doc), { webSockets: 'close' });
    const c = await join(doc, DEV_C);
    expect(actions(c).size).toBe(2_600);
    expect(actions(c).toJSON()).toEqual(actions(a).toJSON());
    await closeAll(c);
  });

  it('refuses a revoked device', async () => {
    const doc = 'revoked';
    const a = await join(doc, DEV_A);
    expect(await stubOf(doc).closeDevice(DEV_A)).toBe(1);
    expect(await a.closed).toEqual({ code: 4403, reason: 'Device removed' });
    const logged = vi.spyOn(console, 'error');
    const again = await connectDoc(opener(doc, DEV_A));
    expect(await again.closed).toEqual({ code: 4403, reason: 'Device removed' });
    await expect(again.synced).rejects.toThrow('closed 4403 Device removed before sync');
    await sleep(200);
    expect(logged.mock.calls.filter((call) => String(call[0]).startsWith(`Room ${doc}`))).toEqual([]);
    logged.mockRestore();
  });

  it('a restored device connects again', async () => {
    const doc = 'restored';
    expect(await stubOf(doc).closeDevice(DEV_A)).toBe(0);
    const refused = await connectDoc(opener(doc, DEV_A));
    expect(await refused.closed).toEqual({ code: 4403, reason: 'Device removed' });
    await stubOf(doc).restoreDevice(DEV_A);
    const a = await join(doc, DEV_A);
    actions(a).set('a1', { lbl: 'back' });
    await until(async () => (await count(doc, 'updates')) === 1, 'the restored device to write');
    await closeAll(a);
  });

  it('refuses a socket without the device header with 4500, logging the reason and sending no stack trace', async () => {
    const doc = 'no-header';
    const logged = vi.spyOn(console, 'error');
    const missing = await connectDoc(opener(doc, null));
    expect(await missing.closed).toEqual({ code: 4500, reason: 'Server error' });
    expect(missing.errors).toEqual([]);
    const invalid = await connectDoc(opener(doc, 'short'));
    expect(await invalid.closed).toEqual({ code: 4500, reason: 'Server error' });
    expect(invalid.errors).toEqual([]);
    expect(
      logged.mock.calls.filter(
        (call) =>
          String(call[0]).startsWith(`Room ${doc} failed while opening a connection`) &&
          call.some((arg) => arg instanceof Error && arg.message.includes(DEVICE_HEADER)),
      ),
    ).toHaveLength(2);
    logged.mockRestore();
  });

  it('closes with 4500 and sends no stack trace when the stored plan cannot be loaded, and loads once storage is sound', async () => {
    const doc = 'load-fault';
    const a = await join(doc, DEV_A);
    actions(a).set('a1', { lbl: 'one' });
    await until(async () => (await count(doc, 'updates')) === 1, 'a1 to be stored');
    await closeAll(a);
    await runInDurableObject(stubOf(doc), (_room, state) => {
      state.storage.sql.exec("INSERT INTO updates (id, part, data) VALUES (99, 0, 'not a blob')");
    });
    await evictDurableObject(stubOf(doc));
    const logged = vi.spyOn(console, 'error');
    const c = await connectDoc(routed(doc, DEV_C));
    expect(await c.closed).toEqual({ code: 4500, reason: 'Server error' });
    expect(c.errors).toEqual([]);
    expect(
      logged.mock.calls.some(
        (call) =>
          String(call[0]).startsWith(`Room ${doc} failed while opening a connection`) &&
          call.some((arg) => arg instanceof Error && arg.message === 'Storage holds a string where a BLOB belongs'),
      ),
    ).toBe(true);
    logged.mockRestore();
    await runInDurableObject(stubOf(doc), (_room, state) => {
      state.storage.sql.exec('DELETE FROM updates WHERE id = 99');
    });
    const b = await join(doc, DEV_B);
    expect(actions(b).get('a1')).toEqual({ lbl: 'one' });
    await closeAll(b);
  });

  it('refuses a connect when the stored plan is over MAX_MESSAGE_BYTES with 4413', async () => {
    const doc = 'oversized-plan';
    await seed(doc, updatesOf((map, i) => map.set(`m${i}`, { lbl: randomText(MIB) }), MAX_MESSAGE_BYTES / MIB + 1));
    const c = await connectDoc(opener(doc, DEV_C));
    expect(await c.closed).toEqual({ code: 4413, reason: 'Too large to sync' });
    expect(await count(doc, 'updates')).toBe(0);
    expect(await stateBytes(doc)).toBeGreaterThan(MAX_MESSAGE_BYTES);
  });

  it('compacts before refusing a connect whose rewrites passed MAX_MESSAGE_BYTES', async () => {
    const doc = 'rewrites';
    const rewrites = MAX_MESSAGE_BYTES / MIB + 1;
    await seed(doc, updatesOf((map, i) => map.set('big', { at: i, lbl: randomText(MIB) }), rewrites));
    const c = await join(doc, DEV_C);
    expect(actions(c).get('big')).toMatchObject({ at: rewrites - 1 });
    expect(await count(doc, 'updates')).toBe(0);
    expect(await stateBytes(doc)).toBeLessThan(2 * MIB);
    await closeAll(c);
  });

  it('takes rewrites whose sum passes MAX_PLAN_BYTES', async () => {
    const doc = 'rewrites-live';
    const a = await join(doc, DEV_A);
    const c = await join(doc, DEV_C);
    Array.from({ length: 12 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    const rewrites = 6;
    Array.from({ length: rewrites }, (_, i) => actions(a).set('big', { at: i, lbl: randomText(MIB) }));
    await until(() => (actions(c).get('big') as { at: number } | undefined)?.at === rewrites - 1, 'every rewrite to arrive', 30_000);
    expect(await stateBytes(doc)).toBeLessThanOrEqual(MAX_PLAN_BYTES);
    await closeAll(a, c);
  });

  it('refuses the write that would pass MAX_PLAN_BYTES with 4413, keeps the plan loadable and serves everybody else', async () => {
    const doc = 'full';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    const writes = MAX_PLAN_BYTES / MIB - 1;
    Array.from({ length: writes }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    await until(() => actions(b).size === writes, 'every write to arrive', 30_000);
    writeMany(a, 'late-', 1, MIB);
    expect(await a.closed).toEqual(PLAN_FULL);
    expect(actions(b).has('late-0')).toBe(false);
    actions(b).set('small', { lbl: 'still here' });
    const c = await join(doc, DEV_C);
    await until(() => actions(c).has('small'), 'the edit of B to arrive');
    expect(actions(c).size).toBe(writes + 1);
    expect(actions(c).has('late-0')).toBe(false);
    const compactions = await countCompactions(doc);
    const again = await connectDoc(opener(doc, DEV_A), a.ydoc);
    expect(await again.closed).toEqual(PLAN_FULL);
    expect(actions(again).has('late-0')).toBe(true);
    const third = await connectDoc(opener(doc, DEV_A), a.ydoc);
    expect(await third.closed).toEqual(PLAN_FULL);
    expect(compactions()).toBeLessThanOrEqual(1);
    await closeAll(b, c);
  });

  it('measures a filling plan a few times, not on every message', async () => {
    const doc = 'measured';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    const compactions = await countCompactions(doc);
    Array.from({ length: 14 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    const more = 400;
    Array.from({ length: more }, (_, i) => writeMany(a, `s${i}-`, 1, 2_000));
    await until(() => actions(b).size === 14 + more, 'every write to arrive', 30_000);
    expect(compactions()).toBeGreaterThan(0);
    expect(compactions()).toBeLessThan(8);
    await closeAll(a, b);
  });

  it('takes a whole plan of many actions just under MAX_PLAN_BYTES in one sync step 2', async () => {
    const doc = 'whole-plan';
    const mine = new Y.Doc();
    const label = randomText(1_000);
    const size = 14_400;
    mine.transact(() => Array.from({ length: size }, (_, i) => mine.getMap('actions').set(`id-${String(i).padStart(8, '0')}`, { lbl: label })));
    expect(Y.encodeStateAsUpdate(mine).length).toBeGreaterThan(MAX_PLAN_BYTES - MIB);
    expect(Y.encodeStateAsUpdate(mine).length).toBeLessThan(MAX_PLAN_BYTES);
    const a = await join(doc, DEV_A, mine);
    await until(async () => (await stateBytes(doc)) > MAX_PLAN_BYTES - MIB, 'the plan to be stored', 30_000);
    const c = await join(doc, DEV_C);
    expect(actions(c).size).toBe(size);
    await closeAll(a, c);
  });

  it('tells everybody once when a plan comes near its limit, and each later device when it connects', async () => {
    const doc = 'near';
    const a = await join(doc, DEV_A);
    const b = await join(doc, DEV_B);
    const near = Math.ceil((MAX_PLAN_BYTES * WARN_SHARE) / MIB);
    Array.from({ length: near - 1 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    await until(() => actions(b).size === near - 1, 'the writes to arrive', 30_000);
    expect([toldOf(a), toldOf(b)]).toEqual([[], []]);
    writeMany(a, 'last-', 1, MIB);
    actions(a).set('small', { lbl: 'one more' });
    await until(() => actions(b).has('small'), 'the last writes to arrive');
    const told = { kind: 'size', near: true, used: expect.any(Number) as number, most: MAX_PLAN_BYTES };
    expect(toldOf(a)).toEqual([told]);
    expect(toldOf(b)).toEqual([told]);
    const c = await join(doc, DEV_C);
    await until(() => c.errors.length === 1, 'the notice for a new device');
    expect(toldOf(c)).toEqual([told]);
    expect(toldOf(b)).toEqual([told]);
    await closeAll(a, b, c);
  });

  it('takes the notice back when the plan has room again', async () => {
    const doc = 'near-no-more';
    const a = await join(doc, DEV_A);
    Array.from({ length: 13 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    await until(() => a.errors.length === 1, 'the notice', 30_000);
    a.ydoc.transact(() => Array.from({ length: 6 }, (_, i) => actions(a).delete(`m${i}-0`)));
    await until(async () => (await count(doc, 'updates')) > 0, 'the deletion to be stored');
    await sleep(200);
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    await until(() => a.errors.length === 2, 'the second message');
    expect(toldOf(a)[1]).toMatchObject({ kind: 'size', near: false });
    await closeAll(a);
  });

  it('takes the notice back from sockets that slept through the eviction of the room', async () => {
    const doc = 'near-evicted';
    const a = await join(doc, DEV_A);
    Array.from({ length: 13 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    await until(() => a.errors.length === 1, 'the notice', 30_000);
    a.ydoc.transact(() => Array.from({ length: 6 }, (_, i) => actions(a).delete(`m${i}-0`)));
    await until(async () => (await count(doc, 'updates')) > 0, 'the deletion to be stored');
    await sleep(200);
    await evictDurableObject(stubOf(doc));
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    await until(() => a.errors.length === 2, 'the second message');
    expect(toldOf(a)[1]).toMatchObject({ kind: 'size', near: false });
    actions(a).set('small', { lbl: 'one more' });
    await until(async () => (await count(doc, 'updates')) > 0, 'the last write to be stored');
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    await sleep(200);
    expect(a.errors).toHaveLength(2);
    await closeAll(a);
  });

  async function fillWithNote(doc: string): Promise<TestClient> {
    const a = await join(doc, DEV_A);
    a.ydoc.getMap('notes').set('n', new Y.Text(randomText(2 * MIB)));
    Array.from({ length: 12 }, (_, i) => writeMany(a, `m${i}-`, 1, MIB));
    await until(async () => (await stateBytes(doc)) > 14 * MIB, 'the plan to fill up', 30_000);
    await sleep(200);
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    const left = MAX_PLAN_BYTES - (await stateBytes(doc));
    writeMany(a, 'rest-', 1, left - 140);
    await until(async () => (await count(doc, 'updates')) === 1, 'the rest to be stored');
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    expect(MAX_PLAN_BYTES - (await stateBytes(doc))).toBeLessThan(140);
    return a;
  }

  function noteOf(client: TestClient): Y.Text {
    return client.ydoc.getMap('notes').get('n') as Y.Text;
  }

  it('takes the deletion of a long note in a full plan, and writes again after it', async () => {
    const doc = 'full-deletes';
    const a = await fillWithNote(doc);
    a.ydoc.transact(() => Array.from({ length: 20 }, (_, i) => noteOf(a).delete(i, 100_000)));
    actions(a).set('after', { lbl: randomText(MIB) });
    const c = await connectDoc(opener(doc, DEV_C));
    await until(() => actions(c).has('after'), 'the write after the deletion');
    expect(noteOf(c).length).toBe(2 * MIB - 2_000_000);
    expect(await stateBytes(doc)).toBeLessThan(MAX_PLAN_BYTES);
    await closeAll(a, c);
  });

  it('takes a refused write together with the deletions that make room for it', async () => {
    const doc = 'full-mixed';
    const a = await fillWithNote(doc);
    writeMany(a, 'late-', 1, 1_000);
    expect(await a.closed).toEqual(PLAN_FULL);
    a.ydoc.transact(() => noteOf(a).delete(0, MIB));
    const again = await join(doc, DEV_A, a.ydoc);
    const c = await connectDoc(opener(doc, DEV_C));
    await until(() => actions(c).has('late-0'), 'the write that was refused before');
    expect(noteOf(c).length).toBe(MIB);
    await closeAll(again, c);
  });

  it('measures a first upload before it refuses it', async () => {
    const doc = 'first-estimate';
    const mine = new Y.Doc();
    const note = new Y.Text('ab');
    const inserts = 220_000;
    mine.getMap('notes').set('n', note);
    mine.transact(() => {
      for (let i = 0; i < inserts; i += 1) {
        note.insert(1, 'x');
      }
    });
    const update = Y.encodeStateAsUpdate(mine);
    expect(update.length).toBeLessThan(MAX_PLAN_BYTES / 2);
    expect(growthOf(update, Y.decodeUpdate(update), [])).toBeGreaterThan(MAX_PLAN_BYTES);
    const a = await join(doc, DEV_A, mine);
    await until(async () => (await stateBytes(doc)) > 0, 'the upload to be stored', 30_000);
    const c = await join(doc, DEV_C);
    expect(noteOf(c).length).toBe(inserts + 2);
    await closeAll(a, c);
  });

  it('refuses a first upload that is too large in truth', async () => {
    const doc = 'first-too-large';
    const mine = new Y.Doc();
    mine.getMap('actions').set('big', { lbl: randomText(MAX_PLAN_BYTES + 1_000) });
    const a = await connectDoc(opener(doc, DEV_A), mine);
    expect(await a.closed).toEqual(PLAN_FULL);
    expect(await count(doc, 'updates')).toBe(0);
  });

  it('sends a first sync just under MAX_MESSAGE_BYTES', async () => {
    const doc = 'first-sync';
    const target = MAX_MESSAGE_BYTES - MIB;
    const a = await join(doc, DEV_A);
    const writes = Math.floor(target / MIB);
    Array.from({ length: writes }, (_, i) => writeMany(a, `m${i}-`, 1, MIB - 256));
    await until(async () => (await stateBytes(doc)) > target - 8 * 1024, 'every 1 MiB write to be stored', 30_000);
    const stored = await stateBytes(doc);
    expect(stored).toBeLessThanOrEqual(target);
    expect(stored).toBeGreaterThan(target - 8 * 1024);
    await closeAll(a);
    const started = Date.now();
    const c = await connectDoc(opener(doc, DEV_C));
    await within(c.synced, 20_000, 'the first sync');
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(actions(c).size).toBe(writes);
    await closeAll(c);
  });
});

describe('Room purge', () => {
  it('erases a plan: closes its sockets with 4410, keeps no history and one gone row for a day', async () => {
    const doc = 'purge-erase';
    const a = await join(doc, DEV_A);
    actions(a).set('a1', { lbl: 'one' });
    await until(async () => (await count(doc, 'updates')) === 1, 'a1 to be stored');
    expect(await alarmIn(doc)).not.toBeNull();
    expect(await stubOf(doc).purge()).toBe(1);
    expect(await a.closed).toEqual(PLAN_DELETED);
    expect(await tablesOf(doc)).toEqual(['gone']);
    expect(await goneRows(doc)).toBe(1);
    expect(await alarmIn(doc)).toBeGreaterThan(Date.now() + TOMBSTONE_KEEP_MS - 60_000);
    expect(await keysIn(doc)).toEqual([]);
  });

  it('a purge of a purged room closes what is open and keeps one gone row', async () => {
    const doc = 'purge-twice';
    expect(await stubOf(doc).purge()).toBe(0);
    expect(await stubOf(doc).purge()).toBe(0);
    expect(await tablesOf(doc)).toEqual(['gone']);
    expect(await goneRows(doc)).toBe(1);
  });

  it('refuses a WebSocket to a purged room with 4410, also after eviction, and creates no tables', async () => {
    const doc = 'purge-refuse';
    const a = await join(doc, DEV_A);
    expect(await stubOf(doc).purge()).toBe(1);
    await a.closed;
    const logged = vi.spyOn(console, 'error');
    const late = await connectDoc(opener(doc, DEV_B));
    expect(await late.closed).toEqual(PLAN_DELETED);
    await evictDurableObject(stubOf(doc));
    const cold = await connectDoc(routed(doc, DEV_C));
    expect(await cold.closed).toEqual(PLAN_DELETED);
    expect(await tablesOf(doc)).toEqual(['gone']);
    expect(logged.mock.calls.filter((call) => String(call[0]).startsWith(`Room ${doc}`))).toEqual([]);
    logged.mockRestore();
  });

  it('a room erased with its account says 4402 to open, late and cold sockets, and 4410 once its plan is deleted forever', async () => {
    const doc = 'purge-account';
    const a = await join(doc, DEV_A);
    actions(a).set('a1', { lbl: 'one' });
    await until(async () => (await count(doc, 'updates')) === 1, 'a1 to be stored');
    expect(await stubOf(doc).purge('account')).toBe(1);
    expect(await a.closed).toEqual(SYNC_LAPSED);
    expect(await tablesOf(doc)).toEqual(['gone']);
    expect(await (await connectDoc(opener(doc, DEV_B))).closed).toEqual(SYNC_LAPSED);
    await evictDurableObject(stubOf(doc));
    expect(await (await connectDoc(routed(doc, DEV_C))).closed).toEqual(SYNC_LAPSED);
    expect(await stubOf(doc).purge('account')).toBe(0);
    expect(await goneRows(doc)).toBe(1);
    expect(await stubOf(doc).purge('plan')).toBe(0);
    await evictDurableObject(stubOf(doc));
    expect(await (await connectDoc(routed(doc, DEV_C))).closed).toEqual(PLAN_DELETED);
  });

  it('closes a socket it missed with 4402 on its next message once the account is erased', async () => {
    const doc = 'purge-account-receive';
    const a = await join(doc, DEV_A);
    await runInDurableObject(stubOf(doc), async (room: Room) => {
      vi.spyOn(room, 'getConnections').mockReturnValueOnce([]);
      return room.purge('account');
    });
    actions(a).set('a1', { lbl: 'late' });
    expect(await a.closed).toEqual(SYNC_LAPSED);
  });

  it('a room an earlier version erased says 4410, and 4402 after the repeated erase of its account', async () => {
    const doc = 'purge-earlier';
    await runInDurableObject(stubOf(doc), (_room, state) => {
      state.storage.sql.exec('CREATE TABLE gone (at INTEGER NOT NULL)');
      state.storage.sql.exec('INSERT INTO gone (at) VALUES (1)');
    });
    await evictDurableObject(stubOf(doc));
    expect(await (await connectDoc(routed(doc, DEV_A))).closed).toEqual(PLAN_DELETED);
    expect(await stubOf(doc).purge('account')).toBe(0);
    await evictDurableObject(stubOf(doc));
    expect(await (await connectDoc(routed(doc, DEV_A))).closed).toEqual(SYNC_LAPSED);
    expect(await goneRows(doc)).toBe(1);
  });

  it('a room that was never purged opens and has no gone table', async () => {
    const doc = 'purge-never';
    const a = await join(doc, DEV_A);
    expect(await tablesOf(doc)).toEqual(['revoked', 'snapshot', 'updates']);
    await closeAll(a);
  });

  it('closes an open socket with 4410 on its next message once the room is gone', async () => {
    const doc = 'purge-receive';
    const a = await join(doc, DEV_A);
    const purged = await runInDurableObject(stubOf(doc), async (room: Room) => {
      vi.spyOn(room, 'getConnections').mockReturnValueOnce([]);
      return room.purge();
    });
    expect(purged).toBe(0);
    actions(a).set('a1', { lbl: 'late' });
    expect(await a.closed).toEqual(PLAN_DELETED);
    expect(await tablesOf(doc)).toEqual(['gone']);
  });

  it('a live room reads the tombstone once per wake, not on every message', async () => {
    const doc = 'purge-read-once';
    const a = await join(doc, DEV_A);
    actions(a).set('a1', { lbl: 'one' });
    await until(async () => (await count(doc, 'updates')) === 1, 'a1 to be stored');
    await runInDurableObject(stubOf(doc), (_room, state) => {
      state.storage.sql.exec('CREATE TABLE gone (at INTEGER NOT NULL)');
      state.storage.sql.exec('INSERT INTO gone (at) VALUES (1)');
    });
    actions(a).set('a2', { lbl: 'two' });
    await until(async () => (await count(doc, 'updates')) === 2, 'a2 to be stored');
    await closeAll(a);
    await evictDurableObject(stubOf(doc));
    const cold = await connectDoc(routed(doc, DEV_B));
    expect(await cold.closed).toEqual(PLAN_DELETED);
  });

  it('the alarm of a purged room removes the last row, and a room purged before this version gets that alarm with the next purge', async () => {
    const doc = 'purge-alarm';
    expect(await stubOf(doc).purge()).toBe(0);
    await runInDurableObject(stubOf(doc), async (_room, state) => state.storage.deleteAlarm());
    expect(await stubOf(doc).purge()).toBe(0);
    await evictDurableObject(stubOf(doc));
    expect(await runDurableObjectAlarm(stubOf(doc))).toBe(true);
    expect(await tablesOf(doc)).toEqual([]);
    expect(await keysIn(doc)).toEqual([]);
    expect(await alarmIn(doc)).toBeNull();
    const late = await connectDoc(opener(doc, DEV_B));
    expect(await late.closed).toEqual(PLAN_DELETED);
    expect(await tablesOf(doc)).toEqual([]);
  });

  it('closing or restoring a device in a purged room does nothing', async () => {
    const doc = 'purge-devices';
    expect(await stubOf(doc).purge()).toBe(0);
    expect(await stubOf(doc).closeDevice(DEV_A)).toBe(0);
    await stubOf(doc).restoreDevice(DEV_A);
    expect(await tablesOf(doc)).toEqual(['gone']);
  });
});

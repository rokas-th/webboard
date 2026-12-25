import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { randomBase64url } from '../src/auth';
import type { Room } from '../src/room';
import type { Space } from '../src/space';
import type { Span } from '../src/spans';
import type { TestClient } from './client';
import {
  answered,
  at,
  claimed,
  closeClients,
  connect,
  DAY,
  guest,
  hold,
  invite,
  originalSpace,
  type Person,
  refused,
  send,
  type Share,
  share,
  storedTitle,
  subscriber,
  view,
} from './sharing';

interface Page {
  members: { id: string; name: string; removed: boolean }[];
  authors: { member: string; spans: Span[] }[];
  from: number;
  next: number;
  more: boolean;
}

interface Row {
  id: number;
  member: string;
  inserts: string;
  deletes: string;
  truncated: number;
}

const READ = { method: 'GET' };

async function page(who: Person, after = 0): Promise<Page> {
  const body = await answered(at(who, '/authors?after=' + after), { ...READ, token: who.token });
  expect(Object.keys(body).sort()).toEqual(['authors', 'from', 'members', 'more', 'next']);
  return body as unknown as Page;
}

function act(client: TestClient, ...ids: string[]): void {
  ids.forEach((id) => client.ydoc.getMap('actions').set(id, { id }));
}

function authorOf(read: Page, ydoc: Y.Doc, action: string): string | undefined {
  const place = ydoc.getMap('actions')._map.get(action)?.id;
  if (place === undefined) {
    throw new Error(`The document has no action ${action}`);
  }
  return read.authors.find(({ spans }) => spans.some(([client, clock, length]) => client === place.client && clock <= place.clock && place.clock < clock + length))?.member;
}

function stored(room: string): Promise<Row[]> {
  return runInDurableObject(env.Room.getByName(room), (_room, state) =>
    state.storage.sql.exec('SELECT id, member, inserts, deletes, truncated FROM authors ORDER BY id').toArray(),
  ) as Promise<unknown> as Promise<Row[]>;
}

function put(room: string, rows: readonly Omit<Row, 'id'>[]): Promise<void> {
  return runInDurableObject(env.Room.getByName(room), (_room, state) =>
    rows.forEach(({ member, inserts, deletes, truncated }) =>
      state.storage.sql.exec('INSERT INTO authors (member, at, inserts, deletes, truncated) VALUES (?, 0, ?, ?, ?)', member, inserts, deletes, truncated),
    ),
  );
}

const row = (member: string, spans: readonly Span[], more: Partial<Row> = {}): Omit<Row, 'id'> => ({
  member,
  inserts: JSON.stringify(spans),
  deletes: '[]',
  truncated: 0,
  ...more,
});

async function sharedAndFilled(): Promise<{ owner: Share; ownerClient: TestClient }> {
  const owner = await share((await subscriber()).token);
  const plan = new Y.Doc();
  ['a1', 'a2'].forEach((id) => plan.getMap('actions').set(id, { id }));
  const ownerClient = await connect(owner, owner.room, plan);
  await vi.waitFor(async () => expect((await stored(owner.room)).map(({ id }) => id)).toEqual([1]));
  return { owner, ownerClient };
}

const settled = (room: string, updates: number): Promise<void> => vi.waitFor(async () => expect(await storedTitle(room)).toMatchObject({ updates }));

const spansOf = async (room: string): Promise<{ member: string; inserts: Span[]; deletes: Span[] }[]> =>
  (await stored(room)).slice(1).map(({ member, inserts, deletes }) => ({ member, inserts: JSON.parse(inserts), deletes: JSON.parse(deletes) }));

const arrived = (client: TestClient, id: string): Promise<void> => vi.waitFor(() => expect(client.ydoc.getMap('actions').has(id)).toBe(true));

describe('the authors of a shared plan', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeClients();
  });

  it('are the same for the owner, an editor and a viewer, and leave out what the plan held before', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const dana = await guest(owner, 'viewer', 'Dana');
    const editor = await connect(ben, owner.room);
    act(editor, 'b1');
    await arrived(ownerClient, 'b1');
    act(ownerClient, 'a3');
    await arrived(editor, 'a3');
    act(editor, 'b2');
    await arrived(ownerClient, 'b2');
    const read = await page(owner);
    expect(await page(ben)).toEqual(read);
    expect(await page(dana)).toEqual(read);
    expect(read).toMatchObject({ from: 0, more: false });
    expect(read.members).toEqual([
      { id: owner.memberId, name: 'Mira', removed: false },
      { id: ben.memberId, name: 'Ben', removed: false },
      { id: dana.memberId, name: 'Dana', removed: false },
    ]);
    expect(['a1', 'a2', 'a3', 'b1', 'b2'].map((id) => authorOf(read, ownerClient.ydoc, id))).toEqual([
      undefined,
      undefined,
      owner.memberId,
      ben.memberId,
      ben.memberId,
    ]);
    expect(await page(owner, read.next)).toEqual({ ...read, authors: [], from: read.next });
  });

  it('name an editor for everything they did offline', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const offline = new Y.Doc();
    ['b1', 'b2', 'b3'].forEach((id) => offline.getMap('actions').set(id, { id }));
    await connect(ben, owner.room, offline);
    await arrived(ownerClient, 'b3');
    const read = await page(owner);
    expect(read.authors).toEqual([{ member: ben.memberId, spans: [[offline.clientID, 0, 3]] }]);
  });

  it('are empty while nobody has opened the shared plan', async () => {
    const owner = await share((await originalSpace()).token);
    expect(await page(owner)).toEqual({ members: [{ id: owner.memberId, name: 'Mira', removed: false }], authors: [], from: 0, next: 0, more: false });
  });

  it('are refused to everyone who may not see the shared plan', async () => {
    const original = await originalSpace();
    const owner = await share(original.token);
    const other = await share(original.token);
    const ben = await guest(owner, 'editor');
    const phone = await claimed((await invite(ben, { kind: 'device' })).code, 'Phone');
    const path = at(owner, '/authors?after=0');
    await refused(path, { ...READ, token: other.token }, 403, 'wrong_share');
    await refused(path, { ...READ, token: original.token }, 403, 'wrong_share');
    await refused(path, { ...READ, token: owner.shareId + '.' + randomBase64url(32) }, 401, 'unauthorized');
    await refused(path, READ, 401, 'unauthorized');
    await refused(path, { token: owner.token }, 405, 'not_found');
    await answered(at(owner, '/devices/' + phone.deviceId), { method: 'DELETE', token: owner.token });
    await refused(path, { ...READ, token: phone.token }, 403, 'revoked');
    await answered(at(owner, '/members/' + ben.memberId), { method: 'DELETE', token: owner.token });
    await refused(path, { ...READ, token: ben.token }, 403, 'access_ended');
    expect((await send(at(owner), { method: 'DELETE', token: owner.token })).status).toBe(204);
    await refused(path, { ...READ, token: owner.token }, 410, 'share_ended');
  });

  it('are refused without a row to start after', async () => {
    const owner = await share((await originalSpace()).token);
    for (const query of ['', '?after=', '?after=-1', '?after=x', '?after=1.5', '?after=' + '1'.repeat(16)]) {
      await refused(at(owner, '/authors' + query), { ...READ, token: owner.token }, 400, 'bad_request');
    }
    expect(await page(owner, 999_999_999_999_999)).toMatchObject({ from: 0, next: 0 });
  });

  it('keep the name of a removed person and follow a new name', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    act(await connect(ben, owner.room), 'b1');
    await arrived(ownerClient, 'b1');
    await answered(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { name: 'Benno' } });
    await answered(at(owner, '/members/' + ben.memberId), { method: 'DELETE', token: owner.token });
    const read = await page(owner);
    expect(read.members).toContainEqual({ id: ben.memberId, name: 'Benno', removed: true });
    expect(authorOf(read, ownerClient.ydoc, 'b1')).toBe(ben.memberId);
  });

  it('stay readable while the subscription of the owner is lapsed', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    await hold(account.account, Date.now() - 2 * DAY);
    await refused(at(owner, '/ticket'), { token: owner.token }, 402, 'lapsed');
    expect(await page(owner)).toMatchObject({ authors: [] });
  });

  it('come in pages of 2 000 rows', async () => {
    const { owner } = await sharedAndFilled();
    await put(owner.room, Array.from({ length: 4_100 }, (_, index) => row(owner.memberId, [[7, 2 * index, 1]])));
    const first = await page(owner);
    const second = await page(owner, first.next);
    const third = await page(owner, second.next);
    expect([first, second, third].map(({ from, next, more }) => ({ from, next, more }))).toEqual([
      { from: 0, next: 2_000, more: true },
      { from: 2_000, next: 4_000, more: true },
      { from: 4_000, next: 4_101, more: false },
    ]);
    const spans = [first, second, third].flatMap(({ authors }) => authors.flatMap((author) => author.spans));
    expect(spans).toEqual(Array.from({ length: 4_100 }, (_, index) => [7, 2 * index, 1]));
  });

  it('come in smaller pages when the rows are large', async () => {
    const { owner } = await sharedAndFilled();
    const scattered = (client: number): Span[] => Array.from({ length: 5_000 }, (_, index) => [client, 100_000 + 2 * index, 1]);
    const size = JSON.stringify(scattered(10)).length;
    await put(owner.room, Array.from({ length: 12 }, (_, index) => row(owner.memberId, scattered(10 + index))));
    const first = await page(owner);
    const held = Math.floor(524_288 / size) + 1;
    expect(held).toBeLessThan(12);
    expect(first).toMatchObject({ next: 1 + held, more: true });
    const second = await page(owner, first.next);
    expect(second).toMatchObject({ from: 1 + held, next: 13, more: false });
    expect(first.authors[0].spans.length + second.authors[0].spans.length).toBe(60_000);
  });

  it('start again for a reader who is ahead of the room', async () => {
    const { owner } = await sharedAndFilled();
    await put(owner.room, [row(owner.memberId, [[7, 0, 1]])]);
    expect(await page(owner, 2)).toMatchObject({ from: 2, next: 2, more: false, authors: [] });
    expect(await page(owner, 3)).toMatchObject({ from: 0, next: 2, more: false, authors: [{ member: owner.memberId, spans: [[7, 0, 1]] }] });
  });

  it('are read from rows of the server before this one', async () => {
    const { owner } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    await put(owner.room, [
      row(ben.memberId, [[7, 0, 1], [7, 1, 1], [8, 4, 2]]),
      row(owner.memberId, []),
      row(ben.memberId, [], { truncated: 1 }),
      row(ben.memberId, [], { deletes: '[[7,0,1]]' }),
      row(ben.memberId, [[7, 2, 3]]),
      row(owner.memberId, [[9, 0, 1]]),
      row(owner.memberId, [], { truncated: 1 }),
    ]);
    await evictDurableObject(env.Room.getByName(owner.room));
    expect(await page(owner)).toMatchObject({
      authors: [
        { member: ben.memberId, spans: [[7, 0, 5], [8, 4, 2]] },
        { member: owner.memberId, spans: [[9, 0, 1]] },
      ],
      next: 8,
      more: false,
    });
  });

  it('never name a person who is missing from the list of people', async () => {
    const { owner } = await sharedAndFilled();
    const { code } = await invite(owner, { kind: 'person', name: 'Dana', role: 'editor' });
    await runInDurableObject(env.Space.getByName(owner.shareId), (space: Space) => {
      vi.spyOn(space.rooms, 'authors').mockImplementationOnce(async () => {
        const dana = await claimed(code);
        return { authors: [{ member: dana.memberId, spans: [[7, 0, 1]] }], from: 0, next: 2, more: false };
      });
    });
    const read = await page(owner);
    expect(read.authors).toHaveLength(1);
    expect(read.members.map(({ id }) => id)).toContain(read.authors[0].member);
  });

  it('are given to one device 120 times in 10 minutes', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'viewer');
    for (const _read of Array.from({ length: 120 })) {
      await page(ben);
    }
    const limited = await send(at(ben, '/authors?after=0'), { ...READ, token: ben.token });
    expect({ status: limited.status, body: await limited.json() }).toEqual({
      status: 429,
      body: { error: 'rate_limited', message: 'Names were read too often.' },
    });
    const wait = Number(limited.headers.get('Retry-After'));
    expect(wait).toBeGreaterThan(500);
    expect(wait).toBeLessThanOrEqual(600);
    await page(owner);
    expect(await view(ben)).toMatchObject({ role: 'viewer' });
    const later = Date.now() + wait * 1000;
    vi.spyOn(Date, 'now').mockReturnValue(later);
    await page(ben);
  });

  it('keep one row for text typed key by key, and for keys that delete', async () => {
    const { owner } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    const note = editor.ydoc.getText('note');
    [...'Foundation'].forEach((key, index) => note.insert(index, key));
    note.delete(9, 1);
    note.delete(8, 1);
    await settled(owner.room, 13);
    const client = editor.ydoc.clientID;
    expect(await spansOf(owner.room)).toEqual([{ member: ben.memberId, inserts: [[client, 0, 10]], deletes: [[client, 8, 2]] }]);
    expect((await page(owner)).authors).toEqual([{ member: ben.memberId, spans: [[client, 0, 10]] }]);
  });

  it('reach a reader who already has the first part of a joined row', async () => {
    const { owner } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    act(editor, 'b1', 'b2');
    await settled(owner.room, 3);
    const early = await page(owner);
    act(editor, 'b3', 'b4');
    await settled(owner.room, 5);
    const late = await page(owner, early.next);
    expect(late.from).toBe(early.next);
    expect(late.next).toBeGreaterThan(early.next);
    expect(['b1', 'b2'].map((id) => authorOf(early, editor.ydoc, id))).toEqual([ben.memberId, ben.memberId]);
    expect(['b1', 'b2', 'b3', 'b4'].map((id) => authorOf(late, editor.ydoc, id))).toEqual(Array(4).fill(ben.memberId));
  });

  it('take no row for content the room already has, and join across it', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    act(editor, 'b1');
    await arrived(ownerClient, 'b1');
    ownerClient.push(Y.encodeStateAsUpdate(ownerClient.ydoc));
    await settled(owner.room, 3);
    act(editor, 'b2');
    await settled(owner.room, 4);
    expect(await spansOf(owner.room)).toEqual([{ member: ben.memberId, inserts: [[editor.ydoc.clientID, 0, 2]], deletes: [] }]);
  });

  function waitingFor(next: TestClient, own: TestClient): Uint8Array {
    const ahead = new Y.Doc();
    Y.applyUpdate(ahead, Y.encodeStateAsUpdate(next.ydoc));
    ahead.clientID = next.ydoc.clientID;
    ahead.getText('note').insert(0, 'F');
    const forged = new Y.Doc();
    Y.applyUpdate(forged, Y.encodeStateAsUpdate(ahead));
    forged.clientID = own.ydoc.clientID;
    forged.getText('note').insert(1, 'x');
    forged.getMap('actions').set('b1', { id: 'b1' });
    return Y.encodeStateAsUpdate(forged, Y.encodeStateVector(ahead));
  }

  const hasAction = (room: string, id: string): Promise<boolean> =>
    runInDurableObject(env.Room.getByName(room), (instance: Room) => instance.document.getMap('actions').has(id));

  it('do not name a person for a change of someone else that waited for theirs', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    const waiting = waitingFor(ownerClient, editor);
    editor.push(waiting);
    await settled(owner.room, 2);
    editor.push(waiting);
    await settled(owner.room, 3);
    expect(await hasAction(owner.room, 'b1')).toBe(false);
    ownerClient.ydoc.getText('note').insert(0, 'F');
    await settled(owner.room, 4);
    expect(await hasAction(owner.room, 'b1')).toBe(true);
    await arrived(ownerClient, 'b1');
    const read = await page(owner);
    expect(authorOf(read, ownerClient.ydoc, 'b1')).toBeUndefined();
    expect(read.authors).toEqual([{ member: owner.memberId, spans: [[ownerClient.ydoc.clientID, 2, 1]] }]);
    expect((await stored(owner.room)).map(({ member, truncated }) => [member, truncated])).toEqual([
      [owner.memberId, 0],
      [ben.memberId, 1],
      [owner.memberId, 0],
    ]);
  });

  it('do not name a person whose computer passes on a change that was waiting in the room', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    editor.push(waitingFor(ownerClient, editor));
    await settled(owner.room, 2);
    ownerClient.close();
    await ownerClient.closed;
    const holding = await connect(owner, owner.room, ownerClient.ydoc);
    expect(holding.ydoc.store.pendingStructs).not.toBeNull();
    holding.close();
    await holding.closed;
    ownerClient.ydoc.getText('note').insert(0, 'F');
    await connect(owner, owner.room, ownerClient.ydoc);
    await vi.waitFor(async () => expect(await hasAction(owner.room, 'b1')).toBe(true));
    const read = await page(owner);
    expect(read.authors).toEqual([{ member: owner.memberId, spans: [[ownerClient.ydoc.clientID, 2, 1]] }]);
  });

  it('do not name a person for a deletion of someone else that waited for their change', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    const ahead = new Y.Doc();
    Y.applyUpdate(ahead, Y.encodeStateAsUpdate(ownerClient.ydoc));
    ahead.clientID = ownerClient.ydoc.clientID;
    ahead.getText('note').insert(0, 'F');
    const written = Y.encodeStateVector(ahead);
    ahead.getText('note').delete(0, 1);
    const waiting = Y.encodeStateAsUpdate(ahead, written);
    editor.push(waiting);
    await settled(owner.room, 2);
    editor.push(waiting);
    await settled(owner.room, 3);
    ownerClient.ydoc.getText('note').insert(0, 'F');
    await settled(owner.room, 4);
    expect((await stored(owner.room)).slice(1).map(({ member, inserts, deletes, truncated }) => ({ member, inserts, deletes, truncated }))).toEqual([
      { member: ben.memberId, inserts: '[]', deletes: '[]', truncated: 1 },
      { member: owner.memberId, inserts: JSON.stringify([[ownerClient.ydoc.clientID, 2, 1]]), deletes: '[]', truncated: 0 },
    ]);
  });

  it('do not join across the change of another person', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    act(editor, 'b1');
    await arrived(ownerClient, 'b1');
    act(ownerClient, 'a3');
    await arrived(editor, 'a3');
    act(editor, 'b2');
    await arrived(ownerClient, 'b2');
    expect((await spansOf(owner.room)).map(({ member }) => member)).toEqual([ben.memberId, owner.memberId, ben.memberId]);
    const read = await page(owner);
    expect(['b1', 'a3', 'b2'].map((id) => authorOf(read, editor.ydoc, id))).toEqual([ben.memberId, owner.memberId, ben.memberId]);
    ownerClient.ydoc.getMap('actions').delete('a1');
    await settled(owner.room, 5);
    expect((await spansOf(owner.room)).map(({ member }) => member)).toEqual([ben.memberId, owner.memberId, ben.memberId, owner.memberId]);
    expect(authorOf(await page(owner), editor.ydoc, 'b2')).toBe(ben.memberId);
  });

  it('never join what the plan held before', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    act(ownerClient, 'a3');
    act(ownerClient, 'a4');
    await settled(owner.room, 3);
    const client = ownerClient.ydoc.clientID;
    expect((await stored(owner.room)).map(({ id, inserts }) => [id, inserts])).toEqual([
      [1, JSON.stringify([[client, 0, 2]])],
      [3, JSON.stringify([[client, 2, 2]])],
    ]);
  });

  it('join a row of the server before this one, but not one it could not describe', async () => {
    const { owner } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    const client = editor.ydoc.clientID;
    await put(owner.room, [row(ben.memberId, [], { truncated: 1 })]);
    editor.ydoc.getMap('actions').delete('a1');
    await settled(owner.room, 2);
    act(editor, 'b1');
    await settled(owner.room, 3);
    expect((await stored(owner.room)).map(({ id, truncated }) => [id, truncated])).toEqual([[1, 0], [2, 1], [3, 0], [4, 0]]);
    await put(owner.room, [row(ben.memberId, [[5, 0, 1], [5, 1, 1], [client, 0, 1]])]);
    act(editor, 'b2');
    await settled(owner.room, 4);
    expect((await stored(owner.room)).at(-1)).toMatchObject({ id: 6, inserts: JSON.stringify([[5, 0, 2], [client, 0, 2]].toSorted(([a], [b]) => a - b)) });
    expect(await stored(owner.room)).toHaveLength(5);
  });

  it('do not join into a row that would be too large to describe', async () => {
    const { owner } = await sharedAndFilled();
    const ben = await guest(owner, 'editor');
    const editor = await connect(ben, owner.room);
    act(editor, 'b1');
    await settled(owner.room, 2);
    const scattered = JSON.stringify(Array.from({ length: 6_000 }, (_, index) => [5, 100_000 + 2 * index, 1]));
    const deletes = scattered.slice(0, scattered.lastIndexOf(',[', 65_535)) + ']';
    await put(owner.room, [row(ben.memberId, [[editor.ydoc.clientID, 0, 1]], { deletes })]);
    editor.ydoc.getMap('actions').set('b1', { again: true });
    await settled(owner.room, 3);
    const rows = await stored(owner.room);
    expect(rows.map(({ id, truncated }) => [id, truncated])).toEqual([[1, 0], [2, 0], [3, 0], [4, 0]]);
    expect(rows[2].deletes).toBe(deletes);
    expect(rows[3].inserts).toBe(JSON.stringify([[editor.ydoc.clientID, 1, 1]]));
  });

  async function compacted(owner: Share, client: TestClient): Promise<Row[]> {
    act(client, 'last');
    await vi.waitFor(async () => expect((await stored(owner.room)).at(-1)?.member).toBe(owner.memberId));
    expect(await runDurableObjectAlarm(env.Room.getByName(owner.room))).toBe(true);
    expect(await storedTitle(owner.room)).toMatchObject({ updates: 0 });
    return stored(owner.room);
  }

  it('keep every row below the limits, however many ids are used up', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    await put(owner.room, [row('memberBBBBB', [[7, 0, 1]])]);
    await runInDurableObject(env.Room.getByName(owner.room), (_room, state) => {
      state.storage.sql.exec("UPDATE sqlite_sequence SET seq = 50000 WHERE name = 'authors'");
    });
    expect((await compacted(owner, ownerClient)).map(({ id }) => id)).toEqual([1, 2, 50_001]);
  });

  it('keep the newest 20 000 rows', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    await put(owner.room, Array.from({ length: 20_005 }, (_, index) => row('memberBBBBB', [[7, 2 * index, 1]])));
    const kept = await compacted(owner, ownerClient);
    expect([kept.length, kept[0].id, kept.at(-1)?.id]).toEqual([20_000, 8, 20_007]);
  });

  it('keep the newest 16 MB', async () => {
    const { owner, ownerClient } = await sharedAndFilled();
    const spans = JSON.stringify(Array.from({ length: 4_000 }, (_, index) => [7, 100_000 + 2 * index, 1]));
    await put(owner.room, Array.from({ length: 400 }, () => row('memberBBBBB', [], { deletes: spans })));
    const kept = await compacted(owner, ownerClient);
    const size = kept.reduce((sum, { inserts, deletes }) => sum + inserts.length + deletes.length, 0);
    expect(size).toBeLessThanOrEqual(16 * 1024 * 1024);
    expect(size + spans.length + 2).toBeGreaterThan(16 * 1024 * 1024);
    expect(kept.at(-1)?.id).toBe(402);
  });

  it('do not exist in a room that is not shared', async () => {
    const refusal = await runInDurableObject(env.Room.getByName(randomBase64url(8)), (room: Room) =>
      room.authors(0).then(
        () => 'answered',
        (error: unknown) => String(error),
      ),
    );
    expect(refusal).toContain('is not a share room and has no authors');
  });
});

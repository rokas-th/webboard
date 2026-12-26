import { exports } from 'cloudflare:workers';
import { env, runInDurableObject } from 'cloudflare:test';
import { afterEach, expect, it } from 'vitest';
import * as Y from 'yjs';
import { AuthorBook, parseAuthors } from '../../src/sync/authors';
import type { ProviderFactory, ProviderStatus } from '../../src/sync/provider';
import { readBack, unsentIn } from '../../src/sync/readBack';
import { fillShare, holds, stopShare, type Ended, type FlowClock, type ReadRoom } from '../../src/sync/shareFlow';
import { randomBase64url } from '../src/auth';
import type { Room } from '../src/room';
import type { Space } from '../src/space';
import { connectDoc, type TestClient } from './client';

const HOST = 'webboard.rokass.org';
const ORIGIN = 'https://' + HOST;
const DAY = 86_400_000;
const POLL = { timeout: 10_000 };

type Json = Record<string, unknown>;

interface Holder {
  shareId: string;
  memberId: string;
  token: string;
}

interface Home {
  room: string;
  token: string;
  plan: string;
  local: Y.Doc;
}

let addresses = 0;
const open: TestClient[] = [];

const clock: FlowClock = { now: () => Date.now(), wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) };

function send(method: string, path: string, token: string | null, body?: unknown): Promise<Response> {
  addresses += 1;
  const headers = new Headers({ 'CF-Connecting-IP': 'share-client-' + addresses, 'Content-Type': 'application/json' });
  if (token !== null) {
    headers.set('Authorization', 'Bearer ' + token);
  }
  return exports.default.fetch(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }));
}

async function ask(method: string, path: string, token: string | null, body?: unknown): Promise<{ status: number; body: Json }> {
  const response = await send(method, path, token, body);
  const answer: Json = await response.json();
  return { status: response.status, body: answer };
}

async function good(method: string, path: string, token: string | null, body?: unknown): Promise<Json> {
  const answer = await ask(method, path, token, body);
  expect(answer).toMatchObject({ status: 200 });
  return answer.body;
}

const upgrade = (room: string, ticket: string): Promise<Response> =>
  exports.default.fetch(new Request(`${ORIGIN}/parties/room/${room}?ticket=${encodeURIComponent(ticket)}`, { headers: { Upgrade: 'websocket' } }));

const workerFactory: ProviderFactory = (host, room, ydoc, params) => {
  expect(host).toBe(HOST);
  const status: ((s: { status: ProviderStatus }) => void)[] = [];
  const synced: ((on: boolean) => void)[] = [];
  const closed: ((ev: { code: number; reason: string }) => void)[] = [];
  let client: TestClient | null = null;
  function on(e: 'status', cb: (s: { status: ProviderStatus }) => void): void;
  function on(e: 'synced', cb: (on: boolean) => void): void;
  function on(e: 'connection-close', cb: (ev: { code: number; reason: string }) => void): void;
  function on(e: 'custom-message', cb: (message: string) => void): void;
  function on(...[e, cb]: ['status', (s: { status: ProviderStatus }) => void] | ['synced', (on: boolean) => void] | ['connection-close', (ev: { code: number; reason: string }) => void] | ['custom-message', (message: string) => void]): void {
    if (e === 'status') {
      status.push(cb);
    } else if (e === 'synced') {
      synced.push(cb);
    } else if (e === 'connection-close') {
      closed.push(cb);
    }
  }
  const hangUp = (): void => client?.close();
  return {
    synced: false,
    on,
    disconnect: hangUp,
    destroy: hangUp,
    confirm: () => {
      throw new Error('This client asks no questions');
    },
    connect: async () => {
      const { ticket } = await params();
      client = await connectDoc(() => upgrade(room, ticket), ydoc);
      void client.closed.then((ev) => closed.forEach((cb) => cb(ev)));
      await client.synced;
      synced.forEach((cb) => cb(true));
    },
  };
};

const ownTicket = async (h: Home): Promise<string> => String((await good('POST', '/ticket', h.token, { doc: h.room })).ticket);

const shareTicket = async (who: Holder): Promise<string> => String((await good('POST', `/v1/shares/${who.shareId}/ticket`, who.token)).ticket);

async function join(room: string, ticket: string, ydoc: Y.Doc): Promise<TestClient> {
  const client = await connectDoc(() => upgrade(room, ticket), ydoc);
  open.push(client);
  await client.synced;
  return client;
}

const reader =
  (room: string, ticket: () => Promise<string>): ReadRoom =>
  (ms) =>
    readBack({ factory: workerFactory, host: HOST, room, ticket, ms }).done;

const roomHolds = (room: string, id: string): Promise<boolean> => runInDurableObject(env.Room.getByName(room), (instance: Room) => instance.document.getMap('actions').has(id));

async function home(): Promise<Home> {
  const made = await good('POST', '/v1/accounts', null, { device: { id: randomBase64url(8), name: 'Mac', app: 'webboard', platform: 'macos', channel: 'direct' } });
  const account = String(made.account);
  await runInDurableObject(env.Space.getByName(account), (space: Space) =>
    space.recordSource(
      { id: 'manual:tester', provider: 'manual', environment: 'production', plan: 'webboard.year', state: 'active', until: Date.now() + 300 * DAY, renews: false, providerRef: null, eventAt: Date.now() - 1000 },
      Date.now(),
    ),
  );
  const local = new Y.Doc();
  local.getMap('actions').set('a1', { n: 1 });
  const plan = randomBase64url(8);
  return { room: `${account}.${plan}`, token: String(made.token), plan, local };
}

const holder = (body: Json): Holder => ({ shareId: String(body.shareId), memberId: String(body.memberId), token: String(body.token) });

async function startShare(h: Home): Promise<{ owner: Holder; room: string; link: TestClient; steps: string[] }> {
  const owner = holder(await good('POST', '/v1/shares', h.token, { plan: h.plan, ownerName: 'Mira', deviceName: 'Mac' }));
  const room = `${owner.shareId}.${h.plan}`;
  const steps: string[] = [];
  let link: TestClient | null = null;
  await fillShare(h.local, {
    clock,
    connected: async () => {
      steps.push('connected');
      link = await join(room, await shareTicket(owner), h.local);
    },
    readShare: (ms) => {
      steps.push('read');
      return reader(room, () => shareTicket(owner))(ms);
    },
    mark: async () => void steps.push('mark'),
    shared: async () => void steps.push('shared'),
  });
  if (link === null) {
    throw new Error('the share has no link');
  }
  return { owner, room, link, steps };
}

async function invited(owner: Holder, name: string, role: 'editor' | 'viewer'): Promise<Holder> {
  const issued = await good('POST', `/v1/shares/${owner.shareId}/invites`, owner.token, { kind: 'person', name, role });
  return holder(await good('POST', '/v1/shares/claim', null, { code: issued.code, deviceName: 'Laptop' }));
}

afterEach(() => {
  open.splice(0).forEach((c) => c.close());
});

it('the client code and the test share one copy of yjs', () => {
  const local = new Y.Doc();
  local.getMap('actions').set('a1', {});
  local.getMap('notes').set('i1', new Y.Text('Hello'));
  expect(unsentIn(local, new Y.Doc())).toBe(2);
  const copy = new Y.Doc();
  Y.applyUpdate(copy, Y.encodeStateAsUpdate(local));
  expect(unsentIn(local, copy)).toBe(0);
});

it('shares a plan, lets an editor and a viewer in, changes a role, removes a person and stops', async () => {
  const h = await home();
  const own = await join(h.room, await ownTicket(h), h.local);
  const { owner, room, steps } = await startShare(h);
  expect(steps[0]).toBe('connected');
  expect(steps.slice(-3)).toEqual(['read', 'mark', 'shared']);
  expect(holds(await reader(room, () => shareTicket(owner))(10_000), Y.encodeStateAsUpdate(h.local))).toBe(true);

  const ben = await invited(owner, 'Ben', 'editor');
  const benDoc = new Y.Doc();
  const benLink = await join(room, await shareTicket(ben), benDoc);
  expect(benDoc.getMap('actions').has('a1')).toBe(true);
  benDoc.getMap('actions').set('b1', { n: 2 });
  await expect.poll(() => h.local.getMap('actions').has('b1'), POLL).toBe(true);
  await expect.poll(() => roomHolds(h.room, 'b1'), POLL).toBe(true);

  const dana = await invited(owner, 'Dana', 'viewer');
  const danaDoc = new Y.Doc();
  await join(room, await shareTicket(dana), danaDoc);
  danaDoc.getMap('actions').set('d1', { n: 3 });
  benDoc.getMap('actions').set('b-later', { n: 3 });
  await expect.poll(() => danaDoc.getMap('actions').has('b-later'), POLL).toBe(true);
  const seen = await reader(room, () => shareTicket(dana))(10_000);
  expect([seen.getMap('actions').has('b-later'), seen.getMap('actions').has('d1'), unsentIn(danaDoc, seen)]).toEqual([true, false, 1]);

  await good('PATCH', `/v1/shares/${owner.shareId}/members/${ben.memberId}`, owner.token, { role: 'viewer' });
  expect((await benLink.closed).code).toBe(4409);
  const benAgain = await join(room, await shareTicket(ben), benDoc);
  benDoc.getMap('actions').set('b2', { n: 4 });
  h.local.getMap('actions').set('a-later', { n: 4 });
  await expect.poll(() => benDoc.getMap('actions').has('a-later'), POLL).toBe(true);
  const without = await reader(room, () => shareTicket(ben))(10_000);
  expect([without.getMap('actions').has('a-later'), without.getMap('actions').has('b2'), unsentIn(benDoc, without)]).toEqual([true, false, 1]);

  await good('DELETE', `/v1/shares/${owner.shareId}/members/${ben.memberId}`, owner.token);
  expect((await benAgain.closed).code).toBe(4403);
  expect((await ask('POST', `/v1/shares/${owner.shareId}/ticket`, ben.token)).status).toBe(403);

  const order: string[] = [];
  const link = open[1];
  const how = await stopShare(h.local, {
    clock,
    readOwn: (ms) => {
      order.push('read');
      return reader(h.room, () => ownTicket(h))(ms);
    },
    ending: async () => void order.push('ending'),
    end: async (): Promise<Ended> => {
      order.push('end');
      const answer = await send('DELETE', `/v1/shares/${owner.shareId}`, h.token);
      expect([answer.status, await answer.text()]).toEqual([204, '']);
      return 'ended';
    },
    closed: async () => {
      order.push(String((await link.closed).code));
    },
    unmark: async () => void order.push('unmark'),
    forget: async () => void order.push('forget'),
  });
  expect([how, order]).toEqual(['ended', ['read', 'ending', 'end', '4410', 'unmark', 'forget']]);
  expect((await ask('POST', `/v1/shares/${owner.shareId}/ticket`, owner.token)).status).toBe(410);
  h.local.getMap('actions').set('a2', { n: 5 });
  await expect.poll(() => roomHolds(h.room, 'a2'), POLL).toBe(true);
  expect(own.errors).toEqual([]);
});

it('a share stopped before the read-back is adopted by a second start and finished', async () => {
  const h = await home();
  const first = holder(await good('POST', '/v1/shares', h.token, { plan: h.plan, ownerName: 'Mira', deviceName: 'Mac' }));
  const again = await ask('POST', '/v1/shares', h.token, { plan: h.plan, ownerName: 'Mira', deviceName: 'Mac' });
  expect(again).toMatchObject({ status: 409, body: { shareId: first.shareId } });
  const owner = holder(await good('POST', `/v1/shares/${first.shareId}/owner-device`, h.token, { deviceName: 'Mac' }));
  const room = `${owner.shareId}.${h.plan}`;
  await join(room, await shareTicket(owner), h.local);
  const steps: string[] = [];
  await fillShare(h.local, {
    clock,
    connected: async () => undefined,
    readShare: reader(room, () => shareTicket(owner)),
    mark: async () => void steps.push('mark'),
    shared: async () => void steps.push('shared'),
  });
  expect(steps).toEqual(['mark', 'shared']);
});

it('the client reads who made which change from the answer of the server', async () => {
  const h = await home();
  const { owner, room } = await startShare(h);
  const ben = await invited(owner, 'Ben', 'editor');
  const benDoc = new Y.Doc();
  ['b1', 'b2'].forEach((id) => benDoc.getMap('actions').set(id, { id }));
  await join(room, await shareTicket(ben), benDoc);
  await expect.poll(() => h.local.getMap('actions').has('b2'), POLL).toBe(true);
  h.local.getMap('actions').set('a2', { n: 2 });
  await expect.poll(() => benDoc.getMap('actions').has('a2'), POLL).toBe(true);
  await good('DELETE', `/v1/shares/${owner.shareId}/members/${ben.memberId}`, owner.token);
  const answer = await good('GET', `/v1/shares/${owner.shareId}/authors?after=0`, owner.token);
  const book = new AuthorBook(parseAuthors(answer, 'share_authors'));
  const nameOf = (id: string): string | null => {
    const place = h.local.getMap('actions')._map.get(id)?.id;
    if (place === undefined) {
      throw new Error(`The document has no action ${id}`);
    }
    const member = book.memberAt(place);
    return member === null ? null : `${member.name}${member.removed ? ' (removed)' : ''}`;
  };
  expect(['a1', 'a2', 'b1', 'b2'].map(nameOf)).toEqual([null, 'Mira', 'Ben (removed)', 'Ben (removed)']);
});

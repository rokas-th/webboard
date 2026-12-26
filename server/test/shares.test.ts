import { env, evictDurableObject, runDurableObjectAlarm, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import * as Y from 'yjs';
import { normalizeCode, randomBase64url, sha256Hex } from '../src/auth';
import { DIRECTORY_NAME } from '../src/directory';
import { isShareId, shareIdFrom, shareRoom } from '../src/places';
import { RETENTION_MS } from '../src/purchases';
import { ENDED_KEEP_MS } from '../src/share-list';
import type { Room } from '../src/room';
import { Space } from '../src/space';
import { connectDoc, type TestClient } from './client';
import { newDoc, roomExists } from './helpers';
import { takeRecorded } from './jurisdiction';
import {
  alarmOf,
  answered,
  at,
  type Call,
  claimed,
  clients,
  closeClients,
  connect,
  DAY,
  DEVICE_REMOVED,
  guest,
  hold,
  ID,
  invite,
  type Json,
  newAccount,
  ORIGIN,
  originalSpace,
  type Owner,
  type Person,
  person,
  PLAN_DELETED,
  refused,
  ROLE_CHANGED,
  rows,
  send,
  share,
  silence,
  storedTitle,
  subscriber,
  SYNC_LAPSED,
  ticket,
  title,
  TOKEN_SECRET,
  upgrade,
  view,
  write,
} from './sharing';

describe('shares', () => {
  afterEach(async () => {
    vi.restoreAllMocks();
    await closeClients();
  });

  it('gives a share an id that is neither an account id nor the original space', () => {
    const id = shareIdFrom(randomBase64url(8));
    expect(id).toMatch(/^s-[A-Za-z0-9_-]{11}$/);
    expect(id).not.toMatch(ID);
    expect(['space', randomBase64url(8), 's-' + randomBase64url(8).slice(2)].map(isShareId)).toEqual([false, false, false]);
    expect(() => shareIdFrom('short')).toThrow('is not a share id');
  });

  it('is created by a device of the original space and by an entitled account', async () => {
    for (const owner of [await originalSpace(), await subscriber()]) {
      const plan = newDoc();
      const response = await answered('/v1/shares', { token: owner.token, body: { plan, ownerName: 'Mira', deviceName: 'Mac' } });
      expect(Object.keys(response).sort()).toEqual(['deviceId', 'memberId', 'shareId', 'token']);
      const opened = person(response);
      expect(isShareId(opened.shareId)).toBe(true);
      expect(opened.token.split('.')).toEqual([opened.shareId, expect.stringMatching(TOKEN_SECRET)]);
      expect(await view(opened)).toEqual({
        plan,
        role: 'owner',
        members: [
          {
            id: opened.memberId,
            name: 'Mira',
            role: 'owner',
            devices: [{ id: opened.deviceId, name: 'Mac', lastSeenAt: expect.any(Number) }],
            removed: false,
          },
        ],
        invites: [],
      });
      expect(await rows(owner.account, `SELECT plan FROM shares WHERE id = '${opened.shareId}'`)).toEqual([{ plan }]);
      expect(await rows(opened.shareId, 'SELECT plan, owner_space, ended_at FROM share')).toEqual([
        { plan, owner_space: owner.account, ended_at: null },
      ]);
      expect(await rows(opened.shareId, 'SELECT token_hash FROM devices')).toEqual([
        { token_hash: await sha256Hex(opened.token.split('.')[1]) },
      ]);
    }
  });

  it('is refused for a lapsed account, an unknown token and a malformed request', async () => {
    const body = { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' };
    const lapsed = await newAccount();
    await refused('/v1/shares', { token: lapsed.token, body }, 402, 'lapsed');
    await refused('/v1/shares', { body }, 401, 'unauthorized');
    await refused('/v1/shares', { token: randomBase64url(32), body }, 401, 'unauthorized');
    await refused('/v1/shares', { token: randomBase64url(8) + '.' + randomBase64url(32), body }, 401, 'unauthorized');
    const { token } = await originalSpace();
    await refused('/v1/shares', { token, body: { ...body, plan: 'x.y' } }, 400, 'bad_request');
    await refused('/v1/shares', { token, body: { ...body, ownerName: ' ' } }, 400, 'bad_request');
    await refused('/v1/shares', { token, body: { plan: body.plan } }, 400, 'bad_request');
    const { token: shareToken } = await share(token);
    await refused('/v1/shares', { token: shareToken, body }, 401, 'unauthorized');
  });

  it('leaves nothing behind that works when creating it fails half way', async () => {
    const owner = await subscriber();
    const asked: string[] = [];
    vi.spyOn(Space.prototype, 'createShare').mockImplementation(async ({ shareId }) => {
      asked.push(shareId);
      throw new Error('create failed');
    });
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await refused('/v1/shares', { token: owner.token, body: { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' } }, 500, 'internal');
    expect(logged).toHaveBeenCalledWith('Worker: POST /v1/shares failed', expect.objectContaining({ message: 'create failed' }));
    expect(await rows(owner.account, 'SELECT id FROM shares')).toEqual([]);
    expect(asked).toHaveLength(1);
    expect(await rows(asked[0], 'SELECT ended_at FROM share')).toEqual([{ ended_at: expect.any(Number) }]);
  });

  it('lets an invited person claim, get a ticket and open the room', async () => {
    const owner = await share((await originalSpace()).token);
    const { code, id } = await invite(owner, { kind: 'person', name: 'Dana', role: 'editor' });
    expect((await view(owner)).invites).toEqual([
      { id, kind: 'person', role: 'editor', name: 'Dana', member: null, expiresAt: expect.any(Number) },
    ]);
    const answer = await answered('/v1/shares/claim', { body: { code: code.toLowerCase().replaceAll('-', ' '), deviceName: 'Laptop', name: 'Mira' } });
    expect(Object.keys(answer).sort()).toEqual(['deviceId', 'memberId', 'plan', 'role', 'shareId', 'token']);
    expect(answer).toMatchObject({ shareId: owner.shareId, plan: owner.plan, role: 'editor' });
    const dana = person(answer);
    const seen = await view(dana);
    expect(Object.keys(seen).sort()).toEqual(['members', 'plan', 'role']);
    expect((seen.members as Json[]).map((member) => [member.name, member.role])).toEqual([
      ['Mira', 'owner'],
      ['Dana', 'editor'],
    ]);
    const second = await claimed((await invite(dana, { kind: 'device' })).code, 'Phone');
    expect(second.memberId).toBe(dana.memberId);
    const [a, b] = [await connect(owner, owner.room), await connect(second, owner.room)];
    write(b, 'MESA 1.0');
    await vi.waitFor(() => expect(title(a)).toBe('MESA 1.0'));
  });

  it('is closed to devices of another share, of the original space and of another account', async () => {
    const original = await originalSpace();
    const account = await subscriber();
    const owner = await share(original.token);
    const other = await share(account.token);
    for (const token of [other.token, original.token, account.token]) {
      await refused(at(owner), { method: 'GET', token }, 403, 'wrong_share');
      await refused(at(owner, '/ticket'), { token }, 403, 'wrong_share');
    }
    const forged = owner.shareId + '.' + other.token.split('.')[1];
    await refused(at(owner), { method: 'GET', token: forged }, 401, 'unauthorized');
    await refused(at(owner, '/ticket'), { token: forged }, 401, 'unauthorized');
    await refused(at(owner), { method: 'GET' }, 401, 'unauthorized');
    await refused('/ticket', { token: original.token, body: { doc: owner.room } }, 400, 'bad_request');
    await refused('/ticket', { token: account.token, body: { doc: owner.room } }, 400, 'bad_request');
    await refused('/ticket', { token: owner.token, body: { doc: owner.room } }, 401, 'unauthorized');
    await refused('/devices', { method: 'GET', token: owner.token }, 401, 'unauthorized');
    expect((await upgrade(owner.room, await ticket(other))).status).toBe(401);
    expect((await upgrade(other.shareId + '.' + owner.plan, await ticket(other))).status).toBe(401);
    expect(await roomExists(owner.room)).toBe(false);
    const stranger = shareIdFrom(randomBase64url(8));
    await refused('/v1/shares/' + stranger, { method: 'GET', token: stranger + '.' + randomBase64url(32) }, 401, 'unauthorized');
    expect((await upgrade(stranger + '.' + newDoc(), 'x')).status).toBe(401);
  });

  it('stores and relays the writes of an editor, records who made them, and drops those of a viewer', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const dana = await guest(owner, 'viewer', 'Dana');
    const ownerClient = await connect(owner, owner.room);
    const editor = await connect(ben, owner.room);
    write(editor, 'MESA 1.0');
    await vi.waitFor(() => expect(title(ownerClient)).toBe('MESA 1.0'));
    const offline = new Y.Doc();
    offline.getMap('plan').set('title', 'smuggled in step 2');
    const viewer = await connect(dana, owner.room, offline, { 'x-webboard-role': 'editor', 'x-webboard-member': owner.memberId });
    const before = await storedTitle(owner.room);
    expect(before).toEqual({ title: 'MESA 1.0', updates: 1 });
    write(viewer, 'smuggled as an update');
    write(editor, 'MESA 1.1');
    await vi.waitFor(() => expect(title(ownerClient)).toBe('MESA 1.1'));
    expect(await storedTitle(owner.room)).toEqual({ title: 'MESA 1.1', updates: 2 });
    const reader = await connect(dana, owner.room);
    expect(title(reader)).toBe('MESA 1.1');
    editor.ydoc.getMap('plan').delete('title');
    await vi.waitFor(() => expect(title(reader)).toBeUndefined());
    const authors = await runInDurableObject(env.Room.getByName(owner.room), (_room, state) =>
      state.storage.sql.exec('SELECT member, inserts, deletes FROM authors ORDER BY id').toArray(),
    );
    const client = editor.ydoc.clientID;
    expect(authors).toEqual([
      { member: ben.memberId, inserts: JSON.stringify([[client, 0, 1]]), deletes: '[]' },
      { member: ben.memberId, inserts: JSON.stringify([[client, 1, 1]]), deletes: JSON.stringify([[client, 0, 2]]) },
    ]);
  });

  it('keeps a viewer read-only after the room was evicted from memory', async () => {
    const owner = await share((await originalSpace()).token);
    const dana = await guest(owner, 'viewer', 'Dana');
    const ownerClient = await connect(owner, owner.room);
    const viewer = await connect(dana, owner.room);
    write(ownerClient, 'MESA 1.0');
    await vi.waitFor(() => expect(title(viewer)).toBe('MESA 1.0'));
    await evictDurableObject(env.Room.getByName(owner.room));
    write(viewer, 'smuggled');
    write(ownerClient, 'MESA 1.1');
    await vi.waitFor(async () => expect(await storedTitle(owner.room)).toEqual({ title: 'MESA 1.1', updates: 2 }));
  });

  it('refuses a share socket that names no role, and keeps other rooms free of share tables', async () => {
    silence();
    const room = shareRoom(shareIdFrom(randomBase64url(8)), newDoc());
    const headers = { Upgrade: 'websocket', 'x-webboard-device': randomBase64url(8), 'x-partykit-room': room };
    const client = await connectDoc(() => env.Room.getByName(room).fetch(new Request('https://x/', { headers })));
    expect(await client.closed).toEqual({ code: 4500, reason: 'Server error' });
    const plain = newDoc();
    const opened = await connectDoc(() =>
      env.Room.getByName(plain).fetch(new Request('https://x/', { headers: { ...headers, 'x-partykit-room': plain, 'x-webboard-role': 'viewer' } })),
    );
    clients.push(opened);
    await opened.synced;
    write(opened, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(plain)).toEqual({ title: 'MESA 1.0', updates: 1 }));
    const tables = await runInDurableObject(env.Room.getByName(plain), (_room, state) =>
      state.storage.sql.exec("SELECT name FROM sqlite_master WHERE name IN ('authors', 'roles')").toArray(),
    );
    expect(tables).toEqual([]);
  });

  it('closes the sockets of a member whose role changes, and the next connection has the new role', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const ownerClient = await connect(owner, owner.room);
    const first = await connect(ben, owner.room);
    const changed = await answered(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'viewer' } });
    expect(changed).toEqual({ memberId: ben.memberId, name: 'Ben', role: 'viewer', closed: 1 });
    expect(await first.closed).toEqual(ROLE_CHANGED);
    expect(await view(ben)).toMatchObject({ role: 'viewer' });
    const second = await connect(ben, owner.room);
    write(second, 'smuggled');
    write(ownerClient, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(owner.room)).toEqual({ title: 'MESA 1.0', updates: 1 }));
    await answered(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'editor' } });
    expect(await second.closed).toEqual(ROLE_CHANGED);
    const third = await connect(ben, owner.room);
    write(third, 'MESA 1.1');
    await vi.waitFor(() => expect(title(ownerClient)).toBe('MESA 1.1'));
    expect(await answered(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'editor' } })).toMatchObject({
      closed: 0,
    });
  });

  it('refuses a socket admitted with a role that changed on the way to the room', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    await connect(ben, owner.room);
    await answered(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'viewer' } });
    const late = await connectDoc(() =>
      env.Room.getByName(owner.room).fetch(
        new Request('https://x/', {
          headers: {
            Upgrade: 'websocket',
            'x-partykit-room': owner.room,
            'x-webboard-device': ben.deviceId,
            'x-webboard-member': ben.memberId,
            'x-webboard-role': 'editor',
            'x-webboard-role-change': '0',
          },
        }),
      ),
    );
    expect(await late.closed).toEqual(ROLE_CHANGED);
  });

  it('tells the room about a role change again when the room could not be reached', async () => {
    silence();
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    const stub = env.Space.getByName(owner.shareId);
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.rooms, 'role').mockRejectedValueOnce(new Error('room down'));
    });
    await refused(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'viewer' } }, 500, 'internal');
    expect(await alarmOf(owner.shareId)).not.toBeNull();
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await client.closed).toEqual(ROLE_CHANGED);
    expect(await alarmOf(owner.shareId)).toBeNull();
  });

  it('shuts a removed member out: sockets, tickets, unused invitations', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const phone = await claimed((await invite(ben, { kind: 'device' })).code, 'Phone');
    const [one, two] = [await connect(ben, owner.room), await connect(phone, owner.room)];
    const held = await ticket(ben);
    const issued = await invite(ben, { kind: 'device' });
    const kept = await invite(owner);
    expect(await answered(at(owner, '/members/' + ben.memberId), { method: 'DELETE', token: owner.token })).toEqual({ closed: 2 });
    expect(await Promise.all([one.closed, two.closed])).toEqual([DEVICE_REMOVED, DEVICE_REMOVED]);
    expect(await (await upgrade(owner.room, held)).json()).toMatchObject({ error: 'access_ended' });
    const calls: [string, Call][] = [
      ['', { method: 'GET' }],
      ['', { method: 'DELETE' }],
      ['/ticket', {}],
      ['/invites', { body: { kind: 'device' } }],
      ['/invites/' + issued.id, { method: 'DELETE' }],
      ['/members/' + ben.memberId, { method: 'PATCH', body: { role: 'editor' } }],
      ['/members/' + ben.memberId, { method: 'DELETE' }],
      ['/devices/' + phone.deviceId, { method: 'DELETE' }],
    ];
    for (const [rest, call] of calls) {
      await refused(at(owner, rest), { ...call, token: ben.token }, 403, 'access_ended');
    }
    await refused('/v1/shares/claim', { body: { code: issued.code, deviceName: 'Tablet' } }, 404, 'bad_code');
    const seen = await view(owner);
    expect((seen.members as Json[]).find((member) => member.id === ben.memberId)).toEqual({
      id: ben.memberId,
      name: 'Ben',
      role: 'editor',
      devices: [],
      removed: true,
    });
    expect((seen.invites as Json[]).map((entry) => entry.id)).toEqual([kept.id]);
  });

  it('tells the room again when a removed member could not be disconnected', async () => {
    silence();
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    const stub = env.Space.getByName(owner.shareId);
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.rooms, 'close').mockRejectedValueOnce(new Error('room down'));
    });
    await refused(at(owner, '/members/' + ben.memberId), { method: 'DELETE', token: owner.token }, 500, 'internal');
    await runInDurableObject(stub, (_space, state) => {
      state.storage.sql.exec('UPDATE retry SET due = ?', Date.now() - 1);
    });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await client.closed).toEqual(DEVICE_REMOVED);
  });

  it('takes a code once, not after it expired or was cancelled, and counts wrong codes per address', async () => {
    const owner = await share((await originalSpace()).token);
    const claim = (code: string, ip?: string): Call => ({ body: { code, deviceName: 'Laptop' }, ip });
    const used = await invite(owner);
    const raced = await Promise.all([send('/v1/shares/claim', claim(used.code)), send('/v1/shares/claim', claim(used.code))]);
    expect(raced.map((response) => response.status).sort()).toEqual([200, 404]);
    await Promise.all(raced.map((response) => response.body?.cancel()));
    await refused(at(owner, '/invites/' + used.id), { method: 'DELETE', token: owner.token }, 404, 'not_found');
    const cancelled = await invite(owner);
    expect(await answered(at(owner, '/invites/' + cancelled.id), { method: 'DELETE', token: owner.token })).toEqual({ id: cancelled.id });
    await refused('/v1/shares/claim', claim(cancelled.code), 404, 'bad_code');
    const ben = await guest(owner, 'viewer');
    const lifetimes = [
      await answered(at(owner, '/invites'), { token: owner.token, body: { kind: 'person', name: 'Ben', role: 'viewer' } }),
      await answered(at(owner, '/invites'), { token: ben.token, body: { kind: 'device' } }),
    ];
    const [week, minutes] = lifetimes.map((issued) => Number(issued.expiresAt) - Date.now());
    expect(week).toBeGreaterThan(7 * DAY - 10_000);
    expect(week).toBeLessThanOrEqual(7 * DAY);
    expect(minutes).toBeGreaterThan(590_000);
    expect(minutes).toBeLessThanOrEqual(600_000);
    const late = String(lifetimes[0].code);
    const hash = await sha256Hex(normalizeCode(late));
    await runInDurableObject(env.Space.getByName(owner.shareId), (_space, state) => {
      state.storage.sql.exec('UPDATE invites SET expires_at = ? WHERE hash = ?', Date.now() - 1, hash);
    });
    await refused('/v1/shares/claim', claim(late), 404, 'bad_code');
    await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) => {
      state.storage.sql.exec('UPDATE share_codes SET expires_at = ? WHERE hash = ?', Date.now() - 1, hash);
    });
    await refused('/v1/shares/claim', claim(late), 404, 'bad_code');
    for (const _attempt of [1, 2, 3, 4, 5]) {
      await refused('/v1/shares/claim', claim('ZZZZ-ZZZZ-ZZZZ', '203.0.113.9'), 404, 'bad_code');
    }
    const limited = await send('/v1/shares/claim', claim('ZZZZ-ZZZZ-ZZZZ', '203.0.113.9'));
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBeGreaterThan(590);
    await limited.body?.cancel();
  });

  it('stops at 20 shares, 20 members, 5 devices, 5 open invitations and 2 open device codes', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    await runInDurableObject(env.Space.getByName(account.account), (_space, state) => {
      Array.from({ length: 18 }, () => shareIdFrom(randomBase64url(8))).forEach((id) =>
        state.storage.sql.exec('INSERT INTO shares (id, plan, created_at) VALUES (?, ?, ?)', id, newDoc(), Date.now()),
      );
    });
    const last = await share(account.token);
    const body = { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' };
    await refused('/v1/shares', { token: account.token, body }, 409, 'share_limit');
    expect((await send(at(last), { method: 'DELETE', token: last.token })).status).toBe(204);
    await share(account.token);
    const ben = await guest(owner, 'editor');
    for (const _device of [2, 3, 4]) {
      await claimed((await invite(ben, { kind: 'device' })).code);
    }
    const [fifth, sixth] = [await invite(ben, { kind: 'device' }), await invite(ben, { kind: 'device' })];
    await refused(at(ben, '/invites'), { token: ben.token, body: { kind: 'device' } }, 409, 'invite_limit');
    const open = [await invite(owner), await invite(owner), await invite(owner), await invite(owner), await invite(owner)];
    await refused(at(owner, '/invites'), { token: owner.token, body: { kind: 'person', name: 'Dana', role: 'viewer' } }, 409, 'invite_limit');
    await claimed(fifth.code);
    await refused('/v1/shares/claim', { body: { code: sixth.code, deviceName: 'Tablet' } }, 409, 'device_limit');
    await refused(at(ben, '/invites'), { token: ben.token, body: { kind: 'device' } }, 409, 'device_limit');
    await runInDurableObject(env.Space.getByName(owner.shareId), (_space, state) => {
      Array.from({ length: 17 }, () => randomBase64url(8)).forEach((id) =>
        state.storage.sql.exec("INSERT INTO members (id, name, role, created_at) VALUES (?, 'Dana', 'viewer', ?)", id, Date.now()),
      );
    });
    await claimed(open[0].code);
    await refused('/v1/shares/claim', { body: { code: open[1].code, deviceName: 'Laptop' } }, 409, 'member_limit');
    await refused(at(owner, '/invites'), { token: owner.token, body: { kind: 'person', name: 'Dana', role: 'viewer' } }, 409, 'member_limit');
  });

  it('lets only the owner invite people, change roles, remove others, cancel invitations and end the share', async () => {
    const owner = await share((await originalSpace()).token);
    const ben = await guest(owner, 'editor');
    const dana = await guest(owner, 'viewer', 'Dana');
    const open = await invite(owner);
    for (const who of [ben, dana]) {
      const other = who === ben ? dana : ben;
      await refused(at(who, '/invites'), { token: who.token, body: { kind: 'person', name: 'Eve', role: 'editor' } }, 403, 'not_owner');
      await refused(at(who, '/members/' + who.memberId), { method: 'PATCH', token: who.token, body: { role: 'editor' } }, 403, 'not_owner');
      await refused(at(who, '/members/' + other.memberId), { method: 'DELETE', token: who.token }, 403, 'not_owner');
      await refused(at(who, '/devices/' + other.deviceId), { method: 'DELETE', token: who.token }, 403, 'not_owner');
      await refused(at(who, '/invites/' + open.id), { method: 'DELETE', token: who.token }, 403, 'not_owner');
      await refused(at(who), { method: 'DELETE', token: who.token }, 403, 'not_owner');
    }
    await refused(at(owner, '/members/' + owner.memberId), { method: 'PATCH', token: owner.token, body: { role: 'viewer' } }, 400, 'bad_request');
    await refused(at(owner, '/members/' + owner.memberId), { method: 'DELETE', token: owner.token }, 400, 'bad_request');
    await refused(at(owner, '/members/' + ben.memberId), { method: 'PATCH', token: owner.token, body: { role: 'owner' } }, 400, 'bad_request');
    await refused(at(owner, '/invites'), { token: owner.token, body: { kind: 'person', name: 'Eve', role: 'owner' } }, 400, 'bad_request');
    await refused(at(owner, '/members/' + randomBase64url(8)), { method: 'DELETE', token: owner.token }, 404, 'not_found');
    await refused(at(owner, '/devices/' + randomBase64url(8)), { method: 'DELETE', token: owner.token }, 404, 'not_found');
    await refused(at(owner, '/devices/' + owner.deviceId), { method: 'DELETE', token: owner.token }, 400, 'bad_request');
    const phone = await claimed((await invite(ben, { kind: 'device' })).code, 'Phone');
    const issued = await invite(phone, { kind: 'device' });
    const client = await connect(phone, owner.room);
    expect(await answered(at(ben, '/devices/' + phone.deviceId), { method: 'DELETE', token: ben.token })).toEqual({ closed: 1 });
    expect(await client.closed).toEqual(DEVICE_REMOVED);
    await refused(at(phone, '/ticket'), { token: phone.token }, 403, 'revoked');
    await refused('/v1/shares/claim', { body: { code: issued.code, deviceName: 'Tablet' } }, 404, 'bad_code');
    await answered(at(owner, '/devices/' + dana.deviceId), { method: 'DELETE', token: owner.token });
    await refused(at(dana, '/ticket'), { token: dana.token }, 403, 'revoked');
    await answered(at(ben, '/members/' + ben.memberId), { method: 'DELETE', token: ben.token });
    await refused(at(ben), { method: 'GET', token: ben.token }, 403, 'access_ended');
  });

  it('stops syncing when the owner lapses and resumes when the owner subscribes again', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    const held = await ticket(ben);
    await hold(account.account, Date.now() - 2 * DAY);
    expect(await client.closed).toEqual(SYNC_LAPSED);
    await refused(at(ben, '/ticket'), { token: ben.token }, 402, 'lapsed');
    await refused(at(owner, '/ticket'), { token: owner.token }, 402, 'lapsed');
    expect((await upgrade(owner.room, held)).status).toBe(402);
    expect(await view(ben)).toMatchObject({ role: 'editor' });
    await hold(account.account, Date.now() + 300 * DAY, Date.now() + 1);
    await connect(ben, owner.room);
  });

  it('is erased with the account of its owner', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    write(client, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(owner.room)).toMatchObject({ updates: 1 }));
    expect((await send('/v1/account', { method: 'DELETE', token: account.token })).status).toBe(204);
    expect(await client.closed).toEqual(PLAN_DELETED);
    await refused(at(ben, '/ticket'), { token: ben.token }, 410, 'share_ended');
    expect(await rows(owner.shareId, 'SELECT * FROM members')).toEqual([]);
    expect(await rows(owner.shareId, 'SELECT plan, owner_space FROM share')).toEqual([{ plan: '', owner_space: '' }]);
    expect(await rows(account.account, "SELECT name FROM sqlite_master WHERE name IN ('shares', 'ended_shares', 'room_bytes', 'share_starts')")).toEqual([]);
    await refused('/devices', { method: 'GET', token: account.token }, 401, 'unauthorized');
  });

  it('keeps the account until its share is erased', async () => {
    silence();
    const account = await subscriber();
    const owner = await share(account.token);
    await runInDurableObject(env.Space.getByName(owner.shareId), (space: Space) => {
      vi.spyOn(space.rooms, 'purge').mockRejectedValueOnce(new Error('room down'));
    });
    await refused('/v1/account', { method: 'DELETE', token: account.token }, 500, 'internal');
    await refused(at(owner, '/ticket'), { token: owner.token }, 410, 'share_ended');
    expect(await rows(account.account, 'SELECT id FROM shares')).toEqual([{ id: owner.shareId }]);
    expect((await send('/v1/account', { method: 'DELETE', token: account.token })).status).toBe(204);
    expect(await rows(owner.shareId, 'SELECT * FROM devices')).toEqual([]);
  });

  it('ends: the room is wiped, the space is erased and every later call says so', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const open = await invite(owner);
    const client = await connect(ben, owner.room);
    write(client, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(owner.room)).toMatchObject({ updates: 1 }));
    const held = await ticket(ben);
    const ended = await send(at(owner), { method: 'DELETE', token: owner.token });
    expect({ status: ended.status, body: await ended.text() }).toEqual({ status: 204, body: '' });
    expect(await client.closed).toEqual(PLAN_DELETED);
    for (const who of [owner, ben]) {
      await refused(at(who), { method: 'GET', token: who.token }, 410, 'share_ended');
      await refused(at(who, '/ticket'), { token: who.token }, 410, 'share_ended');
      await refused(at(who), { method: 'DELETE', token: who.token }, 410, 'share_ended');
    }
    await refused('/v1/shares/claim', { body: { code: open.code, deviceName: 'Laptop' } }, 410, 'share_ended');
    expect((await upgrade(owner.room, held)).status).toBe(410);
    const roomTables = await runInDurableObject(env.Room.getByName(owner.room), (_room, state) =>
      state.storage.sql
        .exec("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite%'")
        .toArray()
        .map((row) => row.name),
    );
    expect(roomTables).toEqual(['gone']);
    const left = await Promise.all(['members', 'devices', 'invites', 'tickets', 'joins', 'meta'].map((table) => rows(owner.shareId, `SELECT * FROM ${table}`)));
    expect(left).toEqual([[], [], [], [], [], [{ key: 'ended_share', value: owner.shareId }]]);
    expect(await rows(owner.shareId, 'SELECT plan, owner_space, ended_at FROM share')).toEqual([{ plan: '', owner_space: '', ended_at: expect.any(Number) }]);
    expect(await rows(account.account, 'SELECT id FROM shares')).toEqual([]);
    expect(await rows(account.account, 'SELECT id FROM ended_shares')).toEqual([{ id: owner.shareId }]);
  });

  it('is forgotten a year after its end, by its own space and by the directory, also after a failure', async () => {
    silence();
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    await invite(owner);
    expect((await send(at(owner), { method: 'DELETE', token: owner.token })).status).toBe(204);
    const [{ ended_at: endedAt }] = await rows(owner.shareId, 'SELECT ended_at FROM share');
    const due = Number(endedAt) + ENDED_KEEP_MS;
    expect(await alarmOf(owner.shareId)).toBe(due);
    const wake = (now: number, failing: boolean): Promise<void> =>
      runInDurableObject(env.Space.getByName(owner.shareId), async (space: Space, state) => {
        await state.storage.deleteAlarm();
        vi.spyOn(Date, 'now').mockReturnValue(now);
        if (failing) {
          vi.spyOn(space.shares, 'forget').mockRejectedValueOnce(new Error('directory down'));
        }
        await space.alarm();
        vi.mocked(Date.now).mockRestore();
      });
    await wake(due - 1, false);
    expect(await alarmOf(owner.shareId)).toBe(due);
    await refused(at(ben, '/ticket'), { token: ben.token }, 410, 'share_ended');
    await wake(due, true);
    expect(await alarmOf(owner.shareId)).toBe(due + 60_000);
    await refused(at(ben, '/ticket'), { token: ben.token }, 410, 'share_ended');
    await wake(due + 60_000, false);
    expect(await alarmOf(owner.shareId)).toBeNull();
    expect(await rows(owner.shareId, "SELECT name FROM sqlite_master WHERE name = 'share'")).toEqual([]);
    expect(await rows(owner.shareId, 'SELECT * FROM meta')).toEqual([]);
    const known = await runInDurableObject(env.Directory.getByName(DIRECTORY_NAME), (_directory, state) =>
      ['SELECT id FROM shares WHERE id = ?', 'SELECT share FROM share_codes WHERE share = ?'].map((query) => state.storage.sql.exec(query, owner.shareId).toArray()),
    );
    expect(known).toEqual([[], []]);
    await refused(at(ben, '/ticket'), { token: ben.token }, 401, 'unauthorized');
  });

  it('that ended before this version still says so to its owner space', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    expect((await send(at(owner), { method: 'DELETE', token: owner.token })).status).toBe(204);
    await runInDurableObject(env.Space.getByName(owner.shareId), (_space, state) => {
      state.storage.sql.exec('UPDATE share SET owner_space = ?', account.account);
      state.storage.sql.exec('DELETE FROM meta');
    });
    await runInDurableObject(env.Space.getByName(account.account), (_space, state) => {
      state.storage.sql.exec('DROP TABLE ended_shares');
    });
    await refused(at(owner), { method: 'DELETE', token: account.token }, 410, 'share_ended');
  });

  it('finishes ending later when the room could not be wiped', async () => {
    silence();
    const account = await subscriber();
    const owner = await share(account.token);
    await connect(owner, owner.room);
    const stub = env.Space.getByName(owner.shareId);
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.rooms, 'purge').mockRejectedValueOnce(new Error('room down'));
    });
    await refused(at(owner), { method: 'DELETE', token: owner.token }, 500, 'purge_pending');
    await refused(at(owner), { method: 'GET', token: owner.token }, 410, 'share_ended');
    expect(await rows(owner.shareId, 'SELECT id FROM members')).toHaveLength(1);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await rows(owner.shareId, 'SELECT id FROM members')).toEqual([]);
    expect(await alarmOf(owner.shareId)).toBeGreaterThan(Date.now() + ENDED_KEEP_MS - DAY);
  });

  async function secondDevice(owner: Owner): Promise<Owner & { deviceId: string }> {
    if (owner.account === 'space') {
      const deviceId = randomBase64url(8);
      const enrolled = await answered('/space', { token: env.SETUP_SECRET, body: { deviceId, deviceName: 'iPad' } });
      return { account: owner.account, token: String(enrolled.token), deviceId };
    }
    const { code } = await answered('/v1/link/code', { token: owner.token });
    const body = await answered('/v1/link/claim', {
      body: { code, device: { id: randomBase64url(8), name: 'iPad', app: 'webboard', platform: 'ios', channel: 'direct' } },
    });
    return { account: owner.account, token: String(body.token), deviceId: String(body.deviceId) };
  }

  async function ownerDevice(owner: Owner, of: { shareId: string }): Promise<Person> {
    const body = await answered(at(of, '/owner-device'), { token: owner.token, body: { deviceName: 'iPad' } });
    expect(Object.keys(body).sort()).toEqual(['deviceId', 'memberId', 'shareId', 'token']);
    return person(body);
  }

  it('opens for every device of the owner space without a code, one share device each', async () => {
    for (const account of [await originalSpace(), await subscriber()]) {
      const owner = await share(account.token);
      const ipad = await secondDevice(account);
      const first = await ownerDevice(ipad, owner);
      expect(first.memberId).toBe(owner.memberId);
      expect(await view(first)).toMatchObject({ role: 'owner', plan: owner.plan });
      const open = await invite(first);
      const client = await connect(first, owner.room);
      const second = await ownerDevice(ipad, owner);
      expect(await client.closed).toEqual(DEVICE_REMOVED);
      await refused(at(first, '/ticket'), { token: first.token }, 403, 'revoked');
      expect(await rows(owner.shareId, `SELECT id FROM devices WHERE owner_device = '${ipad.deviceId}' AND revoked_at IS NULL`)).toEqual([
        { id: second.deviceId },
      ]);
      await connect(second, owner.room);
      await claimed(open.code);
      const replaced = await ownerDevice(account, owner);
      await refused(at(owner), { method: 'GET', token: owner.token }, 403, 'revoked');
      expect(await view(replaced)).toMatchObject({ role: 'owner' });
    }
  });

  it('refuses the owner routes to a stranger, a member and an unknown share', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const call = { body: { deviceName: 'iPad' } };
    for (const { token } of [await subscriber(), await originalSpace()]) {
      await refused(at(owner, '/owner-device'), { ...call, token }, 403, 'wrong_share');
      await refused(at(owner), { method: 'DELETE', token }, 403, 'wrong_share');
    }
    await refused(at(owner, '/owner-device'), { ...call, token: ben.token }, 401, 'unauthorized');
    await refused(at(owner, '/owner-device'), call, 401, 'unauthorized');
    await refused(at(owner, '/owner-device'), { token: account.token, body: { deviceName: ' ' } }, 400, 'bad_request');
    const stranger = '/v1/shares/' + shareIdFrom(randomBase64url(8));
    await refused(stranger + '/owner-device', { ...call, token: account.token }, 403, 'wrong_share');
    await refused(stranger, { method: 'DELETE', token: account.token }, 403, 'wrong_share');
  });

  it('gives the owner no device code, so nothing survives the removal of an owner device', async () => {
    const account = await subscriber();
    const ipad = await secondDevice(account);
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const lost = await ownerDevice(ipad, owner);
    for (const who of [owner, lost]) {
      await refused(at(owner, '/invites'), { token: who.token, body: { kind: 'device' } }, 403, 'owner_device');
    }
    expect(await rows(owner.shareId, "SELECT hash FROM invites WHERE kind = 'device'")).toEqual([]);
    await answered('/devices/' + ipad.deviceId, { method: 'DELETE', token: account.token });
    for (const token of [lost.token, ipad.token]) {
      await refused(at(owner), { method: 'DELETE', token }, 403, 'revoked');
    }
    await refused(at(owner, '/owner-device'), { token: ipad.token, body: { deviceName: 'iPad' } }, 403, 'revoked');
    await refused(at(owner, '/invites'), { token: lost.token, body: { kind: 'person', name: 'Eve', role: 'editor' } }, 403, 'revoked');
    await refused(at(owner, '/members/' + ben.memberId), { method: 'DELETE', token: lost.token }, 403, 'revoked');
    expect(await rows(owner.shareId, `SELECT id FROM devices WHERE member = '${owner.memberId}' AND revoked_at IS NULL`)).toEqual([
      { id: owner.deviceId },
    ]);
  });

  it('lets the owner rename a person, and themselves', async () => {
    const owner = await share((await subscriber()).token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    const path = at(owner, '/members/' + ben.memberId);
    expect(await answered(path, { method: 'PATCH', token: owner.token, body: { name: 'Benno' } })).toEqual({
      memberId: ben.memberId,
      name: 'Benno',
      role: 'editor',
      closed: 0,
    });
    await answered(at(owner, '/members/' + owner.memberId), { method: 'PATCH', token: owner.token, body: { name: 'Mira M' } });
    expect(((await view(ben)).members as Json[]).map(({ name }) => name)).toEqual(['Mira M', 'Benno']);
    expect(await answered(path, { method: 'PATCH', token: owner.token, body: { name: 'Ben', role: 'viewer' } })).toMatchObject({
      name: 'Ben',
      role: 'viewer',
      closed: 1,
    });
    expect(await client.closed).toEqual(ROLE_CHANGED);
    await refused(path, { method: 'PATCH', token: ben.token, body: { name: 'Eve' } }, 403, 'not_owner');
    for (const body of [{}, { name: ' ' }, { name: 1 }]) {
      await refused(path, { method: 'PATCH', token: owner.token, body }, 400, 'bad_request');
    }
  });

  it('ends for good when the owner space cannot reach it: recorded first, retried by the alarm', async () => {
    silence();
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    const held = await ticket(ben);
    const stub = env.Space.getByName(account.account);
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.shares, 'end').mockRejectedValueOnce(new Error('share down'));
    });
    await refused(at(owner), { method: 'DELETE', token: account.token }, 500, 'purge_pending');
    expect(await rows(account.account, 'SELECT share, kind FROM share_pending')).toEqual([{ share: owner.shareId, kind: 'ending' }]);
    expect(await alarmOf(account.account)).toBeLessThanOrEqual(Date.now() + 60_000);
    await refused(at(ben, '/ticket'), { token: ben.token }, 410, 'share_ended');
    expect((await upgrade(owner.room, held)).status).toBe(410);
    await refused(at(owner, '/owner-device'), { token: account.token, body: { deviceName: 'Mac' } }, 410, 'share_ended');
    await refused('/v1/shares', { token: account.token, body: { plan: owner.plan, ownerName: 'Mira', deviceName: 'Mac' } }, 503, 'share_pending');
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await client.closed).toEqual(PLAN_DELETED);
    await refused(at(ben), { method: 'GET', token: ben.token }, 410, 'share_ended');
    expect(await rows(account.account, 'SELECT share FROM share_pending')).toEqual([]);
    await share(account.token, owner.plan);
  });

  it('cleans up a half-created share later and reports the first error', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const account = await subscriber();
    const stub = env.Space.getByName(account.account);
    const body = { plan: newDoc(), ownerName: 'Mira', deviceName: 'Mac' };
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.shares, 'create').mockRejectedValueOnce(new Error('create failed'));
      vi.spyOn(space.shares, 'end').mockRejectedValueOnce(new Error('cleanup failed'));
    });
    await refused('/v1/shares', { token: account.token, body }, 500, 'internal');
    expect(logged).toHaveBeenCalledWith('Worker: POST /v1/shares failed', expect.objectContaining({ message: 'create failed' }));
    expect(await rows(account.account, 'SELECT kind FROM share_pending')).toEqual([{ kind: 'opening' }]);
    expect(await alarmOf(account.account)).toBeLessThanOrEqual(Date.now() + 60_000);
    const early = await send('/v1/shares', { token: account.token, body });
    expect({ status: early.status, after: early.headers.get('Retry-After') }).toEqual({ status: 503, after: '60' });
    expect(await early.json()).toMatchObject({ error: 'share_pending' });
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await rows(account.account, 'SELECT id FROM shares')).toEqual([]);
    await share(account.token, body.plan);
    expect(await rows(account.account, 'SELECT kind FROM share_pending')).toEqual([]);
  });

  it('ends with its plan although no owner device ever took a ticket for the plan', async () => {
    for (const account of [await originalSpace(), await subscriber()]) {
      const owner = await share(account.token);
      const client = await connect(owner, owner.room);
      const doc = account.account === 'space' ? owner.plan : account.account + '.' + owner.plan;
      await answered('/plans/' + doc, { method: 'DELETE', token: account.token });
      expect(await client.closed).toEqual(PLAN_DELETED);
      await refused(at(owner), { method: 'GET', token: owner.token }, 410, 'share_ended');
      await refused('/plans/' + newDoc(), { method: 'DELETE', token: (await originalSpace()).token }, 404, 'unknown_plan');
    }
  });

  it('is erased when the owner has been lapsed for the retention time', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    await connect(owner, owner.room);
    await hold(account.account, Date.now() - 2 * DAY);
    await runInDurableObject(env.Space.getByName(account.account), (space: Space) => space.review(Date.now() + RETENTION_MS + DAY));
    await refused(at(owner), { method: 'GET', token: owner.token }, 410, 'share_ended');
    expect(await rows(owner.shareId, 'SELECT id FROM members')).toEqual([]);
    await refused('/devices', { method: 'GET', token: account.token }, 401, 'unauthorized');
  });

  it('gives a share token no use on the routes of a sync space', async () => {
    const owner = await share((await subscriber()).token);
    const calls: [string, Call][] = [
      ['/plans/' + owner.plan, { method: 'DELETE' }],
      ['/plans/' + owner.room, { method: 'DELETE' }],
      ['/pair', {}],
      ['/v1/account', { method: 'DELETE' }],
      ['/v1/entitlement', { method: 'GET' }],
      ['/v1/link/code', {}],
    ];
    for (const [path, call] of calls) {
      await refused(path, { ...call, token: owner.token }, 401, 'unauthorized');
    }
    expect(await view(owner)).toMatchObject({ role: 'owner' });
  });

  it('does not take a role from the connection id', async () => {
    const owner = await share((await subscriber()).token);
    const dana = await guest(owner, 'viewer', 'Dana');
    const ownerClient = await connect(owner, owner.room);
    const presented = await ticket(dana);
    const outside = await connectDoc(() =>
      exports.default.fetch(
        new Request(`${ORIGIN}/parties/room/${owner.room}?_pk=r:editor&ticket=${encodeURIComponent(presented)}`, { headers: { Upgrade: 'websocket' } }),
      ),
    );
    const inside = await connectDoc(() =>
      env.Room.getByName(owner.room).fetch(
        new Request('https://x/?_pk=r:editor', {
          headers: {
            Upgrade: 'websocket',
            'x-partykit-room': owner.room,
            'x-webboard-device': dana.deviceId,
            'x-webboard-member': dana.memberId,
            'x-webboard-role': 'viewer',
            'x-webboard-role-change': '0',
          },
        }),
      ),
    );
    clients.push(outside, inside);
    await Promise.all([outside.synced, inside.synced]);
    write(outside, 'smuggled');
    write(inside, 'smuggled');
    await new Promise((resolve) => setTimeout(resolve, 100));
    write(ownerClient, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(owner.room)).toEqual({ title: 'MESA 1.0', updates: 1 }));
  });

  function authorRows(room: string): Promise<Json[]> {
    return runInDurableObject(env.Room.getByName(room), (_room, state) =>
      state.storage.sql.exec('SELECT id, member, inserts, deletes, truncated FROM authors ORDER BY id').toArray(),
    );
  }

  it('stores an update and its author together or not at all', async () => {
    silence();
    const owner = await share((await subscriber()).token);
    const client = await connect(owner, owner.room);
    await runInDurableObject(env.Room.getByName(owner.room), (_room, state) => {
      state.storage.sql.exec("CREATE TRIGGER no_author BEFORE INSERT ON authors BEGIN SELECT RAISE(ABORT, 'authors down'); END");
    });
    write(client, 'lost');
    expect(await client.closed).toEqual({ code: 4500, reason: 'Server could not store the update' });
    expect(await storedTitle(owner.room)).toEqual({ title: undefined, updates: 0 });
    expect(await authorRows(owner.room)).toEqual([]);
  });

  it('keeps the member but not the spans of a very scattered update', async () => {
    const owner = await share((await subscriber()).token);
    const client = await connect(owner, owner.room);
    const list = client.ydoc.getArray<number>('list');
    list.insert(0, Array.from({ length: 20_000 }, (_, index) => index));
    await vi.waitFor(async () => expect(await authorRows(owner.room)).toHaveLength(1));
    client.ydoc.transact(() => Array.from({ length: 9_000 }, (_, index) => 17_998 - 2 * index).forEach((index) => list.delete(index)));
    await vi.waitFor(async () => expect(await authorRows(owner.room)).toHaveLength(2));
    expect((await authorRows(owner.room)).map(({ inserts, deletes, truncated }) => ({ inserts, deletes, truncated }))).toEqual([
      { inserts: JSON.stringify([[client.ydoc.clientID, 0, 20_000]]), deletes: '[]', truncated: 0 },
      { inserts: '[]', deletes: '[]', truncated: 1 },
    ]);
  });

  it('listens for authors in share rooms only', async () => {
    const original = await originalSpace();
    const owner = await share((await subscriber()).token);
    const plain = newDoc();
    const presented = String((await answered('/ticket', { token: original.token, body: { doc: plain } })).ticket);
    const ordinary = await connectDoc(() => upgrade(plain, presented));
    clients.push(ordinary);
    await ordinary.synced;
    const shared = await connect(owner, owner.room);
    const listened = async (room: string, client: TestClient): Promise<number> => {
      const count = await runInDurableObject(env.Room.getByName(room), (instance: Room) => vi.spyOn(instance.document, 'on'));
      write(client, 'MESA 1.0');
      await vi.waitFor(async () => expect(await storedTitle(room)).toMatchObject({ title: 'MESA 1.0' }));
      return count.mock.calls.filter(([event]) => event === 'afterTransaction').length;
    };
    expect(await listened(plain, ordinary)).toBe(0);
    expect(await listened(owner.room, shared)).toBe(1);
  });

  interface PresenceSocket {
    say(entries: [client: number, clock: number, state: unknown][]): void;
    heard: [number, unknown][];
  }

  async function presence(who: Person, room: string): Promise<PresenceSocket> {
    const response = await upgrade(room, await ticket(who));
    const ws = response.webSocket;
    if (ws === null) {
      throw new Error(`The server answered ${response.status} instead of a WebSocket`);
    }
    ws.accept();
    ws.binaryType = 'arraybuffer';
    const heard: [number, unknown][] = [];
    ws.addEventListener('message', (event) => {
      const decoder = decoding.createDecoder(new Uint8Array(event.data as ArrayBuffer));
      if (decoding.readVarUint(decoder) !== 1) {
        return;
      }
      const update = decoding.createDecoder(decoding.readVarUint8Array(decoder));
      Array.from({ length: decoding.readVarUint(update) }).forEach(() => {
        const client = decoding.readVarUint(update);
        decoding.readVarUint(update);
        heard.push([client, JSON.parse(decoding.readVarString(update))]);
      });
    });
    const say = (entries: [client: number, clock: number, state: unknown][]): void => {
      const update = encoding.createEncoder();
      encoding.writeVarUint(update, entries.length);
      entries.forEach(([client, clock, state]) => {
        encoding.writeVarUint(update, client);
        encoding.writeVarUint(update, clock);
        encoding.writeVarString(update, JSON.stringify(state));
      });
      const frame = encoding.createEncoder();
      encoding.writeVarUint(frame, 1);
      encoding.writeVarUint8Array(frame, encoding.toUint8Array(update));
      ws.send(encoding.toUint8Array(frame));
    };
    return { say, heard };
  }

  it('relays the presence of a viewer for its own client id only', async () => {
    const owner = await share((await subscriber()).token);
    const dana = await guest(owner, 'viewer', 'Dana');
    const editor = await presence(owner, owner.room);
    const viewer = await presence(dana, owner.room);
    editor.say([[11, 1, { at: 'a' }]]);
    await vi.waitFor(() => expect(viewer.heard).toEqual([[11, { at: 'a' }]]));
    viewer.say([[11, 5, { at: 'forged' }]]);
    viewer.say([[33, 1, null]]);
    viewer.say([[22, 1, { at: 'b' }]]);
    viewer.say([[11, 6, null], [22, 2, { at: 'c' }], [44, 1, { at: 'forged' }]]);
    viewer.say([[44, 2, { at: 'forged' }]]);
    await evictDurableObject(env.Room.getByName(owner.room));
    viewer.say([[44, 3, { at: 'forged' }]]);
    viewer.say([[22, 3, { at: 'd' }]]);
    await vi.waitFor(() => expect(editor.heard.at(-1)).toEqual([22, { at: 'd' }]));
    expect(editor.heard).toEqual([
      [11, { at: 'a' }],
      [22, { at: 'b' }],
      [22, { at: 'c' }],
      [22, { at: 'd' }],
    ]);
  });

  it('removes the share devices of a device that is removed from the owner space', async () => {
    const account = await subscriber();
    const ipad = await secondDevice(account);
    const one = await share(ipad.token);
    const two = await share(account.token);
    const inTwo = await ownerDevice(ipad, two);
    const issued = await invite(inTwo);
    const sockets = [await connect(one, one.room), await connect(inTwo, two.room)];
    const kept = await connect(two, two.room);
    expect(await answered('/devices/' + ipad.deviceId, { method: 'DELETE', token: account.token })).toEqual({ closed: 2 });
    expect(await Promise.all(sockets.map((client) => client.closed))).toEqual([DEVICE_REMOVED, DEVICE_REMOVED]);
    await refused(at(one, '/ticket'), { token: one.token }, 403, 'revoked');
    await refused(at(two, '/ticket'), { token: inTwo.token }, 403, 'revoked');
    await refused('/v1/shares/claim', { body: { code: issued.code, deviceName: 'Laptop' } }, 404, 'bad_code');
    await refused(at(two, '/owner-device'), { token: ipad.token, body: { deviceName: 'iPad' } }, 403, 'revoked');
    write(kept, 'MESA 1.0');
    await vi.waitFor(async () => expect(await storedTitle(two.room)).toMatchObject({ title: 'MESA 1.0' }));
    expect(await view(await ownerDevice(account, one))).toMatchObject({ role: 'owner' });
  });

  it('removes a share device later when its share could not be reached', async () => {
    silence();
    const account = await subscriber();
    const ipad = await secondDevice(account);
    const owner = await share(ipad.token);
    const client = await connect(owner, owner.room);
    const stub = env.Space.getByName(account.account);
    await runInDurableObject(stub, (space: Space) => {
      vi.spyOn(space.shares, 'removeDevice').mockRejectedValueOnce(new Error('share down'));
    });
    await refused('/devices/' + ipad.deviceId, { method: 'DELETE', token: account.token }, 500, 'internal');
    expect(await rows(account.account, 'SELECT share, device FROM share_removals')).toEqual([{ share: owner.shareId, device: ipad.deviceId }]);
    expect(await alarmOf(account.account)).toBeLessThanOrEqual(Date.now() + 60_000);
    expect(await runDurableObjectAlarm(stub)).toBe(true);
    expect(await client.closed).toEqual(DEVICE_REMOVED);
    expect(await rows(account.account, 'SELECT share FROM share_removals')).toEqual([]);
  });

  it('is recovered and ended by the owner space when every share device is gone', async () => {
    const account = await subscriber();
    const owner = await share(account.token);
    const ben = await guest(owner, 'editor');
    const client = await connect(ben, owner.room);
    await runInDurableObject(env.Space.getByName(owner.shareId), (_space, state) => {
      state.storage.sql.exec('UPDATE devices SET revoked_at = ? WHERE member = ?', Date.now(), owner.memberId);
    });
    expect(await view(await ownerDevice(account, owner))).toMatchObject({ role: 'owner' });
    expect((await send(at(owner), { method: 'DELETE', token: account.token })).status).toBe(204);
    expect(await client.closed).toEqual(PLAN_DELETED);
    await refused(at(ben), { method: 'GET', token: ben.token }, 410, 'share_ended');
    await refused(at(owner), { method: 'DELETE', token: account.token }, 410, 'share_ended');
    await refused(at(owner, '/owner-device'), { token: account.token, body: { deviceName: 'Mac' } }, 410, 'share_ended');
  });

  it('is the only live share of its plan', async () => {
    const account = await subscriber();
    const plan = newDoc();
    const owner = await share(account.token, plan);
    const response = await send('/v1/shares', { token: account.token, body: { plan, ownerName: 'Mira', deviceName: 'Mac' } });
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'already_shared', message: 'This plan is already shared.', shareId: owner.shareId });
    const raced = newDoc();
    const both = await Promise.all(
      [1, 2].map(() => send('/v1/shares', { token: account.token, body: { plan: raced, ownerName: 'Mira', deviceName: 'Mac' } })),
    );
    expect(both.map(({ status }) => status).sort()).toEqual([200, 409]);
    await Promise.all(both.map((answer) => answer.body?.cancel()));
    await share((await subscriber()).token, plan);
    expect((await send(at(owner), { method: 'DELETE', token: owner.token })).status).toBe(204);
    await share(account.token, plan);
  });

  it('ends when its plan is deleted forever in the owner space, also after a failure', async () => {
    silence();
    for (const account of [await originalSpace(), await subscriber()]) {
      for (const failing of [false, true]) {
        const plan = newDoc();
        const doc = account.account === 'space' ? plan : account.account + '.' + plan;
        await answered('/ticket', { token: account.token, body: { doc } });
        const owner = await share(account.token, plan);
        const other = await share(account.token);
        const client = await connect(owner, owner.room);
        const stub = env.Space.getByName(account.account);
        if (failing) {
          await runInDurableObject(stub, (space: Space) => {
            vi.spyOn(space.shares, 'end').mockRejectedValueOnce(new Error('share down'));
          });
          await refused('/plans/' + doc, { method: 'DELETE', token: account.token }, 500, 'purge_pending');
          expect(await runDurableObjectAlarm(stub)).toBe(true);
        } else {
          await answered('/plans/' + doc, { method: 'DELETE', token: account.token });
        }
        expect(await client.closed).toEqual(PLAN_DELETED);
        await refused(at(owner), { method: 'GET', token: owner.token }, 410, 'share_ended');
        expect(await view(other)).toMatchObject({ role: 'owner' });
        await refused('/v1/shares', { token: account.token, body: { plan, ownerName: 'Mira', deviceName: 'Mac' } }, 410, 'gone');
      }
    }
  });

  it('asks for the EU for its space and its room, also when the original space owns it', async () => {
    const original = await originalSpace();
    takeRecorded();
    const owner = await share(original.token);
    expect(takeRecorded()).toEqual(['Directory eu', 'Space eu']);
    const presented = await ticket(owner);
    expect(takeRecorded()).toEqual(['Directory eu', 'Space eu']);
    const client = await connectDoc(() => upgrade(owner.room, presented));
    clients.push(client);
    await client.synced;
    expect(takeRecorded()).toEqual(['Room eu', 'Directory eu', 'Space eu']);
  });
});

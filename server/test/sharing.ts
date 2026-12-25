import { env, runInDurableObject } from 'cloudflare:test';
import { exports } from 'cloudflare:workers';
import { expect, vi } from 'vitest';
import type * as Y from 'yjs';
import { randomBase64url } from '../src/auth';
import type { Room } from '../src/room';
import type { Space } from '../src/space';
import { connectDoc, type TestClient } from './client';
import { newDoc } from './helpers';

export const ORIGIN = 'https://webboard.rokass.org';
export const DAY = 86_400_000;
export const CODE = /^[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}-[0-9A-HJKMNP-TV-Z]{4}$/;
export const ID = /^[A-Za-z0-9_-]{11}$/;
export const TOKEN_SECRET = /^[A-Za-z0-9_-]{43}$/;
export const ROLE_CHANGED = { code: 4409, reason: 'Role changed' };
export const DEVICE_REMOVED = { code: 4403, reason: 'Device removed' };
export const SYNC_LAPSED = { code: 4402, reason: 'Sync lapsed' };
export const PLAN_DELETED = { code: 4410, reason: 'Plan deleted' };

export type Json = Record<string, unknown>;

export interface Call {
  method?: string;
  token?: string;
  body?: unknown;
  ip?: string;
}

export interface Person {
  shareId: string;
  memberId: string;
  deviceId: string;
  token: string;
}

export interface Share extends Person {
  plan: string;
  room: string;
}

export interface Owner {
  account: string;
  token: string;
}

let addresses = 0;
export const clients: TestClient[] = [];

export function send(path: string, call: Call = {}): Promise<Response> {
  addresses += 1;
  const headers = new Headers({ 'CF-Connecting-IP': call.ip ?? 'shares-client-' + addresses, 'Content-Type': 'application/json' });
  if (call.token !== undefined) {
    headers.set('Authorization', 'Bearer ' + call.token);
  }
  const body = call.body === undefined ? undefined : JSON.stringify(call.body);
  return exports.default.fetch(new Request(ORIGIN + path, { method: call.method ?? 'POST', headers, body }));
}

export async function answered(path: string, call: Call = {}): Promise<Json> {
  const response = await send(path, call);
  const body: Json = await response.json();
  expect({ status: response.status, body }).toMatchObject({ status: 200 });
  return body;
}

export async function refused(path: string, call: Call, status: number, error: string): Promise<void> {
  const response = await send(path, call);
  const body: Json = await response.json();
  expect({ status: response.status, error: body.error }).toEqual({ status, error });
}

export async function originalSpace(): Promise<Owner> {
  const body = await answered('/space', { token: env.SETUP_SECRET, body: { deviceId: randomBase64url(8), deviceName: 'Mac' } });
  return { account: 'space', token: String(body.token) };
}

export function hold(account: string, until: number, eventAt: number = Date.now()): Promise<'stored' | 'stale'> {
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

export async function newAccount(): Promise<Owner> {
  const body = await answered('/v1/accounts', {
    body: { device: { id: randomBase64url(8), name: 'Mac', app: 'webboard', platform: 'macos', channel: 'direct' } },
  });
  return { account: String(body.account), token: String(body.token) };
}

export async function subscriber(): Promise<Owner> {
  const owner = await newAccount();
  await hold(owner.account, Date.now() + 300 * DAY, Date.now() - 1000);
  return owner;
}

export function person(body: Json): Person {
  return { shareId: String(body.shareId), memberId: String(body.memberId), deviceId: String(body.deviceId), token: String(body.token) };
}

export async function share(token: string, plan: string = newDoc()): Promise<Share> {
  const opened = person(await answered('/v1/shares', { token, body: { plan, ownerName: 'Mira', deviceName: 'Mac' } }));
  return { ...opened, plan, room: opened.shareId + '.' + plan };
}

export function at(of: { shareId: string }, rest = ''): string {
  return '/v1/shares/' + of.shareId + rest;
}

export async function invite(from: Person, body: Json = { kind: 'person', name: 'Ben', role: 'editor' }): Promise<{ id: string; code: string }> {
  const issued = await answered(at(from, '/invites'), { token: from.token, body });
  expect(Object.keys(issued).sort()).toEqual(['code', 'expiresAt', 'id']);
  expect(issued.code).toMatch(CODE);
  return { id: String(issued.id), code: String(issued.code) };
}

export async function claimed(code: string, deviceName = 'Laptop'): Promise<Person> {
  return person(await answered('/v1/shares/claim', { body: { code, deviceName } }));
}

export async function guest(owner: Person, role: 'editor' | 'viewer', name = 'Ben'): Promise<Person> {
  return claimed((await invite(owner, { kind: 'person', name, role })).code);
}

export async function ticket(who: Person): Promise<string> {
  const body = await answered(at(who, '/ticket'), { token: who.token });
  expect(Object.keys(body).sort()).toEqual(['expiresAt', 'ticket']);
  return String(body.ticket);
}

export function upgrade(room: string, presented: string, headers: Record<string, string> = {}): Promise<Response> {
  return exports.default.fetch(
    new Request(`${ORIGIN}/parties/room/${room}?ticket=${encodeURIComponent(presented)}`, { headers: { Upgrade: 'websocket', ...headers } }),
  );
}

export async function connect(who: Person, room: string, ydoc?: Y.Doc, headers?: Record<string, string>): Promise<TestClient> {
  const presented = await ticket(who);
  const client = await connectDoc(() => upgrade(room, presented, headers), ydoc);
  clients.push(client);
  await client.synced;
  return client;
}

export function title(client: TestClient): unknown {
  return client.ydoc.getMap('plan').get('title');
}

export function write(client: TestClient, value: string): void {
  client.ydoc.getMap('plan').set('title', value);
}

export function storedTitle(room: string): Promise<unknown> {
  return runInDurableObject(env.Room.getByName(room), (instance: Room, state) => {
    const updates = state.storage.sql.exec('SELECT COUNT(*) AS n FROM updates').one().n;
    return { title: instance.document.getMap('plan').get('title'), updates };
  });
}

export function rows(name: string, query: string): Promise<Json[]> {
  return runInDurableObject(env.Space.getByName(name), (_space, state) => state.storage.sql.exec(query).toArray());
}

export function alarmOf(name: string): Promise<number | null> {
  return runInDurableObject(env.Space.getByName(name), (_space, state) => state.storage.getAlarm());
}

export async function view(who: Person): Promise<Json> {
  return answered(at(who), { method: 'GET', token: who.token });
}

export function silence(): void {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
}

export async function closeClients(): Promise<void> {
  const open = clients.splice(0);
  open.forEach((client) => client.close());
  await Promise.all(open.map((client) => client.closed));
}

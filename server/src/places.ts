import type { Directory } from './directory';
import type { Room } from './room';
import type { Space } from './space';

export const ORIGINAL_SPACE = 'space';
export const DIRECTORY_NAME = 'directory';

const ACCOUNT_JURISDICTION = 'eu';
const SHARE_PREFIX = 's-';
const SHARE_ID = /^s-[A-Za-z0-9_-]{11}$/;
const SHARE_ROOM = /^(s-[A-Za-z0-9_-]{11})\.[A-Za-z0-9_-]{11}$/;

export function shareIdFrom(random: string): string {
  const id = SHARE_PREFIX + random;
  if (!SHARE_ID.test(id)) {
    throw new Error(`${id} is not a share id`);
  }
  return id;
}

export function isShareId(value: string): boolean {
  return SHARE_ID.test(value);
}

export function shareRoom(shareId: string, plan: string): string {
  return shareId + '.' + plan;
}

export function shareOfRoom(doc: string): string | null {
  const match = SHARE_ROOM.exec(doc);
  return match === null ? null : match[1];
}

export function isListRoom(doc: string): boolean {
  return doc.slice(doc.indexOf('.') + 1).startsWith('ix-');
}

export function roomJurisdiction(doc: string): DurableObjectJurisdiction | undefined {
  return doc.includes('.') ? ACCOUNT_JURISDICTION : undefined;
}

export function spaceOf(env: Env, account: string): DurableObjectStub<Space> {
  return account === ORIGINAL_SPACE
    ? env.Space.getByName(ORIGINAL_SPACE)
    : env.Space.jurisdiction(ACCOUNT_JURISDICTION).getByName(account);
}

export function roomOf(env: Env, doc: string): DurableObjectStub<Room> {
  const jurisdiction = roomJurisdiction(doc);
  return jurisdiction === undefined ? env.Room.getByName(doc) : env.Room.jurisdiction(jurisdiction).getByName(doc);
}

export function directory(env: Env): DurableObjectStub<Directory> {
  return env.Directory.jurisdiction(ACCOUNT_JURISDICTION).getByName(DIRECTORY_NAME);
}

import type { Directory } from './directory';
import type { Room } from './room';
import type { Space } from './space';

export const ORIGINAL_SPACE = 'space';
export const DIRECTORY_NAME = 'directory';

const ACCOUNT_JURISDICTION = 'eu';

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

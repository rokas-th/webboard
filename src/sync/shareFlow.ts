import * as Y from "yjs";
import { AppError, WordedError, type Said } from "../services/appError";
import { errorSaid } from "../services/errorSaid";
import { T } from "../text";

export const HOLD_MS = 30_000;
const FIRST_PAUSE_MS = 1000;
const LONGEST_PAUSE_MS = 5000;

export interface FlowClock {
  now(): number;
  wait(ms: number): Promise<void>;
}

export type ReadRoom = (ms: number) => Promise<Y.Doc>;

export interface FillPorts {
  clock: FlowClock;
  connected(): Promise<void>;
  readShare: ReadRoom;
  mark(): Promise<void>;
  shared(): Promise<void>;
}

export type Ended = "ended" | "erasing";

export interface FinishPorts {
  end(): Promise<Ended>;
  closed(): Promise<void>;
  unmark(): Promise<void>;
  forget(): Promise<void>;
}

export interface StopPorts extends FinishPorts {
  clock: FlowClock;
  readOwn: ReadRoom;
  ending(): Promise<void>;
}

const AGAIN: ReadonlySet<string> = new Set(["share.readback", "share.http", "sync.http"]);

export const holds = (room: Y.Doc, update: Uint8Array): boolean => Y.snapshotContainsUpdate(Y.snapshot(room), update);

async function readUntil(ok: (room: Y.Doc) => boolean, read: ReadRoom, clock: FlowClock): Promise<void> {
  const until = clock.now() + HOLD_MS;
  let last: Said | null = null;
  for (let pause = FIRST_PAUSE_MS; ; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
    const left = until - clock.now();
    if (left <= 0) throw new WordedError("share.incomplete", { text: T.share.unconfirmed(last?.text ?? null), detail: last?.detail ?? null });
    try {
      if (ok(await read(left))) return;
    } catch (e) {
      if (!(e instanceof AppError) || !AGAIN.has(e.code)) throw e;
      last = errorSaid(e);
    }
    await clock.wait(Math.max(0, Math.min(pause, until - clock.now())));
  }
}

export function readUntilHeld(local: Y.Doc, read: ReadRoom, clock: FlowClock): Promise<void> {
  const update = Y.encodeStateAsUpdate(local);
  return readUntil((room) => holds(room, update), read, clock);
}

export const readUntilThere = (read: ReadRoom, clock: FlowClock): Promise<void> => readUntil((room) => room.getMap("actions").size > 0, read, clock);

export async function fillShare(local: Y.Doc, p: FillPorts): Promise<void> {
  await p.connected();
  await readUntilHeld(local, p.readShare, p.clock);
  await p.mark();
  await p.shared();
}

export async function stopShare(local: Y.Doc, p: StopPorts): Promise<Ended> {
  await readUntilHeld(local, p.readOwn, p.clock);
  await p.ending();
  return finishStop(p);
}

export async function finishStop(p: FinishPorts): Promise<Ended> {
  const how = await p.end();
  await p.closed();
  await p.unmark();
  await p.forget();
  return how;
}

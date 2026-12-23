import * as Y from "yjs";
import { AppError } from "../services/appError";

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

export interface StopPorts {
  clock: FlowClock;
  readOwn: ReadRoom;
  ending(): Promise<void>;
  end(): Promise<Ended>;
  closed(): Promise<void>;
  unmark(): Promise<void>;
  forget(): Promise<void>;
}

const AGAIN: ReadonlySet<string> = new Set(["share.readback", "share.http", "sync.http"]);

export const holds = (room: Y.Doc, update: Uint8Array): boolean => Y.snapshotContainsUpdate(Y.snapshot(room), update);

export async function readUntilHeld(local: Y.Doc, read: ReadRoom, clock: FlowClock): Promise<void> {
  const update = Y.encodeStateAsUpdate(local);
  const until = clock.now() + HOLD_MS;
  let last = "the plan on the server is not complete yet.";
  for (let pause = FIRST_PAUSE_MS; ; pause = Math.min(pause * 2, LONGEST_PAUSE_MS)) {
    const left = until - clock.now();
    if (left <= 0) throw new AppError("share.incomplete", `WebBoard could not confirm that the server holds the whole plan: ${last}`);
    try {
      if (holds(await read(left), update)) return;
    } catch (e) {
      if (!(e instanceof AppError) || !AGAIN.has(e.code)) throw e;
      last = e.message;
    }
    await clock.wait(Math.max(0, Math.min(pause, until - clock.now())));
  }
}

export async function fillShare(local: Y.Doc, p: FillPorts): Promise<void> {
  await p.connected();
  await readUntilHeld(local, p.readShare, p.clock);
  await p.mark();
  await p.shared();
}

export async function stopShare(local: Y.Doc, p: StopPorts): Promise<Ended> {
  await readUntilHeld(local, p.readOwn, p.clock);
  await p.ending();
  const how = await p.end();
  await p.closed();
  await p.unmark();
  await p.forget();
  return how;
}

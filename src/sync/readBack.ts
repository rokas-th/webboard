import * as Y from "yjs";
import { AppError } from "../services/appError";
import type { ProviderFactory } from "./provider";

export const READ_BACK_MS = 30_000;

export interface ReadBack {
  done: Promise<Y.Doc>;
  cancel(): void;
}

const failed = (why: string): AppError => new AppError("share.readback", `The shared plan could not be read back from the server: ${why}.`);

export function readBack(o: { factory: ProviderFactory; host: string; room: string; ticket: () => Promise<string>; ms?: number }): ReadBack {
  const ydoc = new Y.Doc();
  let over = false;
  let settle: (e: unknown) => void = () => undefined;
  const done = new Promise<Y.Doc>((resolve, reject) => {
    const params = async (): Promise<Record<string, string>> => {
      const ticket = await o.ticket();
      if (over) throw failed("it was stopped");
      return { ticket };
    };
    const provider = o.factory(o.host, o.room, ydoc, params);
    const close = (): boolean => {
      if (over) return false;
      over = true;
      clearTimeout(timer);
      provider.destroy();
      return true;
    };
    settle = (e) => {
      if (close()) reject(e);
    };
    const timer = setTimeout(() => settle(failed("it did not answer in time")), o.ms ?? READ_BACK_MS);
    provider.on("synced", (on) => {
      if (on && close()) resolve(ydoc);
    });
    provider.on("connection-close", (ev) => settle(failed(`the connection closed with ${ev.code}`)));
    provider.connect().catch((e: unknown) => settle(e));
  });
  return { done, cancel: () => settle(failed("it was stopped")) };
}

const noteText = (v: unknown): string => (v === undefined ? "" : v instanceof Y.Text ? v.toString() : JSON.stringify(v));

export function unsentIn(local: Y.Doc, room: Y.Doc): number {
  const both = new Y.Doc();
  Y.applyUpdate(both, Y.encodeStateAsUpdate(room));
  Y.applyUpdate(both, Y.encodeStateAsUpdate(local));
  const actions = room.getMap("actions");
  const notes = room.getMap("notes");
  const missing = [...both.getMap("actions").keys()].filter((id) => !actions.has(id));
  const rewritten = [...both.getMap("notes").entries()].filter(([item, text]) => noteText(text) !== noteText(notes.get(item)));
  return missing.length + rewritten.length;
}

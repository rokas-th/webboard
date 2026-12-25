import * as Y from "yjs";
import { type AppError, worded } from "../services/appError";
import { T } from "../text";
import type { ProviderFactory } from "./provider";

export const READ_BACK_MS = 30_000;

export interface ReadBack {
  done: Promise<Y.Doc>;
  cancel(): void;
}

const TEXT = T.share.readBack;

const failed = (text: string): AppError => worded("share.readback", text);

export function readBack(o: { factory: ProviderFactory; host: string; room: string; ticket: () => Promise<string>; ms?: number }): ReadBack {
  const ydoc = new Y.Doc();
  let over = false;
  let settle: (e: unknown) => void = () => undefined;
  const done = new Promise<Y.Doc>((resolve, reject) => {
    const params = async (): Promise<Record<string, string>> => {
      const ticket = await o.ticket();
      if (over) throw failed(TEXT.stopped);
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
    const timer = setTimeout(() => settle(failed(TEXT.late)), o.ms ?? READ_BACK_MS);
    provider.on("synced", (on) => {
      if (on && close()) resolve(ydoc);
    });
    provider.on("connection-close", (ev) => settle(failed(TEXT.closed(ev.code))));
    provider.connect().catch((e: unknown) => settle(e));
  });
  return { done, cancel: () => settle(failed(TEXT.stopped)) };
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

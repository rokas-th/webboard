import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { AppError } from "../services/ipc";
import { fakeFactory } from "../test/fakeProvider";
import { READ_BACK_MS, readBack, unsentIn } from "./readBack";

const copyOf = (d: Y.Doc): Y.Doc => {
  const c = new Y.Doc();
  Y.applyUpdate(c, Y.encodeStateAsUpdate(d));
  return c;
};

const noteOf = (d: Y.Doc, item: string): Y.Text => {
  const text = d.getMap("notes").get(item);
  if (!(text instanceof Y.Text)) throw new Error(`no note ${item}`);
  return text;
};

function plan(): Y.Doc {
  const d = new Y.Doc();
  d.getMap("actions").set("a-1", ["x"]);
  d.getMap("notes").set("A", new Y.Text("Tide"));
  return d;
}

describe("unsentIn", () => {
  it("counts actions and rewritten notes the room lacks, not what the room has more of", () => {
    const room = plan();
    const local = copyOf(room);
    expect(unsentIn(local, room)).toBe(0);
    room.getMap("actions").set("a-2", ["y"]);
    noteOf(room, "A").insert(4, " table");
    expect(unsentIn(local, room)).toBe(0);
    local.getMap("actions").set("a-3", ["z"]);
    local.getMap("notes").set("B", new Y.Text());
    expect(unsentIn(local, room)).toBe(1);
    noteOf(local, "A").insert(0, "High ");
    expect(unsentIn(local, room)).toBe(2);
    noteOf(local, "B").insert(0, "Wind");
    expect(unsentIn(local, room)).toBe(3);
  });

  it("counts a deletion in a note", () => {
    const room = plan();
    const local = copyOf(room);
    noteOf(local, "A").delete(0, 2);
    expect(unsentIn(local, room)).toBe(1);
  });
});

describe("readBack", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const begin = (ticket: () => Promise<string> = async () => "tk") => {
    const factory = fakeFactory();
    const reading = readBack({ factory, host: "h", room: "s.p", ticket });
    return { reading, provider: factory.all[0] };
  };

  it("answers with an empty document filled from the room, then closes", async () => {
    const { reading, provider } = begin();
    await vi.advanceTimersByTimeAsync(0);
    expect(provider.lastParams).toEqual({ ticket: "tk" });
    provider.deliver(Y.encodeStateAsUpdate(plan()));
    provider.emitSynced(true);
    expect([...(await reading.done).getMap("actions").keys()]).toEqual(["a-1"]);
    expect(provider.calls).toEqual(["connect", "destroy"]);
  });

  it("fails on a refused ticket, a closed connection, a silent server and a stop", async () => {
    const refused = new AppError("share.ended", "m");
    const a = begin(() => Promise.reject(refused));
    await expect(a.reading.done).rejects.toBe(refused);
    const b = begin();
    const closed = expect(b.reading.done).rejects.toMatchObject({ code: "share.readback" });
    b.provider.closeWith(4409, "");
    await closed;
    const c = begin();
    const silent = expect(c.reading.done).rejects.toMatchObject({ code: "share.readback" });
    await vi.advanceTimersByTimeAsync(READ_BACK_MS);
    await silent;
    const d = begin();
    const stopped = expect(d.reading.done).rejects.toMatchObject({ code: "share.readback" });
    d.reading.cancel();
    await stopped;
    [a, b, c, d].forEach((x) => expect(x.provider.calls).toEqual(["connect", "destroy"]));
  });
});

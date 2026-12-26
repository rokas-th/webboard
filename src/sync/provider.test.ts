import * as encoding from "lib0/encoding";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as syncProtocol from "y-protocols/sync";
import * as Y from "yjs";
import YProvider from "y-partyserver/provider";
import { yProviderFactory, type ProviderLike } from "./provider";

class StubSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static readonly urls: string[] = [];
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  binaryType = "blob";
  readonly sent: unknown[] = [];

  constructor(url: string) {
    StubSocket.urls.push(url);
  }

  addEventListener(): void {}

  send(data: unknown): void {
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 3;
  }
}

class LiveSocket extends EventTarget {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static readonly made: LiveSocket[] = [];
  readonly CONNECTING = 0;
  readonly OPEN = 1;
  readonly CLOSING = 2;
  readonly CLOSED = 3;
  readyState = 0;
  binaryType = "blob";
  readonly sent: Uint8Array[] = [];

  constructor(readonly url: string) {
    super();
    LiveSocket.made.push(this);
  }

  send(data: Uint8Array): void {
    if (this.readyState !== 1) throw new Error("sent on a socket that is not open");
    this.sent.push(data);
  }

  close(): void {
    this.readyState = 2;
  }

  open(): void {
    this.readyState = 1;
    this.dispatchEvent(new Event("open"));
  }

  receive(bytes: Uint8Array): void {
    this.dispatchEvent(new MessageEvent("message", { data: bytes.slice().buffer }));
  }

  receiveText(data: string): void {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }

  shut(code: number): void {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code }));
  }
}

const frame = (write: (encoder: encoding.Encoder) => void): Uint8Array => {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0);
  write(encoder);
  return encoding.toUint8Array(encoder);
};

const step1 = (doc: Y.Doc): Uint8Array => frame((e) => syncProtocol.writeSyncStep1(e, doc));
const step2 = (doc: Y.Doc): Uint8Array => frame((e) => syncProtocol.writeSyncStep2(e, doc));
const updateOf = (doc: Y.Doc): Uint8Array => frame((e) => syncProtocol.writeUpdate(e, Y.encodeStateAsUpdate(doc)));

const kindsOf = (socket: LiveSocket): number[] => socket.sent.filter((b) => b[0] === 0).map((b) => b[1]);

const lastSocket = (): LiveSocket => LiveSocket.made[LiveSocket.made.length - 1];

const written = (key: string): Y.Doc => {
  const doc = new Y.Doc();
  doc.getMap("actions").set(key, 1);
  return doc;
};

afterEach(() => {
  vi.unstubAllGlobals();
  StubSocket.urls.length = 0;
  LiveSocket.made.length = 0;
});

describe("yProviderFactory", () => {
  it("the factory connects with a fresh ticket", async () => {
    vi.stubGlobal("WebSocket", StubSocket);
    const tickets = ["tk_1", "tk_2"];
    const params = vi.fn(async () => ({ ticket: tickets.shift() ?? "none" }));
    const provider = yProviderFactory("webboard.rokass.org", "P0000000000", new Y.Doc(), params);
    await provider.connect();
    expect(StubSocket.urls).toHaveLength(1);
    const u = new URL(StubSocket.urls[0]);
    expect(u.protocol).toBe("wss:");
    expect(u.host).toBe("webboard.rokass.org");
    expect(u.pathname).toBe("/parties/room/P0000000000");
    expect(u.searchParams.get("ticket")).toBe("tk_1");
    expect(u.searchParams.has("_pk")).toBe(true);
    expect(params).toHaveBeenCalledTimes(1);
    provider.destroy();
  });

  it("an account room keeps its dot in the path", async () => {
    vi.stubGlobal("WebSocket", StubSocket);
    const provider = yProviderFactory("webboard.rokass.org", "acc00000001.ix-acc00000001", new Y.Doc(), async () => ({ ticket: "tk_1" }));
    await provider.connect();
    expect(new URL(StubSocket.urls[0]).pathname).toBe("/parties/room/acc00000001.ix-acc00000001");
    provider.destroy();
  });

  it("does not connect until asked", () => {
    vi.stubGlobal("WebSocket", StubSocket);
    const params = vi.fn(async () => ({ ticket: "tk_1" }));
    const provider = yProviderFactory("webboard.rokass.org", "P0000000000", new Y.Doc(), params);
    expect(StubSocket.urls).toHaveLength(0);
    expect(params).not.toHaveBeenCalled();
    provider.destroy();
  });

  it("has no awareness state before connect", () => {
    vi.stubGlobal("WebSocket", StubSocket);
    const provider = yProviderFactory("webboard.rokass.org", "P0000000000", new Y.Doc(), async () => ({ ticket: "tk_1" }));
    if (!(provider instanceof YProvider)) throw new Error("the factory made another provider");
    expect(provider.awareness.getLocalState()).toBeNull();
    expect(provider.maxBackoffTime).toBe(30_000);
    expect(provider.disableBc).toBe(true);
    provider.destroy();
  });
});

describe("the provider's questions", () => {
  const opened: ProviderLike[] = [];

  afterEach(() => {
    opened.splice(0).forEach((p) => p.destroy());
  });

  const live = async (ydoc = new Y.Doc()): Promise<{ provider: ProviderLike; socket: LiveSocket; ydoc: Y.Doc }> => {
    vi.stubGlobal("WebSocket", LiveSocket);
    const provider = yProviderFactory("webboard.rokass.org", "P0000000000", ydoc, async () => ({ ticket: "tk_1" }));
    opened.push(provider);
    await provider.connect();
    const socket = lastSocket();
    socket.open();
    return { provider, socket, ydoc };
  };

  it("the opening answer confirms nothing, also when the question is asked while it is read", async () => {
    const { provider, socket } = await live();
    const first = vi.fn();
    provider.on("synced", (on) => {
      if (on) provider.confirm(first);
    });
    expect(kindsOf(socket)).toEqual([0]);
    socket.receive(step2(written("a")));
    expect(provider.synced).toBe(true);
    expect(kindsOf(socket)).toEqual([0, 0]);
    expect(first).not.toHaveBeenCalled();
    socket.receive(step2(new Y.Doc()));
    expect(first).toHaveBeenCalledTimes(1);
    socket.receive(step2(new Y.Doc()));
    expect(first).toHaveBeenCalledTimes(1);
  });

  it("answers settle the questions in the order they were asked, one each", async () => {
    const { provider, socket } = await live();
    socket.receive(step2(new Y.Doc()));
    const seen: string[] = [];
    provider.confirm(() => seen.push("one"));
    provider.confirm(() => seen.push("two"));
    socket.receive(step2(new Y.Doc()));
    expect(seen).toEqual(["one"]);
    socket.receive(step2(new Y.Doc()));
    expect(seen).toEqual(["one", "two"]);
  });

  it("neither another device's update nor the server's own question answers one", async () => {
    const { provider, socket, ydoc } = await live();
    socket.receive(step2(new Y.Doc()));
    const answered = vi.fn();
    provider.confirm(answered);
    socket.receive(updateOf(written("b")));
    socket.receive(step1(new Y.Doc()));
    expect(ydoc.getMap("actions").has("b")).toBe(true);
    expect(kindsOf(socket)).toEqual([0, 0, 1]);
    expect(answered).not.toHaveBeenCalled();
    socket.receive(step2(new Y.Doc()));
    expect(answered).toHaveBeenCalledTimes(1);
  });

  it("an edit leaves before the question that asks for it", async () => {
    const { provider, socket, ydoc } = await live();
    socket.receive(step2(new Y.Doc()));
    ydoc.getMap("actions").set("mine", 1);
    provider.confirm(() => undefined);
    expect(kindsOf(socket)).toEqual([0, 2, 0]);
  });

  it("a close drops the open questions, and the next connection's answers do not settle them", async () => {
    const { provider, socket } = await live();
    socket.receive(step2(new Y.Doc()));
    const lost = vi.fn();
    provider.confirm(lost);
    socket.shut(1006);
    expect(provider.synced).toBe(false);
    await provider.connect();
    const next = lastSocket();
    expect(next).not.toBe(socket);
    next.open();
    next.receive(step2(new Y.Doc()));
    const answered = vi.fn();
    provider.confirm(answered);
    next.receive(step2(new Y.Doc()));
    expect(answered).toHaveBeenCalledTimes(1);
    expect(lost).not.toHaveBeenCalled();
  });

  it("passes on what the server tells beside the plan", async () => {
    const { provider, socket } = await live();
    const told: string[] = [];
    provider.on("custom-message", (message) => told.push(message));
    socket.receiveText('__YPS:{"kind":"size","near":true,"used":1,"most":2}');
    expect(told).toEqual(['{"kind":"size","near":true,"used":1,"most":2}']);
  });

  it("a question before the first sync is a programming error", async () => {
    const { provider } = await live();
    expect(() => provider.confirm(() => undefined)).toThrow("before it is synced");
  });

  it("a question on a closing socket is not sent and stays unanswered", async () => {
    const { provider, socket } = await live();
    socket.receive(step2(new Y.Doc()));
    socket.close();
    const answered = vi.fn();
    provider.confirm(answered);
    expect(kindsOf(socket)).toEqual([0]);
    socket.shut(1006);
    expect(answered).not.toHaveBeenCalled();
  });
});

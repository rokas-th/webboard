import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppError } from "../../services/appError";
import { AuthorBook } from "../../sync/authors";
import { NameReader } from "./nameReader";

const bookOf = (name: string): AuthorBook => new AuthorBook({ members: [{ id: "memberAAAAA", name, removed: false }], authors: [] });
const HELD = bookOf("Ada");
const READ = bookOf("Ada Lind");
const DOWN = new AppError("share.http", "The server could not be reached.");

interface World {
  reader: NameReader;
  held: ReturnType<typeof vi.fn<() => Promise<AuthorBook | null>>>;
  read: ReturnType<typeof vi.fn<() => Promise<AuthorBook>>>;
  present: Set<string>;
}

const readers: NameReader[] = [];

const world = (): World => {
  const present = new Set(["a1"]);
  const held = vi.fn<() => Promise<AuthorBook | null>>(async () => null);
  const read = vi.fn<() => Promise<AuthorBook>>(async () => READ);
  const reader = new NameReader({ held, read, present: () => new Set(present), now: Date.now });
  readers.push(reader);
  return { reader, held, read, present };
};

const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms);

const opened = async (w: World): Promise<void> => {
  w.reader.start();
  w.reader.allow(true);
  await pass(0);
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  readers.splice(0).forEach((r) => r.stop());
  vi.useRealTimers();
});

describe("NameReader", () => {
  it("shows the kept names first, then what the server sends", async () => {
    const w = world();
    w.held.mockResolvedValue(HELD);
    let send: (b: AuthorBook) => void = () => undefined;
    w.read.mockReturnValue(new Promise((resolve) => (send = resolve)));
    const seen: unknown[] = [];
    w.reader.subscribe(() => seen.push(w.reader.names().book));
    await opened(w);
    expect(w.reader.names()).toEqual({ book: HELD, asked: null, heldError: null, error: null });
    w.present.add("a2");
    send(READ);
    await pass(0);
    expect(w.reader.names()).toEqual({ book: READ, asked: new Set(["a1"]), heldError: null, error: null });
    expect(seen).toEqual([HELD, READ]);
  });

  it("asks nothing of the server while it may not", async () => {
    const w = world();
    w.reader.start();
    await pass(60_000);
    w.reader.changed();
    w.reader.wake();
    await pass(60_000);
    expect([w.held.mock.calls.length, w.read.mock.calls.length]).toEqual([1, 0]);
    w.reader.allow(true);
    await pass(0);
    expect(w.read).toHaveBeenCalledTimes(1);
  });

  it("reads once for several quick changes, 3 s after the last one", async () => {
    const w = world();
    await opened(w);
    await pass(20_000);
    w.reader.changed();
    await pass(2_000);
    w.reader.changed();
    await pass(2_999);
    expect(w.read).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(w.read).toHaveBeenCalledTimes(2);
    await pass(60_000);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("does not wait longer than 10 s in a plan that never rests", async () => {
    const w = world();
    await opened(w);
    await pass(20_000);
    w.reader.changed();
    for (let s = 0; s < 9; s += 1) {
      await pass(1_000);
      w.reader.changed();
    }
    expect(w.read).toHaveBeenCalledTimes(1);
    await pass(1_000);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("leaves 10 s between two reads", async () => {
    const w = world();
    await opened(w);
    w.reader.wake();
    await pass(9_999);
    expect(w.read).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("never reads twice at once and reads again for what came meanwhile", async () => {
    const w = world();
    let send: (b: AuthorBook) => void = () => undefined;
    w.read.mockReturnValueOnce(new Promise((resolve) => (send = resolve)));
    await opened(w);
    w.reader.changed();
    w.reader.wake();
    await pass(30_000);
    expect(w.read).toHaveBeenCalledTimes(1);
    send(HELD);
    await pass(10_000);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("keeps the names and what was asked when a read fails, and clears the failure with the next one", async () => {
    const w = world();
    await opened(w);
    w.read.mockRejectedValueOnce(DOWN);
    w.reader.wake();
    await pass(10_000);
    expect(w.reader.names()).toEqual({ book: READ, asked: new Set(["a1"]), heldError: null, error: DOWN });
    w.reader.changed();
    await pass(10_000);
    expect([w.read.mock.calls.length, w.reader.names().error]).toEqual([3, null]);
    await pass(600_000);
    expect(w.read).toHaveBeenCalledTimes(3);
  });

  it("tries a failed read again after 30 s, 1 min, 2 min and then every 5 min", async () => {
    const w = world();
    w.read.mockRejectedValue(DOWN);
    await opened(w);
    for (const [i, pause] of [30_000, 60_000, 120_000, 300_000, 300_000].entries()) {
      await pass(pause - 1);
      expect(w.read).toHaveBeenCalledTimes(i + 1);
      await pass(1);
      expect(w.read).toHaveBeenCalledTimes(i + 2);
    }
  });

  it("starts with the short pause again after a read that worked", async () => {
    const w = world();
    w.read.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(DOWN);
    await opened(w);
    await pass(90_000);
    expect([w.read.mock.calls.length, w.reader.names().error]).toEqual([3, null]);
    await pass(10_000);
    w.read.mockRejectedValueOnce(DOWN);
    w.reader.wake();
    await pass(0);
    expect(w.read).toHaveBeenCalledTimes(4);
    await pass(30_000);
    expect(w.read).toHaveBeenCalledTimes(5);
  });

  it.each<[string, (r: NameReader) => void]>([
    [
      "the computer is online again",
      (r) => {
        r.allow(false);
        r.allow(true);
      },
    ],
    ["the connection to the server is back", (r) => r.wake()],
    [
      "the page is opened again",
      (r) => {
        r.stop();
        r.start();
        r.allow(true);
      },
    ],
  ])("tries a failed read again at once when %s", async (_name, back) => {
    const w = world();
    w.read.mockRejectedValueOnce(DOWN);
    await opened(w);
    await pass(1_000);
    back(w.reader);
    await pass(0);
    expect([w.read.mock.calls.length, w.reader.names().error]).toEqual([2, null]);
  });

  it("does not shorten the wait of a limit when the connection returns", async () => {
    const w = world();
    w.read.mockRejectedValueOnce(DOWN).mockRejectedValueOnce(new AppError("share.rate_limited", "Names were read too often. Try again in 3 minutes."));
    await opened(w);
    await pass(30_000);
    w.reader.allow(false);
    w.reader.allow(true);
    w.reader.wake();
    await pass(179_999);
    expect(w.read).toHaveBeenCalledTimes(2);
    await pass(1);
    expect(w.read).toHaveBeenCalledTimes(3);
  });

  it("does not try again while offline or after the page was closed", async () => {
    const w = world();
    w.read.mockRejectedValue(DOWN);
    await opened(w);
    w.reader.allow(false);
    await pass(600_000);
    expect(w.read).toHaveBeenCalledTimes(1);
    w.reader.allow(true);
    await pass(0);
    expect(w.read).toHaveBeenCalledTimes(2);
    w.reader.stop();
    await pass(600_000);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it.each(["share.access_ended", "share.revoked", "share.ended"])("does not try again by itself after %s", async (code) => {
    const w = world();
    w.read.mockRejectedValue(new AppError(code, "This plan is no longer shared with you."));
    await opened(w);
    await pass(600_000);
    expect(w.read).toHaveBeenCalledTimes(1);
  });

  it("waits as long as a limit says and tries again by itself", async () => {
    const w = world();
    w.read.mockRejectedValueOnce(new AppError("share.rate_limited", "Names were read too often. Try again in 3 minutes."));
    await opened(w);
    w.reader.changed();
    await pass(179_999);
    expect(w.read).toHaveBeenCalledTimes(1);
    await pass(1);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("asks a server that does not know the names only once until it is opened again", async () => {
    const w = world();
    const old = new AppError("share.old_server", "The sync server does not send names yet.");
    w.read.mockRejectedValue(old);
    await opened(w);
    w.reader.changed();
    w.reader.wake();
    w.reader.allow(false);
    w.reader.allow(true);
    await pass(60_000);
    expect([w.read.mock.calls.length, w.reader.names().error]).toEqual([1, old]);
    w.reader.stop();
    await opened(w);
    expect(w.read).toHaveBeenCalledTimes(2);
  });

  it("names kept badly are reported until a read replaces them", async () => {
    const w = world();
    const broken = new AppError("share.io", "Could not read the saved names: x");
    w.held.mockRejectedValue(broken);
    w.reader.start();
    await pass(0);
    expect(w.reader.names().heldError).toBe(broken);
    w.reader.allow(true);
    await pass(0);
    expect(w.reader.names()).toMatchObject({ book: READ, heldError: null });
  });

  it("ignores what arrives after it was stopped", async () => {
    const w = world();
    let send: (b: AuthorBook) => void = () => undefined;
    w.read.mockReturnValue(new Promise((resolve) => (send = resolve)));
    await opened(w);
    w.reader.changed();
    w.reader.stop();
    send(READ);
    await pass(60_000);
    expect([w.reader.names().book, w.read.mock.calls.length]).toEqual([null, 1]);
  });
});

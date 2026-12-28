import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetTauri, resizeListenerCount, resizeWindow, windowState } from "../test/tauriMock";
import { followFullscreen, watchFullscreen, type FullscreenFailures, type FullscreenSource, type Unlisten } from "./fullscreen";

beforeEach(() => {
  resetTauri({});
});

afterEach(() => {
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

interface Pending<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(e: unknown): void;
}

function pending<T>(): Pending<T> {
  const parts: { resolve: ((value: T) => void) | null; reject: ((e: unknown) => void) | null } = { resolve: null, reject: null };
  const promise = new Promise<T>((res, rej) => {
    parts.resolve = res;
    parts.reject = rej;
  });
  const { resolve, reject } = parts;
  if (resolve === null || reject === null) throw new Error("pending: the promise did not hand out its resolvers");
  return { promise, resolve, reject };
}

function fakeSource() {
  const reads: Pending<boolean>[] = [];
  const listens: Pending<Unlisten>[] = [];
  const handlers: (() => void)[] = [];
  const unlisten = vi.fn<Unlisten>();
  const source: FullscreenSource = {
    isFullscreen: () => {
      const read = pending<boolean>();
      reads.push(read);
      return read.promise;
    },
    onResized: (handler) => {
      handlers.push(handler);
      const listen = pending<Unlisten>();
      listens.push(listen);
      return listen.promise;
    },
  };
  const read = (n: number): Pending<boolean> => {
    const found = reads[n];
    if (found === undefined) throw new Error(`fakeSource: no read ${n}, only ${reads.length}`);
    return found;
  };
  const resize = (): void => handlers.forEach((h) => h());
  const listen = (): Pending<Unlisten> => {
    const found = listens[0];
    if (found === undefined) throw new Error("fakeSource: nothing listened for resizes");
    return found;
  };
  return { source, reads, read, resize, listen, unlisten };
}

const settle = async (): Promise<void> => {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
};

const failuresOf = () => ({
  read: vi.fn<(e: unknown) => void>(),
  follow: vi.fn<(e: unknown) => void>(),
  stop: vi.fn<(e: unknown) => void>(),
});

const noFailure: FullscreenFailures = {
  read: (e) => {
    throw new Error(`no read failure expected, got ${String(e)}`);
  },
  follow: (e) => {
    throw new Error(`no follow failure expected, got ${String(e)}`);
  },
  stop: (e) => {
    throw new Error(`no stop failure expected, got ${String(e)}`);
  },
};

describe("followFullscreen", () => {
  it("reads the state once at start and reports it", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    followFullscreen(f.source, onChange, noFailure);
    expect(f.reads).toHaveLength(1);
    f.read(0).resolve(true);
    await settle();
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it("reads once more when the resize listener arrives, so a change between the first read and the listener is not lost", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    followFullscreen(f.source, onChange, noFailure);
    f.read(0).resolve(false);
    await settle();
    f.listen().resolve(f.unlisten);
    await settle();
    expect(f.reads).toHaveLength(2);
    f.read(1).resolve(true);
    await settle();
    expect(onChange.mock.calls).toEqual([[false], [true]]);
  });

  it("lets the read issued after the listener arrives win over a first read that resolves later", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    followFullscreen(f.source, onChange, noFailure);
    f.listen().resolve(f.unlisten);
    await settle();
    f.read(1).resolve(true);
    f.read(0).resolve(false);
    await settle();
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it("reads again after every resize, and only the newest read sets the state when reads resolve out of order", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    followFullscreen(f.source, onChange, noFailure);
    f.listen().resolve(f.unlisten);
    await settle();
    f.resize();
    f.resize();
    expect(f.reads).toHaveLength(4);
    f.read(3).resolve(false);
    await settle();
    f.read(2).resolve(true);
    f.read(1).resolve(true);
    f.read(0).resolve(true);
    await settle();
    expect(onChange.mock.calls).toEqual([[false]]);
    f.resize();
    f.read(4).resolve(true);
    await settle();
    expect(onChange.mock.calls).toEqual([[false], [true]]);
  });

  it("reports a failed read and keeps the state", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    const failures = failuresOf();
    followFullscreen(f.source, onChange, failures);
    f.read(0).resolve(true);
    await settle();
    const failure = new Error("window not found");
    f.resize();
    f.read(1).reject(failure);
    await settle();
    expect(onChange.mock.calls).toEqual([[true]]);
    expect(failures.read.mock.calls).toEqual([[failure]]);
  });

  it("reports a stale read that fails too, and still lets the newest read set the state", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    const failures = failuresOf();
    followFullscreen(f.source, onChange, failures);
    f.resize();
    const failure = new Error("window not found");
    f.read(0).reject(failure);
    f.read(1).resolve(true);
    await settle();
    expect(failures.read.mock.calls).toEqual([[failure]]);
    expect(onChange.mock.calls).toEqual([[true]]);
  });

  it("reports a run of failed reads once, and reports the next run again after a read succeeds", async () => {
    const f = fakeSource();
    const failures = failuresOf();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    followFullscreen(f.source, () => {}, failures);
    f.listen().resolve(f.unlisten);
    await settle();
    f.resize();
    f.resize();
    f.resize();
    const failure = new Error("is_fullscreen not allowed");
    [0, 1, 2, 3, 4].forEach((n) => f.read(n).reject(failure));
    await settle();
    expect(failures.read.mock.calls).toEqual([[failure]]);
    expect(logged).toHaveBeenCalledTimes(4);
    f.resize();
    f.read(5).resolve(false);
    await settle();
    const again = new Error("is_fullscreen failed again");
    f.resize();
    f.read(6).reject(again);
    await settle();
    expect(failures.read.mock.calls).toEqual([[failure], [again]]);
  });

  it("reports a listener that fails as a failure to follow, not as a failed read", async () => {
    const f = fakeSource();
    const failures = failuresOf();
    followFullscreen(f.source, () => {}, failures);
    const failure = new Error("event.listen not allowed");
    f.listen().reject(failure);
    await settle();
    expect(failures.follow.mock.calls).toEqual([[failure]]);
    expect(failures.read).not.toHaveBeenCalled();
  });

  it("stops: ignores reads that resolve later and unlistens", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    const failures = failuresOf();
    const stop = followFullscreen(f.source, onChange, failures);
    f.listen().resolve(f.unlisten);
    await settle();
    stop();
    expect(f.unlisten).toHaveBeenCalledTimes(1);
    f.read(0).resolve(true);
    f.read(1).resolve(true);
    await settle();
    expect(onChange).not.toHaveBeenCalled();
    expect([failures.read.mock.calls, failures.follow.mock.calls, failures.stop.mock.calls]).toEqual([[], [], []]);
  });

  it("unlistens a listener that arrives after stop, and logs a read that fails after stop instead of dropping it", async () => {
    const f = fakeSource();
    const onChange = vi.fn<(full: boolean) => void>();
    const failures = failuresOf();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const stop = followFullscreen(f.source, onChange, failures);
    stop();
    expect(f.unlisten).not.toHaveBeenCalled();
    f.listen().resolve(f.unlisten);
    const late = new Error("late");
    f.read(0).reject(late);
    await settle();
    expect(f.unlisten).toHaveBeenCalledTimes(1);
    expect(f.reads).toHaveLength(1);
    expect(onChange).not.toHaveBeenCalled();
    expect(failures.read).not.toHaveBeenCalled();
    expect(logged.mock.calls).toEqual([["WebBoard: a full-screen read failed after the toolbar stopped following it", late]]);
  });

  it("logs a listener that fails after stop instead of dropping it", async () => {
    const f = fakeSource();
    const failures = failuresOf();
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const stop = followFullscreen(f.source, () => {}, failures);
    stop();
    const late = new Error("listen failed late");
    f.listen().reject(late);
    await settle();
    expect(failures.follow).not.toHaveBeenCalled();
    expect(logged.mock.calls).toEqual([["WebBoard: following the window's full-screen state failed after the toolbar stopped following it", late]]);
  });

  it("reports an unlisten that rejects, on stop and on a listener that arrives after stop", async () => {
    const f = fakeSource();
    const failures = failuresOf();
    const failure = new Error("plugin:event|unlisten failed");
    f.unlisten.mockImplementation(() => Promise.reject(failure));
    const stop = followFullscreen(f.source, () => {}, failures);
    f.listen().resolve(f.unlisten);
    await settle();
    stop();
    await settle();
    expect(failures.stop.mock.calls).toEqual([[failure]]);
    const g = fakeSource();
    const late = failuresOf();
    g.unlisten.mockImplementation(() => Promise.reject(failure));
    followFullscreen(g.source, () => {}, late)();
    g.listen().resolve(g.unlisten);
    await settle();
    expect(late.stop.mock.calls).toEqual([[failure]]);
  });
});

describe("watchFullscreen", () => {
  it("follows the current window through the Tauri window API", async () => {
    windowState.fullscreen = true;
    const onChange = vi.fn<(full: boolean) => void>();
    const stop = watchFullscreen(onChange, noFailure);
    await settle();
    expect(windowState.fullscreenReads).toBe(2);
    expect(resizeListenerCount()).toBe(1);
    expect(onChange.mock.calls).toEqual([[true], [true]]);
    windowState.fullscreen = false;
    resizeWindow();
    await settle();
    expect(windowState.fullscreenReads).toBe(3);
    expect(onChange.mock.calls).toEqual([[true], [true], [false]]);
    stop();
    expect(resizeListenerCount()).toBe(0);
  });

  it("reports a failed read and a failed listener from the window API, each through its own path", async () => {
    const read = new Error("is_fullscreen failed");
    const listen = new Error("listen failed");
    windowState.fullscreenFailure = read;
    windowState.resizeListenFailure = listen;
    const failures = failuresOf();
    const stop = watchFullscreen(() => {}, failures);
    await settle();
    expect([failures.read.mock.calls, failures.follow.mock.calls]).toEqual([[[read]], [[listen]]]);
    stop();
  });
});

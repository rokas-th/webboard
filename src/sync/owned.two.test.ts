import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type * as Y from "yjs";
import type { Intent } from "../actions/intents";
import type * as HomeModule from "../test/shareHome";
import type { Run, ShareServer } from "../test/shareHome";
import { actionsOf, IX } from "../test/syncWorld";
import type * as TauriModule from "../test/tauriMock";
import { SHARE_TEXT } from "../ui/share/text";

const PLAN = "planAAAAAAA";
const FIRST = "s-shareAAAAAA";
const NEXT = "s-shareBBBBBB";

interface Computer {
  home: HomeModule.ShareHome;
  tauri: typeof TauriModule.tauri;
  run: Run;
}

const computers: Computer[] = [];

const settle = async (): Promise<void> => {
  for (let i = 0; i < 60; i += 1) await vi.advanceTimersByTimeAsync(0);
};

const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

async function computer(deviceId: string, server?: ShareServer): Promise<Computer> {
  vi.resetModules();
  vi.doMock("@tauri-apps/api/core", () => import("../test/tauriMock"));
  const { tauri } = await import("../test/tauriMock");
  const { ShareHome } = await import("../test/shareHome");
  const home = new ShareHome({ answers: { device_info: () => ({ deviceId, platform: "macos" }) }, ...(server === undefined ? {} : { server }) });
  const made: Computer = { home, tauri, run: await home.start() };
  computers.push(made);
  await settle();
  return made;
}

async function two(): Promise<[Computer, Computer]> {
  const a = await computer("dev-A");
  const b = await computer("dev-B", a.home.server);
  expect(a.tauri).not.toBe(b.tauri);
  return [a, b];
}

const calls = (c: Computer, cmd: string): number => c.tauri.calls.filter((x) => x.cmd === cmd).length;

const idsOf = (d: Y.Doc): string[] => actionsOf(d).map((x) => x.id).sort();

const localOf = async (c: Computer): Promise<string[]> => idsOf((await c.run.r.doc(PLAN)).ydoc);

const seen = (c: Computer): unknown[] => [c.home.disk.map((m) => [m.shareId, m.stage, m.state]), c.run.r.shareMarks().get(PLAN) ?? null, c.run.m.faults()];

const create = (name: string): Intent => ({ t: "create", kind: "task", name, parent: null, after: null, start: "2026-11-10", dur: 1 });

const change = async (c: Computer, name: string): Promise<void> => {
  (await c.run.r.session(PLAN)).apply(create(name));
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(async () => {
  computers.splice(0).forEach((c) => c.run.stop());
  await settle();
  vi.useRealTimers();
  vi.doUnmock("@tauri-apps/api/core");
  vi.resetModules();
});

it("both share at once: one wins, the other is told to wait and joins the same share", async () => {
  const [a, b] = await two();
  a.home.server.openingMs = 500;
  const first = a.run.m.share(PLAN, "Mira");
  await settle();
  await expect(b.run.m.share(PLAN, "Mira")).rejects.toMatchObject({ code: "share.pending", message: SHARE_TEXT.pending });
  expect(b.run.m.starting(PLAN)).toEqual({ text: SHARE_TEXT.pending, busy: false });
  await advance(500);
  await first;
  await settle();
  const both = [[[FIRST, "shared", "live"]], FIRST, []];
  expect([seen(a), seen(b), b.run.m.starting(PLAN)]).toEqual([both, both, null]);
  await advance(120_000);
  expect([calls(a, "share_start"), calls(b, "share_start"), calls(b, "share_adopt")]).toEqual([1, 1, 1]);
});

it("a waiting start is asked again after the time the server names, when no mark arrives", async () => {
  const [a, b] = await two();
  const { server } = a.home;
  server.opening = true;
  await expect(b.run.m.share(PLAN, "Mira")).rejects.toMatchObject({ code: "share.pending" });
  server.opening = false;
  await advance(59_999);
  expect(calls(b, "share_start")).toBe(1);
  await advance(1);
  expect(calls(b, "share_start")).toBe(2);
  const both = [[[FIRST, "shared", "live"]], FIRST, []];
  expect([seen(a), seen(b)]).toEqual([both, both]);
});

it("one stops while the other is mirroring: both end and no change is lost", async () => {
  const [a, b] = await two();
  await a.run.m.share(PLAN, "Mira");
  await settle();
  await change(b, "Before the stop");
  const stop = a.run.m.stopSharing(FIRST);
  await change(b, "During the stop");
  await expect(stop).resolves.toBe("ended");
  await settle();
  const none = [[], null, []];
  expect([seen(a), seen(b)]).toEqual([none, none]);
  await change(b, "After the stop");
  await settle();
  const held = idsOf(a.home.room(PLAN).ydoc);
  expect(held).toHaveLength(6);
  expect([await localOf(a), await localOf(b)]).toEqual([held, held]);
  expect(a.home.room(IX).ydoc.getMap("shares").size).toBe(0);
  expect([a, b].flatMap((c) => c.run.r.plans().map((l) => [l.id, l.trashed]))).toEqual([
    [PLAN, false],
    [PLAN, false],
  ]);
});

it("one shares while the other stops: the new share starts after the old one is erased, and both have it", async () => {
  const [a, b] = await two();
  await a.run.m.share(PLAN, "Mira");
  await settle();
  const { share_end: end } = a.tauri.answers;
  let release: () => void = () => undefined;
  a.tauri.answers.share_end = (args, options) =>
    new Promise((resolve) => {
      release = () => resolve(null);
      end(args, options);
    });
  const stop = a.run.m.stopSharing(FIRST);
  await advance(100);
  expect(seen(b)).toEqual([[], null, []]);
  await expect(b.run.m.share(PLAN, "Mira")).rejects.toMatchObject({ code: "share.pending" });
  release();
  await expect(stop).resolves.toBe("ended");
  a.home.server.erased = true;
  await advance(60_000);
  const both = [[[NEXT, "shared", "live"]], NEXT, []];
  expect([seen(a), seen(b)]).toEqual([both, both]);
  expect(await localOf(a)).toEqual(await localOf(b));
});

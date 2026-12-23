import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Refused, type Intent } from "../actions/intents";
import { AppError } from "../services/ipc";
import { actionsOf, argsOf, IX, own, ixAct, remotePlan, SP } from "../test/syncWorld";
import { HOME_PLAN, HOME_ROOM, HOME_SHARE, ShareHome, type Run } from "../test/shareHome";
import { tauri } from "../test/tauriMock";
import { SHARE_TEXT } from "../ui/share/text";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const runs: Run[] = [];

const settle = async (): Promise<void> => {
  for (let i = 0; i < 40; i += 1) await vi.advanceTimersByTimeAsync(0);
};

const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

async function start(home: ShareHome): Promise<Run> {
  const run = await home.start();
  runs.push(run);
  await settle();
  return run;
}

const create = (name: string): Intent => ({ t: "create", kind: "task", name, parent: null, after: null, start: "2026-11-10", dur: 1 });

const plan = (run: Run) => run.r.plans().find((l) => l.id === HOME_PLAN);

const markOf = (run: Run): string | null => run.r.shareMarks().get(HOME_PLAN) ?? null;

const idsOf = (d: Y.Doc): string[] => actionsOf(d).map((a) => a.id).sort();

const calls = (cmd: string): number => tauri.calls.filter((c) => c.cmd === cmd).length;

const stagesAsked = (): unknown[] => tauri.calls.filter((c) => c.cmd === "share_stage").map((c) => argsOf(c).stage);

async function shared(o: { local?: boolean } = {}): Promise<{ home: ShareHome; run: Run }> {
  const home = new ShareHome(o);
  const run = await start(home);
  await run.m.share(HOME_PLAN, "Mira");
  await settle();
  expect(home.disk.map((m) => m.stage)).toEqual(["shared"]);
  return { home, run };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(async () => {
  runs.splice(0).forEach((run) => run.stop());
  await settle();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("sharing an own plan", () => {
  it("fills the room, reads it back, writes the mark and only then is shared", async () => {
    const home = new ShareHome();
    const run = await start(home);
    const seen: unknown[] = [];
    const stage = tauri.answers.share_stage;
    tauri.answers.share_stage = (args, options) => {
      const other = new Y.Doc();
      Y.applyUpdate(other, Y.encodeStateAsUpdate(home.room(IX).ydoc));
      seen.push([other.getMap("shares").toJSON(), idsOf(home.room(HOME_ROOM).ydoc)]);
      return stage(args, options);
    };
    await run.m.share(HOME_PLAN, "Mira");
    expect(run.m.work(HOME_SHARE)).toEqual({ doing: "share", busy: true, error: null });
    await settle();
    const doc = (await run.r.doc(HOME_PLAN)).ydoc;
    expect(seen).toEqual([[{ [HOME_PLAN]: { id: HOME_SHARE } }, idsOf(doc)]]);
    expect(stagesAsked()).toEqual(["shared"]);
    expect(run.m.work(HOME_SHARE)).toBeNull();
    expect(plan(run)?.share).toEqual({ id: HOME_SHARE, kind: "owner", role: "owner", state: "live", stage: "shared" });
    expect(run.m.faults()).toEqual([]);
  });

  it("moves a plan of this computer to the space first", async () => {
    const { run } = await shared({ local: true });
    expect(plan(run)).toMatchObject({ space: SP, trashed: false });
    expect(markOf(run)).toBe(HOME_SHARE);
  });

  it("writes no mark while the room lacks a change, and says so after thirty seconds", async () => {
    const home = new ShareHome();
    home.deafRooms.add(HOME_ROOM);
    const run = await start(home);
    await run.m.share(HOME_PLAN, "Mira");
    await advance(20_000);
    expect([markOf(run), run.m.work(HOME_SHARE)?.busy]).toEqual([null, true]);
    await advance(10_001);
    expect(markOf(run)).toBeNull();
    expect(run.m.work(HOME_SHARE)).toMatchObject({ doing: "share", busy: false });
    expect(run.m.faults()).toHaveLength(1);
    expect(run.m.faults()[0]).toContain(SHARE_TEXT.shareUnfinished);
    home.deafRooms.clear();
    home.hangUp(HOME_ROOM, 1006);
    await settle();
    run.m.shareAgain(HOME_SHARE);
    await settle();
    expect([markOf(run), run.m.work(HOME_SHARE), run.m.faults()]).toEqual([HOME_SHARE, null, []]);
  });

  it("a share resumed after a restart is read back before its mark, too", async () => {
    const home = new ShareHome();
    home.deafRooms.add(HOME_ROOM);
    const first = await start(home);
    await first.m.share(HOME_PLAN, "Mira");
    runs.splice(0).forEach((run) => run.stop());
    await settle();
    const run = await start(home);
    await advance(20_000);
    expect([home.disk[0].stage, markOf(run), run.m.work(HOME_SHARE)]).toEqual(["filling", null, { doing: "share", busy: true, error: null }]);
    home.deafRooms.clear();
    home.hangUp(HOME_ROOM, 1006);
    await advance(15_000);
    expect([home.disk[0].stage, markOf(run), run.m.work(HOME_SHARE)]).toEqual(["shared", HOME_SHARE, null]);
  });

  it("an unfinished share can be stopped without its room", async () => {
    const home = new ShareHome();
    home.closedRooms.add(HOME_ROOM);
    const run = await start(home);
    await run.m.share(HOME_PLAN, "Mira");
    await advance(30_001);
    expect(run.m.work(HOME_SHARE)?.busy).toBe(false);
    expect(await run.m.stopSharing(HOME_SHARE)).toBe("ended");
    await settle();
    expect([home.disk, plan(run)?.share, run.m.faults()]).toEqual([[], undefined, []]);
  });

  it("asks nothing of the server for a plan in the Trash, an unknown plan or a computer without internet", async () => {
    const home = new ShareHome();
    const run = await start(home);
    await expect(run.m.share("planZZZZZZZ", "Mira")).rejects.toEqual(new Refused(SHARE_TEXT.notListed));
    home.online = false;
    await expect(run.m.share(HOME_PLAN, "Mira")).rejects.toEqual(new Refused(SHARE_TEXT.connectToShare));
    home.online = true;
    run.r.trashPlan(HOME_PLAN);
    await expect(run.m.share(HOME_PLAN, "Mira")).rejects.toEqual(new Refused(SHARE_TEXT.notListed));
    expect(calls("share_start")).toBe(0);
  });

  it.each([
    ["share.lapsed", "Pay.", SHARE_TEXT.ownLapsed],
    ["share.pending", "Pending.", SHARE_TEXT.pending],
    ["share.rejected", "The server's own words.", "The server's own words."],
  ])("a start refused with %s says it in one sentence and leaves nothing", async (code, message, says) => {
    const home = new ShareHome();
    const run = await start(home);
    tauri.answers.share_start = () => {
      throw { code, message };
    };
    await expect(run.m.share(HOME_PLAN, "Mira")).rejects.toMatchObject({ code, message: says });
    expect([home.disk, markOf(run), run.m.faults()]).toEqual([[], null, []]);
  });

  it("a shared plan cannot go to the Trash, and can again after stopping", async () => {
    const { run } = await shared();
    expect(() => run.r.trashPlan(HOME_PLAN)).toThrow(new Refused(SHARE_TEXT.stopFirst));
    await run.m.stopSharing(HOME_SHARE);
    await settle();
    run.r.trashPlan(HOME_PLAN);
    expect(plan(run)?.trashed).toBe(true);
  });
});

describe("other own computers", () => {
  it("adopt a share they find in the plan list and connect", async () => {
    const home = new ShareHome();
    home.served = "live";
    const run = await start(home);
    expect(calls("share_adopt")).toBe(0);
    home.room(IX).ydoc.getMap("shares").set(HOME_PLAN, { id: HOME_SHARE });
    await settle();
    expect(calls("share_adopt")).toBe(1);
    expect(plan(run)?.share).toMatchObject({ id: HOME_SHARE, stage: "shared" });
    expect(home.room(HOME_ROOM).providers.size).toBe(1);
  });

  it("ask again after a connection fault, and show it until then", async () => {
    const home = new ShareHome();
    home.served = "live";
    const adopt = tauri.answers.share_adopt;
    tauri.answers.share_adopt = () => {
      throw { code: "share.http", message: "No connection." };
    };
    const run = await start(home);
    home.room(IX).ydoc.getMap("shares").set(HOME_PLAN, { id: HOME_SHARE });
    await settle();
    expect(run.m.faults()).toEqual([SHARE_TEXT.ownFault("Harbour", "No connection.")]);
    tauri.answers.share_adopt = adopt;
    await advance(1000);
    expect([run.m.faults(), plan(run)?.share?.id]).toEqual([[], HOME_SHARE]);
  });

  it("remove a mark whose share is over", async () => {
    const home = new ShareHome();
    home.served = "ended";
    const run = await start(home);
    home.room(IX).ydoc.getMap("shares").set(HOME_PLAN, { id: HOME_SHARE });
    await settle();
    expect([markOf(run), home.disk]).toEqual([null, []]);
    expect(home.room(IX).ydoc.getMap("shares").size).toBe(0);
  });

  it("follow a share another computer stopped", async () => {
    const { home, run } = await shared();
    home.served = "ended";
    home.hangUp(HOME_ROOM, 4410);
    await settle();
    expect([markOf(run), home.disk, plan(run)?.share]).toEqual([null, [], undefined]);
    expect(plan(run)).toMatchObject({ space: SP, trashed: false });
    expect(calls("share_adopt")).toBe(0);
  });

  it("write a lost mark again while the share still answers", async () => {
    const { home, run } = await shared();
    home.room(IX).ydoc.getMap("shares").delete(HOME_PLAN);
    await settle();
    expect([markOf(run), home.disk.length]).toEqual([HOME_SHARE, 1]);
  });

  it("a removed own computer asks to be let in once, then says it is out", async () => {
    const { home, run } = await shared();
    const ticket = tauri.answers.share_ticket;
    tauri.answers.share_ticket = () => {
      home.disk = home.disk.map((s) => ({ ...s, state: "device-removed" }));
      throw { code: "share.revoked", message: "Removed." };
    };
    const before = calls("share_adopt");
    home.hangUp(HOME_ROOM, 4403);
    await settle();
    expect(calls("share_adopt") - before).toBe(1);
    expect(run.m.faults()).toEqual([SHARE_TEXT.ownFault("Harbour", SHARE_TEXT.ownDeviceRemoved)]);
    tauri.answers.share_ticket = ticket;
  });
});

describe("stopping", () => {
  it("reads the own room first, says ending before it asks the server, and keeps the plan with a change made meanwhile", async () => {
    const { home, run } = await shared();
    const order: string[] = [];
    ["share_stage", "share_end", "share_forget"].forEach((cmd) => {
      const answer = tauri.answers[cmd];
      tauri.answers[cmd] = (args, options) => {
        order.push(cmd);
        return answer(args, options);
      };
    });
    const s = await run.r.session(HOME_PLAN);
    s.apply(create("Late"));
    const before = idsOf((await run.r.doc(HOME_PLAN)).ydoc);
    expect(await run.m.stopSharing(HOME_SHARE)).toBe("ended");
    await settle();
    expect(order).toEqual(["share_stage", "share_end", "share_forget"]);
    expect(idsOf((await run.r.doc(HOME_PLAN)).ydoc)).toEqual(before);
    expect(idsOf(home.room(HOME_PLAN).ydoc)).toEqual(before);
    expect([markOf(run), home.disk, run.m.faults()]).toEqual([null, [], []]);
  });

  it("changes nothing when a link is down", async () => {
    const { home, run } = await shared();
    home.closedRooms.add(HOME_PLAN);
    home.hangUp(HOME_PLAN, 1006);
    await settle();
    await expect(run.m.stopSharing(HOME_SHARE)).rejects.toEqual(new Refused(SHARE_TEXT.connectToStop));
    expect([markOf(run), home.disk[0].stage, calls("share_end"), run.m.faults()]).toEqual([HOME_SHARE, "shared", 0, []]);
  });

  it("changes nothing when the own room does not hold everything", async () => {
    const { home, run } = await shared();
    home.deafRooms.add(HOME_PLAN);
    home.hangUp(HOME_PLAN, 1006);
    await settle();
    (await run.r.session(HOME_PLAN)).apply(create("Only here"));
    const over = expect(run.m.stopSharing(HOME_SHARE)).rejects.toMatchObject({ code: "share.incomplete" });
    await advance(30_001);
    await over;
    expect([markOf(run), home.disk[0].stage, calls("share_end")]).toEqual([HOME_SHARE, "shared", 0]);
  });

  it("an unreachable server leaves it unfinished, shown until the next try", async () => {
    const { home, run } = await shared();
    const end = tauri.answers.share_end;
    tauri.answers.share_end = () => {
      throw { code: "share.http", message: "No connection." };
    };
    await expect(run.m.stopSharing(HOME_SHARE)).rejects.toBeInstanceOf(AppError);
    await settle();
    expect(run.m.work(HOME_SHARE)).toEqual({ doing: "stop", busy: false, error: "No connection." });
    expect([home.disk[0].stage, markOf(run)]).toEqual(["ending", HOME_SHARE]);
    expect(run.m.faults()).toEqual([SHARE_TEXT.ownFault("Harbour", `${SHARE_TEXT.stopUnfinished} No connection.`)]);
    tauri.answers.share_end = end;
    run.m.shareAgain(HOME_SHARE);
    await settle();
    expect([home.disk, markOf(run), run.m.faults()]).toEqual([[], null, []]);
  });

  it("a server that still erases counts as stopped and says so", async () => {
    const { home, run } = await shared();
    const end = tauri.answers.share_end;
    tauri.answers.share_end = (args, options) => {
      end(args, options);
      throw { code: "share.purge_pending", message: "Pending." };
    };
    expect(await run.m.stopSharing(HOME_SHARE)).toBe("erasing");
    await settle();
    expect([home.disk, markOf(run)]).toEqual([[], null]);
  });

  it("leaves a mark that names a newer share alone", async () => {
    const { home, run } = await shared();
    const newer = "s-shareBBBBBB";
    const end = tauri.answers.share_end;
    tauri.answers.share_adopt = () => {
      throw { code: "share.http", message: "No connection." };
    };
    tauri.answers.share_end = (args, options) => {
      home.room(IX).ydoc.getMap("shares").set(HOME_PLAN, { id: newer });
      return end(args, options);
    };
    await run.m.stopSharing(HOME_SHARE);
    await settle();
    expect(markOf(run)).toBe(newer);
  });

  it("a plan deleted forever elsewhere ends its share here", async () => {
    const { home, run } = await shared();
    home.world.purged.add(HOME_PLAN);
    home.served = "ended";
    const ix = home.room(IX).ydoc;
    const provider = home.made.find((p) => p.doc === IX && p.ydoc !== ix);
    if (provider === undefined) throw new Error("no index provider");
    remotePlan(provider, "r-x", [own("ip:" + HOME_PLAN, { t: true, x: true })]);
    home.hangUp(HOME_ROOM, 4410);
    await settle();
    expect(home.disk).toEqual([]);
    expect(run.m.faults()).toEqual([]);
  });
});

describe("a crash at any command", () => {
  const LIMIT = 60;

  async function crashAt(home: ShareHome, at: number, when: "before" | "after", go: (run: Run) => Promise<unknown>): Promise<Run | null> {
    const run = runs[runs.length - 1];
    home.log.length = 0;
    home.crash = { at, when };
    void go(run).catch(() => undefined);
    await advance(100);
    if (!home.crashed) {
      expect(home.log.length).toBeLessThanOrEqual(at);
      return null;
    }
    runs.splice(0).forEach((r) => r.stop());
    await settle();
    const next = await start(home);
    await advance(100);
    return next;
  }

  async function everywhere(ready: () => Promise<ShareHome>, go: (run: Run) => Promise<unknown>, check: (home: ShareHome, run: Run, content: string[], where: string) => Promise<void>): Promise<number> {
    for (let at = 0; at < LIMIT; at += 1) {
      for (const when of ["before", "after"] as const) {
        runs.splice(0).forEach((r) => r.stop());
        const home = await ready();
        const content = idsOf((await runs[runs.length - 1].r.doc(HOME_PLAN)).ydoc);
        const run = await crashAt(home, at, when, go);
        if (run === null) return at;
        await check(home, run, content, `${when} command ${at}, ${home.log[at]}`);
      }
    }
    throw new Error(`The flow issued more than ${LIMIT} commands`);
  }

  it.each([false, true])("while sharing (plan only on this computer: %s): the next start finishes it or nothing was shared", async (local) => {
    const steps = await everywhere(
      async () => {
        const home = new ShareHome({ local });
        await start(home);
        return home;
      },
      (run) => run.m.share(HOME_PLAN, "Mira"),
      async (home, run, content, where) => {
        if (home.disk.length === 0) {
          expect([where, markOf(run), plan(run)?.share]).toEqual([where, null, undefined]);
          await run.m.share(HOME_PLAN, "Mira");
          await settle();
        }
        expect([where, home.disk.map((m) => m.stage), markOf(run), run.m.work(HOME_SHARE), run.m.faults()]).toEqual([where, ["shared"], HOME_SHARE, null, []]);
        expect([where, idsOf((await run.r.doc(HOME_PLAN)).ydoc), idsOf(home.room(HOME_ROOM).ydoc)]).toEqual([where, content, content]);
      },
    );
    expect(steps).toBeGreaterThan(5);
  });

  it("while stopping: the next start finishes it or everything is still shared, and no change is lost", async () => {
    const steps = await everywhere(
      async () => (await shared()).home,
      (run) => run.m.stopSharing(HOME_SHARE),
      async (home, run, content, where) => {
        if (home.disk.length > 0) {
          expect([where, home.disk[0].stage, markOf(run), home.served]).toEqual([where, "shared", HOME_SHARE, "live"]);
          await run.m.stopSharing(HOME_SHARE);
          await settle();
        }
        expect([where, home.disk, markOf(run), home.served, run.m.faults()]).toEqual([where, [], null, "ended", []]);
        expect([where, plan(run)?.trashed, idsOf((await run.r.doc(HOME_PLAN)).ydoc), idsOf(home.room(HOME_PLAN).ydoc)]).toEqual([where, false, content, content]);
      },
    );
    expect(steps).toBeGreaterThan(5);
  });
});

it("an index action and a mark arrive together without disturbing each other", async () => {
  const { home, run } = await shared();
  const [id, raw] = ixAct("s-Z", [], [own("ip:planBBBBBBB", { t: false })], "dev-B");
  home.room(IX).ydoc.getMap("actions").set(id, raw);
  await settle();
  expect(run.r.plans().map((l) => l.id).sort()).toEqual([HOME_PLAN, "planBBBBBBB"].sort());
  expect(markOf(run)).toBe(HOME_SHARE);
});

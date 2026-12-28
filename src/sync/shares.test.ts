import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import { Refused, type Intent } from "../actions/intents";
import { fixedClock } from "../services/clock";
import type { GuestMembership, GuestRole, Membership, OwnerMembership, ShareView } from "../services/ipc";
import { Registry, type PlanListing } from "../store/registry";
import { fakeFactory, type FakeFactory, type FakeProvider } from "../test/fakeProvider";
import { actionsOf, argsOf, fail, headsOf, ip, IX, itemNamed, ixAct, NOW, own, remotePlan, seedIndex, seedPlan, SP, syncWorld, TODAY, type SyncWorld } from "../test/syncWorld";
import { commandsWith, hold, tauri } from "../test/tauriMock";
import { PlanDoc } from "../store/doc";
import { SHARE_TEXT } from "../ui/share/text";
import { shareNotice } from "../ui/share/text";
import { CONFIRM_AFTER_MS, SILENT_MS } from "./link";
import { SyncManager, type ErrorCode, type OwnRooms } from "./manager";
import { ShareManager, type ShareSyncState } from "./shares";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const SERVER = "https://webboard.rokass.org";
const S = "s-shareAAAAAA";
const PLAN = "planAAAAAAA";
const ROOM = `${S}.${PLAN}`;

const guest = (role: GuestRole, o: Partial<GuestMembership> = {}): GuestMembership => ({
  server: SERVER,
  shareId: S,
  plan: PLAN,
  memberId: "memberAAAAA",
  deviceId: "deviceAAAAA",
  kind: "guest",
  role,
  state: "live",
  ...o,
});

const owner = (o: Partial<OwnerMembership> = {}): OwnerMembership => ({
  server: SERVER,
  shareId: S,
  plan: PLAN,
  memberId: "memberAAAAA",
  deviceId: "deviceAAAAA",
  kind: "owner",
  space: SP,
  stage: "shared",
  state: "live",
  ...o,
});

const viewOf = (role: GuestRole): ShareView => ({ plan: PLAN, role, members: [] });

interface World {
  sync: SyncWorld;
  list: () => unknown;
  ticket: () => unknown;
  view: () => unknown;
  names: () => unknown;
  held: () => unknown;
  online: boolean;
}

const NO_SYNC: OwnRooms = { ownRoom: () => null, subscribe: () => () => undefined };

const registries: Registry[] = [];
const managers: { stop(): void }[] = [];

function world(list: readonly Membership[], role: GuestRole = "editor"): World {
  const w: World = {
    sync: syncWorld({
      answers: {
        share_list: () => w.list(),
        share_ticket: () => w.ticket(),
        share_view: () => w.view(),
        share_authors: () => w.names(),
        share_authors_held: () => w.held(),
      },
    }),
    list: () => list,
    ticket: () => ({ ticket: "tk_share", expiresAt: 0 }),
    view: () => viewOf(role),
    names: () => ({ members: [], authors: [] }),
    held: () => null,
    online: true,
  };
  w.sync.status = () => ({ space: null, revoked: false });
  return w;
}

const settle = async (): Promise<void> => {
  for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(0);
};

const advance = async (ms: number): Promise<void> => {
  await vi.advanceTimersByTimeAsync(ms);
  await settle();
};

async function start(w: World, o: { own?: boolean; damaged?: boolean } = {}): Promise<{ r: Registry; f: FakeFactory; m: ShareManager; own: SyncManager | null }> {
  if (o.damaged === true) w.sync.mem.fail("store_load", S, { code: "store.corrupt", message: "Damaged at record 4." });
  const r = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(r);
  const f = fakeFactory();
  const deps = { factory: f, registry: r, online: () => w.online, onlineChange: () => () => undefined, awake: () => () => undefined, now: () => NOW };
  const mine = o.own === true ? new SyncManager({ ...deps, sessions: () => r.openSessions() }) : null;
  if (mine !== null) {
    managers.push(mine);
    await mine.start();
  }
  const m = new ShareManager({ ...deps, own: mine ?? NO_SYNC });
  managers.push(m);
  await m.start();
  await settle();
  return { r, f, m, own: mine };
}

const prov = (f: FakeFactory, room = ROOM): FakeProvider => {
  const p = f.providers.get(room);
  if (p === undefined) throw new Error(`no provider for ${room}`);
  return p;
};

const up = async (p: FakeProvider): Promise<void> => {
  p.emitStatus("connected");
  p.emitSynced(true);
  await settle();
};

const reconnect = async (p: FakeProvider): Promise<void> => {
  await p.connect().catch(() => undefined);
  await settle();
};

const answerReadBack = async (f: FakeFactory, main: FakeProvider, room: Uint8Array): Promise<FakeProvider> => {
  const second = f.all[f.all.length - 1];
  if (second === main || second.doc !== main.doc) throw new Error("no second connection reads the room back");
  second.deliver(room);
  second.emitSynced(true);
  await settle();
  return second;
};

const copyIn = (r: Registry): PlanListing => {
  const found = r.plans().find((l) => l.share?.id === S);
  if (found === undefined) throw new Error("the shared plan is not listed");
  return found;
};

const errorOf = (s: ShareSyncState) => {
  if (s.kind !== "error") throw new Error(`state is ${s.kind}, not an error`);
  return s;
};

const create = (name: string): Intent => ({ t: "create", kind: "task", name, parent: null, after: null, start: "2026-11-10", dur: 1 });

const deletes = (from: number): string[] =>
  tauri.calls
    .slice(from)
    .map((c) => c.cmd)
    .filter((cmd) => cmd === "store_delete" || cmd === "store_set_aside" || cmd === "share_forget");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
});

afterEach(async () => {
  managers.splice(0).forEach((m) => m.stop());
  await settle();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("ShareManager: a guest copy", () => {
  it("opens its room without a sync space, under the share id on disk", async () => {
    const w = world([guest("editor")]);
    const { r, f, m } = await start(w);
    expect([...f.providers.keys()]).toEqual([ROOM]);
    const p = prov(f);
    expect([p.host, p.lastParams]).toEqual(["webboard.rokass.org", { ticket: "tk_share" }]);
    expect(commandsWith(0, "share_ticket", { shareId: S })).toBe(1);
    expect(tauri.calls.some((c) => c.cmd === "sync_ticket")).toBe(false);
    expect(copyIn(r)).toMatchObject({ id: S, space: null, trashed: false, share: { id: S, kind: "guest", role: "editor", state: "live" } });
    expect(m.state(S)).toEqual({ kind: "syncing" });
    const source = seedPlan(null, "x", "Harbour", { items: ["A"], dev: "dev-B" });
    p.deliver(Y.encodeStateAsUpdate(source));
    await up(p);
    expect(m.state(S)).toEqual({ kind: "synced" });
    const session = await r.session(S);
    expect(session.view().plan.name).toBe("Harbour");
    session.apply(create("Mine"));
    expect(itemNamed(p.ydoc, "Mine")).toBeTypeOf("string");
    expect(w.sync.mem.docs.has(S)).toBe(true);
  });

  it("keeps its synced heads under the room name, only once the role is known on this connection", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f, m } = await start(w);
    const view = hold("share_view");
    const p = prov(f);
    await up(p);
    expect(r.syncedHeads(ROOM)).toBeNull();
    expect(m.waiting(S)).toBe(2);
    view.resolve(viewOf("editor"));
    await settle();
    expect(r.syncedHeads(ROOM)).toEqual(headsOf(p.ydoc));
    expect(r.syncedHeads(S)).toBeNull();
    expect(m.waiting(S)).toBe(0);
  });

  it("an answer before the role is known records nothing, and knowing the role asks again", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f, m } = await start(w);
    const view = hold("share_view");
    const p = prov(f);
    p.answers = false;
    await up(p);
    expect(p.asked()).toBe(1);
    p.answer();
    expect(r.syncedHeads(ROOM)).toBeNull();
    view.resolve(viewOf("editor"));
    await settle();
    expect(p.asked()).toBe(1);
    expect(m.waiting(S)).toBe(2);
    p.answer();
    expect(r.syncedHeads(ROOM)).toEqual(headsOf(p.ydoc));
    expect(m.waiting(S)).toBe(0);
  });

  it("a note that never reached the server is named when an editor's access ends", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    expect(m.waiting(S)).toBe(0);
    p.answers = false;
    new PlanDoc(p.ydoc).note(itemNamed(p.ydoc, "A")).insert(0, "Bring the charts");
    expect(m.waiting(S)).toBe(1);
    w.ticket = fail({ code: "share.access_ended", message: "m" });
    p.closeWith(4403, "");
    await reconnect(p);
    expect(copyIn(r).share?.state).toBe("removed");
    expect(m.waiting(S)).toBe(1);
    expect(shareNotice({ id: S, kind: "guest", role: "editor", state: "removed" }, m.state(S), m.waiting(S), null)?.lines).toContain(SHARE_TEXT.unsent(1));
  });

  it("an answer to a viewer records nothing", async () => {
    const w = world([guest("viewer")], "viewer");
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f } = await start(w);
    const p = prov(f);
    p.answers = false;
    await up(p);
    p.answer();
    await advance(CONFIRM_AFTER_MS);
    p.answer();
    await settle();
    expect(p.asked()).toBe(0);
    expect(r.syncedHeads(ROOM)).toBeNull();
  });

  it("a silent room gets a new connection, which learns the role again before it records anything", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const synced = r.syncedHeads(ROOM);
    p.answers = false;
    (await r.session(S)).apply(create("Unsent"));
    await advance(CONFIRM_AFTER_MS + SILENT_MS);
    expect(errorOf(m.state(S))).toMatchObject({ code: "unreachable", waiting: 1 });
    expect(p.calls).toEqual(["connect", "destroy"]);
    const second = prov(f);
    expect(second).not.toBe(p);
    const view = hold("share_view");
    await up(second);
    expect(r.syncedHeads(ROOM)).toEqual(synced);
    view.resolve(viewOf("editor"));
    await settle();
    expect(r.syncedHeads(ROOM)).toEqual(headsOf(p.ydoc));
    expect([m.state(S), m.waiting(S)]).toEqual([{ kind: "synced" }, 0]);
  });

  it("a viewer's plan opens read-only and refuses every write", async () => {
    const w = world([guest("viewer")], "viewer");
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    expect(s.readOnlyReason).toBe(SHARE_TEXT.viewer);
    const before = actionsOf(p.ydoc).length;
    const root = headsOf(p.ydoc)[0];
    [() => s.apply(create("B")), () => s.apply({ t: "rename", item: itemNamed(p.ydoc, "A"), name: "X" }), () => s.undo(), () => s.redo(), () => s.revert(root)].forEach((write) => expect(write).toThrow(new Refused(SHARE_TEXT.viewer)));
    expect([s.canUndo(), s.canRedo()]).toEqual([false, false]);
    expect(actionsOf(p.ydoc)).toHaveLength(before);
  });

  it("4409 locks the plan until the new role is known, and changes made before stay counted for a new viewer", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    const synced = r.syncedHeads(ROOM);
    expect(s.readOnlyReason).toBeNull();
    const room = Y.encodeStateAsUpdate(p.ydoc);
    p.emitStatus("disconnected");
    s.apply(create("Unsent"));
    expect(m.waiting(S)).toBe(1);
    w.view = () => viewOf("viewer");
    p.closeWith(4409, "Role changed");
    expect(s.readOnlyReason).toBe(SHARE_TEXT.checking(null));
    expect(m.waiting(S)).toBe("unknown");
    await reconnect(p);
    await up(p);
    expect(s.readOnlyReason).toBe(SHARE_TEXT.viewer);
    expect(copyIn(r).share?.role).toBe("viewer");
    expect(m.waiting(S)).toBe("unknown");
    const second = await answerReadBack(f, p, room);
    expect(second.calls).toEqual(["connect", "destroy"]);
    expect(m.waiting(S)).toBe(1);
    expect(r.syncedHeads(ROOM)).toEqual(synced);
    expect(itemNamed(p.ydoc, "Unsent")).toBeTypeOf("string");
    w.view = () => viewOf("editor");
    p.closeWith(4409, "Role changed");
    await reconnect(p);
    await up(p);
    expect(s.readOnlyReason).toBeNull();
    expect(m.waiting(S)).toBe(0);
  });

  it("counts what a dropped connection never delivered as an editor, actions and note text, once the person is a viewer", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    const room = Y.encodeStateAsUpdate(p.ydoc);
    const sent = headsOf(p.ydoc);
    s.apply(create("One"));
    s.apply(create("Two"));
    new PlanDoc(p.ydoc).note(itemNamed(p.ydoc, "A")).insert(0, "Bring the charts");
    expect(r.syncedHeads(ROOM)).toEqual(sent);
    expect(m.waiting(S)).toBe(3);
    w.view = () => viewOf("viewer");
    p.closeWith(4409, "Role changed");
    await reconnect(p);
    await up(p);
    expect(m.waiting(S)).toBe("unknown");
    await answerReadBack(f, p, room);
    expect(m.waiting(S)).toBe(3);
    w.ticket = fail({ code: "share.access_ended", message: "m" });
    p.closeWith(4403, "");
    await reconnect(p);
    expect(copyIn(r).share?.state).toBe("removed");
    expect(m.waiting(S)).toBe(3);
  });

  it("reads the room back again when that fails, and says unknown until it is known", async () => {
    const w = world([guest("viewer")], "viewer");
    seedPlan(w.sync.mem, S, "Harbour");
    const { f, m } = await start(w);
    const p = prov(f);
    expect(m.waiting(S)).toBe("unknown");
    await up(p);
    f.all[1].closeWith(1006, "");
    await settle();
    expect(errorOf(m.state(S))).toMatchObject({ code: "unreachable", cause: "share.readback", waiting: "unknown" });
    await advance(1_000);
    expect(f.all).toHaveLength(3);
    await advance(30_000);
    expect(f.all[2].calls).toEqual(["connect", "destroy"]);
    await advance(2_000);
    await answerReadBack(f, p, Y.encodeStateAsUpdate(p.ydoc));
    expect(m.waiting(S)).toBe(0);
    expect(m.state(S)).toEqual({ kind: "synced" });
    expect(f.all).toHaveLength(4);
  });

  it("keeps the last count of an editor whose access ended, and knows none for one that ended before this start", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    expect(m.waiting("s-shareBBBBBB")).toBe("unknown");
    const p = prov(f);
    await up(p);
    p.emitStatus("disconnected");
    (await r.session(S)).apply(create("Late"));
    w.ticket = fail({ code: "share.ended", message: "m" });
    await reconnect(p);
    expect(m.waiting(S)).toBe(1);
    w.list = () => [guest("editor", { state: "ended" })];
    await m.refresh();
    expect(m.waiting(S)).toBe(1);
    const again = new ShareManager({ factory: f, registry: r, own: NO_SYNC, online: () => true, onlineChange: () => () => undefined, awake: () => () => undefined, now: () => NOW });
    managers.push(again);
    await again.start();
    expect(again.waiting(S)).toBe("unknown");
  });

  it("offline before the copy has loaded the count is unknown", async () => {
    const w = world([guest("editor")]);
    w.online = false;
    const { m, f } = await start(w, { damaged: true });
    expect(f.all).toEqual([]);
    expect(m.waiting(S)).toBe("unknown");
    expect(m.state(S)).toEqual({ kind: "offline", waiting: "unknown" });
  });

  it("after 4409 a view that keeps failing is asked again, and the reason names the error", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    const views = (): number => commandsWith(0, "share_view", { shareId: S });
    w.view = fail({ code: "share.refused", message: "Server answered 418 teapot." });
    p.closeWith(4409, "Role changed");
    await reconnect(p);
    await up(p);
    const asked = views();
    expect(s.readOnlyReason).toBe(SHARE_TEXT.checking("Server answered 418 teapot."));
    expect(s.readOnlyReason).toContain("Server answered 418 teapot.");
    await advance(1_000);
    expect(views()).toBe(asked + 1);
    await advance(1_999);
    expect(views()).toBe(asked + 1);
    await advance(1);
    expect(views()).toBe(asked + 2);
    w.view = () => viewOf("editor");
    await advance(4_000);
    expect(s.readOnlyReason).toBeNull();
    expect(m.state(S)).toEqual({ kind: "synced" });
  });

  it("an older list read never undoes a role learned meanwhile", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    const late = hold("share_list");
    const read = m.refresh();
    w.view = () => viewOf("viewer");
    await up(p);
    expect(copyIn(r).share?.role).toBe("editor");
    late.resolve([guest("editor")]);
    await read;
    await settle();
    expect(copyIn(r).share?.role).toBe("viewer");
  });

  it("an older list read never undoes an ended access", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const late = hold("share_list");
    const read = m.refresh();
    w.ticket = fail({ code: "share.ended", message: "m" });
    p.closeWith(4410, "");
    await reconnect(p);
    late.resolve([guest("editor")]);
    await read;
    await settle();
    expect(copyIn(r).share?.state).toBe("ended");
  });

  it("a keychain that fails while access ends leaves the plan read-only as the file says", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f } = await start(w);
    const p = prov(f);
    await up(p);
    w.ticket = fail({ code: "keychain.io", message: "busy" });
    w.list = () => [guest("editor", { state: "removed" })];
    p.closeWith(4403, "");
    await reconnect(p);
    expect(copyIn(r).share?.state).toBe("removed");
  });

  it("removes the copy from this computer: membership, files, name and heads", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    tauri.answers.share_forget = () => null;
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    await r.session(S);
    expect(r.syncedHeads(ROOM)).not.toBeNull();
    await m.removeCopy(S);
    await settle();
    expect(commandsWith(0, "share_forget", { shareId: S })).toBe(1);
    expect(r.plans()).toEqual([]);
    expect(w.sync.mem.docs.has(S)).toBe(false);
    expect(r.syncedHeads(ROOM)).toBeNull();
    expect(p.calls).toContain("destroy");
    expect(r.openSessions()).toEqual([]);
    w.list = () => [guest("viewer")];
    await m.refresh();
    await settle();
    expect(f.all).toHaveLength(2);
    expect(copyIn(r).share?.role).toBe("viewer");
  });

  it("a copy that could not be forgotten stays, and a second try finishes what the keychain stopped", async () => {
    const w = world([guest("editor", { state: "removed" })]);
    seedPlan(w.sync.mem, S, "Harbour");
    tauri.answers.share_forget = fail({ code: "keychain.io", message: "busy" });
    const { r, m } = await start(w);
    w.list = () => [];
    await expect(m.removeCopy(S)).rejects.toMatchObject({ code: "keychain.io" });
    await settle();
    expect(w.sync.mem.docs.has(S)).toBe(true);
    expect(copyIn(r).share?.state).toBe("unknown");
    await m.removeCopy(S);
    expect(r.plans()).toEqual([]);
    expect(w.sync.mem.docs.has(S)).toBe(false);
  });

  it.each([
    [4403, "share.access_ended", "removed", SHARE_TEXT.removed],
    [4403, "share.revoked", "device-removed", SHARE_TEXT.deviceRemoved],
    [4410, "share.ended", "ended", SHARE_TEXT.ended],
  ] as const)("close %i then %s keeps a read-only copy and erases nothing", async (code, refusal, state, reason) => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"] });
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    const from = tauri.calls.length;
    p.closeWith(code, "");
    await settle();
    expect(copyIn(r).share?.state).toBe("live");
    w.ticket = fail({ code: refusal, message: "m" });
    await reconnect(p);
    expect(copyIn(r).share?.state).toBe(state);
    expect(s.readOnlyReason).toBe(reason);
    expect(itemNamed(s, "A")).toBeTypeOf("string");
    expect(p.calls).toContain("destroy");
    expect(m.state(S)).toEqual({ kind: "off" });
    await advance(600_000);
    expect(f.all).toHaveLength(1);
    expect(deletes(from)).toEqual([]);
    expect(tauri.calls.some((c) => c.cmd === "sync_mark_revoked")).toBe(false);
  });

  it("4402 leaves an editor editing and asks again every five minutes", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const s = await r.session(S);
    const ok = w.ticket;
    w.ticket = fail({ code: "share.lapsed", message: "m" });
    p.closeWith(4402, "");
    await reconnect(p);
    expect(errorOf(m.state(S))).toMatchObject({ code: "lapsed", message: SHARE_TEXT.lapsed, doc: S });
    s.apply(create("Later"));
    expect(m.waiting(S)).toBe(1);
    const connects = p.connects();
    await advance(299_000);
    expect(p.connects()).toBe(connects);
    w.ticket = ok;
    await advance(1_000);
    expect(p.connects()).toBe(connects + 1);
    await up(p);
    expect(m.state(S)).toEqual({ kind: "synced" });
    expect(m.waiting(S)).toBe(0);
  });

  it("retries an unreachable server after 1 s, then 2 s, and waits as long as a limit says", async () => {
    const w = world([guest("editor")]);
    w.ticket = fail({ code: "share.http", message: "No network connection." });
    const { f, m } = await start(w);
    const p = prov(f);
    expect(errorOf(m.state(S)).code).toBe("unreachable");
    await advance(1_000);
    expect(p.connects()).toBe(2);
    w.ticket = fail({ code: "share.rate_limited", message: "Too many. Try again in 2 minutes." });
    await advance(2_000);
    expect(p.connects()).toBe(3);
    expect(errorOf(m.state(S)).code).toBe("limited");
    await advance(119_000);
    expect(p.connects()).toBe(3);
    await advance(1_000);
    expect(p.connects()).toBe(4);
  });

  it.each<[number, ErrorCode, string?]>([
    [4413, "too-large"],
    [1007, "rejected"],
    [1011, "store-failed"],
    [4500, "store-failed"],
    [4413, "account-full", "Account full"],
  ])("close %i stops only this link as %s", async (code, fault, reason = "") => {
    const other = "s-shareBBBBBB";
    const w = world([guest("editor"), guest("editor", { shareId: other, plan: "planBBBBBBB" })]);
    const { f, m } = await start(w);
    const p = prov(f);
    const q = prov(f, `${other}.planBBBBBBB`);
    await up(p);
    await up(q);
    p.closeWith(code, reason);
    expect(errorOf(m.state(S)).code).toBe(fault);
    expect(p.calls[p.calls.length - 1]).toBe("disconnect");
    expect(m.state(other)).toEqual({ kind: "synced" });
    expect(q.calls).toEqual(["connect"]);
  });

  it("asks for the role again when the first question fails", async () => {
    const w = world([guest("editor")]);
    w.view = fail({ code: "share.http", message: "m" });
    const { r, f, m } = await start(w);
    await up(prov(f));
    expect(errorOf(m.state(S)).code).toBe("unreachable");
    w.view = () => viewOf("viewer");
    await advance(1_000);
    expect(m.state(S)).toEqual({ kind: "synced" });
    expect(copyIn(r).share?.role).toBe("viewer");
  });

  it("a view with another shape is a visible fault", async () => {
    const w = world([guest("editor")]);
    w.view = () => ({ plan: PLAN, role: "boss", members: [] });
    const { f, m } = await start(w);
    await up(prov(f));
    expect(errorOf(m.state(S))).toMatchObject({ code: "failed", cause: "ipc.shape" });
  });
});

describe("ShareManager: the list", () => {
  it.each([
    ["an error", fail({ code: "share.io", message: "shares.json is not readable." }), "share.io"],
    ["another shape", () => [{ ...guest("editor"), role: "boss" }], "ipc.shape"],
    ["no list", () => null, "ipc.shape"],
  ])("%s is kept as a fault, and a stored copy stays listed read-only", async (_, list, code) => {
    const w = world([]);
    seedPlan(w.sync.mem, S, "Harbour");
    w.list = list;
    const { r, f, m } = await start(w);
    expect(m.listError()).toMatchObject({ code });
    expect(copyIn(r)).toMatchObject({ id: S, space: null, share: { id: S, kind: "guest", role: null, state: "unknown" } });
    expect((await r.session(S)).readOnlyReason).toBe(SHARE_TEXT.unknown);
    expect(f.all).toEqual([]);
    w.list = () => [guest("editor")];
    await m.refresh();
    await settle();
    expect(m.listError()).toBeNull();
    expect([...f.providers.keys()]).toEqual([ROOM]);
  });

  it("reads the list again by itself after an error, with a growing wait, and stops once it is read", async () => {
    const w = world([]);
    const broken = fail({ code: "share.io", message: "The list of shared plans could not be read." });
    w.list = broken;
    const { m } = await start(w);
    const reads = (): number => tauri.calls.filter((c) => c.cmd === "share_list").length;
    expect([reads(), m.faults()]).toEqual([1, ["The list of shared plans could not be read."]]);
    await advance(999);
    expect(reads()).toBe(1);
    await advance(1);
    expect(reads()).toBe(2);
    await advance(1000);
    expect(reads()).toBe(2);
    w.list = () => [guest("editor")];
    await advance(1000);
    expect([reads(), m.faults()]).toEqual([3, []]);
    await advance(600_000);
    expect(reads()).toBe(3);
  });

  it("does not read the list again after it was stopped", async () => {
    const w = world([]);
    w.list = fail({ code: "share.io", message: "Unreadable." });
    const { m } = await start(w);
    m.stop();
    await advance(600_000);
    expect(tauri.calls.filter((c) => c.cmd === "share_list")).toHaveLength(1);
  });

  it("names a key of an ended share that could not be deleted, until a later try works", async () => {
    const w = world([guest("editor", { state: "removed" })]);
    tauri.answers.share_clear_ended_tokens = fail({ code: "keychain.io", message: "The keychain is locked." });
    const { r, m } = await start(w);
    expect(m.faults()).toEqual([SHARE_TEXT.keyKept("The keychain is locked.")]);
    expect(m.listError()).toBeNull();
    expect(copyIn(r).share?.state).toBe("removed");
    tauri.answers.share_clear_ended_tokens = () => null;
    await m.refresh();
    expect(m.faults()).toEqual([]);
  });

  it("a removed copy opens no room", async () => {
    const w = world([guest("editor", { state: "removed" })]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f } = await start(w);
    expect(f.all).toEqual([]);
    expect((await r.session(S)).readOnlyReason).toBe(SHARE_TEXT.removed);
  });

  it("stop closes the rooms and ignores a late list", async () => {
    const w = world([guest("editor")]);
    const { r, f, m } = await start(w);
    const late = hold("share_list");
    const read = m.refresh();
    m.stop();
    expect(prov(f).calls).toContain("destroy");
    late.resolve([]);
    await read;
    expect(copyIn(r).share?.state).toBe("live");
  });
});

describe("ShareManager: joining, people and leaving", () => {
  const people = [
    { id: "memberOOOOO", name: "Mira", role: "owner" as const, devices: [{ id: "deviceOOOOO", name: "Mac", lastSeenAt: 1 }], removed: false },
    { id: "memberAAAAA", name: "Ben", role: "editor" as const, devices: [], removed: false },
  ];

  it("claims a code for the server it is given and lists the plan, without a sync space", async () => {
    const w = world([]);
    const { r, f, m } = await start(w);
    tauri.answers.share_claim = () => {
      w.list = () => [guest("viewer")];
      return guest("viewer");
    };
    w.view = () => viewOf("viewer");
    await expect(m.join(SERVER, "ABCD-EFGH-JKLM", "Mac")).resolves.toBe(S);
    await settle();
    expect(commandsWith(0, "share_claim", { server: SERVER, code: "ABCD-EFGH-JKLM", deviceName: "Mac" })).toBe(1);
    expect(copyIn(r)).toMatchObject({ id: S, space: null, share: { role: "viewer", state: "live" } });
    expect([...f.providers.keys()]).toEqual([ROOM]);
    expect(tauri.calls.some((c) => c.cmd === "sync_ticket")).toBe(false);
  });

  it("passes on that the list could not be read after a code was accepted", async () => {
    const w = world([]);
    const { m } = await start(w);
    tauri.answers.share_claim = () => {
      w.list = fail({ code: "share.io", message: "Unreadable." });
      return guest("viewer");
    };
    await expect(m.join(SERVER, "ABCD-EFGH-JKLM", "Mac")).rejects.toMatchObject({ code: "share.io", message: SHARE_TEXT.joinedUnread("Unreadable.") });
    await expect(m.refresh()).rejects.toMatchObject({ code: "share.io", message: "Unreadable." });
  });

  it("does not call a plan opened that the list does not hold", async () => {
    const { m } = await start(world([]));
    tauri.answers.share_claim = () => guest("viewer");
    await expect(m.join(SERVER, "ABCD-EFGH-JKLM", "Mac")).rejects.toEqual(new Refused(SHARE_TEXT.joinedUnlisted));
  });

  it.each([
    ["given back", () => null, SHARE_TEXT.ownPlan],
    ["not given back", fail({ code: "share.http", message: "No connection." }), SHARE_TEXT.ownPlanLeft("No connection.")],
  ])("a code for a plan in the own plan list, without a membership here, is refused and %s", async (_, removed, message) => {
    const w = world([]);
    seedIndex(w.sync.mem, "local", [ixAct("l-P", [], [ip(PLAN, false)])]);
    seedPlan(w.sync.mem, PLAN, "Harbour");
    const { r, m } = await start(w);
    const from = tauri.calls.length;
    tauri.answers.share_claim = () => guest("editor");
    tauri.answers.share_remove_member = removed;
    tauri.answers.share_forget = () => null;
    await expect(m.join(SERVER, "ABCD-EFGH-JKLM", "Mac")).rejects.toMatchObject({ code: "share.own_plan", message });
    expect(commandsWith(from, "share_remove_member", { shareId: S, member: "memberAAAAA" })).toBe(1);
    expect(commandsWith(from, "share_forget", { shareId: S })).toBe(1);
    expect(r.plans().map((l) => l.id)).toEqual([PLAN]);
  });

  it("a refused code changes nothing", async () => {
    const { r, m } = await start(world([]));
    tauri.answers.share_claim = fail({ code: "share.bad_code", message: "The code is wrong, used or expired." });
    await expect(m.join(SERVER, "ABCD", "Mac")).rejects.toMatchObject({ code: "share.bad_code" });
    expect(r.plans()).toEqual([]);
  });

  it("learns the owner's name with the role", async () => {
    const w = world([guest("editor")]);
    w.view = () => ({ plan: PLAN, role: "editor", members: people });
    const { f, m } = await start(w);
    expect(m.ownerName(S)).toBeNull();
    await up(prov(f));
    expect(m.ownerName(S)).toBe("Mira");
  });

  it.each([
    ["no members", { plan: PLAN, role: "editor" }],
    ["a member without a name", { plan: PLAN, role: "editor", members: [{ id: "m", role: "owner", devices: [], removed: false }] }],
    ["the owner's role", { plan: PLAN, role: "owner", members: people }],
  ])("refuses a view with %s", async (_, view) => {
    const w = world([guest("editor")]);
    w.view = () => view;
    const { m } = await start(w);
    await expect(m.view(S)).rejects.toMatchObject({ code: "ipc.shape" });
  });

  it.each([
    ["share.access_ended", "removed"],
    ["share.revoked", "device-removed"],
    ["share.ended", "ended"],
  ] as const)("a view refused with %s reads the list again", async (code, state) => {
    const w = world([guest("editor")]);
    const { r, m } = await start(w);
    w.view = () => {
      w.list = () => [guest("editor", { state })];
      throw { code, message: "Over." };
    };
    await expect(m.view(S)).rejects.toMatchObject({ code });
    expect(copyIn(r).share?.state).toBe(state);
  });

  it("leaving tells the server first, then forgets the share and deletes the copy", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, m } = await start(w);
    tauri.answers.share_remove_member = () => null;
    tauri.answers.share_forget = () => null;
    await m.leave(S);
    const told = tauri.calls.filter((c) => c.cmd === "share_remove_member" || c.cmd === "share_forget" || c.cmd === "store_delete");
    expect(told.map((c) => c.cmd)).toEqual(["share_remove_member", "share_forget", "store_delete"]);
    expect(argsOf(told[0])).toEqual({ shareId: S, member: "memberAAAAA" });
    expect(r.plans()).toEqual([]);
    expect(w.sync.mem.docs.has(S)).toBe(false);
  });

  it("keeps the copy when the server could not be told", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, m } = await start(w);
    tauri.answers.share_remove_member = fail({ code: "share.http", message: "No connection." });
    await expect(m.leave(S)).rejects.toMatchObject({ code: "share.http" });
    expect(copyIn(r).share?.state).toBe("live");
    expect(deletes(0)).toEqual([]);
    expect(w.sync.mem.docs.has(S)).toBe(true);
  });

  it("a stopped room opens again on retry, and a running one is left alone", async () => {
    const w = world([guest("editor")]);
    const { f, m } = await start(w);
    const p = prov(f);
    await up(p);
    m.retry(S);
    expect(prov(f)).toBe(p);
    p.closeWith(4413, "");
    await settle();
    expect([m.stopped(S), errorOf(m.state(S)).code]).toEqual([true, "too-large"]);
    m.retry(S);
    await settle();
    expect(prov(f)).not.toBe(p);
    expect(m.stopped(S)).toBe(false);
  });
});

describe("ShareManager: the names next to changes", () => {
  const NOOR = { id: "memberBBBBB", name: "Noor", removed: false };
  const NAMES = { members: [NOOR], authors: [{ member: NOOR.id, spans: [[7, 0, 3]] }] };

  it("reads the names from the server, and the kept ones without it", async () => {
    const w = world([guest("editor")]);
    const { m } = await start(w);
    expect(await m.authorsHeld(S)).toBeNull();
    w.names = () => NAMES;
    expect((await m.authors(S)).memberAt({ client: 7, clock: 2 })).toEqual(NOOR);
    const from = tauri.calls.length;
    w.held = () => NAMES;
    expect((await m.authorsHeld(S))?.memberAt({ client: 7, clock: 0 })).toEqual(NOOR);
    expect(commandsWith(from, "share_authors", { shareId: S })).toBe(0);
    expect(commandsWith(from, "share_authors_held", { shareId: S })).toBe(1);
  });

  it("names of another shape are refused under the command that sent them", async () => {
    const w = world([guest("editor")]);
    const { m } = await start(w);
    w.names = () => ({ members: [] });
    w.held = () => ({ members: [], authors: [{ member: NOOR.id, spans: [] }] });
    await expect(m.authors(S)).rejects.toMatchObject({ code: "ipc.shape", message: "share_authors answered an unexpected shape" });
    await expect(m.authorsHeld(S)).rejects.toMatchObject({ code: "ipc.shape", message: "share_authors_held answered an unexpected shape" });
  });

  it.each([
    ["share.access_ended", "removed"],
    ["share.revoked", "device-removed"],
    ["share.ended", "ended"],
  ] as const)("a read of the names that hears %s reads the list again", async (code, state) => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, m } = await start(w);
    w.names = fail({ code, message: "m" });
    w.list = () => [guest("editor", { state })];
    await expect(m.authors(S)).rejects.toMatchObject({ code });
    expect(copyIn(r).share?.state).toBe(state);
  });

  it("a server that does not know the names yet changes nothing about the share", async () => {
    const w = world([guest("editor")]);
    const { r, f, m } = await start(w);
    await up(prov(f));
    const from = tauri.calls.length;
    w.names = fail({ code: "share.old_server", message: "The sync server does not send names yet." });
    await expect(m.authors(S)).rejects.toMatchObject({ code: "share.old_server" });
    expect(commandsWith(from, "share_list", {})).toBe(0);
    expect([copyIn(r).share?.state, m.state(S)]).toEqual(["live", { kind: "synced" }]);
  });

  it("knows which own changes the server has not confirmed", async () => {
    const w = world([guest("editor")]);
    seedPlan(w.sync.mem, S, "Harbour", { items: ["A"], dev: "dev-B" });
    const { r, f, m } = await start(w);
    const p = prov(f);
    await up(p);
    const others = headsOf(p.ydoc)[0];
    p.answers = false;
    const mine = (await r.session(S)).apply(create("Mine")).action.id;
    expect([m.unsent(S, mine), m.unsent(S, others), m.unsent(S, "no such change")]).toEqual([true, false, false]);
    await advance(CONFIRM_AFTER_MS);
    p.answer();
    expect(m.unsent(S, mine)).toBe(false);
    expect(m.unsent("s-shareBBBBBB", mine)).toBe(false);
  });
});

describe("ShareManager: the owner's plan", () => {
  function ownWorld(list: readonly Membership[]): World {
    const w = world(list);
    w.sync.status = () => ({ space: { server: SERVER, spaceId: SP, deviceId: "dev-A", deviceName: "Mac" }, revoked: false });
    seedIndex(w.sync.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device")]);
    seedIndex(w.sync.mem, IX, [ixAct("s-P", [], [ip(PLAN, false)])]);
    seedPlan(w.sync.mem, PLAN, "Harbour", { items: ["A"] });
    return w;
  }

  it("an update from one room reaches the other once", async () => {
    const { r, f } = await start(ownWorld([owner()]), { own: true });
    expect([...f.providers.keys()].sort()).toEqual([IX, PLAN, ROOM].sort());
    const mine = prov(f, PLAN);
    const shared = prov(f);
    expect(shared.ydoc).toBe(mine.ydoc);
    await up(mine);
    await up(shared);
    expect(r.plans().find((l) => l.id === PLAN)?.share).toEqual({ id: S, kind: "owner", role: "owner", state: "live", stage: "shared" });
    const [a, b] = [mine.sent.length, shared.sent.length];
    remotePlan(shared, "r-1", [own("pn", "Renamed")]);
    await advance(CONFIRM_AFTER_MS);
    expect([mine.sent.length - a, shared.sent.length - b]).toEqual([1, 0]);
    remotePlan(mine, "r-2", [own("pn", "Again")]);
    await advance(CONFIRM_AFTER_MS);
    expect([mine.sent.length - a, shared.sent.length - b]).toEqual([1, 1]);
    expect(r.syncedHeads(ROOM)).toEqual(headsOf(mine.ydoc));
    expect(r.syncedHeads(PLAN)).toEqual(["r-1"]);
  });

  it("a note waits in each of the two rooms until that room has answered", async () => {
    const w = ownWorld([owner()]);
    const { r, f, m } = await start(w, { own: true });
    const [mine, shared] = [prov(f, PLAN), prov(f)];
    await up(mine);
    await up(shared);
    shared.answers = false;
    new PlanDoc(mine.ydoc).note(itemNamed(mine.ydoc, "A")).insert(0, "Bring the charts");
    await advance(CONFIRM_AFTER_MS);
    expect([r.noteLedger(PLAN, PLAN).unsent(), m.waiting(S)]).toEqual([0, 1]);
    shared.answer();
    expect([r.noteLedger(PLAN, PLAN).unsent(), m.waiting(S)]).toEqual([0, 0]);
  });

  it("reads the people once per connection, and an ended share leaves the plan alone", async () => {
    const w = ownWorld([owner()]);
    const { r, f } = await start(w, { own: true });
    const p = prov(f);
    await up(p);
    expect(commandsWith(0, "share_view", { shareId: S })).toBe(1);
    w.ticket = fail({ code: "share.ended", message: "m" });
    p.closeWith(4410, "");
    await reconnect(p);
    const listing = r.plans().find((l) => l.id === PLAN);
    expect(listing).toMatchObject({ space: SP, trashed: false });
    expect(listing?.share).toBeUndefined();
    expect((await r.session(PLAN)).readOnlyReason).toBeNull();
    expect(prov(f, PLAN).calls).not.toContain("destroy");
  });

  it("a share id in the space list of an older version is not listed, not synced and named once", async () => {
    const stray = "s-shareBBBBBB";
    const w = ownWorld([]);
    w.sync.mem.docs.delete(IX);
    seedIndex(w.sync.mem, IX, [ixAct("s-P", [], [ip(PLAN, false)]), ixAct("s-X", ["s-P"], [ip(stray, false)]), ixAct("s-Y", ["s-X"], [ip("s-shareCCCCCC", false)])]);
    const { r, f, m } = await start(w, { own: true });
    expect(r.plans().map((l) => l.id)).toEqual([PLAN]);
    expect([...f.providers.keys()].sort()).toEqual([IX, PLAN].sort());
    expect(tauri.calls.filter((c) => c.cmd === "sync_ticket").map((c) => argsOf(c).doc)).not.toContain(stray);
    expect(m.faults()).toEqual([SHARE_TEXT.strayInSpace]);
  });

  it("the own space does not count what a guest copy is receiving", async () => {
    const w = ownWorld([guest("editor", { plan: "planBBBBBBB" })]);
    seedPlan(w.sync.mem, S, "Harbour");
    const { r, f, own } = await start(w, { own: true });
    const shared = prov(f, `${S}.planBBBBBBB`);
    await up(prov(f, IX));
    await up(prov(f, PLAN));
    await up(shared);
    const s = await r.session(S);
    expect(own?.state()).toEqual({ kind: "synced" });
    const real = s.view();
    vi.spyOn(s, "view").mockReturnValue({ ...real, pending: 2 });
    expect(own?.state()).toEqual({ kind: "synced" });
  });

  it("opens no room for a share of another space", async () => {
    const { f } = await start(ownWorld([owner({ space: "acc00000009" })]), { own: true });
    expect([...f.providers.keys()].sort()).toEqual([IX, PLAN].sort());
  });
});

it("asks only with the share id", async () => {
  await start(world([guest("editor")]));
  const asked = tauri.calls.filter((c) => c.cmd === "share_ticket");
  expect(asked.map((c) => argsOf(c))).toEqual([{ shareId: S }]);
});

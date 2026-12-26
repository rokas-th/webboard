import { describe, it, expect, beforeEach, vi } from "vitest";
import {
  call,
  callNull,
  AppError,
  syncSetup,
  syncPairCode,
  syncPairJoin,
  syncTicket,
  syncDevices,
  syncRemoveDevice,
  syncStatus,
  syncMarkRevoked,
  syncReset,
  syncCreateAccount,
  syncLinkClaim,
  syncLinkCode,
  syncEntitlement,
  syncDeleteAccount,
  syncTurnOn,
  licenceProducts,
  licencePurchase,
  licenceRestore,
  licenceStatus,
  licenceManage,
  shareList,
  shareStart,
  shareAdopt,
  shareAuthors,
  shareAuthorsHeld,
  shareClaim,
  shareTicket,
  shareView,
  shareInvite,
  shareCancelInvite,
  shareEditMember,
  shareRemoveMember,
  shareRemoveDevice,
  shareStage,
  shareEnd,
  shareClearEndedTokens,
  shareForget,
  type SpaceInfo,
} from "./ipc";
import { resetTauri, commandsSince, hold, tauri } from "../test/tauriMock";
import type { Platform } from "../platform";
import vectors from "../test/fixtures/base64.json";
import { IPAD_ABSENT, IPHONE, IPHONE_ABSENT, LINUX, MAC, MAC_STORE, MAC_STORE_ABSENT, WINDOWS, setPlatform } from "../test/platform";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const ANDROID: Platform = { os: "android", idiom: "phone", updates: "website", glass: "none", sync: "absent" };

const CORE_IMPORT = /from ['"]@tauri-apps\/api\/core['"]/;

describe("call", () => {
  beforeEach(() => resetTauri({}));

  it("call resolves with the command's answer and records it", async () => {
    resetTauri({ device_info: () => ({ deviceId: "d1" }) });
    await expect(call("device_info")).resolves.toEqual({ deviceId: "d1" });
    expect(commandsSince(0)).toEqual(["device_info"]);
  });

  it("a Rust CommandError becomes an AppError with its code", async () => {
    resetTauri({
      store_list: () => {
        throw { code: "store.io", message: "disk full" };
      },
    });
    const e = await call("store_list").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "store.io", message: "disk full" });
  });

  it("any other rejection becomes ipc.failed naming the command", async () => {
    const e = await call("store_list").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "ipc.failed", message: "store_list: no fixture answers store_list" });
  });

  it("names a rejection that cannot be printed without throwing", async () => {
    const h = hold("store_list");
    const p = call("store_list");
    h.reject(Object.create(null));
    const e = await p.catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "ipc.failed", message: "store_list: an object that cannot be printed" });
  });

  it("headers reach invoke", async () => {
    resetTauri({ store_append: () => null });
    const bytes = new Uint8Array([1, 2, 3]);
    const options = { headers: { "x-doc": "p1", "x-seq": "7" } };
    await call("store_append", bytes, options);
    expect(tauri.calls).toHaveLength(1);
    expect(tauri.calls[0].args).toBe(bytes);
    expect(tauri.calls[0].options).toEqual(options);
  });

  it.each(vectors)("bytes travel as base64 text on Android, where Tauri delivers no raw body: $base64", async ({ bytes, base64 }) => {
    setPlatform(ANDROID);
    resetTauri({ store_append: () => null });
    const options = { headers: { "x-doc": "p1", "x-seq": "7" } };
    await call("store_append", Uint8Array.from(bytes), options);
    expect(tauri.calls).toEqual([{ cmd: "store_append", args: { bytes: base64 }, options }]);
  });

  it("arguments that are no bytes stay as they are on Android", async () => {
    setPlatform(ANDROID);
    resetTauri({ store_delete: () => null });
    const args = { doc: "p1" };
    await call("store_delete", args);
    expect(tauri.calls[0].args).toBe(args);
  });

  it.each([MAC, LINUX, WINDOWS, IPHONE, IPAD_ABSENT])("bytes stay raw on $os $idiom", async (platform) => {
    setPlatform(platform);
    resetTauri({ store_compact: () => null });
    const bytes = new Uint8Array([1, 2, 3]);
    await call("store_compact", bytes);
    expect(tauri.calls[0].args).toBe(bytes);
  });

  it("a held command settles only when the test does", async () => {
    const h = hold("holidays_year");
    let settled = false;
    const p = call("holidays_year", { region: { src: "opm" }, year: 2026, fresh: false });
    p.then(
      () => {
        settled = true;
      },
      () => {
        settled = true;
      },
    );
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
    expect(commandsSince(0)).toEqual(["holidays_year"]);
    const x = { days: [], fetchedAt: "2026-11-08T00:00:00Z", fromCache: false, coverage: null };
    h.resolve(x);
    await expect(p).resolves.toBe(x);

    const h2 = hold("holidays_year");
    const q = call("holidays_year", { region: { src: "opm" }, year: 2026, fresh: false });
    h2.reject({ code: "holidays.offline", message: "No connection" });
    const e = await q.catch((y: unknown) => y);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "holidays.offline", message: "No connection" });
  });

  it("only services/ipc.ts imports the Tauri core module", () => {
    const sources = import.meta.glob("/src/**/*.{ts,tsx}", { query: "?raw", import: "default", eager: true }) as Record<
      string,
      string
    >;
    expect(CORE_IMPORT.test(sources["/src/services/ipc.ts"])).toBe(true);
    const offenders = Object.entries(sources)
      .filter(([path]) => path !== "/src/services/ipc.ts" && !path.startsWith("/src/test/"))
      .filter(([, text]) => CORE_IMPORT.test(text))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});

describe("callNull", () => {
  beforeEach(() => resetTauri({}));

  it("resolves once the command answers null, passing its arguments", async () => {
    resetTauri({ sync_reset: () => null });
    await expect(callNull("sync_reset", { why: "test" })).resolves.toBeUndefined();
    expect(tauri.calls).toEqual([{ cmd: "sync_reset", args: { why: "test" }, options: undefined }]);
  });

  it.each([
    [undefined, "undefined"],
    ["ok", '"ok"'],
    [0, "0"],
    [true, "true"],
    [{}, "{}"],
    [[1], "[1]"],
  ])("refuses the answer %o as ipc.shape naming the command and the answer", async (out, named) => {
    resetTauri({ sync_reset: () => out });
    const e = await callNull("sync_reset").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "ipc.shape", message: `sync_reset answered ${named} instead of null` });
  });

  it.each([
    [1n, "a bigint JSON cannot show"],
    [Symbol("s"), "Symbol(s)"],
  ])("still names an answer JSON cannot show without throwing: %o", async (out, named) => {
    resetTauri({ sync_reset: () => out });
    const e = await callNull("sync_reset").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "ipc.shape", message: `sync_reset answered ${named} instead of null` });
  });

  it("names a cyclic answer without throwing", async () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    resetTauri({ sync_reset: () => cyclic });
    const e = await callNull("sync_reset").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "ipc.shape", message: "sync_reset answered an object JSON cannot show instead of null" });
  });

  it("keeps a Rust CommandError's code", async () => {
    resetTauri({
      sync_reset: () => {
        throw { code: "store.io", message: "disk full" };
      },
    });
    await expect(callNull("sync_reset")).rejects.toMatchObject({ code: "store.io", message: "disk full" });
  });
});

describe("sync commands", () => {
  const space: SpaceInfo = { server: "https://webboard.rokass.org", spaceId: "sp000000000", deviceId: "devA0000000", deviceName: "Mac" };

  it("each sync wrapper calls its command with the Rust argument names", async () => {
    resetTauri({
      sync_setup: () => space,
      sync_pair_join: () => space,
      sync_pair_code: () => ({ code: "ABCD2345", expiresAt: 5 }),
      sync_ticket: () => ({ ticket: "tk_1", expiresAt: 6 }),
      sync_devices: () => [{ id: "devA0000000", name: "Mac", createdAt: 1, lastSeenAt: 2, current: true }],
      sync_remove_device: () => null,
      sync_status: () => ({ space, revoked: false }),
      sync_mark_revoked: () => null,
      sync_reset: () => null,
    });
    await expect(syncSetup("https://webboard.rokass.org", "s3cr3t", "Mac")).resolves.toEqual(space);
    await expect(syncPairJoin("https://webboard.rokass.org", "ABCD2345", "Mac")).resolves.toEqual(space);
    await expect(syncPairCode()).resolves.toEqual({ code: "ABCD2345", expiresAt: 5 });
    await expect(syncTicket("ix-sp000000000")).resolves.toEqual({ ticket: "tk_1", expiresAt: 6 });
    await expect(syncDevices()).resolves.toEqual([{ id: "devA0000000", name: "Mac", createdAt: 1, lastSeenAt: 2, current: true }]);
    await expect(syncRemoveDevice("dev00000000")).resolves.toBeUndefined();
    await expect(syncStatus()).resolves.toEqual({ space, revoked: false });
    await expect(syncMarkRevoked()).resolves.toBeUndefined();
    await expect(syncReset()).resolves.toBeUndefined();
    expect(tauri.calls.map((c) => [c.cmd, c.args])).toEqual([
      ["sync_setup", { server: "https://webboard.rokass.org", secret: "s3cr3t", deviceName: "Mac" }],
      ["sync_pair_join", { server: "https://webboard.rokass.org", code: "ABCD2345", deviceName: "Mac" }],
      ["sync_pair_code", undefined],
      ["sync_ticket", { doc: "ix-sp000000000" }],
      ["sync_devices", undefined],
      ["sync_remove_device", { id: "dev00000000" }],
      ["sync_status", undefined],
      ["sync_mark_revoked", undefined],
      ["sync_reset", undefined],
    ]);
  });

  it("each share wrapper calls its command with the Rust argument names", async () => {
    const id = "s-shareAAAAAA";
    const held = { server: "https://webboard.rokass.org", shareId: id, plan: "planAAAAAAA", memberId: "memberAAAAA", deviceId: "deviceAAAAA", state: "live" };
    const own = { ...held, kind: "owner", space: "sp000000000", stage: "filling" };
    const joined = { ...held, kind: "guest", role: "viewer" };
    const view = { plan: "planAAAAAAA", role: "owner", members: [], invites: [] };
    const code = { id: "0123456789abcdef", code: "ABCD-EFGH-JKLM", expiresAt: 5 };
    const member = { memberId: "memberBBBBB", name: "Ben", role: "editor" };
    const names = { members: [{ id: "memberBBBBB", name: "Ben", removed: false }], authors: [{ member: "memberBBBBB", spans: [[7, 12, 5]] }] };
    resetTauri({
      share_list: () => [own, joined],
      share_clear_ended_tokens: () => null,
      share_start: () => own,
      share_adopt: () => own,
      share_claim: () => joined,
      share_ticket: () => ({ ticket: "tk_1", expiresAt: 6 }),
      share_view: () => view,
      share_authors: () => names,
      share_authors_held: () => null,
      share_invite: () => code,
      share_cancel_invite: () => null,
      share_edit_member: () => member,
      share_remove_member: () => null,
      share_remove_device: () => null,
      share_stage: () => null,
      share_end: () => null,
      share_forget: () => null,
    });
    await expect(shareList()).resolves.toEqual([own, joined]);
    await expect(shareClearEndedTokens()).resolves.toBeUndefined();
    await expect(shareStart("planAAAAAAA", "Mira", "Mac")).resolves.toEqual(own);
    await expect(shareAdopt(id, "planAAAAAAA", "Mac")).resolves.toEqual(own);
    await expect(shareClaim("https://webboard.rokass.org", "ABCD-EFGH-JKLM", "Mac")).resolves.toEqual(joined);
    await expect(shareTicket(id)).resolves.toEqual({ ticket: "tk_1", expiresAt: 6 });
    await expect(shareView(id)).resolves.toEqual(view);
    await expect(shareAuthors(id)).resolves.toEqual(names);
    await expect(shareAuthorsHeld(id)).resolves.toBeNull();
    await expect(shareInvite(id, { kind: "person", name: "Ben", role: "viewer" })).resolves.toEqual(code);
    await expect(shareCancelInvite(id, "0123456789abcdef")).resolves.toBeUndefined();
    await expect(shareEditMember(id, "memberBBBBB", { role: "editor" })).resolves.toEqual(member);
    await expect(shareRemoveMember(id, "memberBBBBB")).resolves.toBeUndefined();
    await expect(shareRemoveDevice(id, "deviceBBBBB")).resolves.toBeUndefined();
    await expect(shareStage(id, "shared")).resolves.toBeUndefined();
    await expect(shareEnd(id)).resolves.toBeUndefined();
    await expect(shareForget(id)).resolves.toBeUndefined();
    expect(tauri.calls.map((c) => [c.cmd, c.args])).toEqual([
      ["share_list", undefined],
      ["share_clear_ended_tokens", undefined],
      ["share_start", { plan: "planAAAAAAA", ownerName: "Mira", deviceName: "Mac" }],
      ["share_adopt", { shareId: id, plan: "planAAAAAAA", deviceName: "Mac" }],
      ["share_claim", { server: "https://webboard.rokass.org", code: "ABCD-EFGH-JKLM", deviceName: "Mac" }],
      ["share_ticket", { shareId: id }],
      ["share_view", { shareId: id }],
      ["share_authors", { shareId: id }],
      ["share_authors_held", { shareId: id }],
      ["share_invite", { shareId: id, ask: { kind: "person", name: "Ben", role: "viewer" } }],
      ["share_cancel_invite", { shareId: id, invite: "0123456789abcdef" }],
      ["share_edit_member", { shareId: id, member: "memberBBBBB", role: "editor" }],
      ["share_remove_member", { shareId: id, member: "memberBBBBB" }],
      ["share_remove_device", { shareId: id, device: "deviceBBBBB" }],
      ["share_stage", { shareId: id, stage: "shared" }],
      ["share_end", { shareId: id }],
      ["share_forget", { shareId: id }],
    ]);
  });

  it("a sync error keeps its code", async () => {
    resetTauri({
      sync_ticket: () => {
        throw { code: "keychain.missing", message: "This device has no sync key. Join the space again with a pairing code." };
      },
    });
    const e = await syncTicket("ix-sp000000000").catch((x: unknown) => x);
    expect(e).toBeInstanceOf(AppError);
    expect(e).toMatchObject({ code: "keychain.missing" });
  });

  it("each account wrapper calls its command with the Rust argument names", async () => {
    const account: SpaceInfo = { ...space, spaceId: "acc00000001", account: "acc00000001", linkId: "link-0001", syncOff: true };
    const entitlement = {
      products: { webboard: { state: "active", until: 5, renews: true, via: "apple" } },
      sources: [{ provider: "apple", plan: "webboard.yearly", state: "active", until: 5, renews: true }],
      devices: 1,
      deviceLimit: 10,
    };
    resetTauri({
      sync_create_account: () => account,
      sync_link_claim: () => ({ ...account, syncOff: undefined }),
      sync_link_code: () => ({ code: "K7M2Q-9QXD4", expiresAt: 5 }),
      sync_entitlement: () => entitlement,
      sync_delete_account: () => null,
      sync_turn_on: () => ({ ...account, syncOff: undefined }),
    });
    await expect(syncCreateAccount("https://webboard.rokass.org", "Mac")).resolves.toEqual(account);
    await expect(syncLinkClaim("https://webboard.rokass.org", "K7M2Q-9QXD4", "Mac")).resolves.toMatchObject({ account: "acc00000001" });
    await expect(syncLinkCode()).resolves.toEqual({ code: "K7M2Q-9QXD4", expiresAt: 5 });
    await expect(syncEntitlement()).resolves.toEqual(entitlement);
    await expect(syncDeleteAccount()).resolves.toBeUndefined();
    await expect(syncTurnOn()).resolves.toMatchObject({ account: "acc00000001" });
    expect(tauri.calls.map((c) => [c.cmd, c.args])).toEqual([
      ["sync_create_account", { server: "https://webboard.rokass.org", deviceName: "Mac" }],
      ["sync_link_claim", { server: "https://webboard.rokass.org", code: "K7M2Q-9QXD4", deviceName: "Mac" }],
      ["sync_link_code", undefined],
      ["sync_entitlement", undefined],
      ["sync_delete_account", undefined],
      ["sync_turn_on", undefined],
    ]);
  });

  it("the server's account error codes reach the caller unchanged", async () => {
    const codes = ["sync.lapsed", "sync.unknown_account", "sync.device_limit", "sync.bad_code", "sync.wrong_account", "sync.rate_limited", "sync.off"];
    for (const code of codes) {
      resetTauri({
        sync_link_claim: () => {
          throw { code, message: "m" };
        },
      });
      const e = await syncLinkClaim("https://webboard.rokass.org", "K7M2Q-9QXD4", "Mac").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AppError);
      expect(e).toMatchObject({ code, message: "m" });
    }
  });
});

describe("licence commands", () => {
  const entitlement = { products: {}, sources: [], devices: 1, deviceLimit: 10 };

  it("each licence wrapper calls its command with the Rust argument names in a store build", async () => {
    for (const p of [MAC_STORE, IPHONE]) {
      setPlatform(p);
      resetTauri({
        licence_products: () => ({ products: [{ id: "org.rokass.webboard.sync.month", name: "Monthly", displayPrice: "CHF 2.00", period: { unit: "month", value: 1 } }], missing: [] }),
        licence_purchase: () => ({ outcome: "purchased", entitlement, created: null }),
        licence_restore: () => ({ outcome: "nothing", entitlement: null, joined: null, unverified: 0, failed: [] }),
        licence_manage: () => null,
      });
      await expect(licenceProducts()).resolves.toMatchObject({ missing: [] });
      await expect(licencePurchase("org.rokass.webboard.sync.month", "https://webboard.rokass.org", "Mac")).resolves.toEqual({ outcome: "purchased", entitlement, created: null });
      await expect(licenceRestore("https://webboard.rokass.org", "Mac", true)).resolves.toMatchObject({ outcome: "nothing" });
      await expect(licenceManage()).resolves.toBeUndefined();
      expect(tauri.calls.map((c) => [c.cmd, c.args])).toEqual([
        ["licence_products", undefined],
        ["licence_purchase", { productId: "org.rokass.webboard.sync.month", server: "https://webboard.rokass.org", deviceName: "Mac" }],
        ["licence_restore", { server: "https://webboard.rokass.org", deviceName: "Mac", newAccount: true }],
        ["licence_manage", undefined],
      ]);
    }
  });

  it("licenceStatus answers what the account holds in a store build, and calls nothing elsewhere", async () => {
    const answer = { products: [], unverified: 0, entitlement, claimable: false, failed: [] };
    setPlatform(IPHONE);
    resetTauri({ licence_status: () => answer });
    await expect(licenceStatus()).resolves.toEqual(answer);
    expect(tauri.calls.map((c) => [c.cmd, c.args])).toEqual([["licence_status", undefined]]);
    setPlatform(MAC);
    resetTauri({});
    await expect(licenceStatus()).rejects.toMatchObject({ code: "licence.platform" });
    expect(tauri.calls).toEqual([]);
  });

  it("a build outside the App Store, or without sync, calls no licence command", async () => {
    for (const p of [MAC, LINUX, WINDOWS, MAC_STORE_ABSENT, IPHONE_ABSENT, IPAD_ABSENT]) {
      setPlatform(p);
      resetTauri({});
      const attempts = [licenceProducts(), licencePurchase("org.rokass.webboard.sync.month", "https://webboard.rokass.org", "Mac"), licenceRestore("https://webboard.rokass.org", "Mac", false), licenceManage()];
      for (const attempt of attempts) {
        const e = await attempt.catch((x: unknown) => x);
        expect(e).toBeInstanceOf(AppError);
        expect(e).toMatchObject({ code: "licence.platform" });
      }
      expect(tauri.calls).toEqual([]);
    }
  });

  it("every licence error code reaches the caller unchanged", async () => {
    setPlatform(IPHONE);
    const codes = [
      "licence.not_allowed",
      "licence.network",
      "licence.unavailable",
      "licence.unverified",
      "licence.server_unreachable",
      "licence.held_elsewhere",
      "licence.server_error",
      "licence.stale_proof",
      "licence.device_removed",
      "licence.link_needed",
      "licence.link_choice",
      "licence.system",
      "licence.first_space",
      "sync.bad_proof",
      "sync.apple_not_configured",
      "sync.apple_key_refused",
    ];
    for (const code of codes) {
      resetTauri({
        licence_purchase: () => {
          throw { code, message: "m" };
        },
      });
      const e = await licencePurchase("org.rokass.webboard.sync.month", "https://webboard.rokass.org", "iPhone").catch((x: unknown) => x);
      expect(e).toBeInstanceOf(AppError);
      expect(e).toMatchObject({ code, message: "m" });
    }
  });

  it("a manage that answers anything but null is a shape error", async () => {
    setPlatform(MAC_STORE);
    resetTauri({ licence_manage: () => ({ shown: true }) });
    await expect(licenceManage()).rejects.toMatchObject({ code: "ipc.shape" });
  });
});

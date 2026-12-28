import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { Refused } from "../../actions/intents";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { resetTabBar } from "../../services/tabBar";
import { Registry } from "../../store/registry";
import { Licence } from "../../sync/licence";
import { SyncManager } from "../../sync/manager";
import { stopSync, SyncProvider } from "../../sync/SyncProvider";
import { fakeFactory, type FakeFactory } from "../../test/fakeProvider";
import { IPAD, IPAD_ABSENT, IPHONE, IPHONE_ABSENT, MAC, MAC_STORE, MAC_STORE_ABSENT } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { argsOf, ip, IX, ixAct, NOW, own, seedIndex, seedPlan, seedSpace, SPACE, syncWorld, TODAY, type SyncWorld } from "../../test/syncWorld";
import { listenerCount, tauri } from "../../test/tauriMock";
import { themed } from "../../test/theme";
import { clearToasts } from "../../design/ui/Toast";
import { SETTINGS_KEY } from "../settings/lastSection";
import { backupFlow } from "../shell/fileFlows";
import { NEEDS_CONNECTION } from "../shell/PlanFailed";
import { RELOAD_LABEL } from "../shell/ReloadConfirm";
import { Shell } from "../shell/Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const SYNC_WORDS = /\bsync|link code|join with a code|set up sync|subscri|purchase|other device|the space|local only/i;
const NATIVE = /^(sync|licence)_/;

const registries: Registry[] = [];

const closed = async (): Promise<void> => {
  await Promise.all(registries.splice(0).map((r) => r.close()));
};

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await closed();
  vi.useRealTimers();
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const click = async (el: Element): Promise<void> => {
  act(() => {
    fireEvent.click(el);
  });
  await settle();
};

const leave = async (): Promise<void> => {
  cleanup();
  await closed();
  resetTabBar();
};

const onPhone = (p: Platform): boolean => p.os === "ios" && p.idiom === "phone";

async function mount(platform: Platform, o: { empty?: boolean; seed?: (w: SyncWorld) => void; joined?: boolean } = {}): Promise<{ w: SyncWorld; f: FakeFactory; registry: Registry }> {
  const w = syncWorld({
    platform,
    answers: { licence_status: () => ({ products: [], unverified: 0, entitlement: null, claimable: false, failed: [] }), licence_products: () => ({ products: [], missing: [] }) },
  });
  if (o.empty === true) {
    seedIndex(w.mem, "local", []);
    w.status = () => ({ space: null, revoked: false });
  } else {
    (o.seed ?? seedSpace)(w);
    w.status = () => ({ space: o.joined === false ? null : SPACE, revoked: false });
  }
  const registry = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(registry);
  const f = fakeFactory();
  const clock = fixedClock(TODAY, NOW);
  if (onPhone(platform)) setScreen(390, 844);
  render(themed(<SyncProvider registry={registry} factory={f}><Shell registry={registry} clock={clock} /></SyncProvider>));
  await settle();
  return { w, f, registry };
}

const said = (): string =>
  [
    document.body.textContent,
    ...[...document.querySelectorAll("[aria-label], [title], [placeholder]")].flatMap((e) => [e.getAttribute("aria-label"), e.getAttribute("title"), e.getAttribute("placeholder")]),
  ].join("\n");

const nativeCalls = (): string[] => tauri.calls.map((c) => c.cmd).filter((c) => NATIVE.test(c));

const REST = "stored on this device but cannot be opened in this version. Nothing was deleted.";
const ONE = `1 plan from an earlier version is ${REST}`;
const TWO = `2 plans from an earlier version are ${REST}`;
const SOME = `Plans from an earlier version are ${REST}`;
const IX2 = "ix-sp111111111";

const linesShown = (): (string | null)[] => [...document.querySelectorAll(".local-line")].map((e) => e.textContent);

const index = (w: SyncWorld, doc: string, plans: readonly (readonly [string, boolean])[]): void => {
  const root = `${doc}-n`;
  seedIndex(w.mem, doc, [
    ixAct(root, [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"),
    ...plans.flatMap(([id, trashed]) => [
      ixAct(`${doc}-${id}`, [root], [ip(id, false)]),
      ...(trashed ? [ixAct(`${doc}-${id}-t`, [`${doc}-${id}`], [ip(id, true)], "dev-A", "Move plan to Trash")] : []),
    ]),
  ]);
};

const movedPlan = (w: SyncWorld): void => {
  index(w, "local", [["L", false], ["P", true]]);
  index(w, IX, [["P", false], ["Q", false]]);
  seedPlan(w.mem, "L", "Alpha");
  seedPlan(w.mem, "P", "Launch");
  seedPlan(w.mem, "Q", "Quarry");
};

const bytesOf = (w: SyncWorld): Record<string, unknown> =>
  Object.fromEntries([...w.mem.docs].filter(([id]) => id !== "local" && id !== "L").map(([id, d]) => [id, { snapshot: [...d.snapshot], seq: d.snapshotSeq, records: d.records.map(([n, r]) => [n, [...r]]) }]));

const writtenDocs = (): (string | null)[] =>
  tauri.calls.filter((c) => /^store_(append|compact|set_aside|delete)$/.test(c.cmd)).map((c) => new Headers(c.options?.headers).get("x-doc") ?? String(argsOf(c).doc));

const showPlans = async (platform: Platform): Promise<void> => {
  if (onPhone(platform)) await click(button("Plans"));
};

const button = (name: string): HTMLElement => screen.getByRole("button", { name });

const settingsDialog = (): HTMLElement => screen.getByRole("dialog", { name: "Settings" });

const PAIRS: readonly (readonly [string, Platform, Platform])[] = [
  ["the Mac store build", MAC_STORE, MAC_STORE_ABSENT],
  ["the iPad", IPAD, IPAD_ABSENT],
  ["the iPhone", IPHONE, IPHONE_ABSENT],
];

describe("a store build without sync", () => {
  it.each(PAIRS)("%s names sync in the empty state only when sync is offered", async (_, offered, absent) => {
    await mount(offered, { empty: true });
    expect([screen.queryAllByRole("button", { name: "Set up sync" }).length, screen.queryAllByRole("button", { name: "Join with a code" }).length, document.querySelectorAll(".sync-chip").length]).toEqual([1, 1, 1]);
    expect(said()).toMatch(SYNC_WORDS);
    await leave();
    await mount(absent, { empty: true });
    expect(screen.getAllByRole("button", { name: "New plan" }).length).toBeGreaterThan(0);
    expect(document.querySelectorAll(".sync-chip").length).toBe(0);
    expect(said()).not.toMatch(SYNC_WORDS);
  });

  it.each(PAIRS)("%s starts the manager and the licence listener only when sync is offered", async (_, offered, absent) => {
    const start = vi.spyOn(SyncManager.prototype, "start");
    const watch = vi.spyOn(Licence.prototype, "watch");
    const on = await mount(offered);
    expect([start.mock.calls.length, watch.mock.calls.length, on.f.all.length > 0]).toEqual([1, 1, true]);
    expect(nativeCalls()).toContain("sync_status");
    await leave();
    start.mockClear();
    watch.mockClear();
    const off = await mount(absent);
    expect([start.mock.calls.length, watch.mock.calls.length, off.f.all.length]).toEqual([0, 0, 0]);
    expect(nativeCalls()).toEqual([]);
    expect(() => stopSync(off.registry)).not.toThrow();
  });

  it.each(PAIRS)("%s with an old space keeps its files byte for byte, lists the local plans and says that one more is stored", async (_, offered, absent) => {
    const on = await mount(offered);
    expect(on.registry.plans().map((l) => l.id).sort()).toEqual(["L", "P"]);
    await leave();
    const before: Record<string, unknown>[] = [];
    const off = await mount(absent, {
      seed: (w) => {
        seedSpace(w);
        before.push(bytesOf(w));
      },
    });
    const docs = [...off.w.mem.docs.keys()].sort();
    expect(off.registry.plans().map((l) => [l.id, l.space])).toEqual([["L", null]]);
    await showPlans(absent);
    expect(linesShown()).toEqual([ONE]);
    expect(docs).toEqual([...on.w.mem.docs.keys()].sort());
    expect(said()).not.toMatch(SYNC_WORDS);
    await leave();
    expect(Object.keys(bytesOf(off.w)).sort()).toEqual(["P", IX]);
    expect(bytesOf(off.w)).toEqual(before[0]);
  });

  it.each(PAIRS)("%s writes nothing to an old space's plan list or its plans", async (_, __, absent) => {
    await mount(absent, { seed: movedPlan });
    await leave();
    expect(writtenDocs().filter((d) => d !== "local" && d !== "L")).toEqual([]);
  });

  it("keeps the files of a plan an old space deleted forever, and does not count it", async () => {
    const seed = (w: SyncWorld): void => {
      seedSpace(w);
      seedIndex(w.mem, IX, [
        ixAct("s-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"),
        ixAct("s-P", ["s-n"], [ip("P", false)]),
        ixAct("s-Pg", ["s-P"], [own("ip:P", { gone: true })], "dev-A", "Delete plan forever"),
      ]);
    };
    const on = await mount(MAC_STORE, { seed });
    expect(on.w.mem.docs.has("P")).toBe(false);
    await leave();
    const off = await mount(MAC_STORE_ABSENT, { seed });
    expect(off.w.mem.docs.has("P")).toBe(true);
    expect(off.registry.plans().map((l) => l.id)).toEqual(["L"]);
    expect(linesShown()).toEqual([]);
  });

  it.each(PAIRS)("%s counts a moved plan with the stored ones and keeps it out of the Trash", async (_, offered, absent) => {
    const on = await mount(offered, { seed: movedPlan, joined: false });
    expect(on.registry.plans().filter((l) => l.space !== null).map((l) => l.id)).toEqual(["P", "Q"]);
    expect(on.registry.earlierPlans()).toBeNull();
    await showPlans(offered);
    expect(said()).not.toContain("earlier version");
    await leave();
    const off = await mount(absent, { seed: movedPlan });
    await showPlans(absent);
    expect(off.registry.plans().map((l) => l.id)).toEqual(["L"]);
    expect(linesShown()).toEqual([TWO]);
    expect(screen.queryAllByRole("button", { name: "Delete forever" })).toEqual([]);
    expect(screen.queryAllByRole("button", { name: "Restore" })).toEqual([]);
    expect(() => off.registry.restorePlan("P")).toThrow(Refused);
    await expect(off.registry.purgePlan("P")).rejects.toThrow(/one of the plans from an earlier version/);
    expect(off.registry.purgeRefusal("P")).not.toMatch(/sync|server|space/i);
    expect(off.w.mem.docs.has("P")).toBe(true);
  });

  it("a plan whose move stopped halfway stays open here and cannot be put in the Trash", async () => {
    const off = await mount(MAC_STORE_ABSENT, {
      seed: (w) => {
        index(w, "local", [["P", false]]);
        index(w, IX, [["P", false]]);
        seedPlan(w.mem, "P", "Launch");
      },
    });
    expect(off.registry.plans().map((l) => [l.id, l.trashed])).toEqual([["P", false]]);
    expect(linesShown()).toEqual([]);
    await click(button("Move to Trash"));
    expect(off.registry.plans().map((l) => [l.id, l.trashed])).toEqual([["P", false]]);
    expect(said()).toContain("so this version cannot move it to the Trash");
  });

  it.each(PAIRS)("%s gives no number for several old plan lists, and no line when they are empty", async (_, __, absent) => {
    await mount(absent, {
      seed: (w) => {
        seedSpace(w);
        index(w, IX2, [["Q", false]]);
      },
    });
    await showPlans(absent);
    expect(linesShown()).toEqual([SOME]);
    expect(said()).not.toMatch(SYNC_WORDS);
    await leave();
    await mount(absent, {
      seed: (w) => {
        index(w, "local", [["L", false]]);
        seedPlan(w.mem, "L", "Alpha");
        index(w, IX, []);
        index(w, IX2, []);
      },
    });
    await showPlans(absent);
    expect(linesShown()).toEqual([]);
  });

  it.each(PAIRS)("%s with a damaged old plan list offers no reload and names no server", async (_, offered, absent) => {
    const seed = (w: SyncWorld): void => {
      index(w, "local", [["L", false], ["T", true]]);
      index(w, IX, [["P", false]]);
      seedPlan(w.mem, "L", "Alpha");
      seedPlan(w.mem, "T", "Tundra");
      seedPlan(w.mem, "P", "Launch");
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: `/data/${IX}/snapshot: the checksum does not match` });
    };
    const openStatus = async (platform: Platform): Promise<void> => {
      if (onPhone(platform)) await click(document.querySelector(".phone-status button") ?? document.body);
    };
    await mount(offered, { seed, joined: false });
    await openStatus(offered);
    expect(said()).toContain(RELOAD_LABEL);
    await leave();
    const off = await mount(absent, { seed });
    await openStatus(absent);
    expect(said()).toContain("the checksum does not match");
    expect(screen.getAllByRole("button", { name: "Try again" }).length).toBeGreaterThan(0);
    expect(said()).not.toContain(RELOAD_LABEL);
    expect(said()).not.toContain(NEEDS_CONNECTION);
    expect(said()).not.toMatch(/server/i);
    expect(off.registry.purgeRefusal("T")).toBe("WebBoard cannot tell whether this plan is one of the plans from an earlier version, so this version does not delete it.");
    await leave();
    await mount(absent, { seed });
    await showPlans(absent);
    expect(linesShown()).toEqual([SOME]);
    await leave();
    expect(off.w.mem.docs.has(IX)).toBe(true);
    expect(writtenDocs().filter((d) => d === IX || d === "P")).toEqual([]);
  });

  it.each(PAIRS)("%s says in the backup's result that the stored plans are not in it", async (_, offered, absent) => {
    const backup = async (platform: Platform, seed: (w: SyncWorld) => void, joined: boolean): Promise<string> => {
      const m = await mount(platform, { seed, joined });
      tauri.answers.plan_export = () => "WebBoard backup 2026-11-08.zip";
      await act(() => backupFlow(m.registry, fixedClock(TODAY, NOW)));
      const text = [...document.querySelectorAll(".toast")].map((e) => e.textContent).join("\n");
      await leave();
      clearToasts();
      return text;
    };
    expect(await backup(offered, movedPlan, false)).not.toContain("earlier version");
    expect(await backup(absent, movedPlan, true)).toContain(`Backed up 1 plan to WebBoard backup 2026-11-08.zip. ${TWO}`);
    const onlyStored = (w: SyncWorld): void => {
      index(w, "local", [["P", true]]);
      index(w, IX, [["P", false]]);
      seedPlan(w.mem, "P", "Launch");
    };
    expect(await backup(absent, onlyStored, true)).toContain(`There are no plans to back up. ${ONE}`);
  });

  it.each([
    ["the Mac store build", MAC_STORE_ABSENT],
    ["the iPad", IPAD_ABSENT],
  ] as const)("%s has no Sync section in Settings, even when it was the last one open", async (_, platform) => {
    window.localStorage.setItem(SETTINGS_KEY, JSON.stringify({ v: 1, at: "sync" }));
    await mount(platform);
    act(() => {
      fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });
    });
    await settle();
    const dialog = screen.getByRole("dialog", { name: "General" });
    expect(within(dialog).getByText("Default tab")).toBeTruthy();
    expect(dialog.querySelectorAll('[data-section="sync"], .settings-sync').length).toBe(0);
    expect(said()).not.toMatch(SYNC_WORDS);
  });

  it("the phone's Plans and Plan sheets and its Settings say nothing about sync", async () => {
    await mount(IPHONE_ABSENT);
    await click(button("Plans"));
    expect(screen.getByRole("dialog", { name: "Plans" })).toBeTruthy();
    expect(said()).not.toMatch(SYNC_WORDS);
    await click(button("Settings…"));
    expect([...settingsDialog().querySelectorAll<HTMLElement>("button.settings-root-row")].map((r) => r.dataset.section)).not.toContain("sync");
    expect(said()).not.toMatch(SYNC_WORDS);
    await leave();
    await mount(IPHONE_ABSENT);
    await click(within(screen.getByRole("banner")).getByRole("button", { name: "Plan" }));
    const sheet = screen.getByRole("dialog", { name: "Plan" });
    expect([...sheet.querySelectorAll("h2")].map((h) => h.textContent)).not.toContain("Sync");
    expect(said()).not.toMatch(SYNC_WORDS);
  });

  it("the phone names sync in both sheets when it is offered", async () => {
    await mount(IPHONE);
    await click(within(screen.getByRole("banner")).getByRole("button", { name: "Plan" }));
    expect([...screen.getByRole("dialog", { name: "Plan" }).querySelectorAll("h2")].map((h) => h.textContent)).toContain("Sync");
    await leave();
    await mount(IPHONE, { empty: true });
    await click(button("Plans"));
    expect(screen.getByRole("dialog", { name: "Plans" }).querySelectorAll(".plans-sync").length).toBe(1);
  });

  it("a direct build starts sync without the licence listener", async () => {
    const start = vi.spyOn(SyncManager.prototype, "start");
    await mount(MAC);
    expect([start.mock.calls.length, listenerCount("licence-changed"), tauri.calls.filter((c) => c.cmd === "licence_status").length]).toEqual([1, 0, 0]);
    cleanup();
    await mount(MAC_STORE);
    expect(listenerCount("licence-changed")).toBe(1);
  });
});

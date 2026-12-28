import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import * as Y from "yjs";
import { Refused } from "../../actions/intents";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { exportPlan } from "../../store/file";
import { NOT_DAMAGED, Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { chipText, SyncManager, type SyncState } from "../../sync/manager";
import { docName, SyncProvider } from "../../sync/SyncProvider";
import { PaneCommands } from "../../sync/paneCommands";
import { fakeFactory, type FakeFactory, type FakeProvider } from "../../test/fakeProvider";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { shellFor } from "../../test/shell";
import { IX, itemNamed, ixAct, NOW, own, ip, RESET_HINT, seedIndex, seedPlan, seedSpace, SP, SPACE, syncWorld, TODAY, fail, argsOf, remoteIndex, type SyncWorld } from "../../test/syncWorld";
import { hold, tauri, type Answer } from "../../test/tauriMock";
import { setScreen } from "../../test/setup";
import { IPAD, IPHONE, setPlatform } from "../../test/platform";
import { withSync } from "../../test/withSync";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { clearToasts } from "../../design/ui/Toast";
import { exportFlow } from "../shell/fileFlows";
import { Shell } from "../shell/Shell";
import { SyncChip } from "../shell/SyncChip";
import { PLACE_KEY, UiContext, useUi, type UiState } from "../state";
import { T } from "../../text";
import { RemovedBanner } from "./RemovedBanner";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../../store/file", async (importOriginal) => {
  const m = await importOriginal<typeof import("../../store/file")>();
  return { ...m, exportPlan: vi.fn(async () => null) };
});
vi.mock("../shell/fileFlows", async (importOriginal) => {
  const m = await importOriginal<typeof import("../shell/fileFlows")>();
  return { ...m, exportFlow: vi.fn(m.exportFlow), importFlow: vi.fn(m.importFlow) };
});
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const RELOAD = "Load again from the server";
const NEEDS = "Needs a connection to the server.";
const INCOMPLETE = "This plan has not arrived yet; it opens once it syncs.";
const NO_KEY = "This device has no sync key. Join the space again with a pairing code.";
const NOT_CONFIGURED = "Sync is not set up on the server: its owner runs wrangler secret put SETUP_SECRET.";
const TOO_LARGE_HELD = "This plan is too large to sync. It keeps working on this device, but its changes are no longer sent, and changes from your other devices no longer arrive here. “Duplicate plan…” makes a smaller copy without the history, and the copy syncs.";
const TOO_LARGE_MISSING = "This plan is too large to send to this device. On a device that has it, “Duplicate plan…” makes a smaller copy without the history, and the copy syncs.";
const REJECTED = "The server refused a change from this device. Update WebBoard, then try again.";
const STORE = "The server could not store a change from this device. Try again.";
const REMOVED = "This device was removed from the space. Its plans are read-only. Export saves changes the server never received.";
const NAMES = { P: "Launch", L: "Alpha", P2: "Pod" };

type RejectionListener = (reason: unknown) => void;

declare const process: {
  listeners(event: "unhandledRejection"): RejectionListener[];
  removeAllListeners(event: "unhandledRejection"): void;
  on(event: "unhandledRejection", l: RejectionListener): void;
  once(event: "unhandledRejection", l: RejectionListener): void;
};

let restoreUnhandled: (() => void) | null = null;

const nextUnhandled = (): Promise<unknown> => {
  const saved = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  const restore = (): void => {
    restoreUnhandled = null;
    process.removeAllListeners("unhandledRejection");
    saved.forEach((l) => process.on("unhandledRejection", l));
  };
  restoreUnhandled = restore;
  return new Promise((resolve) => {
    process.once("unhandledRejection", (reason) => {
      restore();
      resolve(reason);
    });
  });
};

const registries: Registry[] = [];
const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  restoreUnhandled?.();
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  vi.mocked(exportFlow).mockClear();
  vi.mocked(exportPlan).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  await Promise.all(registries.splice(0).map((r) => r.close()));
  vi.useRealTimers();
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 10; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const flight = (b: HTMLElement): [string | null, boolean] => [b.getAttribute("aria-disabled"), b.matches(":disabled")];

const click = async (el: Element): Promise<void> => {
  act(() => {
    fireEvent.click(el);
  });
  await settle();
};

const calls = (cmd: string): number => tauri.calls.filter((c) => c.cmd === cmd).length;

const uiNow = (): [UiState, (patch: Partial<UiState>) => void] => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const toolbar = (): HTMLElement => {
  const bar = document.querySelector("header.toolbar");
  if (!(bar instanceof HTMLElement)) throw new Error("no toolbar");
  return bar;
};

const chip = (): HTMLElement => {
  const el = toolbar().querySelector(".sync-chip");
  if (!(el instanceof HTMLElement)) throw new Error("no sync chip");
  return el;
};

const dialog = (): HTMLElement => screen.getByRole("dialog", { name: "Sync" });
const inDialog = () => within(dialog());
const pane = (name: string): HTMLElement => screen.getByRole("tabpanel", { name });
const field = (root: HTMLElement, label: string): HTMLInputElement => {
  const el = within(root).getByLabelText(label);
  if (!(el instanceof HTMLInputElement)) throw new Error(label + " is not an input");
  return el;
};
const type = (el: HTMLInputElement, value: string): void => {
  act(() => {
    fireEvent.change(el, { target: { value } });
  });
};
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);
const badToasts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).filter((e) => e.classList.contains("bad")).map((e) => e.textContent);
const errorText = (root: HTMLElement): (string | null)[] => [...root.querySelectorAll(".sync-error.bad")].map((e) => e.textContent);
const messageText = (): (string | null)[] => [...dialog().querySelectorAll(".sync-message.bad")].map((e) => e.textContent);
const buttonNames = (root: HTMLElement, names: readonly string[]): string[] =>
  within(root)
    .queryAllByRole("button")
    .map((b) => b.textContent ?? "")
    .filter((n) => names.includes(n));
const ACTION_NAMES = ["Export…", "Reset sync", "Try again", RELOAD, "Open sync"];

const sidebar = (): HTMLElement => screen.getByRole("navigation", { name: "Plans" });
const entry = (name: string): HTMLElement => {
  const li = within(sidebar()).getByText(name).closest("li");
  if (li === null) throw new Error("no entry " + name);
  return li;
};
const mainArea = (): HTMLElement => {
  const el = document.querySelector("main.main");
  if (!(el instanceof HTMLElement)) throw new Error("no main");
  return el;
};

const place = (plan: string): void => window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan, view: "timeline", zoom: "W", collapsed: [] }));

const syncAll = (f: FakeFactory): void => {
  act(() => {
    [...f.providers.values()].forEach((p) => {
      p.emitStatus("connected");
      p.emitSynced(true);
    });
  });
};

const prov = (f: FakeFactory, doc: string): FakeProvider => {
  const p = f.providers.get(doc);
  if (p === undefined) throw new Error("no provider for " + doc);
  return p;
};

async function mounted(w: SyncWorld, o: { factory?: FakeFactory } = {}): Promise<{ r: Registry; f: FakeFactory }> {
  const r = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(r);
  const f = o.factory ?? fakeFactory();
  const el = withSync(<Shell registry={r} clock={fixedClock(TODAY, NOW)} />, { factory: f });
  tauri.answers.sync_status = () => w.status();
  render(el);
  await settle();
  return { r, f };
}

async function spaceWorld(o: Parameters<typeof seedSpace>[1] & { answers?: Record<string, Answer> } = {}): Promise<SyncWorld> {
  const w = syncWorld({ names: NAMES, answers: o.answers });
  seedSpace(w, o);
  return w;
}

const fresh = async (): Promise<void> => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(registries.splice(0).map((r) => r.close()));
};

const openChip = async (): Promise<void> => {
  await click(chip());
};

const stubState = (s: SyncState): void => {
  vi.spyOn(SyncManager.prototype, "state").mockReturnValue(s);
};

const errorState = (code: Extract<SyncState, { kind: "error" }>["code"], o: Partial<Extract<SyncState, { kind: "error" }>> = {}): SyncState => ({
  kind: "error",
  code,
  since: NOW,
  doc: null,
  waiting: 0,
  message: null,
  cause: null,
  op: null,
  ...o,
});

async function stubShell(over: Parameters<typeof shellFor>[1] = {}): Promise<{ t: TestSession; registry: ReturnType<typeof shellFor>["registry"] }> {
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  tauri.answers.sync_devices = () => [];
  const { ui, registry } = shellFor(t, over);
  render(withSync(ui));
  await settle();
  return { t, registry };
}

describe("the sync chip", () => {
  it("the chip is a button in every state", async () => {
    const states: [SyncState, string, boolean][] = [
      [{ kind: "off" }, "chip-cyan", false],
      [{ kind: "synced" }, "chip-cyan", true],
      [{ kind: "syncing" }, "chip-cyan", false],
      [{ kind: "receiving" }, "chip-cyan", false],
      [{ kind: "offline", waiting: 0 }, "chip-amber", false],
      [{ kind: "offline", waiting: 3 }, "chip-amber", false],
      [errorState("revoked"), "chip-magenta", false],
      [errorState("unauthorized"), "chip-magenta", false],
      [errorState("keychain"), "chip-magenta", false],
      [errorState("not-configured"), "chip-magenta", false],
      [errorState("failed", { message: "sync_ticket: channel closed" }), "chip-magenta", false],
      [errorState("limited"), "chip-magenta", false],
      [errorState("unreachable"), "chip-magenta", false],
      [errorState("too-large", { doc: IX }), "chip-magenta", false],
      [errorState("local-failed"), "chip-magenta", false],
    ];
    for (const [s, tone, live] of states) {
      stubState(s);
      const { registry } = await stubShell();
      const name = chipText(s, docName(registry));
      const button = within(toolbar()).getByRole("button", { name });
      expect([name, button.classList.contains(tone), button.querySelector(".dot-live") !== null]).toEqual([name, true, live]);
      await fresh();
    }
    stubState({ kind: "off" });
    await stubShell();
    await openChip();
    expect([uiNow()[0].dialog, uiNow()[0].settings, uiNow()[0].syncPane]).toEqual([null, "sync", null]);
    expect(pane("Set up sync")).toBeTruthy();
    await fresh();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    stubState({ kind: "synced" });
    await stubShell();
    await openChip();
    expect(pane("Devices")).toBeTruthy();
  });

  it("the chip opens Join when this device is out of the space", async () => {
    const w = await spaceWorld();
    w.ticket = fail({ code: "keychain.missing", message: NO_KEY });
    await mounted(w);
    expect(chip().textContent).toBe("Not in the space — set up sync again");
    await openChip();
    expect(pane("Join with a code")).toBeTruthy();
    expect(messageText()).toEqual([NO_KEY]);
    expect(calls("sync_devices")).toBe(0);
    await fresh();
    const v = await spaceWorld();
    v.status = () => ({ space: SPACE, revoked: true });
    await mounted(v);
    expect(chip().textContent).toBe("Device removed");
    await openChip();
    expect(pane("Join with a code")).toBeTruthy();
    expect(calls("sync_devices")).toBe(0);
  });

  it("useSyncState needs a provider", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(<SyncChip />)).toThrow(new Error("useSyncState needs a SyncProvider."));
  });
});

describe("the sync dialog's status", () => {
  it("closes from its ✕ and gives the chip focus back", async () => {
    const w = await spaceWorld();
    await mounted(w);
    const opener = chip();
    act(() => opener.focus());
    await openChip();
    const head = dialog().querySelector(".modal-head");
    if (!(head instanceof HTMLElement)) throw new Error("the Sync dialog has no head");
    expect(within(head).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    await click(within(head).getByRole("button", { name: "Close" }));
    expect([screen.queryByRole("dialog", { name: "Sync" }), uiNow()[0].dialog, uiNow()[0].settings, uiNow()[0].syncPane, document.activeElement]).toEqual([null, null, null, null, opener]);
  });

  it("a failed sync_status shows in the dialog", async () => {
    const w = syncWorld({ names: NAMES });
    const message = "Could not read the sync state: invalid JSON";
    w.status = fail({ code: "sync.io", message });
    await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "Sync state on this device could not be read" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual([message + RESET_HINT]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Reset sync", "Try again"]);
    const before = calls("sync_status");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(calls("sync_status")).toBe(before + 1);
    await settle();
    expect(badToasts()).toEqual([]);
  });

  it("shows a keychain error with Try again, which restarts once", async () => {
    const w = await spaceWorld();
    const message = "The keychain refused access: errSecAuthFailed.";
    w.ticket = fail({ code: "keychain.io", message });
    await mounted(w);
    await openChip();
    expect(messageText()).toEqual([message]);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(restart).toHaveBeenCalledTimes(1);
  });

  it("revoke save failure shows", async () => {
    const message = "Could not save the sync state: Permission denied (os error 13)";
    const w = await spaceWorld({ answers: { sync_mark_revoked: fail({ code: "sync.io", message }) } });
    const { f } = await mounted(w);
    act(() => prov(f, IX).closeWith(4403, "Device removed"));
    await settle();
    expect(chip().textContent).toBe("Device removed");
    await openChip();
    expect(messageText()).toEqual([message]);
    expect(dialog().querySelector(".sync-message.bad")?.compareDocumentPosition(dialog().querySelector('[role="tablist"]') as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("an unconfigured server names the fix", async () => {
    const w = await spaceWorld();
    w.ticket = fail({ code: "sync.not_configured", message: NOT_CONFIGURED });
    await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "Sync is not set up on the server" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual([NOT_CONFIGURED]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it("an unmapped failure offers retry", async () => {
    const w = await spaceWorld();
    w.ticket = (doc) => {
      if (doc === IX) throw { code: "ipc.failed", message: "sync_ticket: channel closed" };
      return { ticket: "tk", expiresAt: 0 };
    };
    await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "Sync stopped: sync_ticket: channel closed" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual(["sync_ticket: channel closed"]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(restart).toHaveBeenCalledTimes(1);
  });
});

describe("the sync panes", () => {
  const offWorld = (answers: Record<string, Answer> = {}): SyncWorld => {
    const w = syncWorld({ names: NAMES, answers });
    w.status = () => ({ space: null, revoked: false });
    seedIndex(w.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ixAct("l-L", ["l-n"], [ip("L", false)])]);
    seedPlan(w.mem, "L", "Alpha");
    return w;
  };
  const openPane = async (name: string): Promise<HTMLElement> => {
    await openChip();
    const tab = within(dialog()).getByRole("tab", { name });
    if (tab.getAttribute("aria-selected") !== "true") await click(tab);
    return pane(name);
  };
  const button = (root: HTMLElement, name: string): HTMLElement => within(root).getByRole("button", { name });

  it("after setup the secret input is empty and is never stored", async () => {
    const w = offWorld({ sync_setup: () => SPACE });
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    await mounted(w);
    const setup = await openPane("Set up sync");
    type(field(setup, "Setup secret"), "s3cr3t");
    expect(field(setup, "Setup secret").type).toBe("password");
    expect(field(setup, "Setup secret").getAttribute("autocomplete")).toBe("off");
    w.status = () => ({ space: SPACE, revoked: false });
    await click(button(setup, "Create or join space"));
    expect(field(pane("Set up sync"), "Setup secret").value).toBe("");
    expect(tauri.calls.filter((c) => c.cmd === "sync_setup").map(argsOf)).toEqual([{ server: "https://webboard.rokass.org", secret: "s3cr3t", deviceName: "Mac" }]);
    const stored = [...setItem.mock.calls.map((c) => JSON.stringify(c)), ...tauri.calls.filter((c) => c.cmd === "settings_write").map((c) => JSON.stringify(c.args))];
    expect(stored.filter((s) => s.includes("s3cr3t"))).toEqual([]);
  });

  it.each([
    ["Join with a code", "Join space", "sync_pair_join", { code: "sync.bad_code", message: "The pairing code is wrong, used or expired. Show a new code on a device in the space." }],
    ["Join with a code", "Join space", "sync_pair_join", { code: "sync.rate_limited", message: "Try again in 10 minutes." }],
    ["Add a device", "Show pairing code", "sync_pair_code", { code: "sync.rate_limited", message: "Three pairing codes are already live. Use one or wait until one expires. Try again in 10 minutes." }],
    ["Set up sync", "Create or join space", "sync_setup", { code: "sync.unauthorized", message: "The setup secret is not correct." }],
  ])("the %s pane shows a rejected %s inline", async (name, label, cmd, e) => {
    const w = offWorld({ [cmd]: fail(e) });
    await mounted(w);
    const p = await openPane(name);
    if (name === "Set up sync") type(field(p, "Setup secret"), "s3cr3t");
    await click(button(p, label));
    expect(errorText(pane(name))).toEqual([e.message]);
    expect(flight(button(pane(name), label))).toEqual([null, false]);
    if (name === "Set up sync") expect(field(pane(name), "Setup secret").value).toBe("s3cr3t");
  });

  it("a revoked Devices answer marks this device removed", async () => {
    const w = await spaceWorld({ answers: { sync_devices: fail({ code: "sync.revoked", message: "This device was removed from the space." }) } });
    const { f } = await mounted(w);
    syncAll(f);
    const mark = vi.spyOn(SyncManager.prototype, "markRevoked");
    const p = await openPane("Devices");
    expect(errorText(p)).toEqual(["This device was removed from the space."]);
    expect(mark).toHaveBeenCalledTimes(1);
    expect(calls("sync_mark_revoked")).toBe(1);
    expect(chip().textContent).toBe("Device removed");
    expect(screen.getByText(REMOVED)).toBeTruthy();
  });

  it("the device name is checked before any request", async () => {
    const w = offWorld({ sync_setup: () => SPACE, sync_pair_join: () => SPACE });
    await mounted(w);
    const setup = await openPane("Set up sync");
    type(field(setup, "Device name"), "   ");
    await click(button(setup, "Create or join space"));
    expect(errorText(pane("Set up sync"))).toEqual(["The name is empty. Type at least one character."]);
    expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual([null, false]);
    expect(calls("sync_setup")).toBe(0);
    await click(within(dialog()).getByRole("tab", { name: "Join with a code" }));
    const join = pane("Join with a code");
    type(field(join, "Device name"), "   ");
    await click(button(join, "Join space"));
    expect(errorText(pane("Join with a code"))).toEqual(["The name is empty. Type at least one character."]);
    expect(calls("sync_pair_join")).toBe(0);
    type(field(pane("Join with a code"), "Device name"), "  iPad\t2 ");
    await click(button(pane("Join with a code"), "Join space"));
    expect(tauri.calls.filter((c) => c.cmd === "sync_pair_join").map((c) => argsOf(c).deviceName)).toEqual(["iPad 2"]);
  });

  it("setup and join rename this device to the name typed", async () => {
    const w = offWorld({ sync_setup: () => SPACE, sync_pair_join: () => SPACE });
    const { r } = await mounted(w);
    const setup = await openPane("Set up sync");
    type(field(setup, "Setup secret"), "s3cr3t");
    type(field(setup, "Device name"), " Studio  Mac ");
    await click(button(setup, "Create or join space"));
    expect([r.device.name, r.renamedDevice()]).toEqual(["Studio  Mac", "Studio  Mac"]);
    await click(within(dialog()).getByRole("tab", { name: "Join with a code" }));
    type(field(pane("Join with a code"), "Device name"), "Field iPad");
    await click(button(pane("Join with a code"), "Join space"));
    expect([r.device.name, r.renamedDevice()]).toEqual(["Field iPad", "Field iPad"]);
  });

  it("the server address is prefilled and checked", async () => {
    const w = offWorld({ sync_setup: fail({ code: "sync.host", message: "This build syncs only with webboard.rokass.org." }) });
    await mounted(w);
    const setup = await openPane("Set up sync");
    expect(field(setup, "Server address").value).toBe("https://webboard.rokass.org");
    await click(within(dialog()).getByRole("tab", { name: "Join with a code" }));
    expect(field(pane("Join with a code"), "Server address").value).toBe("https://webboard.rokass.org");
    await click(within(dialog()).getByRole("tab", { name: "Set up sync" }));
    type(field(pane("Set up sync"), "Server address"), "https://example.org");
    await click(button(pane("Set up sync"), "Create or join space"));
    expect(errorText(pane("Set up sync"))).toEqual(["This build syncs only with webboard.rokass.org."]);
    expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual([null, false]);
    expect(field(pane("Set up sync"), "Server address").value).toBe("https://example.org");
  });

  it("a store build joins under the device's own name", async () => {
    const original = Object.getOwnPropertyDescriptor(window, "screen");
    const setScreen = (width: number, height: number): void => {
      Object.defineProperty(window, "screen", { configurable: true, value: { width, height } });
    };
    try {
      for (const [w0, h0, want, platform] of [
        [430, 932, "iPhone", IPHONE],
        [744, 1133, "iPad", IPAD],
      ] as const) {
        const w = syncWorld({
          platform,
          answers: {
            licence_status: () => ({ products: [], unverified: 0, entitlement: null, claimable: false, failed: [] }),
            licence_products: () => ({ products: [], missing: [] }),
            sync_link_claim: fail({ code: "sync.bad_code", message: "That code is not valid." }),
          },
        });
        w.status = () => ({ space: null, revoked: false });
        setScreen(w0, h0);
        const r = await Registry.open({ clock: fixedClock(TODAY, NOW) });
        registries.push(r);
        setScreen(1440, 900);
        setPlatform(IPAD);
        const el = withSync(<Shell registry={r} clock={fixedClock(TODAY, NOW)} />, { factory: fakeFactory() });
        render(el);
        await settle();
        await openChip();
        await click(within(dialog()).getByRole("button", { name: "Already syncing on another device? Enter its code" }));
        fireEvent.change(within(dialog()).getByLabelText("Pairing or link code"), { target: { value: "K7M2Q-9QXD4" } });
        await click(within(dialog()).getByRole("button", { name: "Join this device" }));
        expect(tauri.calls.filter((c) => c.cmd === "sync_link_claim").map((c) => argsOf(c).deviceName)).toEqual([want]);
        await fresh();
      }
    } finally {
      if (original !== undefined) Object.defineProperty(window, "screen", original);
    }
  });

  it("removing a device refreshes the list", async () => {
    let list = [
      { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    const w = await spaceWorld({
      answers: {
        sync_devices: () => list,
        sync_remove_device: () => {
          list = list.filter((d) => d.id !== "dev-I");
          return null;
        },
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    await click(within(p).getByRole("button", { name: "Remove" }));
    await click(within(pane("Devices")).getByRole("button", { name: "Remove device" }));
    expect(tauri.calls.filter((c) => c.cmd === "sync_remove_device").map(argsOf)).toEqual([{ id: "dev-I" }]);
    expect(calls("sync_devices")).toBe(2);
    expect(within(pane("Devices")).queryByText("iPad")).toBeNull();
    expect(toasts()).toEqual(["iPad removed"]);
  });

  it("Devices shows the index name and Joined as", async () => {
    let list = [
      { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
      { id: "dev-P", name: "iPhone", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    const w = await spaceWorld({
      answers: {
        sync_devices: () => list,
        sync_remove_device: () => {
          list = list.filter((d) => d.id !== "dev-I");
          return null;
        },
      },
    });
    seedIndex(w.mem, IX, [ixAct("s-i", ["s-P"], [own("dn:dev-I", "Field iPad")], "dev-I", "Name device")]);
    const { r, f } = await mounted(w);
    syncAll(f);
    act(() => r.renameDevice("Studio Mac"));
    const p = await openPane("Devices");
    const rows = (): (string | null)[][] => [...pane("Devices").querySelectorAll("li.sync-device")].map((li) => [li.querySelector(".sync-device-name")?.textContent ?? null, li.querySelector(".sync-joined")?.textContent ?? null]);
    expect(rows()).toEqual([
      ["Studio Mac", "Joined as “Mac”"],
      ["Field iPad", "Joined as “iPad”"],
      ["iPhone", null],
    ]);
    expect([...p.querySelectorAll(".sync-joined.dim")].length).toBe(2);
    await click(within(p).getAllByRole("button", { name: "Remove" })[0]);
    expect(within(pane("Devices")).getByText("Remove Field iPad? It stops syncing at once and keeps its plans read-only.")).toBeTruthy();
    await click(within(pane("Devices")).getByRole("button", { name: "Remove device" }));
    expect(tauri.calls.filter((c) => c.cmd === "sync_remove_device").map(argsOf)).toEqual([{ id: "dev-I" }]);
    expect(toasts()).toEqual(["Field iPad removed"]);
  });

  it("a failed removal closes the question, refreshes the list and keeps the error", async () => {
    const internal = "Server answered 500 internal: The device was removed, but 1 plan was not told to close its connections. The server tries again in a minute, then less often, at least once an hour; until then the device keeps syncing that plan while it stays connected.";
    let list = [
      { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    const w = await spaceWorld({
      answers: {
        sync_devices: () => list,
        sync_remove_device: () => {
          list = list.filter((d) => d.id !== "dev-I");
          throw { code: "sync.http", message: internal };
        },
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    await click(within(p).getByRole("button", { name: "Remove" }));
    await click(within(pane("Devices")).getByRole("button", { name: "Remove device" }));
    expect(calls("sync_remove_device")).toBe(1);
    expect(calls("sync_devices")).toBe(2);
    expect(within(pane("Devices")).queryByText("iPad")).toBeNull();
    expect(within(pane("Devices")).queryByRole("button", { name: "Remove device" })).toBeNull();
    expect(errorText(pane("Devices"))).toEqual([internal]);
    expect(toasts()).toEqual([]);
  });

  it("a failed removal whose refresh fails too shows both errors, the removal's first", async () => {
    const internal = "Server answered 500 internal: The device was removed, but 1 plan was not told to close its connections. The server tries again in a minute, then less often, at least once an hour; until then the device keeps syncing that plan while it stays connected.";
    const unreachable = "Could not reach https://webboard.rokass.org: connection reset.";
    const list = [
      { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    let listed = 0;
    const w = await spaceWorld({
      answers: {
        sync_devices: () => {
          listed += 1;
          if (listed > 1) throw { code: "sync.unreachable", message: unreachable };
          return list;
        },
        sync_remove_device: () => {
          throw { code: "sync.http", message: internal };
        },
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    await click(within(p).getByRole("button", { name: "Remove" }));
    await click(within(pane("Devices")).getByRole("button", { name: "Remove device" }));
    expect(calls("sync_remove_device")).toBe(1);
    expect(calls("sync_devices")).toBe(2);
    expect(within(pane("Devices")).queryByRole("button", { name: "Remove device" })).toBeNull();
    expect(errorText(pane("Devices"))).toEqual([internal, unreachable]);
    expect(toasts()).toEqual([]);
  });

  it("removing asks first", async () => {
    const w = await spaceWorld({
      answers: {
        sync_devices: () => [
          { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
          { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
        ],
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    await click(within(p).getByRole("button", { name: "Remove" }));
    expect(within(pane("Devices")).getByText("Remove iPad? It stops syncing at once and keeps its plans read-only.")).toBeTruthy();
    expect(within(pane("Devices")).getByRole("button", { name: "Remove device" })).toBeTruthy();
    await click(within(pane("Devices")).getByRole("button", { name: "Cancel" }));
    expect(calls("sync_remove_device")).toBe(0);
    expect(within(pane("Devices")).getByText("iPad")).toBeTruthy();
  });

  describe("on iOS removing a device asks through the native alert", () => {
    const TWO = [
      { id: "dev-A", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPhone", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    const REMOVE_ASK = { ask: { title: "Remove iPhone?", message: "It stops syncing at once and keeps its plans read-only.", confirm: { label: "Remove device", destructive: true }, cancel: "Cancel" } };
    const asks = (): unknown[] => tauri.calls.filter((c) => c.cmd === "alert_ask").map((c) => c.args);
    const onIpad = async (answers: Record<string, Answer>): Promise<void> => {
      const w = await spaceWorld({ answers: { sync_devices: () => TWO, sync_remove_device: () => null, ...answers } });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { f } = await mounted(w);
      syncAll(f);
    };

    it("confirming removes the device once, with the same toast and refresh", async () => {
      await onIpad({ alert_ask: () => "confirm" });
      const p = await openPane("Devices");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await settle();
      expect(asks()).toEqual([REMOVE_ASK]);
      expect(pane("Devices").querySelector(".sync-confirm")).toBeNull();
      expect(tauri.calls.filter((c) => c.cmd === "sync_remove_device").map(argsOf)).toEqual([{ id: "dev-I" }]);
      expect(calls("sync_devices")).toBe(2);
      expect(toasts()).toEqual(["iPhone removed"]);
    });

    it("Cancel removes nothing", async () => {
      await onIpad({ alert_ask: () => "cancel" });
      const p = await openPane("Devices");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await settle();
      expect(asks()).toHaveLength(1);
      expect(calls("sync_remove_device")).toBe(0);
      expect(toasts()).toEqual([]);
      expect(within(pane("Devices")).getByRole("button", { name: "Remove" })).toHaveProperty("disabled", false);
    });

    it("a failed alert shows its error and removes nothing", async () => {
      await onIpad({
        alert_ask: () => {
          throw { code: "alert.dropped", message: 'The alert "Remove iPhone?" closed without an answer.' };
        },
      });
      const p = await openPane("Devices");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await settle();
      expect(calls("sync_remove_device")).toBe(0);
      expect(badToasts()).toEqual(['The alert "Remove iPhone?" closed without an answer.']);
    });

    it("keeps Remove disabled while the alert is up", async () => {
      await onIpad({});
      const p = await openPane("Devices");
      const alert = hold("alert_ask");
      await click(within(p).getByRole("button", { name: "Remove" }));
      const remove = within(pane("Devices")).getByRole("button", { name: "Remove" });
      expect(remove).toHaveProperty("disabled", true);
      await click(remove);
      expect(asks()).toHaveLength(1);
      act(() => alert.resolve("cancel"));
      await settle();
      expect(calls("sync_remove_device")).toBe(0);
    });
  });

  it("on macOS removing keeps its inline question and never calls alert_ask", async () => {
    const w = await spaceWorld({
      answers: {
        sync_devices: () => [
          { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
          { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
        ],
        alert_ask: () => "confirm",
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    await click(within(p).getByRole("button", { name: "Remove" }));
    expect(within(pane("Devices")).getByRole("button", { name: "Remove device" })).toBeTruthy();
    expect(tauri.calls.filter((c) => c.cmd === "alert_ask")).toEqual([]);
  });

  it("the devices list marks this device and last seen", async () => {
    const w = await spaceWorld({
      answers: {
        sync_devices: () => [
          { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
          { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
        ],
      },
    });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Devices");
    const rows = [...p.querySelectorAll(".sync-device")].map((li) => [li.textContent, li.querySelector(".sync-remove.danger") !== null]);
    expect(rows).toEqual([
      ["MacThis device", false],
      ["iPadLast seen 8 Nov 14:02Remove", true],
    ]);
  });

  it("a device not in a space says so", async () => {
    const notJoined = { code: "sync.not_joined", message: "This device is not in a space yet. Set up sync or join with a code." };
    const w = offWorld({ sync_devices: fail(notJoined), sync_pair_code: fail(notJoined) });
    await mounted(w);
    const devices = await openPane("Devices");
    expect(errorText(devices)).toEqual([notJoined.message]);
    await click(within(dialog()).getByRole("tab", { name: "Add a device" }));
    await click(button(pane("Add a device"), "Show pairing code"));
    expect(errorText(pane("Add a device"))).toEqual([notJoined.message]);
    expect(flight(button(pane("Add a device"), "Show pairing code"))).toEqual([null, false]);
    expect(calls("sync_ticket")).toBe(0);
  });

  it("the pairing pane shows the code and its expiry", async () => {
    const expiresAt = new Date(2026, 10, 8, 14, 12).getTime();
    const w = await spaceWorld({ answers: { sync_pair_code: () => ({ code: "ABCD-EFGH", expiresAt }) } });
    const { f } = await mounted(w);
    syncAll(f);
    const p = await openPane("Add a device");
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"], now: NOW });
    act(() => {
      fireEvent.click(button(p, "Show pairing code"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    const shown = pane("Add a device");
    expect(["ABCD-EFGH", "Expires at 14:12", "Single use. Enter it on the new device."].map((t) => within(shown).queryByText(t) !== null)).toEqual([true, true, true]);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(expiresAt - NOW);
    });
    expect(within(pane("Add a device")).getByText("Code expired")).toBeTruthy();
    act(() => {
      fireEvent.click(button(pane("Add a device"), "Show a new code"));
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls("sync_pair_code")).toBe(2);
    vi.useRealTimers();
  });

  it("setting up and joining toast", async () => {
    const w = offWorld({ sync_setup: () => SPACE, sync_pair_join: () => SPACE });
    await mounted(w);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    const setup = await openPane("Set up sync");
    await click(button(setup, "Create or join space"));
    expect(toasts()).toEqual(["Sync set up"]);
    expect(restart).toHaveBeenCalledTimes(1);
    clearToasts();
    await click(within(dialog()).getByRole("tab", { name: "Join with a code" }));
    await click(button(pane("Join with a code"), "Join space"));
    expect(toasts()).toEqual(["Joined the space"]);
    expect(restart).toHaveBeenCalledTimes(2);
  });

  it.each([
    ["Set up sync", "Create or join space", "Sync set up"],
    ["Join with a code", "Join space", "Joined the space"],
  ])("the %s pane confirms the join and names a device rename that failed afterwards as its own error", async (name, label, done) => {
    const w = offWorld({ sync_setup: () => SPACE, sync_pair_join: () => SPACE });
    const { r } = await mounted(w);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    const failure = new AppError("store.io", "The index could not be written.");
    vi.spyOn(r, "renameDevice").mockImplementation(() => {
      throw failure;
    });
    const p = await openPane(name);
    await click(button(p, label));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(errorText(pane(name))).toEqual([]);
    expect(toasts()).toEqual([`${done}, but the device name could not be saved here: The index could not be written.`]);
  });

  it.each([
    ["Set up sync", "Create or join space", "sync_setup"],
    ["Join with a code", "Join space", "sync_pair_join"],
  ])("the %s pane restarts sync after a join that failed once sync.json named the new space", async (name, label, cmd) => {
    const message = "Joined space sp000000000, but the device token of space sp111111111 could not be removed: errSecAuthFailed.";
    const w = offWorld({
      [cmd]: () => {
        w.status = () => ({ space: SPACE, revoked: false });
        throw { code: "keychain.io", message };
      },
    });
    await mounted(w);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    const p = await openPane(name);
    await click(button(p, label));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(errorText(pane(name))).toEqual([message]);
    expect(toasts()).toEqual([]);
  });

  it("palette joins with no plan open", async () => {
    const w = syncWorld();
    w.status = () => ({ space: null, revoked: false });
    await mounted(w);
    expect(document.querySelector(".empty-state")).not.toBeNull();
    act(() => {
      fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    });
    const palette = screen.getByRole("dialog");
    act(() => {
      fireEvent.change(within(palette).getByRole("combobox", { name: "Command" }), { target: { value: "Join with" } });
    });
    act(() => {
      fireEvent.keyDown(within(palette).getByRole("combobox", { name: "Command" }), { key: "Enter" });
    });
    await settle();
    expect(pane("Join with a code")).toBeTruthy();
  });

  describe("a step that settles after the person left it", () => {
    const UNAUTHORIZED = { code: "sync.unauthorized", message: "The setup secret is not correct." };
    const tab = (name: string): HTMLElement => within(dialog()).getByRole("tab", { name });
    const closeSync = async (): Promise<void> => {
      const head = dialog().querySelector(".modal-head");
      if (!(head instanceof HTMLElement)) throw new Error("the Sync dialog has no head");
      await click(within(head).getByRole("button", { name: "Close" }));
    };

    it("a removal that finishes after Cancel does not close the question asked about another device", async () => {
      const w = await spaceWorld({
        answers: {
          sync_devices: () => [
            { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
            { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
            { id: "dev-P", name: "iPhone", createdAt: 0, lastSeenAt: NOW, current: false },
          ],
        },
      });
      const { f } = await mounted(w);
      syncAll(f);
      const p = await openPane("Devices");
      const removal = hold("sync_remove_device");
      await click(within(p).getAllByRole("button", { name: "Remove" })[0]);
      await click(button(pane("Devices"), "Remove device"));
      await click(button(pane("Devices"), "Cancel"));
      expect(within(pane("Devices")).queryByRole("button", { name: "Remove device" })).toBeNull();
      await click(within(pane("Devices")).getAllByRole("button", { name: "Remove" })[1]);
      expect(within(pane("Devices")).getByText(/Remove iPhone\?/)).toBeTruthy();
      act(() => removal.resolve(null));
      await settle();
      expect(toasts()).toEqual(["iPad removed"]);
      expect(within(pane("Devices")).queryByText(/Remove iPhone\?/)).not.toBeNull();
    });

    it("a removal still running when the person comes back to Devices keeps Remove device in flight and the list shown", async () => {
      const w = await spaceWorld({
        answers: {
          sync_devices: () => [
            { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
            { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
          ],
        },
      });
      const { f } = await mounted(w);
      syncAll(f);
      const p = await openPane("Devices");
      const removal = hold("sync_remove_device");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await click(button(pane("Devices"), "Remove device"));
      await click(tab("Add a device"));
      await click(tab("Devices"));
      expect(within(pane("Devices")).getByText("iPad")).toBeTruthy();
      await click(within(pane("Devices")).getByRole("button", { name: "Remove" }));
      expect(flight(button(pane("Devices"), "Remove device"))).toEqual(["true", false]);
      await click(button(pane("Devices"), "Remove device"));
      act(() => removal.resolve(null));
      await settle();
      expect(calls("sync_remove_device")).toBe(1);
      expect(toasts()).toEqual(["iPad removed"]);
    });

    it("a removal refused as revoked after the person left Devices is toasted and still marks this device removed", async () => {
      const w = await spaceWorld({
        answers: {
          sync_devices: () => [
            { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
            { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
          ],
        },
      });
      const { f } = await mounted(w);
      syncAll(f);
      const mark = vi.spyOn(SyncManager.prototype, "markRevoked");
      const p = await openPane("Devices");
      const removal = hold("sync_remove_device");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await click(button(pane("Devices"), "Remove device"));
      await click(tab("Add a device"));
      act(() => removal.reject({ code: "sync.revoked", message: "This device was removed from the space." }));
      await settle();
      expect(badToasts()).toEqual(["This device was removed from the space."]);
      expect(mark).toHaveBeenCalledTimes(1);
      expect(calls("sync_mark_revoked")).toBe(1);
    });

    it("a revoked removal marks this device removed even when keeping its message throws", async () => {
      const w = await spaceWorld({
        answers: {
          sync_devices: () => [
            { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
            { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
          ],
        },
      });
      const { f } = await mounted(w);
      syncAll(f);
      const mark = vi.spyOn(SyncManager.prototype, "markRevoked");
      const boom = new Error("keep broke");
      vi.spyOn(PaneCommands.prototype, "keep").mockImplementation(() => {
        throw boom;
      });
      const p = await openPane("Devices");
      const removal = hold("sync_remove_device");
      await click(within(p).getByRole("button", { name: "Remove" }));
      await click(button(pane("Devices"), "Remove device"));
      const rejected = nextUnhandled();
      act(() => removal.reject({ code: "sync.revoked", message: "This device was removed from the space." }));
      expect(await rejected).toBe(boom);
      await settle();
      expect(mark).toHaveBeenCalledTimes(1);
    });

    it("a failure told inline is gone when the person leaves the pane and comes back", async () => {
      await mounted(offWorld());
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      act(() => run.reject(UNAUTHORIZED));
      await settle();
      expect(errorText(pane("Set up sync"))).toEqual([UNAUTHORIZED.message]);
      await click(tab("Add a device"));
      await click(tab("Set up sync"));
      expect(errorText(pane("Set up sync"))).toEqual([]);
      expect(toasts()).toEqual([]);
    });

    it("a setup that fails after the person switched to another tab is toasted once and not kept for the pane", async () => {
      await mounted(offWorld());
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      await click(tab("Add a device"));
      act(() => run.reject(UNAUTHORIZED));
      await settle();
      expect(badToasts()).toEqual([UNAUTHORIZED.message]);
      await click(tab("Set up sync"));
      expect(errorText(pane("Set up sync"))).toEqual([]);
      expect(badToasts()).toEqual([UNAUTHORIZED.message]);
    });

    it("a setup that fails after the person closed the Sync dialog is toasted once", async () => {
      await mounted(offWorld());
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      await closeSync();
      expect(screen.queryByRole("dialog", { name: "Sync" })).toBeNull();
      act(() => run.reject(UNAUTHORIZED));
      await settle();
      expect(badToasts()).toEqual([UNAUTHORIZED.message]);
      const again = await openPane("Set up sync");
      expect(errorText(again)).toEqual([]);
      expect(flight(button(again, "Create or join space"))).toEqual([null, false]);
    });

    it("a setup that fails while its pane is shown is told inline and not toasted", async () => {
      await mounted(offWorld());
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      act(() => run.reject(UNAUTHORIZED));
      await settle();
      expect(errorText(pane("Set up sync"))).toEqual([UNAUTHORIZED.message]);
      expect(toasts()).toEqual([]);
    });

    it("a setup still running when the person comes back to its tab is in flight and cannot be sent a second time", async () => {
      await mounted(offWorld({ sync_setup: () => SPACE }));
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      await click(tab("Add a device"));
      await click(tab("Set up sync"));
      expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual(["true", false]);
      await click(button(pane("Set up sync"), "Create or join space"));
      act(() => run.resolve(SPACE));
      await settle();
      expect(calls("sync_setup")).toBe(1);
      expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual([null, false]);
    });

    it("a running setup holds the join button, and a running join holds the setup button", async () => {
      await mounted(offWorld({ sync_setup: fail(UNAUTHORIZED), sync_pair_join: fail({ code: "sync.bad_code", message: "The pairing code is wrong." }) }));
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      await click(tab("Join with a code"));
      expect(flight(button(pane("Join with a code"), "Join space"))).toEqual(["true", false]);
      await click(button(pane("Join with a code"), "Join space"));
      expect(calls("sync_pair_join")).toBe(0);
      act(() => run.reject(UNAUTHORIZED));
      await settle();
      expect(flight(button(pane("Join with a code"), "Join space"))).toEqual([null, false]);
      const join = hold("sync_pair_join");
      await click(button(pane("Join with a code"), "Join space"));
      await click(tab("Set up sync"));
      expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual(["true", false]);
      act(() => join.reject({ code: "sync.bad_code", message: "The pairing code is wrong." }));
      await settle();
      expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual([null, false]);
      expect(calls("sync_setup")).toBe(1);
      expect(calls("sync_pair_join")).toBe(1);
    });

    it("a programming error in a step that settles after the person left still reaches the global route", async () => {
      const { r } = await mounted(offWorld({ sync_setup: () => SPACE }));
      const boom = new TypeError("rename crashed");
      vi.spyOn(r, "renameDevice").mockImplementation(() => {
        throw boom;
      });
      const setup = await openPane("Set up sync");
      const run = hold("sync_setup");
      await click(button(setup, "Create or join space"));
      await click(tab("Add a device"));
      const rejected = nextUnhandled();
      act(() => run.resolve(SPACE));
      expect(await rejected).toBe(boom);
      await settle();
      expect(badToasts()).not.toContain("rename crashed");
      await click(tab("Set up sync"));
      expect(flight(button(pane("Set up sync"), "Create or join space"))).toEqual([null, false]);
    });
  });

  describe("keyboard focus while a step runs", () => {
    const press = (el: HTMLElement): void => {
      act(() => {
        el.focus();
        fireEvent.click(el);
      });
    };
    const DEVICES = [
      { id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true },
      { id: "dev-I", name: "iPad", createdAt: 0, lastSeenAt: NOW, current: false },
    ];
    const askRemoval = async (answers: Record<string, Answer> = {}): Promise<HTMLElement> => {
      const w = await spaceWorld({ answers: { sync_devices: () => DEVICES, ...answers } });
      const { f } = await mounted(w);
      syncAll(f);
      const p = await openPane("Devices");
      await click(within(p).getByRole("button", { name: "Remove" }));
      return button(pane("Devices"), "Remove device");
    };

    it.each([
      ["Set up sync", "Create or join space", "sync_setup"],
      ["Join with a code", "Join space", "sync_pair_join"],
      ["Add a device", "Show pairing code", "sync_pair_code"],
    ])("the %s pane keeps the focus on its button while its step runs and ignores a second press", async (name, label, cmd) => {
      await mounted(offWorld());
      const p = await openPane(name);
      hold(cmd);
      const b = button(p, label);
      press(b);
      await settle();
      expect([document.activeElement === b, ...flight(b)]).toEqual([true, "true", false]);
      await click(b);
      expect(calls(cmd)).toBe(1);
    });

    it("Remove device keeps the focus while its removal runs and ignores a second press", async () => {
      const b = await askRemoval();
      hold("sync_remove_device");
      press(b);
      await settle();
      expect([document.activeElement === b, ...flight(b)]).toEqual([true, "true", false]);
      await click(b);
      expect(calls("sync_remove_device")).toBe(1);
    });

    it("moves the focus to the pairing code when it is shown", async () => {
      await mounted(offWorld({ sync_pair_code: () => ({ code: "ABCD-EFGH", expiresAt: NOW + 600000 }) }));
      const p = await openPane("Add a device");
      press(button(p, "Show pairing code"));
      await settle();
      const code = pane("Add a device").querySelector(".sync-code");
      expect([code !== null, document.activeElement === code]).toEqual([true, true]);
    });

    it("moves the focus to the device list after a removal that succeeded", async () => {
      const b = await askRemoval({ sync_remove_device: () => null });
      press(b);
      await settle();
      expect([toasts(), document.activeElement === pane("Devices").querySelector(".sync-devices")]).toEqual([["iPad removed"], true]);
    });

    it("moves the focus to the error line after a removal that failed", async () => {
      const b = await askRemoval({ sync_remove_device: fail({ code: "sync.io", message: "The server could not be reached." }) });
      press(b);
      await settle();
      const line = pane("Devices").querySelector(".sync-error.bad");
      expect([line?.textContent, document.activeElement === line]).toEqual(["The server could not be reached.", true]);
    });

    it("leaves the focus where the person moved it while the list was read again", async () => {
      const b = await askRemoval({ sync_remove_device: () => null });
      const refresh = hold("sync_devices");
      press(b);
      await settle();
      const elsewhere = within(dialog()).getByRole("tab", { name: "Devices" });
      act(() => elsewhere.focus());
      act(() => refresh.resolve(DEVICES));
      await settle();
      expect([toasts(), document.activeElement === elsewhere]).toEqual([["iPad removed"], true]);
    });

    it("a landing left by a removal whose failure was not told inline does not take the focus in a later removal", async () => {
      const b = await askRemoval({ sync_remove_device: fail({ code: "sync.io", message: "The server could not be reached." }) });
      const boom = new Error("keep broke");
      vi.spyOn(PaneCommands.prototype, "keep").mockImplementationOnce(() => {
        throw boom;
      });
      const rejected = nextUnhandled();
      press(b);
      expect(await rejected).toBe(boom);
      await settle();
      expect(pane("Devices").querySelector(".sync-error.bad")).toBeNull();
      await click(within(pane("Devices")).getByRole("button", { name: "Remove" }));
      const removal = hold("sync_remove_device");
      press(button(pane("Devices"), "Remove device"));
      await settle();
      const elsewhere = within(dialog()).getByRole("tab", { name: "Devices" });
      act(() => elsewhere.focus());
      act(() => removal.reject({ code: "sync.io", message: "The server could not be reached." }));
      await settle();
      const line = pane("Devices").querySelector(".sync-error.bad");
      expect([line?.textContent, document.activeElement === elsewhere]).toEqual(["The server could not be reached.", true]);
    });

    it("leaves the focus where the person moved it while the removal ran", async () => {
      const b = await askRemoval();
      const removal = hold("sync_remove_device");
      press(b);
      await settle();
      const elsewhere = within(dialog()).getByRole("tab", { name: "Devices" });
      act(() => elsewhere.focus());
      act(() => removal.resolve(null));
      await settle();
      expect([toasts(), document.activeElement === elsewhere]).toEqual([["iPad removed"], true]);
    });
  });
});

describe("removal and the space", () => {
  const select = (id: string | null): void => act(() => uiNow()[1]({ selected: id }));
  const panel = (): HTMLElement => {
    const el = document.querySelector('[data-slot="panel"]');
    if (!(el instanceof HTMLElement)) throw new Error("no panel slot");
    return el;
  };

  it("read-only after removal", async () => {
    const w = await spaceWorld({ link: true });
    const { r, f } = await mounted(w);
    syncAll(f);
    await settle();
    await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
    const s = await r.session("P");
    const a = itemNamed(s, "A");
    select(a);
    await settle();
    expect(document.querySelectorAll(".nub").length).toBeGreaterThan(0);
    expect(panel().querySelector("input")).not.toBeNull();
    act(() => prov(f, "P").closeWith(4403, "Device removed"));
    await settle();
    expect(document.querySelectorAll(".nub")).toHaveLength(0);
    expect(panel().querySelectorAll("input, select")).toHaveLength(0);
    expect(panel().textContent).toContain("A");
    expect(within(panel()).queryByRole("button", { name: "Delete" })).toBeNull();
    expect(within(toolbar()).getByRole("button", { name: "+ New" }).hasAttribute("disabled")).toBe(true);
  });

  it("removed device offers joining", async () => {
    const w = await spaceWorld();
    w.status = () => ({ space: SPACE, revoked: true });
    await mounted(w);
    const banner = (): HTMLElement => {
      const el = screen.getByText(REMOVED).closest(".banner");
      if (!(el instanceof HTMLElement)) throw new Error("no removed banner");
      return el;
    };
    await click(within(banner()).getByRole("button", { name: "Join with a code" }));
    expect(within(dialog()).getByRole("tab", { name: "Join with a code" }).getAttribute("aria-selected")).toBe("true");
    act(() => uiNow()[1]({ settings: null, syncPane: null }));
    await click(within(banner()).getByRole("button", { name: "Set up sync" }));
    expect(within(dialog()).getByRole("tab", { name: "Set up sync" }).getAttribute("aria-selected")).toBe("true");
  });

  it("the removed banner exports the open space plan", async () => {
    const w = await spaceWorld();
    w.status = () => ({ space: SPACE, revoked: true });
    place("P");
    const { r } = await mounted(w);
    const banner = (): HTMLElement => {
      const el = screen.getByText(REMOVED).closest(".banner");
      if (!(el instanceof HTMLElement)) throw new Error("no removed banner");
      return el;
    };
    await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
    await click(within(banner()).getByRole("button", { name: "Export…" }));
    expect(vi.mocked(exportFlow).mock.calls).toEqual([[await r.session("P")]]);
    await click(within(entry("Alpha")).getByRole("button", { name: "Alpha" }));
    expect(buttonNames(banner(), ["Export…", "Join with a code", "Set up sync"])).toEqual(["Join with a code", "Set up sync"]);
    await fresh();
    const v = syncWorld();
    v.status = () => ({ space: SPACE, revoked: true });
    await mounted(v);
    expect(document.querySelector(".empty-state")).not.toBeNull();
    expect(buttonNames(banner(), ["Export…", "Join with a code", "Set up sync"])).toEqual(["Join with a code", "Set up sync"]);
  });

  it("a failed banner export toasts once", async () => {
    const w = await spaceWorld();
    w.status = () => ({ space: SPACE, revoked: true });
    place("P");
    const { r } = await mounted(w);
    await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
    vi.mocked(exportPlan).mockRejectedValueOnce(new AppError("file.io", "Could not write the file: disk full."));
    const banner = screen.getByText(REMOVED).closest(".banner");
    if (!(banner instanceof HTMLElement)) throw new Error("no removed banner");
    await click(within(banner).getByRole("button", { name: "Export…" }));
    expect(vi.mocked(exportPlan).mock.calls).toEqual([[await r.session("P")]]);
    expect(toasts()).toEqual(["Could not write the file: disk full."]);
    expect(badToasts()).toEqual(["Could not write the file: disk full."]);
  });

  it("the removed banner refuses an open plan with no listing", async () => {
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    stubState(errorState("revoked"));
    const { registry } = shellFor(t, { plans: () => [] });
    const Host = () => {
      const [ui, setUi] = useUi("timeline");
      return (
        <UiContext.Provider value={{ ui, setUi }}>
          <RemovedBanner session={t.session} />
        </UiContext.Provider>
      );
    };
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => render(withSync(<Host />, { registry }))).toThrow(new Error(`Plan ${t.session.view().plan.id} is not listed`));
  });

  it("no Move to space while removed", async () => {
    const w = await spaceWorld({ trashedP2: true });
    w.status = () => ({ space: SPACE, revoked: true });
    await mounted(w);
    expect(within(entry("Alpha")).queryByRole("button", { name: "Move to space" })).toBeNull();
    expect(within(entry("Launch")).getByRole("button", { name: "Move to Trash" }).hasAttribute("disabled")).toBe(true);
    expect(within(entry("Pod")).getByRole("button", { name: "Restore" }).hasAttribute("disabled")).toBe(true);
    expect(within(entry("Alpha")).getByRole("button", { name: "Move to Trash" }).hasAttribute("disabled")).toBe(false);
  });

  it("no Move to space without an attached space", async () => {
    const w = await spaceWorld();
    w.status = fail({ code: "ipc.failed", message: "sync_status: channel closed" });
    await mounted(w);
    expect(within(entry("Alpha")).queryByRole("button", { name: "Move to space" })).toBeNull();
  });

  it("Move to space on the desktop", async () => {
    const w = await spaceWorld();
    const { r, f } = await mounted(w);
    syncAll(f);
    await settle();
    expect(r.attachedSpace()).toBe(SP);
    expect(within(entry("Launch")).queryByRole("button", { name: "Move to space" })).toBeNull();
    const move = vi.spyOn(r, "movePlanToSpace");
    await click(within(entry("Alpha")).getByRole("button", { name: "Move to space" }));
    expect(move.mock.calls).toEqual([["L"]]);
    expect(toasts()).toEqual(["Moved to the space"]);
    expect(within(entry("Alpha")).queryByRole("button", { name: "Move to space" })).toBeNull();
    clearToasts();
    await fresh();
    const v = await spaceWorld();
    const second = await mounted(v);
    syncAll(second.f);
    vi.spyOn(second.r, "movePlanToSpace").mockImplementation(() => {
      throw new Refused("This device was removed from the space. Join again to move plans there.");
    });
    await click(within(entry("Alpha")).getByRole("button", { name: "Move to space" }));
    expect(badToasts()).toEqual(["This device was removed from the space. Join again to move plans there."]);
    await fresh();
    const ro = await spaceWorld();
    const third = await mounted(ro);
    syncAll(third.f);
    vi.spyOn(third.r, "spaceReadOnly").mockReturnValue(true);
    act(() => uiNow()[1]({ view: "board" }));
    await settle();
    expect(within(entry("Alpha")).queryByRole("button", { name: "Move to space" })).toBeNull();
  });

  describe("plans that live only on this device", () => {
    const LINE_TWO = "2 plans are on this device only. Move them to the space to see them on other devices.";
    const tagged = (cls: string): (string | null | undefined)[] =>
      [...sidebar().querySelectorAll(`.entry-open .entry-tag.${cls}`)].map((t) => t.closest(".entry-open")?.querySelector(".entry-name")?.textContent);
    const line = (): HTMLElement | null => sidebar().querySelector(".local-line");

    it("tags each one, says how many, and moves them all with one button", async () => {
      const w = await spaceWorld({ local: true, trashedP2: true });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      expect(r.plans().filter((l) => l.example).map((l) => l.id)).toEqual(["E"]);
      expect([tagged("tag-local"), tagged("tag-example")]).toEqual([["Alpha", "Mango"], ["Example: Website relaunch"]]);
      expect([...sidebar().querySelectorAll(".entry-tag")].map((t) => t.textContent)).toEqual(["this device only", "this device only", "example"]);
      const shown = line();
      if (shown === null) throw new Error("no local line");
      expect([shown.querySelector("p")?.textContent, within(shown).getByRole("button").textContent]).toEqual([LINE_TWO, "Move both"]);
      const trash = within(sidebar()).getByRole("region", { name: "Trash" });
      expect(shown.compareDocumentPosition(trash) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
      const move = vi.spyOn(r, "movePlansToSpace");
      await click(within(shown).getByRole("button", { name: "Move both" }));
      expect(move.mock.calls).toEqual([[["L", "M"]]]);
      expect(toasts()).toEqual(["Moved 2 plans to the space"]);
      expect([line(), tagged("tag-local"), tagged("tag-example")]).toEqual([null, [], ["Example: Website relaunch"]]);
      expect(r.plans().filter((l) => !l.trashed && l.space === SP).map((l) => l.id).sort()).toEqual(["L", "M", "P"]);
    });

    it("says it in the singular for one plan and moves it", async () => {
      const w = await spaceWorld();
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      const shown = line();
      if (shown === null) throw new Error("no local line");
      expect([shown.querySelector("p")?.textContent, within(shown).getByRole("button").textContent]).toEqual([
        "1 plan is on this device only. Move it to the space to see it on other devices.",
        "Move it",
      ]);
      const move = vi.spyOn(r, "movePlansToSpace");
      await click(within(shown).getByRole("button", { name: "Move it" }));
      expect(move.mock.calls).toEqual([[["L"]]]);
      expect(toasts()).toEqual(["Moved to the space"]);
      expect([line(), tagged("tag-local")]).toEqual([null, []]);
    });

    it("toasts a move that stopped half-way, and the line stays", async () => {
      const w = await spaceWorld({ local: true });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      const cause = new Error("Disk full");
      const logged = vi.spyOn(console, "error").mockImplementation(() => undefined);
      vi.spyOn(r, "movePlansToSpace").mockImplementation(() => {
        throw new AppError("move.partial", "Moved 1 of 2 plans to the space. Mango: Disk full", cause);
      });
      const shown = line();
      if (shown === null) throw new Error("no local line");
      await click(within(shown).getByRole("button", { name: "Move both" }));
      expect(badToasts()).toEqual(["Moved 1 of 2 plans to the space. Mango: Disk full"]);
      expect(logged.mock.calls).toEqual([[cause]]);
      expect(line()).not.toBeNull();
    });

    it("leaves a local plan that failed to load untagged and out of the count", async () => {
      const w = await spaceWorld({ local: true });
      w.mem.fail("store_load", "M", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      expect(r.failures().has("M")).toBe(true);
      expect(tagged("tag-local")).toEqual(["Alpha"]);
      const shown = line();
      if (shown === null) throw new Error("no local line");
      expect([shown.querySelector("p")?.textContent, within(shown).getByRole("button").textContent]).toEqual([
        "1 plan is on this device only. Move it to the space to see it on other devices.",
        "Move it",
      ]);
    });

    it("shows no tags and no line while sync is off", async () => {
      const w = await spaceWorld({ local: true });
      w.status = () => ({ space: null, revoked: false });
      await mounted(w);
      expect(chip().textContent).toBe("Local only");
      expect([sidebar().querySelectorAll(".entry-tag").length, line()]).toEqual([0, null]);
    });
  });

  it("no Move to space after Reset sync", async () => {
    const w = await spaceWorld({ answers: { sync_reset: () => null } });
    w.status = fail({ code: "sync.io", message: "Could not read the sync state: invalid JSON" });
    const { r } = await mounted(w);
    expect(r.attachedSpace()).toBe(SP);
    await openChip();
    w.status = () => ({ space: null, revoked: false });
    await click(inDialog().getByRole("button", { name: "Reset sync" }));
    expect(chip().textContent).toBe("Local only");
    expect(r.attachedSpace()).toBe(SP);
    expect(within(entry("Alpha")).queryByRole("button", { name: "Move to space" })).toBeNull();
  });

  it("a remote plan shows in the lists", async () => {
    const w = await spaceWorld();
    const { f } = await mounted(w);
    syncAll(f);
    act(() => remoteIndex(prov(f, IX), "s-S", [ip("S", false)]));
    await settle();
    const s = prov(f, "S");
    act(() => {
      s.deliver(Y.encodeStateAsUpdate(seedPlan(null, "S", "Bridge")));
      s.emitStatus("connected");
      s.emitSynced(true);
    });
    await settle();
    expect(within(sidebar()).getByText("Bridge")).toBeTruthy();
  });
});

describe("plan errors in the dialog", () => {
  it("a lapsed subscription is said with the day the server copy is erased", async () => {
    const eraseAt = new Date(2027, 1, 3, 9).getTime();
    const w = await spaceWorld({ answers: { sync_ticket: fail({ code: "sync.lapsed", message: "x" }), sync_entitlement: () => ({ products: {}, sources: [], devices: 1, deviceLimit: 10, eraseAt }) } });
    w.status = () => ({ space: { ...SPACE, account: SPACE.spaceId }, revoked: false });
    await mounted(w);
    await openChip();
    expect([...dialog().querySelectorAll(".sync-message")].map((e) => e.textContent)).toEqual([T.sync.fault.lapsed, T.sync.store.erased("3 Feb 2027")]);
  });

  it("a lapsed subscription says that the day could not be read", { timeout: 15_000 }, async () => {
    const w = await spaceWorld({ answers: { sync_ticket: fail({ code: "sync.lapsed", message: "x" }), sync_entitlement: fail({ code: "sync.http", message: "The server did not answer." }) } });
    w.status = () => ({ space: { ...SPACE, account: SPACE.spaceId }, revoked: false });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await mounted(w);
    await openChip();
    const messages = (): (string | null)[] => [...dialog().querySelectorAll(".sync-message")].map((e) => e.textContent);
    expect(messages()).toEqual([T.sync.fault.lapsed]);
    await waitFor(() => expect(messages()).toEqual([T.sync.fault.lapsed, T.sync.store.eraseUnread]), { timeout: 10_000 });
  });

  it("too large offers export and retry", async () => {
    const w = await spaceWorld();
    place("P");
    const { r, f } = await mounted(w);
    syncAll(f);
    await settle();
    act(() => prov(f, "P").closeWith(4413, "Too large to sync"));
    await settle();
    await openChip();
    expect(messageText()).toEqual([TOO_LARGE_HELD]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Export…", "Try again"]);
    await click(inDialog().getByRole("button", { name: "Export…" }));
    expect(vi.mocked(exportFlow).mock.calls).toEqual([[await r.session("P")]]);
    const before = calls("sync_status");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(calls("sync_status")).toBe(before + 1);
  });

  it("the open plan says that it is too large or nearly so, and duplicates from there", async () => {
    const w = await spaceWorld({ trashedP2: true });
    const { f } = await mounted(w);
    syncAll(f);
    await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
    await settle();
    const notice = (): HTMLElement | null => document.querySelector<HTMLElement>(".size-banner");
    const size = (near: boolean) => ({ kind: "size", near, used: 13_000_000, most: 15_728_640 });
    expect(notice()).toBeNull();
    act(() => prov(f, "P2").tell(size(true)));
    act(() => prov(f, "P").tell({ kind: "another" }));
    await settle();
    expect(notice()).toBeNull();
    act(() => prov(f, "P").tell(size(true)));
    await settle();
    expect(notice()?.textContent).toBe("This plan is close to the largest size that can sync. “Duplicate plan…” makes a smaller copy without the history.Duplicate plan…");
    expect(notice()?.classList.contains("bad")).toBe(false);
    act(() => prov(f, "P").tell(size(false)));
    await settle();
    expect(notice()).toBeNull();
    act(() => prov(f, "P").closeWith(4413, "Plan full"));
    await settle();
    expect(notice()?.querySelector(".banner-text")?.textContent).toBe(TOO_LARGE_HELD);
    expect(notice()?.classList.contains("bad")).toBe(true);
    await click(within(notice() as HTMLElement).getByRole("button", { name: "Duplicate plan…" }));
    expect(screen.getByRole("dialog", { name: "Duplicate plan" })).toBeTruthy();
  });

  it("a new connection starts without the size notice of the last one", async () => {
    const w = await spaceWorld();
    const { f } = await mounted(w);
    syncAll(f);
    await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
    act(() => prov(f, "P").tell({ kind: "size", near: true, used: 13_000_000, most: 15_728_640 }));
    await settle();
    expect(document.querySelector(".size-banner")).not.toBeNull();
    act(() => prov(f, "P").emitStatus("disconnected"));
    await settle();
    expect(document.querySelector(".size-banner")).not.toBeNull();
    act(() => prov(f, "P").emitStatus("connected"));
    await settle();
    expect(document.querySelector(".size-banner")).toBeNull();
  });

  it("a too-large plan list offers retry only", async () => {
    const w = await spaceWorld();
    const { f } = await mounted(w);
    syncAll(f);
    act(() => prov(f, IX).closeWith(4413, "Too large to sync"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: "The plan list is too large to sync" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual(["The plan list is too large to sync. Plans keep working on this device, but changes to the list are no longer sent, and changes from your other devices no longer arrive here."]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it("a refused change offers export and retry", async () => {
    const w = await spaceWorld();
    place("P");
    const { r, f } = await mounted(w);
    syncAll(f);
    await settle();
    act(() => prov(f, "P").closeWith(1007, "Malformed update"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: "The server refused a change from this device — export this plan and check for an update" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual(["The server refused a change to “Launch” from this device. Update WebBoard, then try again."]);
    await click(inDialog().getByRole("button", { name: "Export…" }));
    expect(vi.mocked(exportFlow).mock.calls).toEqual([[await r.session("P")]]);
    const before = calls("sync_status");
    const first = prov(f, "P");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(calls("sync_status")).toBe(before + 1);
    expect(prov(f, "P")).not.toBe(first);
    expect(prov(f, "P").calls).toContain("connect");
    await fresh();
    const v = await spaceWorld();
    const second = await mounted(v);
    syncAll(second.f);
    act(() => prov(second.f, IX).closeWith(1007, "Malformed update"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: "The server refused a change to the plan list — update WebBoard" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual([REJECTED]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it("a store failure offers retry", async () => {
    const w = await spaceWorld();
    place("P");
    const { f } = await mounted(w);
    syncAll(f);
    await settle();
    act(() => prov(f, "P").closeWith(4500, "Store failed"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: "Server could not store changes to “Launch” since 14:02" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual(["The server could not store a change to “Launch”. Try again; if it repeats, export it."]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Export…", "Try again"]);
    const restart = vi.spyOn(SyncManager.prototype, "restart");
    const before = f.all.filter((p) => p.doc === "P").reduce((n, p) => n + p.connects(), 0);
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(restart).toHaveBeenCalledTimes(1);
    expect(f.all.filter((p) => p.doc === "P").reduce((n, p) => n + p.connects(), 0)).toBe(before + 1);
    await fresh();
    const v = await spaceWorld();
    const second = await mounted(v);
    syncAll(second.f);
    act(() => prov(second.f, IX).closeWith(4500, "Store failed"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: "Server could not store changes since 14:02" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual(["The server could not store a change to the plan list. Try again."]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it.each([
    [4413, "Too large to sync: a plan", TOO_LARGE_MISSING],
    [1007, "The server refused a change from this device — update WebBoard", REJECTED],
    [4500, "Server could not store changes since 14:02", STORE],
  ])("a plan that never arrived offers no export (%s)", async (code, chipName, message) => {
    const w = syncWorld();
    seedIndex(w.mem, IX, [ixAct("s-S", [], [ip("S", false)], "dev-B")]);
    const { f } = await mounted(w);
    act(() => prov(f, "S").closeWith(code, "closed"));
    await settle();
    expect(within(toolbar()).getByRole("button", { name: chipName })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual([message]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it("a failed export shows its message", async () => {
    const w = await spaceWorld();
    place("P");
    const { f } = await mounted(w);
    syncAll(f);
    await settle();
    act(() => prov(f, "P").closeWith(4413, "Too large to sync"));
    await settle();
    vi.mocked(exportPlan).mockRejectedValueOnce(new AppError("file.io", "Could not write the file: disk full."));
    await openChip();
    await click(inDialog().getByRole("button", { name: "Export…" }));
    expect(vi.mocked(exportPlan)).toHaveBeenCalledTimes(1);
    expect(toasts()).toEqual(["Could not write the file: disk full."]);
    expect(badToasts()).toEqual(["Could not write the file: disk full."]);
    expect(messageText()).toEqual([TOO_LARGE_HELD]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Export…", "Try again"]);
  });
});

describe("loading again from the server", () => {
  const onLine = (on: boolean): void => {
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(on);
  };

  it("loading again needs a connection", async () => {
    for (const on of [false, true]) {
      const w = await spaceWorld();
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      onLine(on);
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      expect(r.failures().get("P")?.code).toBe("store.corrupt");
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const failed = document.querySelector(".plan-failed");
      if (!(failed instanceof HTMLElement)) throw new Error("no PlanFailed");
      const button = within(failed).getByRole("button", { name: RELOAD });
      expect([chip().textContent, button.hasAttribute("disabled"), within(failed).queryByText(NEEDS) !== null]).toEqual([on ? "Synced" : "Offline", !on, !on]);
      await click(button);
      expect(screen.queryByRole("dialog", { name: RELOAD }) !== null).toBe(on);
      expect(reload).not.toHaveBeenCalled();
      await fresh();
    }
    for (const s of [{ kind: "offline", waiting: 0 }, { kind: "synced" }] as const) {
      stubState(s);
      await stubShell({
        indexError: () => new AppError("store.corrupt", "The space plan list is damaged at record 4."),
        indexErrorDoc: () => IX,
        retryIndex: vi.fn(async () => undefined),
      });
      const banner = screen.getByText("The space plan list is damaged at record 4.").closest(".banner");
      if (!(banner instanceof HTMLElement)) throw new Error("no index banner");
      const button = within(banner).getByRole("button", { name: RELOAD });
      const on = s.kind === "synced";
      expect([button.hasAttribute("disabled"), within(banner).queryByText(NEEDS) !== null]).toEqual([!on, !on]);
      await click(button);
      expect(screen.queryByRole("dialog", { name: RELOAD }) !== null).toBe(on);
      await fresh();
    }
  });

  it("the damaged space index offers retry", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
    const { r } = await mounted(w);
    expect(r.indexErrorDoc()).toBe(IX);
    expect(within(toolbar()).getByRole("button", { name: "The space’s plan list on this device is damaged" })).toBe(chip());
    const retryIndex = vi.spyOn(r, "retryIndex").mockResolvedValue(undefined);
    const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
    await openChip();
    expect(messageText()).toEqual(["Bad record in seg-0.log."]);
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(retryIndex).toHaveBeenCalledTimes(1);
    const load = inDialog().getByRole("button", { name: RELOAD });
    expect([load.hasAttribute("disabled"), inDialog().queryByText(NEEDS)]).toEqual([false, null]);
    await click(load);
    await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" }));
    expect(reload.mock.calls).toEqual([[IX]]);
    vi.spyOn(r, "spaceReadOnly").mockReturnValue(true);
    act(() => uiNow()[1]({ settings: null, syncPane: null }));
    await openChip();
    expect(inDialog().queryByRole("button", { name: RELOAD })).toBeNull();
  });

  it("the index reload confirmation stacks over Settings and keeps its opener", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
    const { r } = await mounted(w);
    const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
    const opener = chip();
    const escape = async (): Promise<void> => {
      act(() => {
        fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
      });
      await settle();
    };
    act(() => opener.focus());
    await openChip();
    const frame = dialog();
    const load = within(frame).getByRole("button", { name: RELOAD });
    act(() => load.focus());
    await click(load);
    const confirmation = screen.getByRole("dialog", { name: RELOAD });
    expect(screen.getAllByRole("dialog")).toEqual([frame, confirmation]);
    expect([frame.getAttribute("aria-label"), frame.matches("[data-settings-modal]")]).toEqual(["Sync", true]);
    expect(confirmation.contains(document.activeElement)).toBe(true);
    await click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(within(dialog()).getByRole("button", { name: RELOAD }));
    expect(screen.getAllByRole("dialog")).toEqual([frame]);
    await click(within(frame).getByRole("button", { name: RELOAD }));
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Sync", RELOAD]);
    await escape();
    expect(screen.getAllByRole("dialog")).toEqual([frame]);
    expect(frame.getAttribute("aria-label")).toBe("Sync");
    expect(document.activeElement).toBe(within(frame).getByRole("button", { name: RELOAD }));
    await escape();
    expect(screen.queryAllByRole("dialog")).toEqual([]);
    expect(document.activeElement).toBe(opener);
    expect(opener.isConnected).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  describe("the Sync dialog offers Load again for the space index its error names while the local plan list fails too", () => {
    const bothFailing = async (answers: Record<string, Answer>, ios: boolean): Promise<{ heal(): Promise<void>; reload: MockInstance<Registry["reloadFromServer"]> }> => {
      const w = await spaceWorld({ answers });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      if (ios) {
        setPlatform(IPAD);
        tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      }
      const { r } = await mounted(w);
      w.mem.fail("store_append", "local", { code: "store.io", message: "Local disk full." });
      act(() => r.trashPlan("L"));
      await settle();
      expect(r.indexErrorOf("local")?.code).toBe("store.io");
      expect(r.indexErrorOf(IX)?.code).toBe("store.corrupt");
      expect(r.indexErrorDoc()).toBe("local");
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      await openChip();
      expect(messageText()).toEqual(["Bad record in seg-0.log."]);
      const heal = async (): Promise<void> => {
        w.mem.recover("store_append", "local");
        w.mem.recover("store_load", IX);
        await act(async () => r.retryIndex());
        await settle();
        expect(r.indexError()).toBeNull();
      };
      return { heal, reload };
    };

    it("on macOS through the HTML confirmation", async () => {
      const { heal, reload } = await bothFailing({}, false);
      await click(inDialog().getByRole("button", { name: RELOAD }));
      await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" }));
      await settle();
      expect(reload.mock.calls).toEqual([[IX]]);
      expect(tauri.calls.filter((c) => c.cmd === "alert_ask")).toEqual([]);
      await heal();
    });

    it("on iOS through the native alert", async () => {
      const { heal, reload } = await bothFailing({ alert_ask: () => "confirm" }, true);
      await click(inDialog().getByRole("button", { name: RELOAD }));
      await settle();
      expect(tauri.calls.filter((c) => c.cmd === "alert_ask")).toHaveLength(1);
      expect(reload.mock.calls).toEqual([[IX]]);
      expect(badToasts()).toEqual([]);
      await heal();
    });
  });

  it("Load again confirmed after the space index recovered loads nothing and says why", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
    const { r } = await mounted(w);
    await openChip();
    await click(inDialog().getByRole("button", { name: RELOAD }));
    const confirmation = screen.getByRole("dialog", { name: RELOAD });
    w.mem.recover("store_load", IX);
    await act(async () => r.retryIndex());
    await settle();
    expect(r.indexErrorOf(IX)).toBeNull();
    expect(screen.getByRole("dialog", { name: RELOAD })).toBe(confirmation);
    const from = tauri.calls.length;
    await click(within(confirmation).getByRole("button", { name: "Load again" }));
    await settle();
    expect(badToasts()).toEqual([NOT_DAMAGED]);
    expect(tauri.calls.slice(from).filter((c) => c.cmd === "store_set_aside")).toEqual([]);
    expect(r.reloading(IX)).toBe(false);
  });

  describe("on iOS Load again asks through the native alert", () => {
    const RELOAD_ASK = { ask: { title: RELOAD, message: "Changes this device had not sent to the server are not loaded again; the damaged files stay on this device.", confirm: { label: "Load again", destructive: false }, cancel: "Cancel" } };
    const asks = (): unknown[] => tauri.calls.filter((c) => c.cmd === "alert_ask").map((c) => c.args);
    const damagedIndexOnIpad = async (answers: Record<string, Answer>): Promise<{ reload: MockInstance<Registry["reloadFromServer"]> }> => {
      const w = await spaceWorld({ answers });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      return { reload };
    };

    it("from the Sync dialog: the dialog stays as it is, and confirming reloads once", async () => {
      const { reload } = await damagedIndexOnIpad({ alert_ask: () => "confirm" });
      await openChip();
      const frame = dialog();
      await click(within(frame).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      expect(screen.getAllByRole("dialog")).toEqual([frame]);
      expect(frame.getAttribute("aria-label")).toBe("Sync");
      expect(reload.mock.calls).toEqual([[IX]]);
    });

    it("from the Sync dialog: Cancel reloads nothing and gives Load again its focus back", async () => {
      const { reload } = await damagedIndexOnIpad({ alert_ask: () => "cancel" });
      await openChip();
      const frame = dialog();
      await click(within(frame).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toHaveLength(1);
      expect(reload).not.toHaveBeenCalled();
      expect(screen.getAllByRole("dialog")).toEqual([frame]);
      expect(document.activeElement).toBe(within(frame).getByRole("button", { name: RELOAD }));
    });

    it("from the Sync dialog: Load again is disabled while the alert is up", async () => {
      const { reload } = await damagedIndexOnIpad({});
      await openChip();
      const alert = hold("alert_ask");
      await click(within(dialog()).getByRole("button", { name: RELOAD }));
      const load = within(dialog()).getByRole("button", { name: RELOAD });
      expect(load).toHaveProperty("disabled", true);
      await click(load);
      expect(asks()).toHaveLength(1);
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("from the Sync dialog: a failed alert shows its error and reloads nothing", async () => {
      const { reload } = await damagedIndexOnIpad({
        alert_ask: () => {
          throw { code: "alert.busy", message: "The alert cannot be shown: something else is already presented over the window." };
        },
      });
      await openChip();
      await click(within(dialog()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual(["The alert cannot be shown: something else is already presented over the window."]);
    });

    it("from the index banner: confirming reloads once with no HTML confirmation", async () => {
      const { reload } = await damagedIndexOnIpad({ alert_ask: () => "confirm" });
      const banner = screen.getByText("Bad record in seg-0.log.").closest(".banner");
      if (!(banner instanceof HTMLElement)) throw new Error("no index banner");
      await click(within(banner).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      expect(screen.queryByRole("dialog", { name: RELOAD })).toBeNull();
      expect(reload.mock.calls).toEqual([[IX]]);
    });

    const bannerOf = (): HTMLElement => {
      const banner = screen.getByText("Bad record in seg-0.log.").closest(".banner");
      if (!(banner instanceof HTMLElement)) throw new Error("no index banner");
      return banner;
    };

    it("from the index banner: Cancel reloads nothing and Load again is enabled again", async () => {
      const { reload } = await damagedIndexOnIpad({ alert_ask: () => "cancel" });
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      expect(reload).not.toHaveBeenCalled();
      expect(toasts()).toEqual([]);
      expect(within(bannerOf()).getByRole("button", { name: RELOAD })).toHaveProperty("disabled", false);
    });

    it("from the index banner: a failed alert shows its error and reloads nothing", async () => {
      const { reload } = await damagedIndexOnIpad({
        alert_ask: () => {
          throw { code: "alert.no_controller", message: "The alert cannot be shown: the window has no view controller to present it from." };
        },
      });
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual(["The alert cannot be shown: the window has no view controller to present it from."]);
    });

    it("from the index banner: Load again is disabled while the alert is up", async () => {
      const { reload } = await damagedIndexOnIpad({});
      const alert = hold("alert_ask");
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      const load = within(bannerOf()).getByRole("button", { name: RELOAD });
      expect(load).toHaveProperty("disabled", true);
      await click(load);
      expect(asks()).toHaveLength(1);
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("while a reload confirmed from the index banner runs, the Sync dialog's Load again is disabled", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      let inFlight = false;
      let finish: () => void = () => {
        throw new Error("the reload never started");
      };
      vi.spyOn(r, "reloading").mockImplementation(() => inFlight);
      const reload = vi.spyOn(r, "reloadFromServer").mockImplementation(
        () =>
          new Promise<void>((resolve) => {
            inFlight = true;
            finish = () => {
              inFlight = false;
              resolve();
            };
          }),
      );
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload.mock.calls).toEqual([[IX]]);
      await openChip();
      const load = within(dialog()).getByRole("button", { name: RELOAD });
      expect(load).toHaveProperty("disabled", true);
      await click(load);
      expect(asks()).toHaveLength(1);
      act(() => finish());
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("from the index banner: a Load again answered after the index error cleared reloads nothing", async () => {
      const w = await spaceWorld();
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const alert = hold("alert_ask");
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      w.mem.recover("store_load", IX);
      await act(async () => {
        await r.retryIndex();
      });
      await settle();
      expect(r.indexError()).toBeNull();
      expect(screen.queryByText("Bad record in seg-0.log.")).toBeNull();
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual([STALE_CONFIRM]);
    });

    it("from the index banner: a Load again answered after the asked space recovered while another space's index still fails reloads nothing", async () => {
      const w = await spaceWorld();
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const alert = hold("alert_ask");
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      const other = "ix-sp-other";
      w.mem.recover("store_load", IX);
      vi.spyOn(r, "indexError").mockReturnValue(new AppError("store.corrupt", "Bad record in seg-0.log."));
      vi.spyOn(r, "indexErrorDoc").mockReturnValue(other);
      await act(async () => {
        await r.retryIndex();
      });
      await settle();
      expect(within(bannerOf()).getByRole("button", { name: RELOAD })).toBeTruthy();
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual([STALE_CONFIRM]);
    });

    it("from the Sync dialog: a Load again answered after the index error cleared, with the dialog still open, reloads nothing", async () => {
      const w = await spaceWorld();
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      await openChip();
      const frame = dialog();
      const alert = hold("alert_ask");
      await click(within(frame).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      w.mem.recover("store_load", IX);
      await act(async () => {
        await r.retryIndex();
      });
      await settle();
      expect(r.indexError()).toBeNull();
      expect(screen.getAllByRole("dialog")).toEqual([frame]);
      expect(within(frame).queryByRole("button", { name: RELOAD })).toBeNull();
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual([STALE_CONFIRM]);
    });

    const reloadHeld = (r: Registry): { reload: MockInstance<Registry["reloadFromServer"]>; finish(ok: boolean): void } => {
      let inFlight = false;
      let settleReload: (ok: boolean) => void = () => {
        throw new Error("the reload never started");
      };
      vi.spyOn(r, "reloading").mockImplementation(() => inFlight);
      const reload = vi.spyOn(r, "reloadFromServer").mockImplementation(
        () =>
          new Promise<void>((resolve, reject) => {
            inFlight = true;
            settleReload = (ok) => {
              inFlight = false;
              if (ok) resolve();
              else reject(new AppError("sync.offline", "The server could not be reached."));
            };
          }),
      );
      return { reload, finish: (ok) => settleReload(ok) };
    };

    it.each([true, false])("from the index banner: Try again is disabled while a confirmed reload runs, and enabled after (succeeds: %s)", async (ok) => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const { reload, finish } = reloadHeld(r);
      expect(within(bannerOf()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload.mock.calls).toEqual([[IX]]);
      expect(within(bannerOf()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", true);
      act(() => finish(ok));
      await settle();
      expect(within(bannerOf()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
    });

    it("from the Sync dialog: Try again is disabled while a confirmed reload runs, and enabled after", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r } = await mounted(w);
      const { reload, finish } = reloadHeld(r);
      await openChip();
      expect(within(dialog()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
      await click(within(dialog()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload.mock.calls).toEqual([[IX]]);
      expect(within(dialog()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", true);
      act(() => finish(true));
      await settle();
      expect(within(dialog()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
    });

    it("on macOS the banner's and the Sync dialog's Try again stay enabled while a reload runs", async () => {
      const w = await spaceWorld();
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      const { r } = await mounted(w);
      vi.spyOn(r, "reloading").mockReturnValue(true);
      await click(within(bannerOf()).getByRole("button", { name: RELOAD }));
      expect(screen.getByRole("dialog", { name: RELOAD })).toBeTruthy();
      expect(within(bannerOf()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
      await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Cancel" }));
      await openChip();
      expect(within(dialog()).getByRole("button", { name: "Try again" })).toHaveProperty("disabled", false);
    });

    const damagedPlanOnIpad = async (answers: Record<string, Answer>): Promise<{ reload: MockInstance<Registry["reloadFromServer"]>; failed(): HTMLElement }> => {
      const w = await spaceWorld({ answers });
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const failed = (): HTMLElement => {
        const view = document.querySelector(".plan-failed");
        if (!(view instanceof HTMLElement)) throw new Error("no PlanFailed");
        return view;
      };
      return { reload, failed };
    };

    it("from a damaged plan: Cancel reloads nothing and Load again is enabled again", async () => {
      const { reload, failed } = await damagedPlanOnIpad({ alert_ask: () => "cancel" });
      await click(within(failed()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      expect(reload).not.toHaveBeenCalled();
      expect(toasts()).toEqual([]);
      expect(within(failed()).getByRole("button", { name: RELOAD })).toHaveProperty("disabled", false);
    });

    it("from a damaged plan: a failed alert shows its error and reloads nothing", async () => {
      const { reload, failed } = await damagedPlanOnIpad({
        alert_ask: () => {
          throw { code: "alert.busy", message: "The alert cannot be shown: something else is already presented over the window." };
        },
      });
      await click(within(failed()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual(["The alert cannot be shown: something else is already presented over the window."]);
    });

    it("from a damaged plan: Load again is disabled while the alert is up", async () => {
      const { reload, failed } = await damagedPlanOnIpad({});
      const alert = hold("alert_ask");
      await click(within(failed()).getByRole("button", { name: RELOAD }));
      const load = within(failed()).getByRole("button", { name: RELOAD });
      expect(load).toHaveProperty("disabled", true);
      await click(load);
      expect(asks()).toHaveLength(1);
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it("from a damaged plan: a Load again answered after the plan's failure stopped offering it reloads nothing", async () => {
      const w = await spaceWorld();
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const failed = (): HTMLElement => {
        const view = document.querySelector(".plan-failed");
        if (!(view instanceof HTMLElement)) throw new Error("no PlanFailed");
        return view;
      };
      const alert = hold("alert_ask");
      await click(within(failed()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      const view = failed();
      w.mem.fail("store_load", "P", { code: "store.io", message: "The plan file could not be read." });
      await act(async () => {
        await r.retryPlan("P");
      });
      await settle();
      expect(failed()).toBe(view);
      expect(within(view).queryByRole("button", { name: RELOAD })).toBeNull();
      expect(within(view).getByRole("button", { name: "Try again" })).toBeTruthy();
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual([STALE_CONFIRM]);
    });

    it("from a damaged plan: a Load again answered after the selection moved to another damaged plan reloads nothing", async () => {
      const w = syncWorld({ names: { P: "Launch", Q: "Quill" } });
      seedIndex(w.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device")]);
      seedIndex(w.mem, IX, [ixAct("s-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ixAct("s-P", ["s-n"], [ip("P", false)]), ixAct("s-Q", ["s-P"], [ip("Q", false)])]);
      seedPlan(w.mem, "P", "Launch");
      seedPlan(w.mem, "Q", "Quill");
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      w.mem.fail("store_load", "Q", { code: "store.corrupt", message: "The plan file is damaged at record 7." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      expect([r.failures().get("P")?.code, r.failures().get("Q")?.code]).toEqual(["store.corrupt", "store.corrupt"]);
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const failed = (): HTMLElement => {
        const view = document.querySelector(".plan-failed");
        if (!(view instanceof HTMLElement)) throw new Error("no PlanFailed");
        return view;
      };
      const alert = hold("alert_ask");
      await click(within(failed()).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      const view = failed();
      expect(within(view).getByText("The plan file is damaged at record 12.")).toBeTruthy();
      act(() => remoteIndex(prov(f, IX), "s-Pt", [ip("P", true)]));
      await settle();
      expect(uiNow()[0].plan).toBe("Q");
      expect(failed()).toBe(view);
      expect(within(view).getByText("The plan file is damaged at record 7.")).toBeTruthy();
      act(() => alert.resolve("confirm"));
      await settle();
      expect(reload).not.toHaveBeenCalled();
      expect(badToasts()).toEqual([STALE_CONFIRM]);
    });

    it("from a damaged plan: confirming reloads that plan once", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      setPlatform(IPAD);
      tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: "ios" });
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      const failed = document.querySelector(".plan-failed");
      if (!(failed instanceof HTMLElement)) throw new Error("no PlanFailed");
      await click(within(failed).getByRole("button", { name: RELOAD }));
      await settle();
      expect(asks()).toEqual([RELOAD_ASK]);
      expect(screen.queryByRole("dialog", { name: RELOAD })).toBeNull();
      expect(reload.mock.calls).toEqual([["P"]]);
    });
  });

  describe("on macOS Load again keeps its HTML confirmation and never calls alert_ask", () => {
    const noAsks = (): void => expect(tauri.calls.filter((c) => c.cmd === "alert_ask")).toEqual([]);

    it("from the Sync dialog", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      await mounted(w);
      await openChip();
      await click(within(dialog()).getByRole("button", { name: RELOAD }));
      expect(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" })).toBeTruthy();
      noAsks();
    });

    it("from the index banner", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
      await mounted(w);
      const banner = screen.getByText("Bad record in seg-0.log.").closest(".banner");
      if (!(banner instanceof HTMLElement)) throw new Error("no index banner");
      await click(within(banner).getByRole("button", { name: RELOAD }));
      expect(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" })).toBeTruthy();
      noAsks();
    });

    it("from a damaged plan", async () => {
      const w = await spaceWorld({ answers: { alert_ask: () => "confirm" } });
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      const { f } = await mounted(w);
      syncAll(f);
      await settle();
      await click(within(entry("Launch")).getByRole("button", { name: "Launch" }));
      const failed = document.querySelector(".plan-failed");
      if (!(failed instanceof HTMLElement)) throw new Error("no PlanFailed");
      await click(within(failed).getByRole("button", { name: RELOAD }));
      expect(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" })).toBeTruthy();
      noAsks();
    });
  });

  it.each([
    ["store.io", "Disk full."],
    ["store.locked", "The plan list is open in another WebBoard process; close it there first."],
  ])("a space index that cannot be read (%s) offers Try again only", async (code, message) => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code, message });
    await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "The space’s plan list on this device could not be read" })).toBe(chip());
    await openChip();
    expect(messageText()).toEqual([message]);
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Try again"]);
  });

  it("a space index that cannot be saved offers Try again", async () => {
    const w = syncWorld({ names: NAMES });
    seedIndex(w.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ixAct("l-L", ["l-n"], [ip("L", false)])]);
    seedIndex(w.mem, IX, [ixAct("s-P", [], [ip("P", false)])]);
    seedPlan(w.mem, "P", "Launch");
    seedPlan(w.mem, "L", "Alpha");
    w.mem.fail("store_append", IX, { code: "store.io", message: "Disk full." });
    const { r } = await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "The space’s plan list on this device could not be saved" })).toBe(chip());
    const retryIndex = vi.spyOn(r, "retryIndex").mockResolvedValue(undefined);
    await openChip();
    expect(messageText()).toEqual(["Disk full."]);
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(retryIndex).toHaveBeenCalledTimes(1);
    expect(inDialog().queryByRole("button", { name: RELOAD })).toBeNull();
    w.mem.recover("store_append", IX);
    retryIndex.mockRestore();
    await act(async () => r.retryIndex());
  });

  it("a successful index retry leaves local-failed", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.io", message: "Disk full." });
    const { f } = await mounted(w);
    expect(chip().textContent).toBe("The space’s plan list on this device could not be read");
    await openChip();
    expect(messageText()).toEqual(["Disk full."]);
    w.mem.recover("store_load", IX);
    await click(inDialog().getByRole("button", { name: "Try again" }));
    syncAll(f);
    await settle();
    expect(chip().textContent).toBe("Synced");
    expect([messageText(), buttonNames(dialog(), ACTION_NAMES)]).toEqual([[], []]);
    await fresh();
    const v = syncWorld({ names: NAMES });
    seedIndex(v.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ixAct("l-L", ["l-n"], [ip("L", false)])]);
    seedIndex(v.mem, IX, [ixAct("s-P", [], [ip("P", false)])]);
    seedPlan(v.mem, "P", "Launch");
    seedPlan(v.mem, "L", "Alpha");
    v.mem.fail("store_append", IX, { code: "store.io", message: "Disk full." });
    const second = await mounted(v);
    expect(chip().textContent).toBe("The space’s plan list on this device could not be saved");
    await openChip();
    expect(messageText()).toEqual(["Disk full."]);
    v.mem.recover("store_append", IX);
    await click(inDialog().getByRole("button", { name: "Try again" }));
    syncAll(second.f);
    await settle();
    expect(chip().textContent).toBe("Synced");
    expect([messageText(), buttonNames(dialog(), ACTION_NAMES)]).toEqual([[], []]);
  });

  it("an unreadable sync state offers Reset sync, then Try again", async () => {
    const w = await spaceWorld();
    w.status = fail({ code: "sync.io", message: "Could not read the sync state: invalid JSON" });
    await mounted(w);
    expect(within(toolbar()).getByRole("button", { name: "Sync state on this device could not be read" })).toBe(chip());
    await openChip();
    expect(buttonNames(dialog(), ACTION_NAMES)).toEqual(["Reset sync", "Try again"]);
    const before = calls("sync_status");
    await click(inDialog().getByRole("button", { name: "Try again" }));
    expect(calls("sync_status")).toBe(before + 1);
  });
});

describe("a plan that will not arrive", () => {
  type Row = [string, (w: SyncWorld) => void, ((f: FakeFactory) => void) | null, string, readonly string[], boolean];
  const KEYCHAIN = "The keychain refused access: errSecAuthFailed.";
  const failS = (e: { code: string; message: string }) => (w: SyncWorld) => {
    w.ticket = (doc) => {
      if (doc === "S") throw { ...e };
      return { ticket: "tk", expiresAt: 0 };
    };
  };
  const rows: Row[] = [
    ["4413", () => undefined, (f) => prov(f, "S").closeWith(4413, "Too large to sync"), TOO_LARGE_MISSING, ["Try again", "Open sync"], false],
    ["1007", () => undefined, (f) => prov(f, "S").closeWith(1007, "Malformed"), REJECTED, ["Try again", "Open sync"], false],
    ["4500", () => undefined, (f) => prov(f, "S").closeWith(4500, "Store failed"), STORE, ["Try again", "Open sync"], false],
    ["ipc.failed", failS({ code: "ipc.failed", message: "sync_ticket: channel closed" }), null, "sync_ticket: channel closed", ["Try again", "Open sync"], false],
    ["revoked", (w) => {
      w.status = () => ({ space: SPACE, revoked: true });
    }, null, "Device removed", ["Open sync"], true],
    ["keychain.missing", (w) => {
      w.ticket = fail({ code: "keychain.missing", message: NO_KEY });
    }, null, NO_KEY, ["Open sync"], true],
    ["sync.not_configured", failS({ code: "sync.not_configured", message: NOT_CONFIGURED }), null, NOT_CONFIGURED, ["Try again", "Open sync"], false],
    ["keychain.io", failS({ code: "keychain.io", message: KEYCHAIN }), null, KEYCHAIN, ["Try again", "Open sync"], false],
    ["sync.io", (w) => {
      w.status = fail({ code: "sync.io", message: "Could not read the sync state: invalid JSON" });
    }, null, "Could not read the sync state: invalid JSON" + RESET_HINT, ["Reset sync", "Try again", "Open sync"], true],
  ];

  async function selectedS(prepare: (w: SyncWorld) => void): Promise<{ r: Registry; f: FakeFactory }> {
    const w = syncWorld({ names: { L: "Alpha" } });
    seedIndex(w.mem, "local", [ixAct("l-n", [], [own("dn:dev-A", "Mac")], "dev-A", "Name device"), ixAct("l-L", ["l-n"], [ip("L", false)])]);
    seedPlan(w.mem, "L", "Alpha");
    seedPlan(w.mem, "P", "Launch");
    seedIndex(w.mem, IX, [ixAct("s-S", [], [ip("S", false)], "dev-B"), ixAct("s-P", ["s-S"], [ip("P", false)], "dev-B")]);
    w.settings.value = { v: 1, lastRegion: null, names: { L: "Alpha", P: "Launch" } };
    prepare(w);
    const out = await mounted(w);
    await click(within(sidebar()).getByRole("button", { name: "Loading…" }));
    return out;
  }

  it.each(rows)("says why for %s", async (_name, prepare, trigger, text, buttons, join) => {
    const { f } = await selectedS(prepare);
    if (trigger !== null) {
      act(() => trigger(f));
      await settle();
    }
    expect(mainArea().querySelector(".sync-message.bad")?.textContent).toBe(text);
    expect(buttonNames(mainArea(), ACTION_NAMES)).toEqual(buttons);
    expect(within(sidebar()).getByRole("button", { name: "Loading…" }).getAttribute("aria-current")).toBe("page");
    expect(within(mainArea()).queryByText(INCOMPLETE)).toBeNull();
    await click(within(mainArea()).getByRole("button", { name: "Open sync" }));
    if (join) expect(within(dialog()).getByRole("tab", { name: "Join with a code" }).getAttribute("aria-selected")).toBe("true");
    else expect(dialog()).toBeTruthy();
    act(() => uiNow()[1]({ settings: null, syncPane: null }));
    if (buttons.includes("Try again")) {
      const restart = vi.spyOn(SyncManager.prototype, "restart");
      await click(within(mainArea()).getByRole("button", { name: "Try again" }));
      expect(restart).toHaveBeenCalledTimes(1);
    }
  });

  it("keeps the sentence for a stop on another plan and for offline", async () => {
    const { f } = await selectedS(() => undefined);
    syncAll(f);
    act(() => prov(f, "P").closeWith(4413, "Too large to sync"));
    await settle();
    expect(within(mainArea()).getByText(INCOMPLETE)).toBeTruthy();
    await fresh();
    vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await selectedS(() => undefined);
    expect(chip().textContent?.startsWith("Offline")).toBe(true);
    expect(within(mainArea()).getByText(INCOMPLETE)).toBeTruthy();
  });
});

describe("the sync test helpers", () => {
  it("throw on a missing item", async () => {
    expect(() => seedPlan(null, "X", "Solo", { items: ["A"], link: true })).toThrow(new Error("seedPlan: a link needs two items"));
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    expect(() => itemNamed(t.session, "Nowhere")).toThrow(new Error("no item Nowhere"));
  });
});

describe("the sync provider outside the shell", () => {
  it("renders through SyncProvider with a registry", async () => {
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    const { registry } = shellFor(t);
    expect(() => withSync(<div />)).toThrow(new Error("withSync needs a registry."));
    render(
      <SyncProvider registry={registry} factory={fakeFactory()}>
        <p>inside</p>
      </SyncProvider>,
    );
    await settle();
    expect(screen.getByText("inside")).toBeTruthy();
  });
});

describe("sync on the phone", () => {
  beforeEach(() => {
    setScreen(390, 844);
  });

  const topBar = (): HTMLElement => {
    const el = document.querySelector(".phone-head");
    if (!(el instanceof HTMLElement)) throw new Error("no phone top bar");
    return el;
  };
  const plansSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Plans" });
  const openPlans = async (): Promise<HTMLElement> => {
    await click(within(topBar()).getByRole("button", { name: "Plans" }));
    return plansSheet();
  };
  const planRow = (name: string): HTMLElement => {
    const li = within(plansSheet()).getByText(name).closest("li");
    if (!(li instanceof HTMLElement)) throw new Error("no Plans row " + name);
    return li;
  };
  const planSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Plan" });
  const syncSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Settings" });
  const selectedTab = (): string | null => within(syncSheet()).getByRole("tab", { selected: true }).textContent;
  const strip = (): HTMLElement => {
    const el = document.querySelector(".phone-status .status-strip");
    if (!(el instanceof HTMLElement)) throw new Error("no status strip");
    return el;
  };
  const statusSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Status" });
  const lineOf = (text: string): HTMLElement => {
    const hit = [...statusSheet().querySelectorAll(".status-line")].find((li) => li.querySelector(".status-text")?.textContent === text);
    if (!(hit instanceof HTMLElement)) throw new Error("no status line " + text);
    return hit;
  };

  it("the phone sheet's Sync row opens Settings on its Sync group", async () => {
    const w = await spaceWorld();
    place("P");
    const { f } = await mounted(w);
    syncAll(f);
    await settle();
    await click(within(topBar()).getByRole("button", { name: "Plan" }));
    const row = within(planSheet()).getByRole("button", { name: "Sync Synced" });
    expect(row.querySelector(".sync-row-state")?.textContent).toBe(chipText({ kind: "synced" }, () => null));
    await click(row);
    expect([uiNow()[0].dialog, uiNow()[0].settings, uiNow()[0].syncPane]).toEqual([null, "sync", null]);
    expect(screen.queryByRole("dialog", { name: "Plan" })).toBeNull();
    expect(syncSheet().classList.contains("sheet")).toBe(true);
    expect([uiNow()[0].settingsRoot, syncSheet().querySelector(".sheet-head .sheet-title")?.textContent, within(syncSheet()).getAllByRole("button", { name: "Back to Settings" }).length, syncSheet().querySelector(".settings-root")?.hasAttribute("hidden")]).toEqual([false, "Sync", 1, true]);
    expect(selectedTab()).toBe("Devices");
    expect(within(syncSheet()).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    await click(within(syncSheet()).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Settings" })).toBeNull();
    expect([uiNow()[0].dialog, uiNow()[0].settings, uiNow()[0].syncPane]).toEqual([null, null, null]);
  });

  it("removed device offers joining on the phone", async () => {
    const w = await spaceWorld();
    w.status = () => ({ space: SPACE, revoked: true });
    await mounted(w);
    await openPlans();
    await click(within(plansSheet()).getByRole("button", { name: "Join with a code" }));
    expect(screen.queryByRole("dialog", { name: "Plans" })).toBeNull();
    expect(selectedTab()).toBe("Join with a code");
    await click(within(syncSheet()).getByRole("button", { name: "Close" }));
    await openPlans();
    await click(within(plansSheet()).getByRole("button", { name: "Set up sync" }));
    expect(selectedTab()).toBe("Set up sync");
  });

  it("no Move to Trash for space plans while removed on the phone", async () => {
    const w = await spaceWorld({ trashedP2: true });
    w.status = () => ({ space: SPACE, revoked: true });
    await mounted(w);
    await openPlans();
    expect(within(planRow("Launch")).getByRole("button", { name: "Move to Trash" }).hasAttribute("disabled")).toBe(true);
    expect(within(planRow("Pod")).getByRole("button", { name: "Restore" }).hasAttribute("disabled")).toBe(true);
    expect(within(planRow("Alpha")).getByRole("button", { name: "Move to Trash" }).hasAttribute("disabled")).toBe(false);
  });

  it("loading again needs a connection on the phone", async () => {
    for (const on of [false, true]) {
      const w = await spaceWorld();
      w.mem.fail("store_load", "P", { code: "store.corrupt", message: "The plan file is damaged at record 12." });
      vi.spyOn(navigator, "onLine", "get").mockReturnValue(on);
      const { r, f } = await mounted(w);
      syncAll(f);
      await settle();
      await act(async () => r.warm());
      await settle();
      expect(r.failures().get("P")?.code).toBe("store.corrupt");
      const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
      expect(within(topBar()).getByRole("button", { name: on ? "Synced" : "Offline" }).classList.contains("chip-compact")).toBe(true);
      await openPlans();
      const button = within(planRow("Launch")).getByRole("button", { name: RELOAD });
      expect([button.hasAttribute("disabled"), within(planRow("Launch")).queryByText(NEEDS) !== null]).toEqual([!on, !on]);
      if (!on) expect(within(planRow("Launch")).getByText(NEEDS).classList.contains("dim")).toBe(true);
      await click(button);
      expect(screen.queryByRole("dialog", { name: RELOAD }) !== null).toBe(on);
      expect(reload).not.toHaveBeenCalled();
      if (on) {
        await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" }));
        expect(reload.mock.calls).toEqual([["P"]]);
      }
      await fresh();
    }
    for (const s of [{ kind: "offline", waiting: 0 }, { kind: "synced" }] as const) {
      stubState(s);
      const reload = vi.fn(async () => undefined);
      await stubShell({
        indexError: () => new AppError("store.corrupt", "The space plan list is damaged at record 4."),
        indexErrorDoc: () => IX,
        retryIndex: vi.fn(async () => undefined),
        reloadFromServer: reload,
      });
      await click(strip());
      const line = lineOf("The space plan list is damaged at record 4.");
      const button = within(line).getByRole("button", { name: RELOAD });
      const on = s.kind === "synced";
      expect([button.hasAttribute("disabled"), within(line).queryByText(NEEDS) !== null]).toEqual([!on, !on]);
      if (!on) expect(within(line).getByText(NEEDS).classList.contains("dim")).toBe(true);
      await click(button);
      expect(screen.queryByRole("dialog", { name: RELOAD }) !== null).toBe(on);
      expect(reload).not.toHaveBeenCalled();
      if (on) {
        await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" }));
        expect(reload.mock.calls).toEqual([[IX]]);
      }
      await fresh();
    }
  });

  it("the index reload confirmation stacks over the Settings sheet on the phone", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
    const { r } = await mounted(w);
    expect(r.indexErrorDoc()).toBe(IX);
    const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
    const dialogs = (): (string | null)[] => screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
    await click(within(topBar()).getByRole("button", { name: "The space’s plan list on this device is damaged" }));
    expect(dialogs()).toEqual(["Settings"]);
    await click(within(syncSheet()).getByRole("button", { name: RELOAD }));
    expect(dialogs()).toEqual(["Settings", RELOAD]);
    expect(screen.getByRole("dialog", { name: RELOAD }).classList.contains("sheet")).toBe(true);
    await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Cancel" }));
    expect(dialogs()).toEqual(["Settings"]);
    expect(within(syncSheet()).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(reload).not.toHaveBeenCalled();
    await click(within(syncSheet()).getByRole("button", { name: RELOAD }));
    expect(dialogs()).toEqual(["Settings", RELOAD]);
    await click(within(screen.getByRole("dialog", { name: RELOAD })).getByRole("button", { name: "Load again" }));
    expect(reload.mock.calls).toEqual([[IX]]);
  });

  it("the index reload confirmation keeps the Settings sheet and its opener on the phone", async () => {
    const w = await spaceWorld();
    w.mem.fail("store_load", IX, { code: "store.corrupt", message: "Bad record in seg-0.log." });
    const { r } = await mounted(w);
    const reload = vi.spyOn(r, "reloadFromServer").mockResolvedValue(undefined);
    const opener = within(topBar()).getByRole("button", { name: "The space’s plan list on this device is damaged" });
    act(() => opener.focus());
    await click(opener);
    const frame = syncSheet();
    const load = within(frame).getByRole("button", { name: RELOAD });
    act(() => load.focus());
    await click(load);
    const confirmation = screen.getByRole("dialog", { name: RELOAD });
    expect(screen.getAllByRole("dialog")).toEqual([frame, confirmation]);
    expect(confirmation.contains(document.activeElement)).toBe(true);
    await click(within(confirmation).getByRole("button", { name: "Cancel" }));
    expect(document.activeElement).toBe(within(syncSheet()).getByRole("button", { name: RELOAD }));
    expect(screen.getAllByRole("dialog")).toEqual([frame]);
    await click(within(frame).getByRole("button", { name: "Close" }));
    expect(screen.queryAllByRole("dialog")).toEqual([]);
    expect(document.activeElement).toBe(opener);
    expect(opener.isConnected).toBe(true);
    expect(reload).not.toHaveBeenCalled();
  });

  it("a remote plan shows in the phone list", async () => {
    const w = await spaceWorld();
    const { f } = await mounted(w);
    syncAll(f);
    act(() => remoteIndex(prov(f, IX), "s-S", [ip("S", false)]));
    await settle();
    const s = prov(f, "S");
    act(() => {
      s.deliver(Y.encodeStateAsUpdate(seedPlan(null, "S", "Bridge")));
      s.emitStatus("connected");
      s.emitSynced(true);
    });
    await settle();
    await openPlans();
    expect(within(plansSheet()).getByText("Bridge")).toBeTruthy();
  });
});

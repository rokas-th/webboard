import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixedClock } from "../../services/clock";
import type { GuestMembership, GuestRole, ShareMember } from "../../services/ipc";
import type { Platform } from "../../platform";
import { Registry } from "../../store/registry";
import { fakeFactory, type FakeFactory, type FakeProvider } from "../../test/fakeProvider";
import { IPAD, LINUX, MAC, MAC_STORE, MAC_STORE_ABSENT, WINDOWS } from "../../test/platform";
import { argsOf, fail, NOW, seedPlan, syncWorld, TODAY, type Err, type SyncWorld } from "../../test/syncWorld";
import { tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { exportFlow } from "../shell/fileFlows";
import { Shell } from "../shell/Shell";
import { PEOPLE_REFRESH_MS } from "./People";
import { SHARE_TEXT, shareChip, shareNotice, shareTag } from "./text";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../shell/fileFlows", async (importOriginal) => {
  const m = await importOriginal<typeof import("../shell/fileFlows")>();
  return { ...m, exportFlow: vi.fn(async () => undefined) };
});

const S = "s-shareAAAAAA";
const ROOM = `${S}.planAAAAAAA`;
const SERVER = "https://webboard.rokass.org";
const CODE = "ABCD-EFGH-JKLM";
const TEN_MINUTES = 600_000;

const guest = (role: GuestRole, state: GuestMembership["state"] = "live"): GuestMembership => ({
  server: SERVER,
  shareId: S,
  plan: "planAAAAAAA",
  memberId: "memberBBBBB",
  deviceId: "deviceBBBBB",
  kind: "guest",
  role,
  state,
});

const mira: ShareMember = { id: "memberAAAAA", name: "Mira", role: "owner", devices: [{ id: "d1", name: "Mac", lastSeenAt: NOW }, { id: "d2", name: "Studio", lastSeenAt: NOW }], removed: false };
const ben = (role: GuestRole): ShareMember => ({ id: "memberBBBBB", name: "Ben", role, devices: [{ id: "deviceBBBBB", name: "Linux desktop", lastSeenAt: NOW }], removed: false });
const dana: ShareMember = { id: "memberCCCCC", name: "Dana", role: "viewer", devices: [], removed: true };

interface World {
  sync: SyncWorld;
  list: () => unknown;
  role: GuestRole;
  f: FakeFactory;
  registry: Registry;
}

const registries: Registry[] = [];

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(0);
  });
};

async function shown(o: { list?: () => unknown; role?: GuestRole; platform?: Platform; plans?: boolean; online?: boolean; before?(w: SyncWorld): void } = {}): Promise<World> {
  const role = o.role ?? "editor";
  const w: Partial<World> = { list: o.list ?? (() => [guest(role)]), role };
  const sync = syncWorld({
    platform: o.platform ?? MAC,
    answers: {
      share_list: () => (w.list as () => unknown)(),
      share_ticket: () => ({ ticket: "tk_share", expiresAt: 0 }),
      share_view: () => ({ plan: "planAAAAAAA", role: w.role, members: [mira, ben(w.role as GuestRole), dana] }),
      share_forget: () => {
        w.list = () => [];
        return null;
      },
      "plugin:updater|check": () => null,
    },
  });
  sync.status = () => ({ space: null, revoked: false });
  if (o.plans !== false) seedPlan(sync.mem, S, "Harbour", { items: ["Survey", "Dredging"] });
  o.before?.(sync);
  const registry = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(registry);
  const warmed = registry.warm();
  await settle();
  await warmed;
  const f = fakeFactory();
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY, NOW)} />, { registry, factory: f, status: { space: null, revoked: false } }));
  await settle();
  return Object.assign(w, { sync, f, registry }) as World;
}

const prov = (w: World): FakeProvider => {
  const p = w.f.providers.get(ROOM);
  if (p === undefined) throw new Error("no provider for the share");
  return p;
};

const up = async (w: World): Promise<void> => {
  act(() => {
    prov(w).emitStatus("connected");
    prov(w).emitSynced(true);
  });
  await settle();
};

const click = async (el: Element): Promise<void> => {
  act(() => {
    fireEvent.click(el);
  });
  await settle();
};

const type = (el: Element, value: string): void => {
  act(() => {
    fireEvent.change(el, { target: { value } });
  });
};

const section = (): HTMLElement => screen.getByRole("region", { name: SHARE_TEXT.section });
const banner = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>(".share-banner");
  if (el === null) throw new Error("no share banner");
  return el;
};
const names = (el: HTMLElement): (string | null)[] => within(el).queryAllByRole("button").map((b) => b.textContent);
const chip = (): string | null => document.querySelector(".sync-chip")?.textContent ?? null;
const toasts = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((t) => t.textContent);
const dialog = (name: string): HTMLElement => screen.getByRole("dialog", { name });

const openJoin = async (): Promise<HTMLElement> => {
  await click(within(section()).getByRole("button", { name: SHARE_TEXT.open }));
  return dialog(SHARE_TEXT.joinTitle);
};

const openPeople = async (label: string): Promise<HTMLElement> => {
  await click(screen.getByRole("button", { name: label }));
  return dialog(SHARE_TEXT.peopleOf("Harbour"));
};

beforeEach(() => {
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(exportFlow).mockClear();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
});

describe("the Shared section", () => {
  it("says that nothing is shared and offers to open a plan, without a sync space", async () => {
    await shown({ list: () => [], plans: false });
    expect(within(section()).getByText(SHARE_TEXT.none)).toBeTruthy();
    expect(names(section())).toEqual([SHARE_TEXT.open]);
  });

  it.each([
    ["App Store Mac without sync", MAC_STORE_ABSENT],
    ["Windows", WINDOWS],
    ["iPad", IPAD],
  ])("shows nothing about sharing on %s", async (_, platform) => {
    await shown({ list: () => [], plans: false, platform });
    expect(screen.queryByRole("region", { name: SHARE_TEXT.section })).toBeNull();
    expect(screen.queryByText(SHARE_TEXT.open)).toBeNull();
    expect(tauri.calls.filter((c) => c.cmd.startsWith("share_"))).toEqual([]);
  });

  it.each([
    ["Linux", LINUX],
    ["the App Store Mac with sync", MAC_STORE],
  ])("is on %s too", async (_, platform) => {
    await shown({ list: () => [], plans: false, platform });
    expect(within(section()).getByText(SHARE_TEXT.none)).toBeTruthy();
  });

  it("tags the copy as shared, then with the owner's name once the server told it, and as ended", async () => {
    const w = await shown();
    const tag = (): string | null => within(section()).getByText("Harbour").closest("li")?.querySelector(".entry-tag")?.textContent ?? null;
    expect(tag()).toBe("SHARED");
    await up(w);
    expect(tag()).toBe("FROM MIRA");
    expect(names(section())).toEqual(["HarbourFROM MIRA", SHARE_TEXT.open]);
    tauri.answers.share_ticket = fail({ code: "share.access_ended", message: "Over." });
    await act(async () => {
      prov(w).closeWith(4403, "");
      await prov(w).connect().catch(() => undefined);
    });
    await settle();
    expect(tag()).toBe("ENDED");
  });

  it("shows a key that could not be deleted and a list that could not be read, and does not claim that nothing is shared", async () => {
    await shown({
      list: () => [],
      plans: false,
      before: () => {
        tauri.answers.share_clear_ended_tokens = fail({ code: "keychain.io", message: "The keychain is locked." });
      },
    });
    expect(within(section()).getByText(SHARE_TEXT.keyKept("The keychain is locked."))).toBeTruthy();
    cleanup();
    await shown({ list: fail({ code: "share.io", message: "The list of shared plans could not be read." }), plans: false });
    expect(within(section()).getByText("The list of shared plans could not be read.")).toBeTruthy();
    expect(within(section()).queryByText(SHARE_TEXT.none)).toBeNull();
  });
});

describe("Open a shared plan", () => {
  it("asks for the code and the device name, claims, and opens the plan", async () => {
    const w = await shown({ list: () => [], plans: false });
    const d = await openJoin();
    expect(within(d).getByRole("button", { name: "Close" })).toBeTruthy();
    expect(within(d).getByText(SHARE_TEXT.joinText)).toBeTruthy();
    expect(within(d).getAllByRole("textbox")).toHaveLength(2);
    expect(document.activeElement).toBe(within(d).getByLabelText(SHARE_TEXT.joinCode));
    expect(within(d).getByLabelText<HTMLInputElement>(SHARE_TEXT.joinDevice).value).toBe(w.registry.device.name);
    tauri.answers.share_claim = () => {
      w.list = () => [guest("editor")];
      return guest("editor");
    };
    type(within(d).getByLabelText(SHARE_TEXT.joinCode), ` ${CODE} `);
    type(within(d).getByLabelText(SHARE_TEXT.joinDevice), "  Studio Mac ");
    await click(within(d).getByRole("button", { name: SHARE_TEXT.joinConfirm }));
    expect(tauri.calls.filter((c) => c.cmd === "share_claim").map(argsOf)).toEqual([{ server: SERVER, code: CODE, deviceName: "Studio Mac" }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toasts()).toEqual([SHARE_TEXT.joined]);
    expect(section().querySelector('[aria-current="page"]')).not.toBeNull();
    expect(document.querySelector("main .main-note")?.textContent).toBe("This plan has not arrived yet; it opens once it syncs.");
  });

  it.each<[string, Err]>([
    ["a wrong code", { code: "share.bad_code", message: "The code is wrong, used or expired." }],
    ["the own plan", { code: "share.own_plan", message: "This plan is already yours." }],
    ["a claim that could not be saved", { code: "share.claim_lost", message: "The invite code is used up. Ask the owner for a new one." }],
  ])("keeps the dialog open and shows the sentence for %s", async (_, e) => {
    await shown({ list: () => [], plans: false });
    const d = await openJoin();
    tauri.answers.share_claim = fail(e);
    type(within(d).getByLabelText(SHARE_TEXT.joinCode), CODE);
    await click(within(d).getByRole("button", { name: SHARE_TEXT.joinConfirm }));
    expect(within(dialog(SHARE_TEXT.joinTitle)).getByRole("alert").textContent).toBe(e.message);
    expect(within(d).getByLabelText<HTMLInputElement>(SHARE_TEXT.joinCode).value).toBe(CODE);
    expect(toasts()).toEqual([]);
  });

  it("says that the list could not be read, without a success message", async () => {
    const w = await shown({ list: () => [], plans: false });
    const d = await openJoin();
    tauri.answers.share_claim = () => {
      w.list = fail({ code: "share.io", message: "Unreadable." });
      return guest("editor");
    };
    type(within(d).getByLabelText(SHARE_TEXT.joinCode), CODE);
    await click(within(d).getByRole("button", { name: SHARE_TEXT.joinConfirm }));
    expect(within(dialog(SHARE_TEXT.joinTitle)).getByRole("alert").textContent).toBe(SHARE_TEXT.joinedUnread("Unreadable."));
    expect(toasts()).toEqual([]);
  });

  it("asks nothing of the server for an empty code", async () => {
    await shown({ list: () => [], plans: false });
    const d = await openJoin();
    await click(within(d).getByRole("button", { name: SHARE_TEXT.joinConfirm }));
    expect(within(d).getByRole("alert").textContent).toBe(SHARE_TEXT.joinCodeEmpty);
    expect(tauri.calls.some((c) => c.cmd === "share_claim")).toBe(false);
  });

  it("opens from the empty state and closes with its close control", async () => {
    await shown({ list: () => [], plans: false });
    const main = document.querySelector<HTMLElement>("main.main");
    if (main === null) throw new Error("no main");
    await click(within(main).getByRole("button", { name: SHARE_TEXT.open }));
    await click(within(dialog(SHARE_TEXT.joinTitle)).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("the banner of a guest plan", () => {
  it("is absent while an editor's plan syncs", async () => {
    const w = await shown();
    await up(w);
    expect(document.querySelector(".share-banner")).toBeNull();
    expect(chip()).toBe("Synced");
    expect(screen.getByRole("button", { name: "EDITOR" })).toBeTruthy();
  });

  it("tells a viewer that the plan is for viewing, with no Export and no Remove", async () => {
    await shown({ role: "viewer" });
    expect(banner().textContent).toBe(SHARE_TEXT.viewer);
    expect(names(banner())).toEqual([]);
    expect(screen.getByRole("button", { name: "VIEWER" })).toBeTruthy();
  });

  it.each([
    ["removed", SHARE_TEXT.removed, "ACCESS ENDED", "Access ended"],
    ["device-removed", SHARE_TEXT.deviceRemoved, "DEVICE REMOVED", "Device removed"],
    ["ended", SHARE_TEXT.ended, "SHARING ENDED", "Sharing ended"],
  ] as const)("a copy that is %s keeps its text, exports, and goes only after a question", async (state, text, header, chipSays) => {
    const w = await shown({ list: () => [guest("editor", state)] });
    expect(banner().textContent).toContain(text);
    expect(banner().textContent).toContain(SHARE_TEXT.unsentUnknown);
    expect(screen.getByRole("button", { name: header })).toBeTruthy();
    expect(chip()).toBe(chipSays);
    await click(within(banner()).getByRole("button", { name: "Export…" }));
    expect(exportFlow).toHaveBeenCalledTimes(1);
    await click(within(banner()).getByRole("button", { name: SHARE_TEXT.remove }));
    const d = dialog(SHARE_TEXT.remove);
    expect(within(d).getByRole("button", { name: "Close" })).toBeTruthy();
    expect(w.sync.mem.docs.has(S)).toBe(true);
    await click(within(d).getByRole("button", { name: SHARE_TEXT.removeConfirm }));
    expect(w.sync.mem.docs.has(S)).toBe(false);
    expect(within(section()).getByText(SHARE_TEXT.none)).toBeTruthy();
    expect(tauri.calls.some((c) => c.cmd === "share_remove_member")).toBe(false);
  });

  it("says that the owner's subscription ended while an editor keeps editing", async () => {
    await shown({
      before: () => {
        tauri.answers.share_ticket = fail({ code: "share.lapsed", message: "Lapsed." });
      },
    });
    expect(banner().textContent).toBe(SHARE_TEXT.lapsed);
    expect(banner().classList.contains("bad")).toBe(false);
    expect(chip()).toBe("Sync paused — the owner’s subscription ended");
    expect(screen.getByRole("button", { name: "+ New" }).hasAttribute("disabled")).toBe(false);
  });

  it("says that the role is being checked after a role change", async () => {
    const w = await shown();
    await up(w);
    tauri.answers.share_view = fail({ code: "share.http", message: "No connection." });
    await act(async () => {
      prov(w).closeWith(4409, "");
    });
    await settle();
    expect(banner().textContent).toBe(SHARE_TEXT.checking(null));
    expect(screen.getByRole("button", { name: "+ New" }).hasAttribute("disabled")).toBe(true);
  });

  it.each([
    ["editor", 1],
    ["viewer", 0],
  ] as const)("a shared plan near its largest size is told to an %s %i times", async (role, times) => {
    const w = await shown({ role });
    await up(w);
    act(() => prov(w).tell({ kind: "size", near: true, used: 13_000_000, most: 15_728_640 }));
    await settle();
    const told = [...document.querySelectorAll(".size-banner")].map((b) => b.textContent);
    expect(told).toEqual(Array.from({ length: times }, () => "This shared plan is close to the largest size that can sync. Ask the owner to share a smaller copy."));
  });

  it("offers Try again for a room that stopped", async () => {
    const w = await shown();
    await up(w);
    const first = prov(w);
    await act(async () => {
      first.closeWith(4413, "");
    });
    await settle();
    expect(banner().textContent).toContain(SHARE_TEXT.tooLarge);
    expect(names(banner())).toEqual(["Export…", "Try again"]);
    await click(within(banner()).getByRole("button", { name: "Try again" }));
    expect(prov(w)).not.toBe(first);
    expect(document.querySelector(".share-banner")).toBeNull();
  });
});

describe("the texts of a guest plan", () => {
  const share = (role: GuestRole, state: GuestMembership["state"] = "live") => ({ id: S, kind: "guest" as const, role, state });
  const offline = (waiting: number | "unknown") => ({ kind: "offline" as const, waiting });

  it.each([
    ["one change", 1, "1 change you made before that was not sent and is only on this computer."],
    ["three changes", 3, "3 changes you made before that were not sent and are only on this computer."],
    ["an unknown count", "unknown" as const, SHARE_TEXT.unsentUnknown],
  ])("a new viewer with %s gets the count and Export", (_, waiting, text) => {
    expect(shareNotice(share("viewer"), offline(waiting), waiting, SHARE_TEXT.viewer)).toEqual({ lines: [SHARE_TEXT.viewer, text], bad: false, export: true, remove: false });
  });

  it("does not warn a viewer while the count is still being read", () => {
    expect(shareNotice(share("viewer"), { kind: "syncing" }, "unknown", SHARE_TEXT.viewer)?.lines).toEqual([SHARE_TEXT.viewer]);
    expect(shareNotice(share("viewer"), { kind: "synced" }, 0, SHARE_TEXT.viewer)?.lines).toEqual([SHARE_TEXT.viewer]);
  });

  it("an ended copy names what was never sent", () => {
    expect(shareNotice(share("editor", "removed"), { kind: "off" }, 2, null)?.lines).toEqual([SHARE_TEXT.removed, SHARE_TEXT.unsent(2)]);
    expect(shareNotice(share("editor", "removed"), { kind: "off" }, 0, null)?.lines).toEqual([SHARE_TEXT.removed]);
  });

  it("the chip counts what an editor has waiting and claims nothing it does not know", () => {
    expect([shareChip(share("editor"), offline(2)), shareChip(share("editor"), offline(0)), shareChip(share("editor"), offline("unknown")), shareChip(share("viewer"), offline("unknown"))]).toEqual([
      "Offline — 2 changes waiting",
      "Offline",
      "Offline — changes may be waiting",
      "Offline",
    ]);
  });

  it("the tag falls back to SHARED without the owner's name", () => {
    expect([shareTag(share("editor"), null), shareTag(share("editor"), "Mira"), shareTag(share("editor", "ended"), "Mira")]).toEqual(["SHARED", "FROM MIRA", "ENDED"]);
  });
});

describe("the guest's People dialog", () => {
  it("lists the people without controls over them, and has a close control", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    expect(within(d).getByText(SHARE_TEXT.peopleText)).toBeTruthy();
    const people = within(d).getByRole("list", { name: "People" });
    expect(within(people).getAllByRole("listitem").map((li) => [...li.querySelectorAll(".share-name, .share-devices, .share-role")].map((e) => e.textContent))).toEqual([
      ["Mira", "Mac, Studio", "Owner"],
      ["Ben (You)", "Linux desktop", "Editor"],
    ]);
    expect(within(people).queryAllByRole("button")).toEqual([]);
    expect(within(people).queryAllByRole("combobox")).toEqual([]);
    expect(names(d)).toEqual(["", SHARE_TEXT.addDevice, SHARE_TEXT.leave]);
    await click(within(d).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens from the sync chip", async () => {
    const w = await shown();
    await up(w);
    await click(screen.getByRole("button", { name: "Synced" }));
    expect(dialog(SHARE_TEXT.peopleOf("Harbour"))).toBeTruthy();
  });

  it("reads the people again every ten seconds while open, keeps the last list on an error and names the error", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    const reads = (): number => tauri.calls.filter((c) => c.cmd === "share_view").length;
    const before = reads();
    tauri.answers.share_view = fail({ code: "share.http", message: "No connection." });
    act(() => vi.advanceTimersByTime(PEOPLE_REFRESH_MS));
    await settle();
    expect(reads()).toBe(before + 1);
    expect(within(d).getByText("No connection.")).toBeTruthy();
    expect(within(d).getByText("Mira")).toBeTruthy();
    await click(within(d).getByRole("button", { name: "Close" }));
    act(() => vi.advanceTimersByTime(PEOPLE_REFRESH_MS * 3));
    await settle();
    expect(reads()).toBe(before + 1);
  });

  it("shows a ten-minute code for another device, which runs out", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    tauri.answers.share_invite = () => ({ id: "inviteAAAAA", code: CODE, expiresAt: Date.now() + TEN_MINUTES });
    await click(within(d).getByRole("button", { name: SHARE_TEXT.addDevice }));
    expect(tauri.calls.filter((c) => c.cmd === "share_invite").map(argsOf)).toEqual([{ shareId: S, ask: { kind: "device" } }]);
    expect(within(d).getByText(CODE)).toBeTruthy();
    expect(within(d).getByText(SHARE_TEXT.addDeviceHint)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(TEN_MINUTES - 1);
    });
    expect(within(d).getByText(CODE)).toBeTruthy();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(within(d).queryByText(CODE)).toBeNull();
    expect(within(d).getByRole("button", { name: SHARE_TEXT.addDeviceAgain })).toBeTruthy();
  });

  it("asks before leaving, tells the server, then forgets the plan here", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    expect(within(d).getByText(SHARE_TEXT.leaveAsk, { exact: false })).toBeTruthy();
    expect(tauri.calls.some((c) => c.cmd === "share_remove_member")).toBe(false);
    tauri.answers.share_remove_member = () => null;
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    const told = tauri.calls.filter((c) => c.cmd === "share_remove_member" || c.cmd === "share_forget");
    expect(told.map((c) => c.cmd)).toEqual(["share_remove_member", "share_forget"]);
    expect(argsOf(told[0])).toEqual({ shareId: S, member: "memberBBBBB" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(within(section()).getByText(SHARE_TEXT.none)).toBeTruthy();
    expect(w.sync.mem.docs.has(S)).toBe(false);
    expect(toasts()).toEqual([SHARE_TEXT.left("Harbour")]);
  });

  it("keeps the plan and shows the sentence when the server could not be told", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    tauri.answers.share_remove_member = fail({ code: "share.http", message: "No connection." });
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    expect(within(d).getByRole("alert").textContent).toBe("No connection.");
    expect(w.sync.mem.docs.has(S)).toBe(true);
    expect(tauri.calls.some((c) => c.cmd === "share_forget")).toBe(false);
  });

  it("shows the server's sentence and the ended state when the removal was recorded but not finished", async () => {
    const w = await shown();
    await up(w);
    const d = await openPeople("EDITOR");
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    tauri.answers.share_remove_member = fail({ code: "share.untold", message: "The access is removed, but an open plan may stay open for a while." });
    tauri.answers.share_view = () => {
      w.list = () => [guest("editor", "removed")];
      throw { code: "share.access_ended", message: "Over." };
    };
    await click(within(d).getByRole("button", { name: SHARE_TEXT.leave }));
    expect(within(d).getByRole("alert").textContent).toBe("The access is removed, but an open plan may stay open for a while.");
    expect(within(d).getByText(SHARE_TEXT.removed, { exact: false })).toBeTruthy();
    expect(within(d).queryByRole("button", { name: SHARE_TEXT.leave })).toBeNull();
    expect(within(banner()).getByRole("button", { name: SHARE_TEXT.remove })).toBeTruthy();
  });
});

describe("a viewer", () => {
  const EDITS = 'button, input, textarea, select, [contenteditable="true"], [draggable="true"]';
  const VIEW_ONLY = [
    /^(Synced|Timeline|Board|List|Zoom out|Zoom in|Fit|Today|⌘K|Search|Settings|Plan list|Display options|Inspector)$/,
    /^(New plan…|HarbourFROM MIRA|Open a shared plan…|EDITOR|VIEWER|Plan menu)$/,
    /^(Choose region|Working time.*|Baselines.*|History.*)$/,
    /^(Previous item|Next item|Open as modal|Close)$/,
    /^((Now|Next|Later) options|Collapse (Now|Next|Later)|Done, 0 items\. Expand)$/,
    /^((Open|Due soon|Late|Blocked|Unscheduled|Unassigned|Milestones|Done|All), \d+ items?|Filter|Group: Plan outline ▾|Columns)$/,
    /^(All tasks|Person: all ▾|Step: all ▾|Any dates ▾|More ▾)$/,
  ];
  const HEADS = /^(Name|Step|Assignees|Start|End|Status)$/;

  const writable = (el: HTMLElement): boolean => !el.matches(":disabled") && !((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly);

  const editControls = (): string[] =>
    [...document.querySelectorAll<HTMLElement>(EDITS)]
      .filter(writable)
      .filter((el) => !(el instanceof HTMLButtonElement && HEADS.test(el.getAttribute("aria-label") ?? el.textContent ?? "")))
      .map((el) => el.getAttribute("aria-label") ?? el.textContent ?? "")
      .filter((name) => !VIEW_ONLY.some((v) => v.test(name)));

  const seen = async (role: GuestRole, view: string): Promise<{ plain: string[]; item: string[] }> => {
    const w = await shown({ role });
    await up(w);
    await click(screen.getByRole("tab", { name: view }));
    const plain = editControls();
    await click(screen.getByRole("tab", { name: "Timeline" }));
    await click(screen.getAllByText("Survey")[0]);
    await click(screen.getByRole("tab", { name: view }));
    return { plain, item: editControls() };
  };

  it.each(["Timeline", "Board", "List"])("has no edit control on the %s and in the item panel, where an editor has them", async (view) => {
    const editor = await seen("editor", view);
    expect(editor.plain).toEqual(expect.arrayContaining(["+ New", "Plan name"]));
    expect(editor.item).toEqual(expect.arrayContaining(["Name", "Duration", "Notes", "Delete"]));
    cleanup();
    window.localStorage.clear();
    const viewer = await seen("viewer", view);
    expect(viewer).toEqual({ plain: [], item: [] });
  });

  const inSettings = async (role: GuestRole, name: string): Promise<string[]> => {
    const w = await shown({ role });
    await up(w);
    await click(screen.getByRole("button", { name: "Settings" }));
    const modal = document.querySelector<HTMLElement>("[data-settings-modal]");
    if (modal === null) throw new Error("no Settings");
    const nav = within(modal).getByRole("navigation");
    await click(within(nav).getByRole("button", { name }));
    const section = modal.querySelector<HTMLElement>(`section[aria-label="${name}"]:not([hidden])`);
    if (section === null) throw new Error(`no section ${name}`);
    const controls = [...section.querySelectorAll<HTMLElement>(EDITS)].filter(writable).map((el) => el.getAttribute("aria-label") ?? el.textContent ?? "");
    cleanup();
    window.localStorage.clear();
    return controls;
  };

  it.each([
    ["Overview", "Plan name"],
    ["People", "+ Add person"],
    ["Workflow", "+ Add step"],
    ["Defaults", "Dated"],
    ["Baselines", "Save baseline"],
  ])("has no edit control in Settings, %s, where an editor has %s", async (name, control) => {
    expect(await inSettings("editor", name)).toContain(control);
    expect(await inSettings("viewer", name)).toEqual([]);
  });

  it.each(["editor", "viewer"] as const)("the plan of a guest %s has no way to the Trash in Settings", async (role) => {
    expect(await inSettings(role, "Danger zone")).toEqual([]);
  });
});

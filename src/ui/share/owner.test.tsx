import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ShareMember } from "../../services/ipc";
import { fixedClock } from "../../services/clock";
import { Registry } from "../../store/registry";
import type { Platform } from "../../platform";
import { IPAD, LINUX, MAC, MAC_STORE, MAC_STORE_ABSENT, setPlatform, WINDOWS } from "../../test/platform";
import { HOME_PLAN, HOME_ROOM, HOME_SHARE, ShareHome } from "../../test/shareHome";
import { argsOf, NOW, SPACE, TODAY } from "../../test/syncWorld";
import { tauri, type Answer } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { T } from "../../text";
import { DEVICE_KEY, DEFAULT_DEVICE } from "../device";
import { Shell } from "../shell/Shell";
import { PEOPLE_REFRESH_MS } from "./People";
import { ownShareLabel, SHARE_TEXT, shareTag } from "./text";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const CODE = "ABCD-EFGH-JKLM";
const WEEK = 7 * 86_400_000;
const TITLE = SHARE_TEXT.shareTitle("Harbour");

const ben: ShareMember = { id: "memberBBBBB", name: "Ben", role: "editor", devices: [{ id: "deviceBBBBB", name: "Linux desktop", lastSeenAt: NOW }], removed: false };

const registries: Registry[] = [];

const settle = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 40; i += 1) await vi.advanceTimersByTimeAsync(0);
  });
};

const advance = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
  await settle();
};

async function shown(home: ShareHome, o: { platform?: Platform; status?: unknown } = {}): Promise<Registry> {
  const platform = o.platform ?? MAC;
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "dev-A", platform: platform.os });
  tauri.answers["plugin:updater|check"] = () => null;
  const registry = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(registry);
  const ui = withSync(<Shell registry={registry} clock={fixedClock(TODAY, NOW)} />, { registry, factory: home.factory });
  tauri.answers.sync_status = () => o.status ?? { space: SPACE, revoked: false };
  render(ui);
  await settle();
  const row = document.querySelector(`[data-plan="${HOME_PLAN}"] .entry-open`);
  if (row === null) throw new Error("the plan is not listed");
  await click(row);
  return registry;
}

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

const dialog = (): HTMLElement => screen.getByRole("dialog", { name: TITLE });
const button = (name: string, within_: HTMLElement = document.body): HTMLElement => within(within_).getByRole("button", { name });
const head = (): HTMLElement => {
  const found = document.querySelector<HTMLElement>(".plan-head .share-role-button");
  if (found === null) throw new Error("no share button in the plan head");
  return found;
};
const toasts = (): string[] => [...document.querySelectorAll(".toasts .toast")].map((t) => t.textContent ?? "");
const sent = (cmd: string): Record<string, unknown>[] => tauri.calls.filter((c) => c.cmd === cmd).map(argsOf);

const PAYING = { space: { ...SPACE, account: SPACE.spaceId }, revoked: false };

async function opened(home: ShareHome = new ShareHome(), status?: unknown): Promise<{ home: ShareHome; registry: Registry; d: HTMLElement }> {
  const registry = await shown(home, { status });
  await click(head());
  return { home, registry, d: dialog() };
}

async function shared(people: readonly ShareMember[] = [], status?: unknown): Promise<{ home: ShareHome; registry: Registry; d: HTMLElement }> {
  const home = new ShareHome();
  const o = await opened(home, status);
  home.members = [...home.members, ...people];
  type(within(o.d).getByLabelText(SHARE_TEXT.yourName), "Mira");
  await click(button(SHARE_TEXT.start, o.d));
  return o;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(NOW);
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await settle();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  clearToasts();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const erased: Answer = () => ({ products: {}, sources: [], devices: 1, deviceLimit: 10, eraseAt: new Date(2027, 1, 3, 9).getTime() });

describe("sharing from the plan", () => {
  it("asks for the owner's name, shares, and shows the people", async () => {
    const { d } = await shared();
    expect(sent("share_start")).toEqual([{ plan: HOME_PLAN, ownerName: "Mira", deviceName: "Mac" }]);
    expect(within(d).getByText("Mira (You)")).toBeTruthy();
    expect(head().textContent).toBe("SHARED · 1");
    const section = screen.getByRole("region", { name: SHARE_TEXT.section });
    expect(section.querySelector(".entry-open")?.textContent).toBe("Harbour1 PERSON");
    expect(within(section).queryByRole("button", { name: "Move to Trash" })).toBeNull();
  });

  it.each([
    ["the direct Mac build", MAC, () => SHARE_TEXT.viaComputer],
    ["Linux", LINUX, () => SHARE_TEXT.viaComputer],
    ["the Mac App Store", MAC_STORE, () => SHARE_TEXT.viaComputerStore],
  ])("on %s it says which computer passes changes on, and a store build names no other platform", async (_, platform, says) => {
    await shown(new ShareHome(), { platform });
    await click(head());
    type(within(dialog()).getByLabelText(SHARE_TEXT.yourName), "Mira");
    await click(button(SHARE_TEXT.start, dialog()));
    expect(within(dialog()).getByText(says(), { exact: false })).toBeTruthy();
    if (platform === MAC_STORE) expect(dialog().textContent).not.toMatch(/Linux|Windows|Android/);
  });

  it("does not start without a name", async () => {
    const { d } = await opened();
    await click(button(SHARE_TEXT.start, d));
    expect(within(d).getByRole("alert").textContent).toBe(SHARE_TEXT.yourNameEmpty);
    expect(sent("share_start")).toEqual([]);
  });

  it("opens from the plan menu, and closes with its close control", async () => {
    await shown(new ShareHome());
    expect(head().textContent).toBe("SHARE…");
    await click(button("Plan menu"));
    await click(screen.getByRole("menuitem", { name: SHARE_TEXT.share }));
    await click(button("Close", dialog()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the title keeps to one line and carries the whole plan name", async () => {
    const { d } = await opened();
    const title = within(d).getByRole("heading", { name: TITLE });
    expect([title.className, title.title]).toEqual(["one-line", "Harbour"]);
  });

  it("says that a plan of this computer moves too, and only then", async () => {
    const local = await opened(new ShareHome({ local: true }));
    expect(within(local.d).getByText(SHARE_TEXT.alsoMoves)).toBeTruthy();
    cleanup();
    const { d } = await opened();
    expect(within(d).queryByText(SHARE_TEXT.alsoMoves)).toBeNull();
  });

  it("suggests the name of the person marked as me in this plan", async () => {
    const home = new ShareHome();
    const first = await shown(home);
    const session = await first.session(HOME_PLAN);
    act(() => session.apply({ t: "person", op: "add", name: "Mira Okafor", initials: "MO", colour: "cyan", after: null }));
    await settle();
    const [person] = [...session.view().plan.people.persons.keys()];
    cleanup();
    await settle();
    await Promise.all(registries.splice(0).map((r) => r.close()));
    window.localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...DEFAULT_DEVICE, me: { [HOME_PLAN]: person } }));
    const { d } = await opened(home);
    expect(within(d).getByLabelText(SHARE_TEXT.yourName)).toHaveProperty("value", "Mira Okafor");
  });

  it.each([
    ["no space", { space: null, revoked: false }, SHARE_TEXT.needsSync, SHARE_TEXT.setUpSync],
    ["sync switched off", { space: { ...SPACE, account: SPACE.spaceId, syncOff: true }, revoked: false }, SHARE_TEXT.needsSync, SHARE_TEXT.turnOnSync],
    ["a removed computer", { space: SPACE, revoked: true }, SHARE_TEXT.syncBroken, SHARE_TEXT.openSync],
  ])("with %s it offers the way there and asks the server nothing", async (_, status, text, action) => {
    const home = new ShareHome({ local: true });
    await shown(home, { status });
    await click(head());
    const d = dialog();
    expect(within(d).getByText(text)).toBeTruthy();
    await click(button(action, d));
    expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull();
    expect(document.querySelector("[data-settings-modal]")).not.toBeNull();
    expect(sent("share_start")).toEqual([]);
  });

  it("a lapsed subscription is said before anything is asked", async () => {
    const home = new ShareHome({
      answers: {
        sync_ticket: () => {
          throw { code: "sync.lapsed", message: "Lapsed." };
        },
      },
    });
    tauri.answers.sync_entitlement = erased;
    const { d } = await opened(home, PAYING);
    expect(within(d).getByText(SHARE_TEXT.ownLapsed)).toBeTruthy();
    expect(within(d).getByText(T.sync.store.erased("3 Feb 2027"))).toBeTruthy();
    expect(within(d).queryByLabelText(SHARE_TEXT.yourName)).toBeNull();
  });

  it("a lapsed subscription whose day could not be read says so, until it is read", async () => {
    const home = new ShareHome({
      answers: {
        sync_ticket: () => {
          throw { code: "sync.lapsed", message: "Lapsed." };
        },
      },
    });
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    tauri.answers.sync_entitlement = () => {
      throw { code: "sync.http", message: "The server did not answer." };
    };
    const { d } = await opened(home, PAYING);
    expect(within(d).queryByText(T.sync.store.eraseUnread)).toBeNull();
    await advance(3_000);
    expect(within(d).getByText(T.sync.store.eraseUnread)).toBeTruthy();
    tauri.answers.sync_entitlement = erased;
    await advance(4_000);
    expect(within(d).queryByText(T.sync.store.eraseUnread)).toBeNull();
    expect(within(d).getByText(T.sync.store.erased("3 Feb 2027"))).toBeTruthy();
  });

  it("shows no invitation before the server holds the whole plan, and offers another try or a stop", async () => {
    const home = new ShareHome();
    home.deafRooms.add(HOME_ROOM);
    const { d } = await opened(home);
    type(within(d).getByLabelText(SHARE_TEXT.yourName), "Mira");
    await click(button(SHARE_TEXT.start, d));
    expect(within(d).getByText(SHARE_TEXT.filling)).toBeTruthy();
    expect(within(d).queryByRole("button", { name: SHARE_TEXT.invite })).toBeNull();
    await advance(31_000);
    expect(within(d).getByText(SHARE_TEXT.shareUnfinished)).toBeTruthy();
    expect(button(SHARE_TEXT.stop, d)).toBeTruthy();
    home.deafRooms.clear();
    home.hangUp(HOME_ROOM, 1006);
    await settle();
    await click(button(SHARE_TEXT.tryAgain, d));
    expect(button(SHARE_TEXT.invite, d)).toBeTruthy();
  });

  it.each([
    ["Windows", WINDOWS, false],
    ["the Mac App Store without sync", MAC_STORE_ABSENT, true],
    ["the iPad", IPAD, false],
  ])("%s shows nothing of it", async (_, platform, local) => {
    await shown(new ShareHome({ local }), { platform });
    expect(document.querySelector(".share-role-button")).toBeNull();
    expect(screen.queryByText(SHARE_TEXT.share)).toBeNull();
  });

  it.each([
    ["Linux", LINUX],
    ["the Mac App Store with sync", MAC_STORE],
  ])("%s has it", async (_, platform) => {
    await shown(new ShareHome(), { platform });
    expect(head().textContent).toBe("SHARE…");
  });

  it("says that a shared plan rests while the own subscription is over, leads to Sync, and is quiet before", async () => {
    const { home, d } = await shared();
    expect(within(d).queryByText(SHARE_TEXT.ownLapsedShared)).toBeNull();
    tauri.answers.share_ticket = () => {
      throw { code: "share.lapsed", message: "Lapsed." };
    };
    home.hangUp(HOME_ROOM, 4402);
    await settle();
    expect(within(d).getByText(SHARE_TEXT.ownLapsedShared)).toBeTruthy();
    expect(within(d).queryByText(SHARE_TEXT.lapsed)).toBeNull();
    await click(button(SHARE_TEXT.openSync, d));
    expect(screen.queryByRole("dialog", { name: TITLE })).toBeNull();
    expect(document.querySelector("[data-settings-modal]")).not.toBeNull();
  });
});

describe("the owner's People dialog", () => {
  it("lists people with devices, role, rename and remove, the role table and the plain lines", async () => {
    const { d } = await shared([ben, { ...ben, id: "memberCCCCC", name: "Dana", removed: true }]);
    await advance(PEOPLE_REFRESH_MS);
    const rows = within(within(d).getByRole("list", { name: "People" })).getAllByRole("listitem");
    expect(rows.map((r) => r.querySelector(".share-name")?.textContent)).toEqual(["Mira (You)", "Ben"]);
    expect(within(rows[0]).queryAllByRole("button")).toEqual([]);
    expect(within(rows[1]).getByText("Linux desktop")).toBeTruthy();
    expect(within(rows[1]).getByLabelText(SHARE_TEXT.roleOf("Ben"))).toHaveProperty("value", "editor");
    expect(within(d).getByRole("table", { name: SHARE_TEXT.rolesTitle }).querySelectorAll("tbody tr")).toHaveLength(5);
    expect(within(d).getByText(SHARE_TEXT.viaComputer, { exact: false })).toBeTruthy();
    expect(head().textContent).toBe("SHARED · 2");
  });

  it("changes a role, renames and removes, each told to the server and read again", async () => {
    const { home, d } = await shared([ben]);
    const change: Answer = (args) => {
      const { member, role, name } = argsOf({ args });
      home.members = home.members.map((m) => (m.id === member ? { ...m, ...(role === undefined ? {} : { role: role as ShareMember["role"] }), ...(name === undefined ? {} : { name: String(name) }) } : m));
      return { memberId: member, name: "Ben", role: "viewer" };
    };
    tauri.answers.share_edit_member = change;
    tauri.answers.share_remove_member = (args) => {
      home.members = home.members.filter((m) => m.id !== argsOf({ args }).member);
      return null;
    };
    type(within(d).getByLabelText(SHARE_TEXT.roleOf("Ben")), "viewer");
    await settle();
    expect(within(d).getByLabelText(SHARE_TEXT.roleOf("Ben"))).toHaveProperty("value", "viewer");
    await click(button(SHARE_TEXT.rename, d));
    type(within(d).getByLabelText(SHARE_TEXT.renameOf("Ben")), "Ben Adler");
    await click(button(SHARE_TEXT.renameSave, d));
    expect(sent("share_edit_member")).toEqual([
      { shareId: HOME_SHARE, member: ben.id, role: "viewer" },
      { shareId: HOME_SHARE, member: ben.id, name: "Ben Adler" },
    ]);
    await click(button(SHARE_TEXT.removePerson, d));
    expect(within(d).getByText(SHARE_TEXT.removeAsk("Ben Adler"))).toBeTruthy();
    expect(sent("share_remove_member")).toEqual([]);
    await click(button(SHARE_TEXT.removeYes("Ben Adler"), d));
    expect(sent("share_remove_member")).toEqual([{ shareId: HOME_SHARE, member: ben.id }]);
    expect(within(d).queryByText("Ben Adler")).toBeNull();
    expect(toasts()).toEqual([SHARE_TEXT.roleChanged("Ben"), SHARE_TEXT.renamed("Ben Adler"), SHARE_TEXT.personRemoved("Ben Adler")]);
  });

  it("a change the server made but could not pass on is shown in its words, and the list is read again", async () => {
    const { home, d } = await shared([ben]);
    const told = "Ben was removed, but an open connection could not be closed yet.";
    tauri.answers.share_remove_member = () => {
      home.members = home.members.filter((m) => m.id !== ben.id);
      throw { code: "share.untold", message: told };
    };
    await click(button(SHARE_TEXT.removePerson, d));
    await click(button(SHARE_TEXT.removeYes("Ben"), d));
    expect(within(d).getByRole("alert").textContent).toBe(told);
    expect(within(d).queryByText("Ben")).toBeNull();
  });

  it("shows an invite code once, keeps the invitation in the list, and drops the code when it was used", async () => {
    const { home, d } = await shared();
    tauri.answers.share_invite = (args) => {
      const { ask } = argsOf({ args });
      expect(ask).toEqual({ kind: "person", name: "Ben", role: "viewer" });
      home.invites = [{ id: "inviteAAAAA", kind: "person", role: "viewer", name: "Ben", member: null, expiresAt: NOW + WEEK }];
      return { id: "inviteAAAAA", code: CODE, expiresAt: NOW + WEEK };
    };
    await click(button(SHARE_TEXT.invite, d));
    await click(button(SHARE_TEXT.inviteShow, d));
    expect(within(d).getByRole("alert").textContent).toBe(SHARE_TEXT.inviteNameEmpty);
    type(within(d).getByLabelText(SHARE_TEXT.inviteName), "Ben");
    type(within(d).getByLabelText(SHARE_TEXT.inviteRole), "viewer");
    await click(button(SHARE_TEXT.inviteShow, d));
    expect(within(d).getByText(CODE)).toBeTruthy();
    expect(within(within(d).getByRole("region", { name: SHARE_TEXT.invitesTitle })).getByText("Ben")).toBeTruthy();
    expect(within(d).getByText(SHARE_TEXT.inviteLost)).toBeTruthy();
    home.invites = [];
    home.members = [...home.members, { ...ben, role: "viewer" }];
    await advance(PEOPLE_REFRESH_MS);
    expect(within(d).queryByText(CODE)).toBeNull();
    expect(within(d).getByText("Linux desktop")).toBeTruthy();
    expect(head().textContent).toBe("SHARED · 2");
  });

  it("cancels an invitation", async () => {
    const { home, d } = await shared();
    home.invites = [{ id: "inviteAAAAA", kind: "person", role: "editor", name: "Ben", member: null, expiresAt: NOW + WEEK }];
    await advance(PEOPLE_REFRESH_MS);
    tauri.answers.share_cancel_invite = () => {
      home.invites = [];
      return null;
    };
    await click(button(SHARE_TEXT.inviteCancelOf({ k: "person", name: "Ben" }), d));
    expect(sent("share_cancel_invite")).toEqual([{ shareId: HOME_SHARE, invite: "inviteAAAAA" }]);
    expect(within(d).queryByRole("region", { name: SHARE_TEXT.invitesTitle })).toBeNull();
  });

  it("asks before stopping, then closes and lists the plan under Plans again", async () => {
    const { d } = await shared([ben]);
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByText(SHARE_TEXT.stopAsk)).toBeTruthy();
    expect(sent("share_end")).toEqual([]);
    await click(button(SHARE_TEXT.stop, d));
    expect(sent("share_end")).toEqual([{ shareId: HOME_SHARE }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toasts()).toEqual([SHARE_TEXT.stopped]);
    expect(head().textContent).toBe("SHARE…");
    expect(within(screen.getByRole("region", { name: SHARE_TEXT.section })).getByText(SHARE_TEXT.none)).toBeTruthy();
  });

  it("an unfinished stop stays in the dialog once, with another try", async () => {
    const { d } = await shared();
    const end = tauri.answers.share_end;
    tauri.answers.share_end = () => {
      throw { code: "share.http", message: "No connection." };
    };
    await click(button(SHARE_TEXT.stop, d));
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByText(SHARE_TEXT.stopUnfinished)).toBeTruthy();
    expect(within(d).getAllByText("No connection.")).toHaveLength(1);
    expect(within(d).queryByRole("button", { name: SHARE_TEXT.stop })).toBeNull();
    tauri.answers.share_end = end;
    await click(button(SHARE_TEXT.tryAgain, d));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(head().textContent).toBe("SHARE…");
  });

  it("does not stop without a connection and changes nothing", async () => {
    const { home, d } = await shared();
    home.closedRooms.add(HOME_PLAN);
    home.hangUp(HOME_PLAN, 1006);
    await settle();
    await click(button(SHARE_TEXT.stop, d));
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByRole("alert").textContent).toBe(SHARE_TEXT.connectToStop);
    expect([home.served, home.disk[0].stage]).toEqual(["live", "shared"]);
  });
});

describe("stopping when something is wrong", () => {
  const section = (): HTMLElement => screen.getByRole("region", { name: SHARE_TEXT.section });
  const people = (): HTMLElement => button(SHARE_TEXT.manageOf("Harbour"), section());

  async function again(home: ShareHome): Promise<Registry> {
    cleanup();
    await settle();
    await Promise.all(registries.splice(0).map((r) => r.close()));
    return shown(home);
  }

  it("a share near its largest size, or past it, is told in the plan with a way to duplicate it", async () => {
    const { home } = await shared();
    const notice = (): string | null => document.querySelector(".size-banner .banner-text")?.textContent ?? null;
    expect(notice()).toBeNull();
    act(() => home.made.filter((p) => p.doc === HOME_ROOM).forEach((p) => p.tell({ kind: "size", near: true, used: 13_000_000, most: 15_728_640 })));
    await settle();
    expect(notice()).toBe("This shared plan is close to the largest size that can sync. Duplicate it, share the smaller copy and stop sharing this plan.");
    act(() => home.hangUp(HOME_ROOM, 4413));
    await settle();
    expect(notice()).toBe(SHARE_TEXT.tooLarge);
    expect(document.querySelector(".size-banner button")?.textContent).toBe("Duplicate plan…");
  });

  it("a halted share offers another try and a stop with its warning", async () => {
    const { home, d } = await shared();
    act(() => home.hangUp(HOME_ROOM, 4413));
    await settle();
    expect(within(d).getByText(SHARE_TEXT.tooLarge)).toBeTruthy();
    await click(button(SHARE_TEXT.tryAgain, d));
    expect(within(d).queryByText(SHARE_TEXT.tooLarge)).toBeNull();
    act(() => home.hangUp(HOME_ROOM, 4413));
    await settle();
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByText(SHARE_TEXT.stopBehind)).toBeTruthy();
    expect(button("Cancel", d)).toBeTruthy();
    await click(button(SHARE_TEXT.stop, d));
    expect(home.served).toBe("ended");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("the owner of a shared plan is told the day the server copy is erased", async () => {
    const { home, d } = await shared([], PAYING);
    tauri.answers.sync_entitlement = erased;
    home.world.ticket = () => {
      throw { code: "sync.lapsed", message: "Lapsed." };
    };
    tauri.answers.share_ticket = () => {
      throw { code: "share.lapsed", message: "Lapsed." };
    };
    act(() => home.hangUp(`${SPACE.spaceId}.${HOME_PLAN}`, 4402));
    act(() => home.hangUp(HOME_ROOM, 4402));
    await settle();
    expect(within(d).getByText(SHARE_TEXT.ownLapsedShared)).toBeTruthy();
    expect(within(d).getByText(SHARE_TEXT.ownErased("3 Feb 2027"))).toBeTruthy();
  });

  it("a lapsed subscription is said in the question and does not hold the stop back", async () => {
    const { home, d } = await shared();
    home.world.ticket = () => {
      throw { code: "sync.lapsed", message: "Lapsed." };
    };
    act(() => home.hangUp(HOME_PLAN, 4402));
    await settle();
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByText(SHARE_TEXT.stopLapsed)).toBeTruthy();
    await click(button(SHARE_TEXT.stop, d));
    expect([home.served, home.disk]).toEqual(["ended", []]);
  });

  it("a plan that cannot be read here opens its dialog from the Shared row and can be stopped", async () => {
    const { home } = await shared();
    home.world.mem.fail("store_load", HOME_PLAN, { code: "store.corrupt", message: "Damaged at record 4." });
    await again(home);
    expect(document.querySelector(".plan-head")).toBeNull();
    await click(people());
    const d = dialog();
    expect(within(d).getByText("Mira (You)")).toBeTruthy();
    await click(button(SHARE_TEXT.stop, d));
    expect(within(d).getByText(SHARE_TEXT.stopDamaged)).toBeTruthy();
    await click(button(SHARE_TEXT.stop, d));
    expect([home.served, home.disk]).toEqual(["ended", []]);
  });

  it("after a restart an unfinished stop is named, with another try", async () => {
    const { home } = await shared();
    home.disk = home.disk.map((m) => ({ ...m, stage: "ending" }));
    home.online = false;
    const online = vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
    await again(home);
    await click(people());
    const d = dialog();
    expect(within(d).getByText(SHARE_TEXT.stopUnfinished)).toBeTruthy();
    online.mockReturnValue(true);
    await click(button(SHARE_TEXT.tryAgain, d));
    expect([home.served, home.disk]).toEqual(["ended", []]);
  });

  it("a plan still being sent can be stopped", async () => {
    const home = new ShareHome();
    home.deafRooms.add(HOME_ROOM);
    const { d } = await opened(home);
    type(within(d).getByLabelText(SHARE_TEXT.yourName), "Mira");
    await click(button(SHARE_TEXT.start, d));
    await click(button(SHARE_TEXT.stop, d));
    await click(button(SHARE_TEXT.stop, d));
    expect([home.served, home.disk]).toEqual(["ended", []]);
    expect(head().textContent).toBe("SHARE…");
  });

  it("a start that waits for another computer says so once and can be dropped", async () => {
    const home = new ShareHome();
    home.server.opening = true;
    const { d } = await opened(home);
    type(within(d).getByLabelText(SHARE_TEXT.yourName), "Mira");
    await click(button(SHARE_TEXT.start, d));
    expect(within(d).getAllByText(SHARE_TEXT.pending)).toHaveLength(1);
    expect(toasts()).toEqual([]);
    await click(button(SHARE_TEXT.cancelStart, d));
    expect(within(d).getByLabelText(SHARE_TEXT.yourName)).toBeTruthy();
    expect(within(d).queryByText(SHARE_TEXT.pending)).toBeNull();
  });

  it("a fault line leads to a dialog with another try", async () => {
    const home = new ShareHome();
    home.served = "live";
    const adopt = tauri.answers.share_adopt;
    tauri.answers.share_adopt = () => {
      throw { code: "share.rejected", message: "Not now." };
    };
    await shown(home);
    act(() => void home.room("ix-" + SPACE.spaceId).ydoc.getMap("shares").set(HOME_PLAN, { id: HOME_SHARE }));
    await settle();
    await click(people());
    const d = dialog();
    expect(within(d).getByRole("alert").textContent).toContain("Not now.");
    tauri.answers.share_adopt = adopt;
    await click(button(SHARE_TEXT.tryAgain, d));
    expect(within(d).getByText("Mira (You)")).toBeTruthy();
  });
});

describe("a sharing fault while the plan list is closed", () => {
  it("is on the sync chip, which opens the list; with the list open it is only there", async () => {
    const home = new ShareHome();
    home.served = "live";
    tauri.answers.share_adopt = () => {
      throw { code: "share.unauthorized", message: "The key does not work." };
    };
    await shown(home);
    home.room("ix-" + SPACE.spaceId).ydoc.getMap("shares").set(HOME_PLAN, { id: HOME_SHARE });
    await settle();
    const line = SHARE_TEXT.ownFault("Harbour", "The key does not work.");
    const chip = (): HTMLElement => {
      const found = document.querySelector<HTMLElement>(".sync-chip");
      if (found === null) throw new Error("no sync chip");
      return found;
    };
    expect(screen.getByText(line)).toBeTruthy();
    expect(chip().textContent).not.toContain(SHARE_TEXT.chipFault);
    await act(async () => {
      fireEvent.keyDown(window, { key: "b", code: "KeyB", metaKey: true });
    });
    await settle();
    expect(screen.queryByText(line)).toBeNull();
    expect([chip().textContent, chip().title.split("\n")[1]]).toEqual([SHARE_TEXT.chipFault, line]);
    await click(chip());
    expect(screen.getByText(line)).toBeTruthy();
  });
});

it("labels without a count claim none", () => {
  const share = { id: HOME_SHARE, kind: "owner" as const, role: "owner" as const, state: "live" as const };
  expect([ownShareLabel(undefined, null), ownShareLabel(share, null), ownShareLabel(share, 3)]).toEqual(["SHARE…", "SHARED", "SHARED · 3"]);
  expect([shareTag(share, null), shareTag(share, null, 1), shareTag(share, null, 3)]).toEqual(["SHARED", "1 PERSON", "3 PEOPLE"]);
});

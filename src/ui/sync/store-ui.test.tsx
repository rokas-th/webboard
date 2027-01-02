import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import type { Entitlement } from "../../services/ipc";
import { Registry } from "../../store/registry";
import { SyncProvider } from "../../sync/SyncProvider";
import { fakeFactory, type FakeFactory } from "../../test/fakeProvider";
import { IPAD, IPHONE, LINUX, MAC, MAC_STORE, WINDOWS } from "../../test/platform";
import { argsOf, fail, NOW, seedIndex, seedSpace, SP, SPACE, syncWorld, TODAY, type SyncWorld } from "../../test/syncWorld";
import { setScreen } from "../../test/setup";
import { emitFromRust, hold, listenerCount, tauri, type Answer } from "../../test/tauriMock";
import { themed } from "../../test/theme";
import type { LegalUrls } from "../common/legal";
import { clearToasts } from "../../design/ui/Toast";
import { SHARE_TEXT } from "../share/text";
import { Shell } from "../shell/Shell";
import * as tauriEvent from "../../test/tauriMock";
import { LegalLinks } from "./StorePane";
import { errorSentence, planText, STORE_TEXT } from "./storeText";

const opener = vi.hoisted(() => ({ openUrl: vi.fn<(url: string) => Promise<void>>() }));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opener.openUrl }));

const UNTIL = new Date(2027, 2, 5, 12).getTime();
const ACCOUNT = { ...SPACE, account: SP, linkId: "6f1c2b3a-0d4e-4f5a-9b8c-7d6e5f4a3b2c" };
const NONE = { space: null, revoked: false };

const product = (id: string, displayPrice: string, unit: string) => ({ id: `org.rokass.webboard.${id}`, name: `Name of ${id}`, displayPrice, period: { unit, value: 1 } });
const MONTH = product("sync.month", "CHF 1.11", "month");
const YEAR = product("sync.year", "CHF 11.11", "year");
const YEAR_ID = YEAR.id;

const EMPTY: Entitlement = { products: {}, sources: [], devices: 1, deviceLimit: 10 };
const PAID: Entitlement = {
  products: { webboard: { state: "active", until: UNTIL, renews: true, via: "apple" } },
  sources: [{ provider: "apple", plan: "webboard.year", state: "active", until: UNTIL, renews: true }],
  devices: 1,
  deviceLimit: 10,
};
const LAPSED: Entitlement = { ...EMPTY, sources: [{ provider: "apple", plan: "webboard.year", state: "lapsed", until: NOW - 1, renews: false }] };
interface Failure {
  code: string;
  message: string;
}

const failure = (code: string): Failure => ({ code: `licence.${code}`, message: "raw" });
const said = (code: string): string => errorSentence(`licence.${code}`, "raw");
const status = (entitlement: Entitlement | null, unverified = 0) => ({ products: [], unverified, entitlement, claimable: false, failed: [] as Failure[] });

const registries: Registry[] = [];

beforeEach(() => {
  opener.openUrl.mockReset();
  opener.openUrl.mockResolvedValue();
  window.localStorage.clear();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(registries.splice(0).map((r) => r.close()));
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

const calls = (cmd: string): Record<string, unknown>[] => tauri.calls.filter((c) => c.cmd === cmd).map(argsOf);
const toasts = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((e) => e.textContent);
const settings = (): HTMLElement => {
  const el = document.querySelector('[role="dialog"]');
  if (!(el instanceof HTMLElement)) throw new Error("no settings");
  return el;
};
const store = (): HTMLElement => {
  const el = document.querySelector(".sync-store");
  if (!(el instanceof HTMLElement)) throw new Error("no store pane");
  return el;
};
const kind = (): string | undefined => store().dataset.storePane;
const press = (name: string): Promise<void> => click(within(store()).getByRole("button", { name }));
const buttons = (): (string | null)[] => within(store()).queryAllByRole("button").map((b) => b.textContent);
const errors = (): (string | null)[] => [...store().querySelectorAll(".sync-error.bad")].map((e) => e.textContent);
const buy = (id = YEAR_ID): Promise<void> => {
  const el = store().querySelector(`[data-product="${id}"]`);
  if (el === null) throw new Error("no product " + id);
  return click(el);
};

interface Opts {
  platform?: Platform;
  space?: unknown;
  answers?: Record<string, Answer>;
  open?: boolean;
}

async function mount(o: Opts = {}): Promise<{ w: SyncWorld; f: FakeFactory }> {
  const platform = o.platform ?? MAC_STORE;
  const w = syncWorld({
    platform,
    answers: {
      licence_status: () => status(null),
      licence_products: () => ({ products: [MONTH, YEAR], missing: [] }),
      share_list: () => [],
      share_clear_ended_tokens: () => null,
      sync_devices: () => [{ id: "dev-A", name: "Mac", createdAt: 0, lastSeenAt: NOW, current: true }],
      sync_turn_on: () => {
        w.status = () => ({ space: ACCOUNT, revoked: false });
        return ACCOUNT;
      },
      ...o.answers,
    },
  });
  seedSpace(w);
  if (o.space === undefined) seedIndex(w.mem, "local", []);
  const space = o.space ?? NONE;
  w.status = () => space;
  const r = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(r);
  const f = fakeFactory();
  const clock = fixedClock(TODAY, NOW);
  const phone = platform.os === "ios" && platform.idiom === "phone";
  if (phone) setScreen(390, 844);
  render(themed(<SyncProvider registry={r} factory={f}><Shell registry={r} clock={clock} /></SyncProvider>));
  await settle();
  if (o.open !== false) await openSync();
  return { w, f };
}

const openSync = async (): Promise<void> => {
  const chip = document.querySelector(".sync-chip");
  if (chip === null) throw new Error("no sync chip");
  await click(chip);
};

const claim = async (code: string): Promise<void> => {
  act(() => {
    fireEvent.change(within(store()).getByLabelText(STORE_TEXT.linkCode), { target: { value: code } });
  });
  await press(STORE_TEXT.join);
};

const FIRST = { space: SPACE, revoked: false };
const OFF = { space: { ...ACCOUNT, syncOff: true }, revoked: false };
const ON = { space: ACCOUNT, revoked: false };

describe("the offer in a store build", () => {
  it("shows prices from the App Store, yearly first, and no tab, server address or setup secret", async () => {
    await mount();
    expect(kind()).toBe("offer");
    expect([...store().querySelectorAll(".sync-product")].map((b) => b.textContent)).toEqual(["Name of sync.year CHF 11.11 per year", "Name of sync.month CHF 1.11 per month"]);
    expect(within(store()).getByText(STORE_TEXT.offerTitle)).toBeTruthy();
    expect(within(store()).getByText(STORE_TEXT.renewal)).toBeTruthy();
    expect(within(settings()).queryAllByRole("tab")).toEqual([]);
    expect(store().querySelector("input")).toBeNull();
    expect(settings().textContent).not.toMatch(/Setup secret|Server address|https?:/);
  });

  it("does not show a product the App Store left out", async () => {
    await mount({ answers: { licence_products: () => ({ products: [MONTH], missing: [YEAR_ID] }) } });
    expect(store().querySelectorAll(".sync-product")).toHaveLength(1);
    expect(store().textContent).not.toContain(YEAR_ID);
  });

  it("says when the App Store returned none, shows its error, and Retry asks again", async () => {
    await mount({ answers: { licence_products: fail({ code: "licence.unavailable", message: "The App Store offers none of these." }) } });
    expect(within(store()).getByText(STORE_TEXT.noProducts)).toBeTruthy();
    expect(errors()).toEqual(["The App Store offers none of these."]);
    tauri.answers.licence_products = () => ({ products: [YEAR], missing: [] });
    await press("Retry");
    expect([errors(), store().querySelectorAll(".sync-product").length]).toEqual([[], 1]);
  });

  it("shows an empty product answer and a network failure", async () => {
    await mount({ answers: { licence_products: () => ({ products: [], missing: [YEAR_ID, MONTH.id] }) } });
    expect(within(store()).getByText(STORE_TEXT.noProducts)).toBeTruthy();
    tauri.answers.licence_products = fail({ code: "licence.network", message: "offline" });
    await press("Retry");
    expect(within(store()).queryByText(STORE_TEXT.noProducts)).toBeNull();
    expect(errors()).toEqual([errorSentence("licence.network", "offline")]);
  });

  it("a lapsed account is told its plans are safe", async () => {
    await mount({ space: ON, answers: { licence_status: () => status(LAPSED) } });
    expect(kind()).toBe("offer");
    expect(within(store()).getByText(STORE_TEXT.lapsedTitle)).toBeTruthy();
    expect(within(store()).getByText(STORE_TEXT.lapsedLine)).toBeTruthy();
  });

  it("a lapsed account is told the day its server copy is erased, when the server names one", async () => {
    await mount({ space: ON, answers: { licence_status: () => status({ ...LAPSED, eraseAt: new Date(2027, 1, 3, 9).getTime() }) } });
    expect(within(store()).getByText(STORE_TEXT.erased("3 Feb 2027"))).toBeTruthy();
    cleanup();
    await mount({ space: ON, answers: { licence_status: () => status(LAPSED) } });
    expect(store().textContent).not.toContain("deletes its copy");
  });

  it("a ticket refused as lapsed shows the lapsed offer once, without the sync message", async () => {
    await mount({ space: ON, answers: { sync_ticket: fail({ code: "sync.lapsed", message: "x" }), licence_status: () => status(EMPTY) } });
    expect(within(store()).getByText(STORE_TEXT.lapsedTitle)).toBeTruthy();
    expect(settings().querySelector(".sync-message")).toBeNull();
  });

  it.each([
    ["without an account", NONE],
    ["with a lapsed account", OFF],
  ])("a person invited to a shared plan finds the way in %s, and it asks for no account, purchase or link code", async (_, space) => {
    await mount({ space });
    expect(kind()).toBe("offer");
    expect(within(store()).getByText(STORE_TEXT.invited)).toBeTruthy();
    await press(SHARE_TEXT.open);
    const join = screen.getByRole("dialog", { name: SHARE_TEXT.joinTitle });
    expect(document.querySelector(".sync-store")).toBeNull();
    expect(within(join).getByText(SHARE_TEXT.joinText)).toBeTruthy();
    tauri.answers.share_claim = fail({ code: "share.bad_code", message: "The code is wrong, used or expired." });
    act(() => {
      fireEvent.change(within(join).getByLabelText(SHARE_TEXT.joinCode), { target: { value: "ABCD-EFGH-JKLM" } });
    });
    await click(within(join).getByRole("button", { name: SHARE_TEXT.joinConfirm }));
    expect(calls("share_claim")).toHaveLength(1);
    expect(tauri.calls.filter((c) => ["sync_create_account", "sync_link_claim", "licence_purchase", "licence_restore"].includes(c.cmd))).toEqual([]);
  });

  it("names sharing on the Mac, and never on the iPhone or iPad", async () => {
    await mount();
    expect(within(store()).getByText(STORE_TEXT.benefitShare)).toBeTruthy();
    cleanup();
    await mount({ platform: IPAD });
    expect(kind()).toBe("offer");
    expect([STORE_TEXT.benefitShare, STORE_TEXT.invited, SHARE_TEXT.open].filter((t) => within(store()).queryByText(t) !== null)).toEqual([]);
  });

  it("an account that never bought sees the first offer", async () => {
    await mount({ space: OFF, answers: { licence_status: () => status(EMPTY) } });
    expect(within(store()).getByText(STORE_TEXT.offerTitle)).toBeTruthy();
    expect(calls("sync_turn_on")).toEqual([]);
  });
});

describe("buying", () => {
  it("a purchase turns sync on, restarts it and shows the subscription", async () => {
    const { w, f } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = () => status(PAID);
          return { outcome: "purchased", entitlement: PAID, created: OFF.space };
        },
      },
    });
    await buy();
    expect(calls("licence_purchase")).toEqual([{ productId: YEAR_ID, server: "https://webboard.rokass.org", deviceName: "Mac" }]);
    expect(calls("sync_turn_on")).toHaveLength(1);
    expect([...f.providers.keys()].length).toBeGreaterThan(0);
    expect(kind()).toBe("subscribed");
    expect(store().querySelector(".sync-plan")?.textContent).toBe("WebBoard Sync, yearly Renews on 5 Mar 2027");
    expect(toasts()).toEqual([STORE_TEXT.subscribed]);
  });

  it("a purchase turns sync on even when the subscription cannot be read afterwards", async () => {
    const down = fail({ code: "sync.http", message: "The server did not answer." });
    const { w } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = down;
          tauri.answers.sync_entitlement = down;
          return { outcome: "purchased", entitlement: PAID, created: OFF.space };
        },
      },
    });
    await buy();
    expect([calls("sync_turn_on").length, kind(), errors()]).toEqual([1, "unreadable", ["The server did not answer."]]);
  });

  it("a cancelled purchase shows nothing", async () => {
    await mount({ answers: { licence_purchase: () => ({ outcome: "cancelled", entitlement: null, created: null }) } });
    await buy();
    expect([kind(), errors(), toasts(), calls("sync_turn_on")]).toEqual(["offer", [], [], []]);
  });

  const cancelling = (created: unknown): Record<string, Answer> => ({ licence_purchase: () => ({ outcome: "cancelled", entitlement: null, created }) });

  it("a cancelled first purchase deletes the account it made, so a purchase of another account can be restored", async () => {
    const { w } = await mount();
    tauri.answers.licence_purchase = () => {
      w.status = () => OFF;
      return { outcome: "cancelled", entitlement: null, created: OFF.space };
    };
    tauri.answers.sync_delete_account = () => {
      w.status = () => NONE;
      return null;
    };
    tauri.answers.licence_restore = () => {
      if (JSON.stringify(w.status()) !== JSON.stringify(NONE)) throw { code: "licence.held_elsewhere", message: "x" };
      w.status = () => ON;
      tauri.answers.licence_status = () => status(PAID);
      return { outcome: "restored", entitlement: PAID, joined: ACCOUNT, unverified: 0, failed: [] };
    };
    await buy();
    expect([calls("sync_delete_account").length, kind(), errors(), toasts(), buttons().includes(STORE_TEXT.deleteAccount)]).toEqual([1, "offer", [], [], false]);
    await press("Restore purchases");
    expect([kind(), errors()]).toEqual(["subscribed", []]);
  });

  it("a cancelled purchase deletes no account that was there before", async () => {
    await mount({ space: OFF, answers: { licence_status: () => status(EMPTY), ...cancelling(null) } });
    await buy();
    expect([calls("sync_delete_account"), kind(), errors()]).toEqual([[], "offer", []]);
  });

  it("a fresh account that cannot be deleted again is said, and stays deletable", async () => {
    const { w } = await mount({ answers: { sync_delete_account: fail({ code: "sync.http", message: "The server did not answer." }) } });
    tauri.answers.licence_purchase = () => {
      w.status = () => OFF;
      return { outcome: "cancelled", entitlement: null, created: OFF.space };
    };
    await buy();
    expect([kind(), errors(), toasts(), buttons().includes(STORE_TEXT.deleteAccount)]).toEqual(["offer", ["The server did not answer."], [], true]);
  });

  const pend = async (): Promise<SyncWorld> => {
    const { w } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = () => status(EMPTY);
          return { outcome: "pending", entitlement: null, created: OFF.space };
        },
      },
    });
    await buy();
    return w;
  };
  const approve = async (): Promise<void> => {
    tauri.answers.licence_status = () => status(PAID);
    act(() => emitFromRust("licence-changed", { kind: "posted", entitlement: PAID }));
    await settle();
  };

  it("a pending purchase waits, and LICENCE_CHANGED moves it to subscribed and starts sync", async () => {
    await pend();
    expect(kind()).toBe("pending");
    expect(within(store()).getByText(STORE_TEXT.pendingLine)).toBeTruthy();
    expect(calls("sync_turn_on")).toHaveLength(0);
    await approve();
    expect([kind(), calls("sync_turn_on").length]).toEqual(["subscribed", 1]);
  });

  it("a pending purchase survives closing Settings, and its approval starts sync while Settings is closed", async () => {
    await pend();
    await click(within(settings()).getByRole("button", { name: "Close" }));
    await openSync();
    expect(kind()).toBe("pending");
    await click(within(settings()).getByRole("button", { name: "Close" }));
    await approve();
    expect(calls("sync_turn_on")).toHaveLength(1);
  });

  it("Check again without an approval returns to the offer with one line, and a later approval still subscribes", async () => {
    await pend();
    await press("Check again");
    expect([kind(), within(store()).queryByText(STORE_TEXT.notApproved) !== null, errors()]).toEqual(["offer", true, []]);
    await approve();
    expect([kind(), calls("sync_turn_on").length]).toEqual(["subscribed", 1]);
  });

  it("Check again finds an approval, and keeps waiting beside an error when it cannot read", async () => {
    await pend();
    const down = fail({ code: "sync.http", message: "The server did not answer." });
    tauri.answers.licence_status = down;
    tauri.answers.sync_entitlement = down;
    await press("Check again");
    expect([kind(), errors()]).toEqual(["pending", ["The server did not answer."]]);
    tauri.answers.licence_status = () => status(PAID);
    await press("Check again");
    expect([kind(), errors()]).toEqual(["subscribed", []]);
  });

  it("deleting the account while a purchase waits ends the waiting", async () => {
    const w = await pend();
    tauri.answers.sync_delete_account = () => {
      w.status = () => NONE;
      tauri.answers.licence_status = () => status(null);
      return null;
    };
    await press(STORE_TEXT.deleteAccount);
    const asked = screen.getByRole("dialog", { name: STORE_TEXT.deleteTitle });
    expect(within(asked).queryByText(STORE_TEXT.deleteSubscription)).not.toBeNull();
    await click(within(asked).getByRole("button", { name: "Delete account" }));
    expect(kind()).toBe("offer");
    tauri.answers.sync_link_claim = () => {
      w.status = () => ON;
      tauri.answers.licence_status = () => status(EMPTY);
      return ACCOUNT;
    };
    await press(STORE_TEXT.haveCode);
    await claim("ABCDE12345");
    expect([kind(), buttons().includes(STORE_TEXT.deleteAccount)]).toEqual(["offer", true]);
  });

  it("a waiting purchase is forgotten with an account that is gone, so the next account does not wait", async () => {
    const w = await pend();
    const gone = fail({ code: "sync.unknown_account", message: "Unknown." });
    tauri.answers.licence_status = gone;
    tauri.answers.sync_entitlement = gone;
    await press("Check again");
    expect(kind()).toBe("signed-out");
    tauri.answers.sync_reset = () => {
      w.status = () => NONE;
      tauri.answers.licence_status = () => status(null);
      return null;
    };
    await press("Reset sync");
    tauri.answers.sync_link_claim = () => {
      w.status = () => ON;
      tauri.answers.licence_status = () => status(EMPTY);
      return ACCOUNT;
    };
    await press(STORE_TEXT.haveCode);
    await claim("ABCDE12345");
    expect([kind(), calls("sync_link_claim").length]).toEqual(["offer", 1]);
  });

  it("an approval that arrived while the app was closed starts sync at the next start", async () => {
    await mount({ space: OFF, open: false, answers: { licence_status: () => status(PAID) } });
    expect(calls("sync_turn_on")).toHaveLength(1);
  });

  it("a second press while a purchase runs buys once", async () => {
    await mount();
    const held = hold("licence_purchase");
    await buy();
    await buy(MONTH.id);
    expect(calls("licence_purchase")).toHaveLength(1);
    act(() => held.resolve({ outcome: "cancelled", entitlement: null, created: null }));
    await settle();
  });

  it.each([
    ["first_space", /needs no subscription/],
    ["held_elsewhere", /belongs to another sync account/],
    ["server_unreachable", /is not applied yet\. The App Store keeps it/],
    ["server_error", /could not apply the purchase yet\. The App Store keeps it/],
    ["unavailable", /does not offer this/],
    ["system", /reported a problem\. raw detail/],
    ["not_allowed", /not allowed on this device/],
    ["network", /could not be reached/],
    ["unverified", /could not be verified/],
    ["platform", /only in the App Store version/],
  ])("licence.%s has its own sentence in the pane and no toast", async (code, text) => {
    await mount({ answers: { licence_purchase: fail({ code: `licence.${code}`, message: "raw detail" }) } });
    await buy();
    expect(errors()).toHaveLength(1);
    expect(errors()[0]).toMatch(text);
    expect(toasts()).toEqual([]);
    expect([buttons().includes("Retry"), store().querySelector(".sync-product") === null]).toEqual([code.startsWith("server_"), code.startsWith("server_")]);
    expect(within(store()).queryByText(STORE_TEXT.purchaseSafe)).toBeNull();
  });

  const safe = (): boolean => within(store()).queryByText(STORE_TEXT.purchaseSafe) !== null;
  const products = (): number => store().querySelectorAll(".sync-product").length;

  it.each(["sync.rate_limited", "sync.apple_not_configured", "sync.apple_key_refused", "licence.system"])("%s after the charge says the purchase is safe once the status shows it", async (code) => {
    const { w } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = () => status(PAID);
          throw { code, message: "raw" };
        },
      },
    });
    await buy();
    expect([kind(), safe(), products(), errors(), buttons().includes("Retry")]).toEqual(["subscribed", true, 0, [errorSentence(code, "raw")], true]);
    await press("Retry");
    expect([kind(), safe(), errors(), buttons().includes("Retry")]).toEqual(["subscribed", false, [], false]);
  });

  it("a failed turn-on after the charge says the purchase is safe and Retry turns sync on", async () => {
    const down = fail({ code: "sync.io", message: "disk" });
    const { w } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = () => status(PAID);
          return { outcome: "purchased", entitlement: PAID, created: OFF.space };
        },
      },
    });
    const turnOn = tauri.answers.sync_turn_on;
    tauri.answers.sync_turn_on = down;
    await buy();
    expect([safe(), products(), errors(), buttons().includes("Retry")]).toEqual([true, 0, ["disk"], true]);
    tauri.answers.sync_turn_on = turnOn;
    await press("Retry");
    expect([kind(), safe(), errors()]).toEqual(["subscribed", false, []]);
  });

  it("a failed restore reads the status again and offers no purchase while one waits to be restored", async () => {
    await mount({ answers: { licence_restore: fail({ code: "sync.rate_limited", message: "Wait." }) } });
    tauri.answers.licence_status = () => ({ ...status(null), claimable: true, failed: [] });
    await press("Restore purchases");
    expect([kind(), safe(), products(), errors(), buttons().includes("Retry")]).toEqual(["offer", true, 0, ["Wait."], true]);
  });

  it("when the status cannot be read after a failed purchase, nothing is called safe and nothing is sold", async () => {
    const { w } = await mount({
      answers: {
        sync_entitlement: () => EMPTY,
        licence_purchase: () => {
          w.status = () => OFF;
          tauri.answers.licence_status = fail({ code: "sync.rate_limited", message: "Wait." });
          throw { code: "sync.rate_limited", message: "Wait." };
        },
      },
    });
    await buy();
    expect([kind(), safe(), products(), errors(), buttons().includes("Retry")]).toEqual(["offer", false, 0, ["Wait."], true]);
  });

  it("a failure while Settings is closed is still in the pane when it opens again", async () => {
    await mount();
    const held = hold("licence_purchase");
    await buy();
    await click(within(settings()).getByRole("button", { name: "Close" }));
    act(() => held.reject({ code: "licence.not_allowed", message: "x" }));
    await settle();
    await openSync();
    expect(errors()).toEqual([errorSentence("licence.not_allowed", "x")]);
  });

  it("Retry after an unreachable server applies the purchase", async () => {
    const { w } = await mount({
      answers: {
        licence_purchase: () => {
          w.status = () => OFF;
          throw { code: "licence.server_unreachable", message: "x" };
        },
      },
    });
    await buy();
    expect(kind()).toBe("offer");
    tauri.answers.licence_status = () => status(PAID);
    await press("Retry");
    expect([kind(), errors(), calls("sync_turn_on").length]).toEqual(["subscribed", [], 1]);
  });
});

describe("restoring and linking", () => {
  it("a restore that finds a purchase joins and shows it", async () => {
    const { w } = await mount({
      answers: {
        licence_restore: () => {
          w.status = () => ON;
          tauri.answers.licence_status = () => status(PAID);
          return { outcome: "restored", entitlement: PAID, joined: ACCOUNT, unverified: 0, failed: [] };
        },
      },
    });
    await press("Restore purchases");
    expect([kind(), toasts()]).toEqual(["subscribed", [STORE_TEXT.restored]]);
  });

  it.each([
    ["nothing", true],
    ["cancelled", false],
  ])("a restore that answers %s", async (outcome, said) => {
    await mount({ answers: { licence_restore: () => ({ outcome, entitlement: null, joined: null, unverified: 0, failed: [] }) } });
    await press("Restore purchases");
    expect([kind(), within(store()).queryByText(STORE_TEXT.nothingRestored) !== null, errors(), toasts()]).toEqual(["offer", said, [], []]);
  });

  const answered = (outcome: string, failed: Failure[]) => ({ outcome, entitlement: null, joined: null, unverified: 0, failed });
  const refreshing = (): boolean => within(store()).queryByText(STORE_TEXT.refreshing) !== null;

  it("an old copy of the purchase is refreshed once, visibly, and the restore then succeeds", async () => {
    const { w } = await mount();
    const first = hold("licence_restore");
    await press("Restore purchases");
    expect(refreshing()).toBe(false);
    const second = hold("licence_restore");
    act(() => first.resolve(answered("failed", [failure("stale_proof")])));
    await settle();
    expect([refreshing(), errors(), calls("licence_restore").length]).toEqual([true, [], 2]);
    w.status = () => ON;
    tauri.answers.licence_status = () => status(PAID);
    act(() => second.resolve({ ...answered("restored", []), entitlement: PAID, joined: ACCOUNT }));
    await settle();
    expect([refreshing(), kind(), errors(), toasts()]).toEqual([false, "subscribed", [], [STORE_TEXT.restored]]);
  });

  it.each(["failed", "cancelled"])("an old copy that stays old is said after the second try (%s), with no third", async (second) => {
    const answers = [answered("failed", [failure("stale_proof")]), answered(second, second === "failed" ? [failure("stale_proof")] : [])];
    await mount({ answers: { licence_restore: () => answers.shift() } });
    await press("Restore purchases");
    expect([refreshing(), kind(), errors(), calls("licence_restore").length]).toEqual([false, "offer", [said("stale_proof")], 2]);
  });

  it.each(["failed", "nothing"])("an account joined at the first try stays when the second try answers %s", async (second) => {
    const { w } = await mount();
    const tries = [
      () => {
        w.status = () => ON;
        tauri.answers.licence_status = () => status(PAID);
        return { ...answered("restored", [failure("stale_proof")]), entitlement: PAID, joined: ACCOUNT };
      },
      () => answered(second, second === "failed" ? [failure("held_elsewhere")] : []),
    ];
    tauri.answers.licence_restore = () => tries.shift()?.();
    await press("Restore purchases");
    expect([kind(), errors(), toasts(), calls("sync_turn_on").length]).toEqual(["subscribed", second === "failed" ? [said("held_elsewhere")] : [], [STORE_TEXT.restored], 1]);
  });

  it("an account joined at the first try stays, and both failures are said, when the second try fails altogether", async () => {
    const { w } = await mount();
    const tries: Answer[] = [
      () => {
        w.status = () => ON;
        tauri.answers.licence_status = () => status(PAID);
        return { ...answered("restored", [failure("stale_proof")]), entitlement: PAID, joined: ACCOUNT };
      },
      fail({ code: "licence.network", message: "raw" }),
    ];
    tauri.answers.licence_restore = (args) => tries.shift()?.(args);
    await press("Restore purchases");
    expect([refreshing(), kind(), errors(), toasts(), calls("sync_turn_on").length]).toEqual([false, "subscribed", [said("stale_proof"), said("network")], [STORE_TEXT.restored], 1]);
  });

  it("an old copy and a second try that fails altogether are both said", async () => {
    const tries: Answer[] = [() => answered("failed", [failure("stale_proof")]), fail({ code: "sync.rate_limited", message: "Wait." })];
    await mount({ answers: { licence_restore: (args) => tries.shift()?.(args) } });
    await press("Restore purchases");
    expect([refreshing(), kind(), errors(), calls("licence_restore").length]).toEqual([false, "offer", [said("stale_proof"), "Wait."], 2]);
  });

  it("a restore says every purchase that failed, beside the one that worked", async () => {
    const { w } = await mount({
      answers: {
        licence_restore: () => {
          w.status = () => ON;
          tauri.answers.licence_status = () => status(PAID);
          return { ...answered("restored", [failure("held_elsewhere"), failure("server_error")]), entitlement: PAID, joined: ACCOUNT };
        },
      },
    });
    await press("Restore purchases");
    expect([kind(), errors(), toasts()]).toEqual(["subscribed", [said("held_elsewhere"), said("server_error")], [STORE_TEXT.restored]]);
  });

  it.each(["device_removed", "link_needed"])("a restore refused as %s says so beside the field for a link code", async (code) => {
    await mount({ answers: { licence_restore: () => answered("failed", [failure(code)]) } });
    await press("Restore purchases");
    expect([kind(), errors(), buttons().includes(STORE_TEXT.haveCode)]).toEqual(["offer", [said(code)], true]);
  });

  it("a purchase that only names an account in use offers a new account beside the code, and opens it only when chosen", async () => {
    const { w } = await mount({ answers: { licence_restore: () => answered("failed", [failure("link_choice")]) } });
    expect(buttons()).not.toContain(STORE_TEXT.newAccount);
    await press("Restore purchases");
    expect([kind(), errors(), within(store()).queryByLabelText(STORE_TEXT.linkCode) !== null, buttons().includes(STORE_TEXT.newAccount)]).toEqual(["offer", [said("link_choice")], true, true]);
    expect(within(store()).getByText(STORE_TEXT.newAccountLine)).toBeTruthy();
    expect(calls("licence_restore").map((c) => c.newAccount)).toEqual([false]);
    const tries = [
      () => answered("failed", [failure("stale_proof")]),
      () => {
        w.status = () => ON;
        tauri.answers.licence_status = () => status(PAID);
        return { ...answered("restored", []), entitlement: PAID, joined: ACCOUNT };
      },
    ];
    tauri.answers.licence_restore = () => tries.shift()?.();
    await press(STORE_TEXT.newAccount);
    expect(calls("licence_restore").map((c) => c.newAccount)).toEqual([false, true, true]);
    expect([kind(), errors(), toasts(), buttons().includes(STORE_TEXT.newAccount)]).toEqual(["subscribed", [], [STORE_TEXT.restored], false]);
  });

  it.each(["link_needed", "device_removed", "held_elsewhere"])("a restore refused as %s offers no new account", async (code) => {
    await mount({ answers: { licence_restore: () => answered("failed", [failure(code)]) } });
    await press("Restore purchases");
    expect([errors(), buttons().includes(STORE_TEXT.newAccount)]).toEqual([[said(code)], false]);
  });

  it("the status says a purchase that failed and still shows the one that holds", async () => {
    await mount({ space: ON, answers: { licence_status: () => ({ ...status(PAID), failed: [failure("held_elsewhere")] }) } });
    expect([kind(), errors()]).toEqual(["subscribed", [said("held_elsewhere")]]);
  });

  it("a purchase on this Apple account is told, and Restore comes before the prices", async () => {
    await mount({ answers: { licence_status: () => ({ ...status(null), claimable: true, failed: [] }) } });
    expect(within(store()).getByText(STORE_TEXT.found)).toBeTruthy();
    expect(within(store()).getAllByRole("button").slice(0, 2).map((b) => [b.textContent, b.classList.contains("button-primary")])).toEqual([
      ["Restore purchases", true],
      ["Name of sync.year CHF 11.11 per year", false],
    ]);
    expect(buttons().filter((b) => b === "Restore purchases")).toHaveLength(1);
  });

  it("an unclaimed purchase that arrives is told even when the status cannot be read", async () => {
    await mount();
    tauri.answers.licence_status = fail({ code: "licence.network", message: "x" });
    act(() => emitFromRust("licence-changed", { kind: "unclaimed", productId: YEAR_ID }));
    await settle();
    expect(within(store()).queryByText(STORE_TEXT.found)).not.toBeNull();
    expect(errors()).toEqual([errorSentence("licence.network", "x")]);
  });

  it("a restore says its own unverified purchase", async () => {
    await mount({ answers: { licence_restore: () => ({ outcome: "nothing", entitlement: null, joined: null, unverified: 1, failed: [] }) } });
    await press("Restore purchases");
    expect([errors(), within(store()).queryByText(STORE_TEXT.nothingRestored)]).toEqual([[errorSentence("licence.unverified", "")], null]);
  });

  it("a status that cannot be read keeps the unverified purchase in view", async () => {
    await mount({ answers: { licence_status: () => status(null, 1) } });
    tauri.answers.licence_status = fail({ code: "licence.network", message: "x" });
    act(() => emitFromRust("licence-changed", { kind: "unclaimed", productId: YEAR_ID }));
    await settle();
    expect(errors()).toEqual([errorSentence("licence.network", "x"), errorSentence("licence.unverified", "")]);
  });

  it.each([
    ["never subscribed", EMPTY],
    ["lapsed", LAPSED],
  ])("an account %s takes no link code and is told to delete itself first", async (_, entitlement) => {
    await mount({ space: ON, answers: { licence_status: () => status(entitlement) } });
    expect([kind(), buttons().includes(STORE_TEXT.haveCode), within(store()).queryByLabelText(STORE_TEXT.linkCode)]).toEqual(["offer", false, null]);
    expect(within(store()).getByText(STORE_TEXT.oneAccount)).toBeTruthy();
    expect(buttons()).toContain(STORE_TEXT.deleteAccount);
  });

  it("an unverified purchase is said", async () => {
    await mount({ answers: { licence_status: () => status(null, 1) } });
    expect(errors()).toEqual([errorSentence("licence.unverified", "")]);
  });

  it("a link code joins this device through the account path", async () => {
    const { w } = await mount({
      answers: {
        sync_link_claim: () => {
          w.status = () => ON;
          tauri.answers.licence_status = () => status(PAID);
          return ACCOUNT;
        },
      },
    });
    await press(STORE_TEXT.haveCode);
    const input = within(store()).getByLabelText(STORE_TEXT.linkCode);
    expect(document.activeElement).toBe(input);
    expect(within(store()).getByText(STORE_TEXT.codeWhere)).toBeTruthy();
    await claim("ABCDE12345");
    expect(calls("sync_pair_join")).toEqual([]);
    expect(calls("sync_link_claim")).toEqual([{ server: "https://webboard.rokass.org", code: "ABCDE12345", deviceName: "Mac" }]);
    expect(kind()).toBe("subscribed");
  });

  it("a refused link code shows the server's message", async () => {
    await mount({ answers: { sync_link_claim: fail({ code: "sync.bad_code", message: "That code is not valid." }) } });
    await press(STORE_TEXT.haveCode);
    await claim("ABCDE-12345");
    expect([kind(), errors(), calls("sync_pair_join")]).toEqual(["offer", ["That code is not valid."], []]);
  });

  it.each([
    ["the Mac", MAC_STORE],
    ["the iPad", IPAD],
    ["the iPhone", IPHONE],
  ])("on %s a pairing code joins the space without a purchase, and shows the normal panes", async (_, platform) => {
    const { w } = await mount({
      platform,
      answers: {
        sync_pair_join: () => {
          w.status = () => FIRST;
          return SPACE;
        },
      },
    });
    await press(STORE_TEXT.haveCode);
    const reads = calls("licence_status").length;
    await claim(" abcd-2345 ");
    const name = calls("sync_pair_join")[0]?.deviceName;
    expect(calls("sync_pair_join")).toEqual([{ server: "https://webboard.rokass.org", code: " abcd-2345 ", deviceName: name }]);
    expect(document.querySelector(".sync-store")).toBeNull();
    const tab = within(settings()).getByRole("tab", { selected: true });
    expect([tab.textContent, document.activeElement === tab]).toEqual(["Devices", true]);
    expect(within(settings()).getAllByRole("tab")).toHaveLength(4);
    expect(calls("licence_status")).toHaveLength(reads);
    expect(tauri.calls.filter((c) => ["sync_link_claim", "licence_purchase", "licence_restore", "sync_create_account", "sync_turn_on"].includes(c.cmd))).toEqual([]);
  });

  it.each([
    ["the Mac", MAC_STORE],
    ["the iPad", IPAD],
    ["the iPhone", IPHONE],
  ])("%s that starts in the original space syncs at once and never shows the subscription", async (_, platform) => {
    const { f } = await mount({ platform, space: FIRST });
    expect([...f.providers.values()].some((p) => p.calls.includes("connect"))).toBe(true);
    expect(document.querySelector(".sync-store")).toBeNull();
    expect(within(settings()).getAllByRole("tab")).toHaveLength(4);
    expect(tauri.calls.filter((c) => c.cmd.startsWith("licence_"))).toEqual([]);
  });

  it("a link code for the original space joins it as a pairing code does", async () => {
    const { w } = await mount({
      answers: {
        sync_link_claim: () => {
          w.status = () => FIRST;
          return SPACE;
        },
      },
    });
    await press(STORE_TEXT.haveCode);
    await claim("K7M2Q-9QXD4");
    expect(document.querySelector(".sync-store")).toBeNull();
    expect(within(settings()).getByRole("tab", { selected: true }).textContent).toBe("Devices");
  });

  it("a refused pairing code shows that refusal and is not tried as a link code", async () => {
    await mount({ answers: { sync_pair_join: fail({ code: "sync.bad_code", message: "That pairing code is used." }) } });
    await press(STORE_TEXT.haveCode);
    await claim("ABCD-2345");
    expect([kind(), errors(), calls("sync_link_claim")]).toEqual(["offer", ["That pairing code is used."], []]);
  });

  it.each([
    ["an invite code on the Mac", "ABCD-EFGH-JKLM", MAC_STORE, () => STORE_TEXT.codeInvite],
    ["an invite code on the iPad", "ABCD-EFGH-JKLM", IPAD, () => STORE_TEXT.codeInviteElsewhere],
    ["half a code", "ABCD-23", MAC_STORE, () => STORE_TEXT.codeUnknown],
    ["nothing", "", MAC_STORE, () => STORE_TEXT.codeUnknown],
  ])("%s is answered here and sent to no server", async (_, code, platform, says) => {
    await mount({ platform });
    await press(STORE_TEXT.haveCode);
    await claim(code);
    expect(errors()).toEqual([says()]);
    expect([...calls("sync_pair_join"), ...calls("sync_link_claim"), ...calls("share_claim")]).toEqual([]);
  });
});

describe("a subscribed account", () => {
  const paid = (answers: Record<string, Answer> = {}, platform: Platform = MAC_STORE) => mount({ platform, space: ON, answers: { licence_status: () => status(PAID), ...answers } });

  it("shows the plan, the devices, and a link code with its expiry", async () => {
    await paid({ sync_link_code: () => ({ code: "ABCDE12345", expiresAt: NOW + 600_000 }) });
    expect([...store().querySelectorAll(".sync-device-name")].map((e) => e.textContent)).toEqual(["Mac"]);
    await press("Show link code");
    expect(store().querySelector(".sync-code")?.textContent).toBe("ABCDE12345Expires at 14:12Single use. Enter it on the new device.");
    expect(within(store()).getByText(STORE_TEXT.addDeviceLine)).toBeTruthy();
    expect(calls("sync_pair_code")).toEqual([]);
  });

  it.each([
    [{ state: "ending", until: UNTIL, renews: false, via: "apple" }, "Ends on 5 Mar 2027"],
    [{ state: "grace", until: UNTIL, renews: false, via: "apple" }, "The last payment failed; the App Store tries again. Paid until 5 Mar 2027."],
    [{ state: "active", until: null, renews: false, via: "manual" }, "Active"],
  ] as const)("says what the entitlement says: %o", async (webboard, text) => {
    await paid({ licence_status: () => status({ ...PAID, products: { webboard } }) });
    expect(store().querySelector(".sync-plan .dim")?.textContent).toBe(text);
  });

  it("names a plan it does not know as the entitlement does", () => {
    expect(planText("webboard.week")).toBe("webboard.week");
  });

  it("Manage subscription opens Apple's sheet", async () => {
    await paid({ licence_manage: () => null });
    await press("Manage subscription");
    expect([calls("licence_manage").length, errors(), opener.openUrl.mock.calls]).toEqual([1, [], []]);
  });

  it("without the sheet it opens Apple's address in the browser", async () => {
    await paid({ licence_manage: fail({ code: "licence.unavailable", message: "x" }) });
    await press("Manage subscription");
    expect([errors(), opener.openUrl.mock.calls]).toEqual([[], [["https://apps.apple.com/account/subscriptions"]]]);
  });

  it("says when Apple's address could not be opened", async () => {
    opener.openUrl.mockRejectedValue("no browser");
    await paid({ licence_manage: fail({ code: "licence.unavailable", message: "x" }) });
    await press("Manage subscription");
    expect(errors()).toEqual(["https://apps.apple.com/account/subscriptions could not be opened: no browser"]);
  });

  it("another manage failure is an error", async () => {
    await paid({ licence_manage: fail({ code: "licence.system", message: "raw" }) });
    await press("Manage subscription");
    expect([errors(), opener.openUrl.mock.calls]).toEqual([["The App Store reported a problem. raw"], []]);
  });

  it.each([
    ["given by hand", { ...PAID, products: { webboard: { state: "active", until: null, renews: false, via: "manual" } }, sources: [] }, false],
    ["given by hand beside a running Apple subscription", { ...PAID, products: { webboard: { state: "active", until: null, renews: false, via: "manual" } } }, true],
    ["bought from Apple", PAID, true],
  ] as const)("Manage subscription for an entitlement %s", async (_, entitlement, there) => {
    await paid({ licence_status: () => ({ products: [], unverified: 0, entitlement, claimable: false, failed: [] }) });
    expect([kind(), buttons().includes("Manage subscription"), buttons().includes(STORE_TEXT.deleteAccount)]).toEqual(["subscribed", there, true]);
  });

  it.each([
    ["never subscribed", EMPTY, 0, false],
    ["lapsed", LAPSED, 0, false],
    ["lapsed but still being charged for", { ...LAPSED, sources: [{ ...LAPSED.sources[0], renews: true }] }, 0, true],
    ["with a purchase that could not be verified", EMPTY, 1, true],
  ])("an account %s can be deleted from the offer", async (_, entitlement, unverified, warned) => {
    await paid({ licence_status: () => status(entitlement, unverified) });
    expect(kind()).toBe("offer");
    await press(STORE_TEXT.deleteAccount);
    expect(within(confirm()).queryByText(STORE_TEXT.deleteSubscription) !== null).toBe(warned);
  });

  it("no account, no Delete", async () => {
    await mount();
    expect(buttons()).not.toContain(STORE_TEXT.deleteAccount);
  });

  const confirm = (): HTMLElement => screen.getByRole("dialog", { name: STORE_TEXT.deleteTitle });

  it("deleting asks first, and Cancel keeps the account", async () => {
    await paid();
    await press(STORE_TEXT.deleteAccount);
    expect(within(confirm()).getByText(STORE_TEXT.deleteLine)).toBeTruthy();
    expect(within(confirm()).getByText(STORE_TEXT.deleteSubscription)).toBeTruthy();
    expect(within(confirm()).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    await click(within(confirm()).getByRole("button", { name: "Cancel" }));
    expect([screen.queryByRole("dialog", { name: STORE_TEXT.deleteTitle }), calls("sync_delete_account"), kind()]).toEqual([null, [], "subscribed"]);
  });

  it.each([
    ["the Mac", MAC_STORE, 1],
    ["the iPad", IPAD, 0],
  ])("on %s the question names what happens to shared plans only where plans can be shared", async (_, platform, lines) => {
    await paid({}, platform);
    await press(STORE_TEXT.deleteAccount);
    const asked = platform === IPAD ? JSON.stringify(calls("alert_ask")) : String(confirm().textContent);
    expect(asked).toContain(STORE_TEXT.deleteLine);
    expect(asked.includes(STORE_TEXT.deleteShares) ? 1 : 0).toBe(lines);
  });

  it("Delete account erases it and returns to the offer", async () => {
    const chip = (): string | null | undefined => document.querySelector(".sync-chip")?.textContent;
    const { w } = await paid({
      sync_delete_account: () => {
        w.status = () => NONE;
        tauri.answers.licence_status = () => status(null);
        return null;
      },
    });
    await press(STORE_TEXT.deleteAccount);
    await click(within(confirm()).getByRole("button", { name: "Delete account" }));
    expect([calls("sync_delete_account").length, kind(), screen.queryByRole("dialog", { name: STORE_TEXT.deleteTitle })]).toEqual([1, "offer", null]);
    expect(chip()).toBe("Local only");
    expect(within(store()).getByText(STORE_TEXT.offerTitle)).toBeTruthy();
  });

  it("this device stops its own sync before it deletes the account and keeps every plan, whatever the rooms say", async () => {
    const seen: { destroyed: boolean[]; kind: string | undefined }[] = [];
    const rooms: FakeFactory[] = [];
    const { w, f } = await paid({
      sync_delete_account: () => {
        const mine = rooms.flatMap((r) => r.all);
        seen.push({ destroyed: mine.map((p) => p.calls.includes("destroy")), kind: kind() });
        mine.forEach((p) => p.closeWith(4410, "Plan deleted"));
        w.status = () => NONE;
        tauri.answers.licence_status = () => status(null);
        return null;
      },
    });
    rooms.push(f);
    const [registry] = registries;
    const before = registry.plans().map((p) => p.id);
    expect(f.all.length).toBeGreaterThan(1);
    await press(STORE_TEXT.deleteAccount);
    await click(within(confirm()).getByRole("button", { name: "Delete account" }));
    expect(seen).toEqual([{ destroyed: f.all.map(() => true), kind: "subscribed" }]);
    expect(calls("store_delete")).toEqual([]);
    expect(registry.plans().map((p) => p.id)).toEqual(before);
    expect(before).toContain("P");
  });

  it("a refused deletion starts the sync of this device again", async () => {
    const { f } = await paid({ sync_delete_account: fail({ code: "sync.http", message: "The server did not answer." }) });
    const before = f.all.length;
    await press(STORE_TEXT.deleteAccount);
    await click(within(confirm()).getByRole("button", { name: "Delete account" }));
    expect(f.all.slice(0, before).every((p) => p.calls.includes("destroy"))).toBe(true);
    expect(f.all.slice(before).map((p) => p.doc).sort()).toEqual(f.all.slice(0, before).map((p) => p.doc).sort());
    expect(f.all.slice(before).some((p) => p.calls.includes("destroy"))).toBe(false);
    expect([kind(), errors()]).toEqual(["subscribed", ["The server did not answer."]]);
  });

  it("a refused deletion stays subscribed and says why", async () => {
    await paid({ sync_delete_account: fail({ code: "sync.http", message: "The server did not answer." }) });
    await press(STORE_TEXT.deleteAccount);
    await click(within(confirm()).getByRole("button", { name: "Delete account" }));
    expect([kind(), errors()]).toEqual(["subscribed", ["The server did not answer."]]);
  });

  it.each([
    ["confirm", 1],
    ["cancel", 0],
  ])("on the iPhone the native alert answers %s", async (answer, deleted) => {
    await paid({ alert_ask: () => answer, sync_delete_account: () => null }, IPHONE);
    await press(STORE_TEXT.deleteAccount);
    expect(calls("alert_ask")).toEqual([{ ask: { title: STORE_TEXT.deleteTitle, message: `${STORE_TEXT.deleteLine} ${STORE_TEXT.deleteSubscription}`, confirm: { label: "Delete account", destructive: true }, cancel: "Cancel" } }]);
    expect(calls("sync_delete_account")).toHaveLength(deleted);
  });

  it("an App Store failure keeps the subscription in view beside its error", async () => {
    await paid({ licence_status: fail({ code: "licence.held_elsewhere", message: "x" }), sync_entitlement: () => PAID });
    expect([kind(), errors()]).toEqual(["subscribed", [errorSentence("licence.held_elsewhere", "x")]]);
  });

  it("a subscription that cannot be read says so, and Retry reads it", async () => {
    const down = fail({ code: "sync.http", message: "The server did not answer." });
    await paid({ licence_status: down, sync_entitlement: down });
    expect([kind(), errors()]).toEqual(["unreadable", ["The server did not answer."]]);
    tauri.answers.licence_status = () => status(PAID);
    await press("Retry");
    expect([kind(), errors()]).toEqual(["subscribed", []]);
  });

  it("an account deleted elsewhere offers Reset sync, never a purchase", async () => {
    const gone = fail({ code: "sync.unknown_account", message: "Unknown." });
    const { w } = await paid({
      licence_status: gone,
      sync_entitlement: gone,
      sync_ticket: gone,
      sync_reset: () => {
        w.status = () => NONE;
        tauri.answers.licence_status = () => status(null);
        return null;
      },
    });
    expect([kind(), store().querySelectorAll(".sync-product").length]).toEqual(["signed-out", 0]);
    await press("Reset sync");
    expect([calls("sync_reset").length, kind()]).toEqual([1, "offer"]);
  });

  it("a failed StoreKit update is shown in the open pane", async () => {
    await paid();
    act(() => emitFromRust("licence-changed", { kind: "failed", code: "licence.server_unreachable", message: "x" }));
    await settle();
    expect(errors()).toEqual([errorSentence("licence.server_unreachable", "x")]);
    act(() => emitFromRust("licence-changed", { kind: "unclaimed", productId: YEAR_ID }));
    await settle();
    expect(errors()).toEqual([errorSentence("licence.server_unreachable", "x")]);
    act(() => emitFromRust("licence-changed", { kind: "posted", entitlement: PAID }));
    await settle();
    expect(errors()).toEqual([]);
  });

  it("Retry clears a failed StoreKit update", async () => {
    await paid();
    act(() => emitFromRust("licence-changed", { kind: "failed", code: "licence.system", message: "x" }));
    await settle();
    expect(errors()).toHaveLength(1);
    await press("Retry");
    expect(errors()).toEqual([]);
  });

  it("a listener that could not start is said after every read, and Retry starts it", async () => {
    const listen = tauriEvent.listen;
    const tries: string[] = [];
    vi.spyOn(tauriEvent, "listen").mockImplementation((name, handler) => {
      if (name !== "licence-changed") return listen(name, handler);
      tries.push(name);
      return tries.length === 1 ? Promise.reject(new Error("no events")) : listen(name, handler);
    });
    await paid();
    expect([kind(), errors()]).toEqual(["subscribed", ["listen licence-changed: no events."]]);
    expect(listenerCount("licence-changed")).toBe(0);
    await press("Retry");
    expect([errors(), listenerCount("licence-changed"), tries.length]).toEqual([[], 1, 2]);
  });

  it("a subscription that ends while the pane is open leaves no renewal date, and is read once", async () => {
    const { f } = await paid();
    expect(store().querySelector(".sync-plan")?.textContent).toContain("Renews on");
    const before = calls("licence_status").length;
    tauri.answers.licence_status = () => status(LAPSED);
    act(() => [...f.providers.values()][0].closeWith(4402, "lapsed"));
    await settle();
    expect([kind(), within(store()).queryByText(STORE_TEXT.lapsedTitle) !== null, calls("licence_status").length]).toEqual(["offer", true, before + 1]);
  });

  it("a server that says lapsed beside a paid entitlement is not asked for ever", async () => {
    await paid({ sync_ticket: fail({ code: "sync.lapsed", message: "x" }) });
    expect(calls("sync_turn_on").length).toBeLessThan(4);
    const seen = calls("licence_status").length;
    await settle();
    expect(calls("licence_status")).toHaveLength(seen);
  });

  it.each([
    ["removed", { space: ACCOUNT, revoked: true }, {}, "Device removed"],
    ["unauthorized", ON, { sync_ticket: fail({ code: "sync.unauthorized", message: "This device is not known." }) }, "This device is not known."],
  ] as const)("a device %s shows the error with Reset sync, and sells, restores and joins nothing", async (_, space, answers, text) => {
    await mount({ space, answers: { licence_status: () => status(null), ...answers } });
    expect([kind(), errors(), buttons()]).toEqual(["signed-out", [text], ["Reset sync"]]);
    expect(store().querySelector("input")).toBeNull();
    expect(settings().querySelector(".sync-message")).toBeNull();
  });
});

describe("the legal links", () => {
  it("show the privacy policy and the terms of use beside the offer and open them", async () => {
    await mount();
    expect(within(store()).getAllByRole("link").map((a) => a.textContent)).toEqual(["Privacy policy", "Terms of use"]);
    await click(within(store()).getByRole("link", { name: "Privacy policy" }));
    await click(within(store()).getByRole("link", { name: "Terms of use" }));
    expect(opener.openUrl.mock.calls).toEqual([["https://rokass.org/en/webboard/privacy/"], ["https://www.apple.com/legal/internet-services/itunes/dev/stdeula/"]]);
  });

  it("show each address that is set", () => {
    const shown = (urls: LegalUrls): (string | null)[][] => {
      const { container, unmount } = render(<LegalLinks urls={urls} />);
      const links = [...container.querySelectorAll<HTMLElement>("[role=link]")].map((a) => [a.textContent, a.dataset.url ?? null]);
      unmount();
      return links;
    };
    const privacy = "https://example.org/privacy";
    const terms = "https://example.org/terms";
    expect(shown({ privacy, terms })).toEqual([["Privacy policy", privacy], ["Terms of use", terms]]);
    expect(shown({ privacy: null, terms })).toEqual([["Terms of use", terms]]);
    expect(shown({ privacy: null, terms: null })).toEqual([]);
  });
});

describe("the first read and the listener", () => {
  it("asks the App Store at the start whatever the state of sync is", async () => {
    for (const space of [NONE, OFF, ON]) {
      tauri.calls.length = 0;
      await mount({ space, open: false, answers: { licence_status: () => status(space === NONE ? null : PAID) } });
      expect(calls("licence_status")).toHaveLength(1);
      cleanup();
    }
  });

  it("sells nothing before the App Store has said what this Apple account holds", async () => {
    let answer = (_: unknown): void => undefined;
    const asked = new Promise<unknown>((resolve) => {
      answer = resolve;
    });
    await mount({ answers: { licence_status: () => asked } });
    expect([kind(), buttons()]).toEqual(["waiting", []]);
    act(() => answer(status(null)));
    await settle();
    expect(kind()).toBe("offer");
  });

  it("stops listening when the app closes", async () => {
    await mount({ open: false });
    expect(listenerCount("licence-changed")).toBe(1);
    cleanup();
    expect(listenerCount("licence-changed")).toBe(0);
  });

  it("a removal that could not be recorded is told once, in the pane", async () => {
    await mount({
      space: ON,
      answers: { licence_status: () => status(EMPTY), sync_ticket: fail({ code: "sync.revoked", message: "Removed." }), sync_mark_revoked: fail({ code: "sync.io", message: "disk" }) },
    });
    expect([kind(), errors(), settings().querySelector(".sync-message")]).toEqual(["signed-out", ["disk"], null]);
  });
});

describe("which builds have the store pane", () => {
  it.each([
    ["the direct Mac build", MAC],
    ["Linux", LINUX],
    ["Windows", WINDOWS],
  ])("%s keeps today's panes and asks the App Store nothing", async (_, platform) => {
    await mount({ platform });
    expect(within(settings()).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Set up sync", "Join with a code", "Add a device", "Devices"]);
    expect(within(settings()).getByLabelText("Setup secret")).toBeTruthy();
    expect(document.querySelector(".sync-store")).toBeNull();
    expect(tauri.calls.filter((c) => c.cmd.startsWith("licence_"))).toEqual([]);
    expect(listenerCount("licence-changed")).toBe(0);
  });

  it.each([
    ["joined", false],
    ["removed", true],
  ])("a store build %s in the first space keeps today's panes", async (_, revoked) => {
    await mount({ space: { space: SPACE, revoked }, platform: IPAD });
    expect(within(settings()).getAllByRole("tab")).toHaveLength(4);
    expect(document.querySelector(".sync-store")).toBeNull();
    expect(calls("licence_status")).toEqual([]);
  });

  it("settings search finds no hidden sync tab in a store build", async () => {
    await mount();
    const search = within(settings()).getByLabelText("Search settings");
    act(() => {
      fireEvent.change(search, { target: { value: "join" } });
    });
    expect(settings().querySelectorAll(".settings-nav-row")).toHaveLength(0);
    act(() => {
      fireEvent.change(search, { target: { value: "status" } });
    });
    expect([...settings().querySelectorAll(".settings-nav-row")].map((e) => e.textContent)).toEqual(["Status"]);
  });

  it("the iPhone shows the offer on the Settings sheet's Sync page", async () => {
    await mount({ platform: IPHONE });
    expect([kind(), settings().classList.contains("sheet"), within(settings()).getAllByRole("button", { name: "Close" }).length]).toEqual(["offer", true, 1]);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as Y from "yjs";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import type { GuestMembership } from "../../services/ipc";
import { encodeAction, PlanDoc } from "../../store/doc";
import { Registry } from "../../store/registry";
import type { AuthorName, ShareAuthors } from "../../sync/authors";
import { act as action } from "../../test/act";
import { fakeFactory, type FakeFactory, type FakeProvider } from "../../test/fakeProvider";
import { LINUX, MAC, MAC_STORE } from "../../test/platform";
import { commandsWith, tauri } from "../../test/tauriMock";
import { fail, headsOf, itemNamed, NOW, own, remoteUpdate, seedPlan, syncWorld, TODAY, type SyncWorld } from "../../test/syncWorld";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { SHARE_TEXT } from "../share/text";
import { Shell } from "../shell/Shell";
import { HISTORY_PAGE } from "./History";
import { APART_MS, QUIET_MS } from "./nameReader";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const S = "s-shareAAAAAA";
const ROOM = `${S}.planAAAAAAA`;
const MIRA: AuthorName = { id: "memberAAAAA", name: "Mira", removed: false };
const BEN: AuthorName = { id: "memberBBBBB", name: "Ben", removed: false };
const DANA: AuthorName = { id: "memberCCCCC", name: "Dana", removed: true };
const NOOR: AuthorName = { id: "memberDDDDD", name: "Noor", removed: false };
const EVA: AuthorName = { id: "memberEEEEE", name: "Eva", removed: false };
const PEOPLE = [MIRA, DANA, BEN, NOOR, EVA];

const OLD_SERVER = { code: "share.old_server", message: "The sync server does not send names yet." };

const membership = (state: GuestMembership["state"]): GuestMembership => ({
  server: "https://webboard.rokass.org",
  shareId: S,
  plan: "planAAAAAAA",
  memberId: BEN.id,
  deviceId: "deviceBBBBB",
  kind: "guest",
  role: "editor",
  state,
});

const CHANGES = [
  { id: "c-dana", by: DANA, dev: "dev-D", name: "Harbour 1" },
  { id: "c-ben", by: BEN, dev: "dev-A", name: "Harbour 2" },
  { id: "c-noor", by: NOOR, dev: "dev-N", name: "Harbour 3" },
  { id: "c-mira", by: MIRA, dev: "dev-M", name: "Harbour 4" },
] as const;

const written = (base: Y.Doc, id: string, dev: string, name: string): Uint8Array =>
  remoteUpdate(base, id, encodeAction(action(id, headsOf(base), [own("pn", name)], { dev, at: NOW, lbl: `Renamed the plan to “${name}”` })));

const room = (): Y.Doc => {
  const doc = seedPlan(null, S, "Harbour", { dev: "dev-M" });
  CHANGES.forEach((c) => Y.applyUpdate(doc, written(doc, c.id, c.dev, c.name)));
  return doc;
};

const namesOf = (doc: Y.Doc, by: readonly { id: string; by: AuthorName }[]): ShareAuthors => ({
  members: PEOPLE,
  authors: by.map((c) => {
    const { client, clock } = new PlanDoc(doc).placeOf(c.id);
    return { member: c.by.id, spans: [[client, clock, 1]] };
  }),
});

interface World {
  doc: Y.Doc;
  f: FakeFactory;
  registry: Registry;
  sync: SyncWorld;
}

const registries: Registry[] = [];

const pass = async (ms: number): Promise<void> => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    for (let i = 0; i < 12; i += 1) await vi.advanceTimersByTimeAsync(0);
  });
};

const click = async (el: Element): Promise<void> => {
  act(() => {
    fireEvent.click(el);
  });
  await pass(0);
};

const prov = (w: World): FakeProvider => {
  const p = w.f.providers.get(ROOM);
  if (p === undefined) throw new Error("no provider for the share");
  return p;
};

interface Setup {
  state?: GuestMembership["state"];
  platform?: Platform;
  shared?: boolean;
  names?(doc: Y.Doc): unknown;
  held?(doc: Y.Doc): unknown;
}

async function shown(o: Setup = {}): Promise<World> {
  const doc = room();
  const sync = syncWorld({
    platform: o.platform ?? MAC,
    answers: {
      share_list: () => (o.shared === false ? [] : [membership(o.state ?? "live")]),
      share_clear_ended_tokens: () => null,
      share_ticket: () => ({ ticket: "tk_share", expiresAt: 0 }),
      share_view: () => ({ plan: "planAAAAAAA", role: "editor", members: [] }),
      share_authors: () => (o.names ?? ((d) => namesOf(d, CHANGES)))(doc),
      share_authors_held: () => (o.held ?? (() => null))(doc),
      "plugin:updater|check": () => null,
    },
  });
  sync.status = () => ({ space: null, revoked: false });
  sync.mem.seed(o.shared === false ? "planLLLLLLL" : S, Y.encodeStateAsUpdate(doc));
  const registry = await Registry.open({ clock: fixedClock(TODAY, NOW) });
  registries.push(registry);
  const warmed = registry.warm();
  await pass(0);
  await warmed;
  const f = fakeFactory();
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY, NOW)} />, { registry, factory: f, status: { space: null, revoked: false } }));
  await pass(0);
  const w = { doc, f, registry, sync };
  if (o.shared !== false && (o.state ?? "live") === "live" && navigator.onLine) {
    act(() => {
      prov(w).emitStatus("connected");
      prov(w).emitSynced(true);
    });
    await pass(0);
  }
  const row = document.querySelector('.slot-panel button.summary-row[data-summary-row="history"]');
  if (row === null) throw new Error("no History row");
  await click(row);
  return w;
}

const panel = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('.slot-panel [data-summary-page="history"]');
  if (el === null) throw new Error("the History page is not open");
  return el;
};
const rows = (): HTMLElement[] => [...panel().querySelectorAll<HTMLElement>(".history li")];
const row = (id: string): HTMLElement => {
  const found = rows().find((li) => li.dataset.action === id);
  if (found === undefined) throw new Error(`no row ${id}`);
  return found;
};
const textOf = (li: HTMLElement): string | null => li.querySelector(".hist-text")?.textContent ?? null;
const who = (): (string | null)[] => rows().map((li) => li.querySelector(".who")?.textContent ?? null);
const pills = (): [string | null, string | null][] => [...panel().querySelectorAll(".history-who button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
const pill = (name: string): HTMLElement => within(screen.getByRole("group", { name: SHARE_TEXT.changesBy })).getByRole("button", { name });
const notes = (): [string | null, string | null][] => [...panel().querySelectorAll(".history-note")].map((n) => [n.textContent, n.getAttribute("role")]);
const plainRow = (id: string, device: string, name: string): void => expect(textOf(row(id))).toBe(`14:02 · ${device} · Renamed the plan to “${name}”`);
const parts = (): string[] => [...panel().querySelectorAll("h2, .history-who, .history-note, ul.history")].map((el) => (el.tagName === "H2" ? "heading" : el.classList[0]));
const reads = (): number => commandsWith(0, "share_authors", { shareId: S });

const offline = (): void => {
  vi.spyOn(navigator, "onLine", "get").mockReturnValue(false);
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
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
});

describe("the history of a shared plan", () => {
  it.each([
    ["Mac", MAC],
    ["Linux", LINUX],
  ])("names the person of each change and never a device on %s", async (_name, platform) => {
    await shown({ platform });
    expect(who()).toEqual(["Mira", "Noor", "You", "Dana (removed)", SHARE_TEXT.unknownPerson]);
    expect(row("c-noor").querySelector(".hist-text .when")?.textContent).toBe("14:02");
    expect(row("c-noor").querySelector(".hist-text .what")?.textContent).toBe("Renamed the plan to “Harbour 3”");
    expect(textOf(row("c-ben"))).toBe("14:02 · YouRenamed the plan to “Harbour 2”");
    expect(rows().map((li) => within(li).queryAllByRole("button").length)).toEqual([1, 1, 1, 1, 0]);
    expect(panel().querySelectorAll("ul.history.history-named")).toHaveLength(1);
    expect(notes()).toEqual([]);
  });

  it("gives each person the colour of the People dialog and none to a removed or unknown one", async () => {
    await shown();
    const colours = rows().map((li) => li.querySelector<HTMLElement>(".who")?.style.getPropertyValue("--person"));
    expect(colours).toEqual(["var(--s-cyan)", "var(--s-magenta)", "var(--s-violet)", "var(--dim)", "var(--dim)"]);
  });

  it("offers All, You and everyone with a change, and shows the changes of the chosen one", async () => {
    await shown();
    expect(pills()).toEqual([
      ["All", "true"],
      ["You", "false"],
      ["Mira", "false"],
      ["Noor", "false"],
      ["Dana (removed)", "false"],
    ]);
    await click(pill("Noor"));
    expect([rows().map((li) => li.dataset.action), pills().filter(([, on]) => on === "true")]).toEqual([["c-noor"], [["Noor", "true"]]]);
    await click(pill("You"));
    expect(who()).toEqual(["You"]);
    await click(pill("All"));
    expect(rows()).toHaveLength(5);
  });

  it("says so when none of the changes is recorded as the reader's", async () => {
    await shown({ names: (d) => namesOf(d, CHANGES.map((c) => ({ ...c, by: c.by === BEN ? NOOR : c.by }))) });
    await click(pill("You"));
    expect([rows(), notes()]).toEqual([[], [[SHARE_TEXT.noChangesByYou, null]]]);
  });

  it("goes back to everyone when the chosen person is not offered any more", async () => {
    let by: readonly { id: string; by: AuthorName }[] = CHANGES;
    const w = await shown({ names: (d) => namesOf(d, by) });
    await click(pill("Noor"));
    by = CHANGES.map((c) => ({ ...c, by: c.by === NOOR ? MIRA : c.by }));
    Y.applyUpdate(w.doc, written(w.doc, "c-late", "dev-M", "Harbour 5"));
    act(() => prov(w).deliver(Y.encodeStateAsUpdate(w.doc)));
    await pass(APART_MS);
    expect([rows().length, pills()[0]]).toEqual([6, ["All", "true"]]);
  });

  it("filters the whole history before it cuts it into pages", async () => {
    const w = await shown();
    const more = Array.from({ length: HISTORY_PAGE + 5 }, (_, i) => ({ id: `m-${i}`, by: MIRA }));
    more.forEach((c, i) => Y.applyUpdate(w.doc, written(w.doc, c.id, "dev-M", `Pier ${i}`)));
    tauri.answers.share_authors = () => namesOf(w.doc, [...CHANGES, ...more]);
    act(() => prov(w).deliver(Y.encodeStateAsUpdate(w.doc)));
    await pass(APART_MS);
    expect(rows()).toHaveLength(HISTORY_PAGE);
    await click(pill("Noor"));
    expect([rows().map((li) => li.dataset.action), within(panel()).queryByRole("button", { name: "Show older changes" })]).toEqual([["c-noor"], null]);
    await click(pill("Mira"));
    await click(within(panel()).getByRole("button", { name: "Show older changes" }));
    expect(rows()).toHaveLength(HISTORY_PAGE + 6);
  });

  it("reverts a change while the list is filtered", async () => {
    const w = await shown();
    await click(pill("Mira"));
    await click(within(row("c-mira")).getByRole("button", { name: "Revert this action" }));
    await click(within(screen.getByRole("dialog")).getByRole("button", { name: "Apply" }));
    expect((await w.registry.session(S)).view().plan.name).toBe("Harbour 3");
    expect(row("c-mira").classList.contains("inactive")).toBe(true);
    await click(pill("You"));
    expect(who()).toEqual(["You", "You"]);
  });

  it("names the reader's own new change at once", async () => {
    const w = await shown();
    const session = await w.registry.session(S);
    act(() => {
      session.apply({ t: "create", kind: "task", name: "Mole", parent: null, after: null, start: "2026-11-10", dur: 1 });
    });
    expect(itemNamed(session, "Mole")).toBeTypeOf("string");
    expect(who()[0]).toBe("You");
  });

  it("reads once for two quick changes of others, whose names come later", async () => {
    const w = await shown();
    expect(reads()).toBe(1);
    await pass(APART_MS);
    const before = reads();
    ["c-x", "c-y"].forEach((id, i) => {
      Y.applyUpdate(w.doc, written(w.doc, id, "dev-N", `Pier ${i}`));
      act(() => prov(w).deliver(Y.encodeStateAsUpdate(w.doc)));
    });
    expect(who().slice(0, 2)).toEqual([SHARE_TEXT.nameComing, SHARE_TEXT.nameComing]);
    tauri.answers.share_authors = () => namesOf(w.doc, [...CHANGES, { id: "c-x", by: NOOR }, { id: "c-y", by: NOOR }]);
    await pass(QUIET_MS);
    expect([reads() - before, who().slice(0, 2)]).toEqual([1, ["Noor", "Noor"]]);
  });
});

describe("the history of a shared plan without all the names", () => {
  it("stays as it is and says one sentence when the server does not send names yet", async () => {
    await shown({ names: fail(OLD_SERVER) });
    plainRow("c-ben", "Mac", "Harbour 2");
    expect(rows()).toHaveLength(5);
    expect([pills(), notes()]).toEqual([[], [[SHARE_TEXT.namesOldServer, null]]]);
    await pass(600_000);
    expect(reads()).toBe(1);
  });

  it("keeps the saved names when the server was set back to one that does not send names", async () => {
    await shown({ names: fail(OLD_SERVER), held: (d) => namesOf(d, CHANGES) });
    expect(who()).toEqual(["Mira", "Noor", "You", "Dana (removed)", SHARE_TEXT.nameComing]);
    expect(notes()).toEqual([[SHARE_TEXT.namesOldServer, null]]);
  });

  it("offline shows the saved names and what is missing", async () => {
    offline();
    await shown({ held: (d) => namesOf(d, CHANGES.slice(0, 3)) });
    expect(who()).toEqual([SHARE_TEXT.nameComing, "Noor", "You", "Dana (removed)", SHARE_TEXT.nameComing]);
    expect([notes(), reads()]).toEqual([[[SHARE_TEXT.namesOffline, null]], 0]);
    expect(parts()).toEqual(["heading", "history-who", "history-note", "history"]);
  });

  it("offline without saved names stays as it is and says so", async () => {
    offline();
    await shown();
    plainRow("c-ben", "Mac", "Harbour 2");
    expect([pills(), notes(), reads()]).toEqual([[], [[SHARE_TEXT.namesOfflineNone, null]], 0]);
    expect(parts()).toEqual(["heading", "history-note", "history"]);
  });

  it("names a failed read with its reason", async () => {
    await shown({ names: fail({ code: "share.http", message: "The server answered 500." }) });
    plainRow("c-ben", "Mac", "Harbour 2");
    expect([pills(), notes()]).toEqual([[], [[SHARE_TEXT.namesFailed("The server answered 500."), "alert"]]]);
  });

  it("tries a failed read again by itself and then names the people", async () => {
    const w = await shown({ names: fail({ code: "share.http", message: "The server answered 500." }) });
    tauri.answers.share_authors = () => namesOf(w.doc, CHANGES);
    await pass(30_000);
    expect([notes(), who()[0]]).toEqual([[], "Mira"]);
  });

  it("names both a failed read and saved names that cannot be read", async () => {
    await shown({ names: fail({ code: "share.http", message: "The server answered 500." }), held: fail({ code: "share.io", message: "Could not read the saved names: x" }) });
    expect(notes()).toEqual([
      [SHARE_TEXT.namesFailed("The server answered 500."), "alert"],
      [SHARE_TEXT.namesFailed("Could not read the saved names: x"), "alert"],
    ]);
  });

  it("an ended copy keeps the names it has and asks for no more", async () => {
    await shown({ state: "ended", held: (d) => namesOf(d, CHANGES.slice(0, 1).concat(CHANGES.slice(2))) });
    expect(who()).toEqual(["Mira", "Noor", "You", "Dana (removed)", SHARE_TEXT.unknownPerson]);
    expect([notes(), reads(), rows().flatMap((li) => within(li).queryAllByRole("button"))]).toEqual([[[SHARE_TEXT.namesOver, null]], 0, []]);
  });

  it("an ended copy without names stays as it is", async () => {
    await shown({ state: "removed" });
    plainRow("c-ben", "Mac", "Harbour 2");
    expect([pills(), notes()]).toEqual([[], []]);
  });

  it("an ended copy whose saved names cannot be read says so", async () => {
    await shown({ state: "ended", held: fail({ code: "share.io", message: "Could not read the saved names: x" }) });
    expect(notes()).toEqual([[SHARE_TEXT.namesFailed("Could not read the saved names: x"), "alert"]]);
  });
});

describe("the history of a plan that is not shared", () => {
  it.each([
    ["a Mac", MAC],
    ["the App Store", MAC_STORE],
  ])("has no names and asks for none on %s", async (_name, platform) => {
    await shown({ shared: false, platform });
    plainRow("c-ben", "Mac", "Harbour 2");
    expect([pills(), notes()]).toEqual([[], []]);
    expect(panel().querySelector("ul")?.className).toBe("history");
    expect(tauri.calls.filter((c) => c.cmd.startsWith("share_authors"))).toEqual([]);
  });
});

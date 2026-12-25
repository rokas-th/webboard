import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { testSession, type SeedItem } from "../../test/session";
import { EMPTY_BOARD_PREFS } from "../board/prefs";
import type { NoteText } from "../list/columns";
import { DEFAULT_LIST_PREFS, type ListPrefs } from "../list/prefs";
import { planMatcher } from "../search/match";
import { boardUnfold, stepFrom, tabOrder, tabSearch } from "./order";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "G", kind: "group" },
  { id: "a", name: "A", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "b", name: "B", parent: "g", start: "2027-02-01", dur: 2 },
  { id: "n", name: "N", start: "2026-12-10", dur: 2 },
  { id: "u", name: "U", horizon: "next" },
  {
    id: "d",
    name: "D",
    start: "2026-11-02",
    dur: 1,
    status: "done",
    progress: 100,
  },
];

const made = async (): Promise<{ v: PlanView; notes: NoteText }> => {
  const t = await testSession(SEED);
  sessions.push(t.session);
  return { v: t.session.view(), notes: (id) => t.session.note(id).toString() };
};

describe("tabOrder", () => {
  it("is the Timeline's rows, groups included, minus what a collapsed group hides", async () => {
    const { v, notes } = await made();
    expect(tabOrder(v, { view: "timeline", collapsed: new Set() }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, null, "desk")).toEqual(["g", "a", "b", "n", "d"]);
    expect(tabOrder(v, { view: "timeline", collapsed: new Set(["g"]) }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, null, "desk")).toEqual(["g", "n", "d"]);
  });

  it("is the Board's cards, Now then Next then Later then the Done strip, top to bottom", async () => {
    const { v, notes } = await made();
    expect(tabOrder(v, { view: "board", collapsed: new Set(["g"]) }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, null, "desk")).toEqual(["a", "n", "u", "b", "d"]);
  });

  it("keeps a folded column's cards in the Board's order and leaves a hidden column's out", async () => {
    const { v, notes } = await made();
    const prefs = { ...EMPTY_BOARD_PREFS, folded: ["next"], hidden: ["now"] };
    expect(tabOrder(v, { view: "board", collapsed: new Set() }, prefs, DEFAULT_LIST_PREFS, notes, null, null, "desk")).toEqual(["n", "u", "b", "d"]);
  });

  it("is the phone Board's pages with folded ignored and the Done strip left out, as before", async () => {
    const { v, notes } = await made();
    const prefs = { ...EMPTY_BOARD_PREFS, folded: ["next"] };
    expect(tabOrder(v, { view: "board", collapsed: new Set() }, prefs, DEFAULT_LIST_PREFS, notes, null, null, "phone")).toEqual(["a", "n", "u", "b"]);
  });

  it("skips the Board's cards the search filters out", async () => {
    const { v, notes } = await made();
    expect(tabOrder(v, { view: "board", collapsed: new Set() }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, (id) => id !== "n" && id !== "a", "desk")).toEqual(["u", "b", "d"]);
    expect(tabOrder(v, { view: "board", collapsed: new Set() }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, (id) => id !== "d", "desk")).toEqual(["a", "n", "u", "b"]);
  });

  it("is the List's rows, section by section, in Open without the done ones", async () => {
    const { v, notes } = await made();
    expect(tabOrder(v, { view: "list", collapsed: new Set(["g"]) }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, null, "desk")).toEqual(["a", "b", "n", "u"]);
  });

  it("is the List's rows in its scope and sort", async () => {
    const { v, notes } = await made();
    const prefs: ListPrefs = { ...DEFAULT_LIST_PREFS, scope: "all", group: "none", sort: [{ id: "start", dir: "desc" }] };
    expect(tabOrder(v, { view: "list", collapsed: new Set() }, EMPTY_BOARD_PREFS, prefs, notes, null, null, "desk")).toEqual(["b", "n", "a", "d", "u"]);
  });

  it("is only the List's matching rows while a search is set", async () => {
    const { v, notes } = await made();
    const match = planMatcher(v, notes, "g");
    expect(tabOrder(v, { view: "list", collapsed: new Set() }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, match, "desk")).toEqual(["a", "b"]);
  });
});

describe("tabSearch", () => {
  const COLLAPSED = new Set(["g"]);

  const firstOf = async (view: "timeline" | "board" | "list", query: string, prefs = EMPTY_BOARD_PREFS) => {
    const { v, notes } = await made();
    const found = tabSearch(v, { view, collapsed: COLLAPSED, query }, prefs, DEFAULT_LIST_PREFS, notes, null, "desk");
    return { first: found.first, count: found.count };
  };

  it("reaches the first matching Timeline task in outline order, in a collapsed group or without dates", async () => {
    expect(await firstOf("timeline", "b")).toEqual({ first: "b", count: { shown: 1, total: 5 } });
    expect(await firstOf("timeline", "u")).toEqual({ first: "u", count: { shown: 1, total: 5 } });
    expect(await firstOf("timeline", "zzz")).toEqual({ first: null, count: { shown: 0, total: 5 } });
  });

  it("reaches a Timeline group only when no task or milestone matches", async () => {
    const t = await testSession([{ id: "h", name: "Harbour", kind: "group" }, { id: "k", name: "Keel", kind: "group" }, { id: "w", name: "Walk the harbour" }]);
    sessions.push(t.session);
    const first = (query: string) => tabSearch(t.session.view(), { view: "timeline", collapsed: new Set(), query }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, () => "", null, "desk").first;
    expect([first("harbour"), first("keel")]).toEqual(["w", "k"]);
  });

  it("is the first of the order without a query, and the first match of the Board and the List with one", async () => {
    expect([await firstOf("timeline", ""), await firstOf("board", ""), await firstOf("list", "")].map((f) => f.first)).toEqual(["g", "a", "a"]);
    expect([await firstOf("board", "d"), await firstOf("list", "b")].map((f) => f.first)).toEqual(["d", "b"]);
  });

  it("reaches nothing on the Board when every match is in a hidden step, but counts it", async () => {
    expect(await firstOf("board", "u", { ...EMPTY_BOARD_PREFS, hidden: ["next"] })).toEqual({ first: null, count: { shown: 1, total: 5 } });
  });
});

describe("tabOrder on the phone", () => {
  it("is the list's rows on the list tab, in its scope, sort and search, and the rows on the timeline tab", async () => {
    const { v, notes } = await made();
    expect(tabOrder(v, { view: "list", collapsed: new Set(["g"]) }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, null, "phone")).toEqual(["a", "b", "n", "u"]);
    const prefs: ListPrefs = { ...DEFAULT_LIST_PREFS, scope: "all", group: "none", sort: [{ id: "start", dir: "desc" }] };
    expect(tabOrder(v, { view: "list", collapsed: new Set() }, EMPTY_BOARD_PREFS, prefs, notes, null, null, "phone")).toEqual(["b", "n", "a", "d", "u"]);
    expect(tabOrder(v, { view: "list", collapsed: new Set() }, EMPTY_BOARD_PREFS, DEFAULT_LIST_PREFS, notes, null, planMatcher(v, notes, "g"), "phone")).toEqual(["a", "b"]);
    expect(tabOrder(v, { view: "timeline", collapsed: new Set(["g"]) }, EMPTY_BOARD_PREFS, prefs, notes, null, null, "phone")).toEqual(["g", "n", "d"]);
  });
});

describe("boardUnfold", () => {
  it("unfolds the Board column an item sits in, folded or Done, and nothing elsewhere", async () => {
    const { v } = await made();
    const prefs = { ...EMPTY_BOARD_PREFS, folded: ["next"] };
    expect(boardUnfold(v, "board", prefs, "u")).toEqual({ ...prefs, folded: [] });
    expect(boardUnfold(v, "board", prefs, "d")).toEqual({ ...prefs, doneOpen: true });
    expect(boardUnfold(v, "board", prefs, "a")).toBeNull();
    expect(boardUnfold(v, "list", prefs, "u")).toBeNull();
    expect(boardUnfold(v, "timeline", prefs, "d")).toBeNull();
  });
});

describe("stepFrom", () => {
  it("stepFrom clamps, starts at an end, empty is null", () => {
    const order = ["a", "b", "c"];
    expect([stepFrom(order, "a", 1), stepFrom(order, "b", -1), stepFrom(order, "c", 1), stepFrom(order, "a", -1)]).toEqual(["b", "a", "c", "a"]);
    expect([stepFrom(order, null, 1), stepFrom(order, null, -1), stepFrom(order, "x", 1), stepFrom(order, "x", -1)]).toEqual(["a", "c", "a", "c"]);
    expect([stepFrom([], null, 1), stepFrom([], "a", -1)]).toEqual([null, null]);
  });
});

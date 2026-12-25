import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { testSession, type SeedItem } from "../../test/session";
import { EMPTY_BOARD_PREFS } from "../board/prefs";
import type { NoteText } from "../list/columns";
import { DEFAULT_LIST_PREFS, type ListPrefs } from "../list/prefs";
import type { ItemId } from "../../domain/model";
import { BLANK_FILTER, filterMatcher, type PlanFilter } from "../filter/filter";
import { ghostIds } from "../ghosts";
import { rowContext } from "../list/columns";
import { boardUnfold, stepFrom, tabSearch, type TabInput } from "./order";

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

type Over = Partial<Omit<TabInput, "ui" | "view">> & Partial<TabInput["ui"]> & { only?: Partial<PlanFilter> };

const search = ({ v, notes }: { v: PlanView; notes: NoteText }, { view = "timeline", collapsed = new Set(), query = "", kept = null, only, ...over }: Over) =>
  tabSearch({
    view: v,
    ui: { view, collapsed, query, kept },
    board: EMPTY_BOARD_PREFS,
    list: DEFAULT_LIST_PREFS,
    filter: only === undefined ? null : filterMatcher(rowContext(v, notes, null, null), { ...BLANK_FILTER, ...only }, 1),
    others: "hide",
    notes,
    me: null,
    surface: "desk",
    ...over,
  });

const order = (m: { v: PlanView; notes: NoteText }, over: Over): readonly ItemId[] => search(m, over).order;

describe("the order of a tab", () => {
  it("is the Timeline's rows, groups included, minus what a collapsed group hides", async () => {
    const m = await made();
    expect(order(m, { view: "timeline" })).toEqual(["g", "a", "b", "n", "d"]);
    expect(order(m, { view: "timeline", collapsed: new Set(["g"]) })).toEqual(["g", "n", "d"]);
  });

  it("is the Board's cards, Now then Next then Later then the Done strip, top to bottom", async () => {
    expect(order(await made(), { view: "board", collapsed: new Set(["g"]) })).toEqual(["a", "n", "u", "b", "d"]);
  });

  it("keeps a folded column's cards in the Board's order and leaves a hidden column's out", async () => {
    expect(order(await made(), { view: "board", board: { ...EMPTY_BOARD_PREFS, folded: ["next"], hidden: ["now"] } })).toEqual(["n", "u", "b", "d"]);
  });

  it("is the phone Board's pages with folded ignored and the Done strip left out, as before", async () => {
    expect(order(await made(), { view: "board", board: { ...EMPTY_BOARD_PREFS, folded: ["next"] }, surface: "phone" })).toEqual(["a", "n", "u", "b"]);
  });

  it("skips the Board's cards the search filters out", async () => {
    const m = await made();
    expect(order(m, { view: "board", query: "g" })).toEqual(["a", "b"]);
    expect(order(m, { view: "board", query: "u" })).toEqual(["u"]);
  });

  it.each(["desk", "phone"] as const)("is the List's rows, section by section, in its filter, sort and search on the %s", async (surface) => {
    const m = await made();
    expect(order(m, { view: "list", collapsed: new Set(["g"]), surface })).toEqual(["a", "b", "n", "u", "d"]);
    expect(order(m, { view: "list", only: { only: "open" }, surface })).toEqual(["a", "b", "n", "u"]);
    const list: ListPrefs = { ...DEFAULT_LIST_PREFS, group: "none", sort: [{ id: "start", dir: "desc" }] };
    expect(order(m, { view: "list", list, surface })).toEqual(["b", "n", "a", "d", "u"]);
    expect(order(m, { view: "list", query: "g", surface })).toEqual(["a", "b"]);
    expect(order(m, { view: "list", query: "g", only: { when: "now" }, surface })).toEqual(["a"]);
  });

  it("keeps a task the filter hides in the List's order, and its match, while it is kept", async () => {
    const m = await made();
    const found = search(m, { view: "list", only: { only: "open" }, kept: "d" });
    expect(found.order).toEqual(["a", "b", "n", "u", "d"]);
    expect(["a", "d"].map((id) => found.match?.(id))).toEqual([true, true]);
    const without = search(m, { view: "list", only: { only: "open" } });
    expect(["a", "d"].map((id) => without.match?.(id))).toEqual([true, false]);
    const searched = search(m, { view: "list", only: { only: "open" }, kept: "d", query: "g" });
    expect(["a", "n", "d"].map((id) => searched.match?.(id))).toEqual([true, false, false]);
  });

  it.each(["desk", "phone"] as const)("is the Board's cards in its filter and search on the %s, with a kept one", async (surface) => {
    const m = await made();
    const board = { ...EMPTY_BOARD_PREFS, doneOpen: true };
    expect(order(m, { view: "board", board, only: { only: "open" }, surface })).toEqual(["a", "n", "u", "b"]);
    expect(order(m, { view: "board", board, only: { only: "open" }, kept: "d", surface })).toEqual(["a", "n", "u", "b", "d"]);
    expect(order(m, { view: "board", board, only: { only: "open" }, query: "g", surface })).toEqual(["a", "b"]);
  });

  it("is the Timeline's rows the filter leaves, hidden or dimmed, with a kept one, and never a row set aside", async () => {
    const m = await made();
    const now: Over = { view: "timeline", only: { only: "done" } };
    expect(order(m, now)).toEqual(["d"]);
    expect(order(m, { ...now, others: "dim" })).toEqual(["g", "d"]);
    expect(order(m, { ...now, kept: "n" })).toEqual(["n", "d"]);
    expect(order(m, { ...now, kept: "n", others: "dim" })).toEqual(["g", "n", "d"]);
    expect(order(m, { ...now, kept: "b" })).toEqual(["g", "b", "d"]);
  });

  it("is empty on a Timeline in which nothing fits, though dimmed rows would stay", async () => {
    const m = await made();
    const none: Over = { view: "timeline", only: { values: [{ f: "kind", v: "milestone" }] } };
    expect([order(m, none), order(m, { ...none, others: "dim" })]).toEqual([[], []]);
    expect(order(m, { ...none, others: "dim", kept: "n" })).toEqual(["g", "n"]);
  });

  it("matches without a function when neither a filter nor a search is on", async () => {
    expect(search(await made(), { view: "list" }).match).toBeNull();
  });
});

describe("what a tab lets one pick", () => {
  const picks = (m: { v: PlanView; notes: NoteText }, over: Over): readonly ItemId[] => search(m, over).pickable;

  it("is the Timeline's rows with their groups, without the rows of a collapsed group", async () => {
    const m = await made();
    expect(picks(m, { view: "timeline" })).toEqual(["g", "a", "b", "n", "d"]);
    expect(picks(m, { view: "timeline", collapsed: new Set(["g"]) })).toEqual(["g", "n", "d"]);
  });

  it("leaves out the Timeline rows a search dims, and every group while a filter is on", async () => {
    const m = await made();
    expect(picks(m, { view: "timeline", query: "g" })).toEqual(["g", "a", "b"]);
    expect(picks(m, { view: "timeline", only: { only: "open" } })).toEqual(["a", "b", "n"]);
    expect(picks(m, { view: "timeline", only: { only: "open" }, others: "dim" })).toEqual(["a", "b", "n"]);
    expect(picks(m, { view: "timeline", only: { only: "open" }, kept: "d" })).toEqual(["a", "b", "n", "d"]);
  });

  it("is the Board's open columns, without the cards in a strip", async () => {
    const m = await made();
    expect(picks(m, { view: "board" })).toEqual(["a", "n", "u", "b"]);
    expect(picks(m, { view: "board", board: { ...EMPTY_BOARD_PREFS, folded: ["next"], doneOpen: true } })).toEqual(["a", "b", "d"]);
    expect(picks(m, { view: "board", query: "g" })).toEqual(["a", "b"]);
    expect(picks(m, { view: "board", surface: "phone" })).toEqual(["a", "n", "u", "b"]);
  });

  it("is the List's rows as they stand, a kept one included", async () => {
    const m = await made();
    expect(picks(m, { view: "list" })).toEqual(["a", "b", "n", "u", "d"]);
    expect(picks(m, { view: "list", only: { only: "open" }, kept: "d" })).toEqual(["a", "b", "n", "u", "d"]);
    expect(picks(m, { view: "list", query: "g" })).toEqual(["a", "b"]);
  });

  it.each(["timeline", "board", "list"] as const)("never holds a ghost on the %s", async (view) => {
    const { t, p } = await deleteClash();
    sessions.push(t.session, p.session);
    const found = search({ v: t.session.view(), notes: () => "" }, { view });
    const ghosts = ghostIds(t.session.view());
    expect(ghosts.size).toBeGreaterThan(0);
    expect(found.order.some((id) => ghosts.has(id))).toBe(view !== "board");
    expect(found.pickable).toEqual(found.order.filter((id) => !ghosts.has(id)));
  });
});

describe("tabSearch", () => {
  const COLLAPSED = new Set(["g"]);

  const firstOf = async (view: "timeline" | "board" | "list", query: string, over: Over = {}) => {
    const found = search(await made(), { view, collapsed: COLLAPSED, query, ...over });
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
    const first = (query: string) => search({ v: t.session.view(), notes: () => "" }, { query }).first;
    expect([first("harbour"), first("keel")]).toEqual(["w", "k"]);
  });

  it("is the first of the order without a query, and the first match of the Board and the List with one", async () => {
    expect([await firstOf("timeline", ""), await firstOf("board", ""), await firstOf("list", "")].map((f) => f.first)).toEqual(["g", "a", "a"]);
    expect([await firstOf("board", "d"), await firstOf("list", "b")].map((f) => f.first)).toEqual(["d", "b"]);
  });

  it("counts the Board's matches among the tasks the filter fits, and Return skips a kept one", async () => {
    expect(await firstOf("board", "g", { only: { only: "open" } })).toEqual({ first: "a", count: { shown: 2, total: 4 } });
    expect(await firstOf("board", "d", { only: { only: "open" }, kept: "d" })).toEqual({ first: null, count: { shown: 0, total: 4 } });
  });

  it("counts the Timeline's matches among the tasks the filter fits, and reaches one in a collapsed group or without dates", async () => {
    expect(await firstOf("timeline", "g", { only: { only: "open" } })).toEqual({ first: "a", count: { shown: 2, total: 4 } });
    expect(await firstOf("timeline", "u", { only: { only: "open" } })).toEqual({ first: "u", count: { shown: 1, total: 4 } });
    expect(await firstOf("timeline", "d", { only: { only: "open" }, kept: "d" })).toEqual({ first: null, count: { shown: 0, total: 4 } });
  });

  it("reaches nothing on the Board when every match is in a hidden step, but counts it", async () => {
    expect(await firstOf("board", "u", { board: { ...EMPTY_BOARD_PREFS, hidden: ["next"] } })).toEqual({ first: null, count: { shown: 1, total: 5 } });
  });

  it("counts the List's matches among the tasks the filter fits, and Return skips a kept task outside it", async () => {
    expect(await firstOf("list", "d", { only: { only: "open" } })).toEqual({ first: null, count: { shown: 0, total: 4 } });
    expect(await firstOf("list", "d", { only: { only: "open" }, kept: "d" })).toEqual({ first: null, count: { shown: 0, total: 4 } });
    expect(await firstOf("list", "g", { only: { only: "open" } })).toEqual({ first: "a", count: { shown: 2, total: 4 } });
    expect((await firstOf("list", "", { only: { only: "open" } })).count).toBeNull();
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

import { act } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemId, PersonId } from "../../domain/model";
import { peopleOf } from "../../domain/people";
import { stepsOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { fs, testSession, type SeedItem } from "../../test/session";
import { columnById, rowContext, type RowContext } from "./columns";
import { listModel, sortClick, sortRows, type ListModel } from "./model";
import { DEFAULT_LIST_PREFS, type ListPrefs } from "./prefs";
import { ALL_SHOWN, BLANK_FILTER, filterMatcher, type Narrow, type PlanFilter } from "../filter/filter";
import { searchMatcher } from "../search/match";
import { LOG_STYLE } from "../../domain/dates";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "G", kind: "group" },
  { id: "c", name: "c", parent: "g", start: "2026-11-12", dur: 2 },
  { id: "a", name: "a", parent: "g" },
  { id: "b", name: "B", start: "2026-11-10", dur: 4 },
  { id: "d", name: "d", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
  { id: "e", name: "e", start: "2026-11-10", dur: 1 },
];

const ctxOf = async (seed: readonly SeedItem[] = SEED): Promise<RowContext> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return rowContext(t.session.view(), (id) => t.session.note(id).toString(), null, LOG_STYLE);
};

const prefs = (over: Partial<ListPrefs>): ListPrefs => ({ ...DEFAULT_LIST_PREFS, ...over });

const only = (ctx: RowContext, filter: Partial<PlanFilter>): Narrow => ({ ...ALL_SHOWN, filter: filterMatcher(ctx, { ...BLANK_FILTER, ...filter }, 1) });

describe("sortClick", () => {
  it("sorts by a column, reverses on a second click and returns to By hand on a third", () => {
    const one = sortClick(DEFAULT_LIST_PREFS, "start", false);
    const two = sortClick(one, "start", false);
    const three = sortClick(two, "start", false);
    expect([one.sort, two.sort, three.sort]).toEqual([[{ id: "start", dir: "asc" }], [{ id: "start", dir: "desc" }], []]);
  });

  it("starts over on a plain click of another column", () => {
    const two = sortClick(sortClick(DEFAULT_LIST_PREFS, "start", false), "name", true);
    expect(sortClick(two, "end", false).sort).toEqual([{ id: "end", dir: "asc" }]);
  });

  it("adds a key ascending on Shift, turns it descending, and drops it on a third Shift-click", () => {
    const a = sortClick(DEFAULT_LIST_PREFS, "start", false);
    const b = sortClick(a, "name", true);
    const c = sortClick(b, "name", true);
    const d = sortClick(c, "name", true);
    expect([b.sort, c.sort, d.sort]).toEqual([
      [
        { id: "start", dir: "asc" },
        { id: "name", dir: "asc" },
      ],
      [
        { id: "start", dir: "asc" },
        { id: "name", dir: "desc" },
      ],
      [{ id: "start", dir: "asc" }],
    ]);
  });
});

describe("sortRows", () => {
  it("puts nulls last in both directions and breaks ties by By hand", async () => {
    const ctx = await ctxOf();
    const rows = ["c", "a", "b", "d", "e"];
    expect(sortRows(ctx, [{ id: "start", dir: "asc" }], rows)).toEqual(["d", "b", "e", "c", "a"]);
    expect(sortRows(ctx, [{ id: "start", dir: "desc" }], rows)).toEqual(["c", "b", "e", "d", "a"]);
    expect(sortRows(ctx, [], ["e", "d", "b", "a", "c"])).toEqual(["c", "a", "b", "d", "e"]);
  });

  it("sorts names case-blind and uses later keys for ties", async () => {
    const ctx = await ctxOf();
    expect(sortRows(ctx, [{ id: "name", dir: "asc" }], ["c", "a", "b", "d", "e"])).toEqual(["a", "b", "c", "d", "e"]);
    expect(
      sortRows(
        ctx,
        [
          { id: "start", dir: "asc" },
          { id: "name", dir: "desc" },
        ],
        ["c", "a", "b", "d", "e"],
      ),
    ).toEqual(["d", "e", "b", "c", "a"]);
  });
});

describe("listModel", () => {
  it("shows every task by default, done ones included, under the outline's sections", async () => {
    const ctx = await ctxOf();
    const m = listModel(ctx, DEFAULT_LIST_PREFS, ALL_SHOWN);
    expect(m.sections.map((s) => [s.title, s.rows])).toEqual([
      ["G", ["c", "a"]],
      ["Not in a group", ["b", "d", "e"]],
    ]);
    expect(m.sections.map((s) => [s.key, s.group])).toEqual([
      ["outline:g", "g"],
      ["outline:none", null],
    ]);
    expect([m.order, m.fits, m.shown]).toEqual([["c", "a", "b", "d", "e"], 5, 5]);
  });

  it("shows what the filter fits, sorts inside each section and hides an emptied section", async () => {
    const ctx = await ctxOf();
    const m = listModel(ctx, prefs({ sort: [{ id: "name", dir: "desc" }] }), only(ctx, { only: "done" }));
    expect(m.sections.map((s) => [s.title, s.rows])).toEqual([["Not in a group", ["d"]]]);
    expect([m.fits, m.shown]).toEqual([1, 1]);
    const all = listModel(ctx, prefs({ sort: [{ id: "name", dir: "desc" }], group: "none" }), ALL_SHOWN);
    expect(all.sections.map((s) => [s.key, s.title, s.rows])).toEqual([["all", "", ["e", "d", "c", "b", "a"]]]);
  });

  it("narrows the fitting rows to the search's matches and counts shown of fitting", async () => {
    const ctx = await ctxOf();
    const open = only(ctx, { only: "open" });
    const m = listModel(ctx, DEFAULT_LIST_PREFS, { ...open, search: searchMatcher(ctx, "g") });
    expect(m.sections.map((s) => [s.title, s.rows])).toEqual([["G", ["c", "a"]]]);
    expect([m.order, m.fits, m.shown]).toEqual([["c", "a"], 4, 2]);
    expect(listModel(ctx, DEFAULT_LIST_PREFS, { ...open, search: searchMatcher(ctx, "zebra") }).order).toEqual([]);
  });

  it("shows the kept task in its place without counting it, and not when the search misses it", async () => {
    const ctx = await ctxOf();
    const open = { ...only(ctx, { only: "open" }), kept: "d" };
    const m = listModel(ctx, DEFAULT_LIST_PREFS, open);
    expect([m.order, m.fits, m.shown]).toEqual([["c", "a", "b", "d", "e"], 4, 4]);
    const found = listModel(ctx, DEFAULT_LIST_PREFS, { ...open, search: searchMatcher(ctx, "g") });
    expect([found.order, found.fits, found.shown]).toEqual([["c", "a"], 4, 2]);
  });
});

const CREW_SEED: readonly SeedItem[] = [
  { id: "g", name: "Site", kind: "group" },
  { id: "a", name: "Pour", parent: "g", start: "2026-11-02", dur: 2 },
  {
    id: "b",
    name: "Bolt",
    parent: "g",
    start: "2026-11-10",
    dur: 3,
    deps: [fs("a")],
  },
  {
    id: "c",
    name: "Crane",
    start: "2026-11-11",
    dur: 1,
    status: "done",
    progress: 100,
  },
  { id: "m", name: "Dome set", kind: "milestone", start: "2026-11-16" },
  { id: "u", name: "Undated", horizon: "next" },
  { id: "x", name: "Orphan", horizon: "now" },
];

interface Crew {
  ctx: RowContext;
  ids: Readonly<Record<string, PersonId>>;
  session: PlanSession;
}

const CREW: readonly (readonly [string, string])[] = [
  ["Mira Okafor", "MO"],
  ["Ana Ruiz", "AR"],
  ["Ole Berg", "OB"],
  ["Dana Lee", "DL"],
];

const crewOf = async (): Promise<Crew> => {
  const t = await testSession(CREW_SEED);
  sessions.push(t.session);
  const ids: Record<string, PersonId> = {};
  act(() => {
    CREW.forEach(([name, initials]) => {
      const known = peopleOf(t.session.view().plan);
      t.session.apply({
        t: "person",
        op: "add",
        name,
        initials,
        colour: "sky",
        after: known.length === 0 ? null : known[known.length - 1].id,
      });
    });
    peopleOf(t.session.view().plan).forEach((p) => {
      ids[p.initials] = p.id;
    });
    t.session.apply({ t: "assign", items: ["a"], person: ids.AR });
    t.session.apply({ t: "assign", items: ["b"], person: ids.AR });
    t.session.apply({ t: "assign", items: ["b"], person: ids.MO });
    t.session.apply({
      t: "step",
      op: "add",
      name: "QA",
      colour: "lime",
      after: "later",
    });
  });
  const qa = stepsOf(t.session.view().plan).find((s) => s.name === "QA");
  if (qa === undefined) throw new Error("no QA step");
  const phone = await t.peer("iphone");
  sessions.push(phone.session);
  phone.session.apply({ t: "assign", items: ["m"], person: ids.DL });
  phone.session.apply({ t: "toStep", items: ["x"], step: qa.id });
  act(() => {
    t.session.apply({ t: "person", op: "remove", person: ids.DL, to: null });
    t.session.apply({ t: "step", op: "delete", step: qa.id, to: null });
    phone.sync();
  });
  return {
    ctx: rowContext(t.session.view(), (id) => t.session.note(id).toString(), null, LOG_STYLE),
    ids,
    session: t.session,
  };
};

const rowsOf = (m: ListModel): ItemId[] => m.sections.flatMap((s) => s.rows);

describe("the filter in the List", () => {
  it("lets a ghost pass every filter without being counted", async () => {
    const t = await testSession([
      { id: "S", name: "Sprint 4", kind: "group" },
      { id: "r", name: "Review", parent: "S", start: "2026-11-10", dur: 3 },
      {
        id: "x",
        name: "Other",
        start: "2026-11-16",
        dur: 2,
        status: "done",
        progress: 100,
      },
    ]);
    sessions.push(t.session);
    const p = await t.peer("iphone");
    sessions.push(p.session);
    t.session.apply({ t: "trash", items: ["S"] });
    p.session.apply({ t: "rename", item: "r", name: "Review 2" });
    p.sync();
    const ctx = rowContext(t.session.view(), (id) => t.session.note(id).toString(), null, LOG_STYLE);
    expect(ctx.ghosts.has("r")).toBe(true);
    const m = listModel(ctx, prefs({ group: "none" }), only(ctx, { only: "done", values: [{ f: "kind", v: "milestone" }] }));
    expect([rowsOf(m), m.fits, m.shown]).toEqual([["r"], 0, 0]);
    const all = listModel(ctx, prefs({ group: "none" }), ALL_SHOWN);
    expect([all.order.length, all.fits, all.shown]).toEqual([2, 1, 1]);
  });

  it("lets a ghost pass Mine only while a live me is set, since Mine without a live me lists nothing", async () => {
    const t = await testSession([
      { id: "S", name: "Sprint 4", kind: "group" },
      { id: "r", name: "Review", parent: "S", start: "2026-11-10", dur: 3 },
    ]);
    sessions.push(t.session);
    t.session.apply({ t: "person", op: "add", name: "Mira Okafor", initials: "MO", colour: "sky", after: null });
    const mira = peopleOf(t.session.view().plan)[0].id;
    const p = await t.peer("iphone");
    sessions.push(p.session);
    t.session.apply({ t: "trash", items: ["S"] });
    p.session.apply({ t: "rename", item: "r", name: "Review 2" });
    p.sync();
    const mine = (me: PersonId | null): ItemId[] => {
      const ctx = rowContext(t.session.view(), (id) => t.session.note(id).toString(), me, LOG_STYLE);
      expect(ctx.ghosts.has("r")).toBe(true);
      return rowsOf(listModel(ctx, prefs({ group: "none" }), only(ctx, { only: "mine" })));
    };
    expect([mine(mira), mine(null), mine("nobody")]).toEqual([["r"], [], []]);
  });
});

describe("orders", () => {
  it("sorts No step first by step, in workflow order", async () => {
    const { ctx } = await crewOf();
    const rows = rowsOf(
      listModel(
        ctx,
        prefs({
          group: "none",
          sort: [{ id: "step", dir: "asc" }],
        }),
        ALL_SHOWN,
      ),
    );
    expect(rows[0]).toBe("x");
    const ranks = rows.map((id) => Number(columnById("step").sortKey(ctx, id)));
    expect(ranks).toEqual([...ranks].sort((p, q) => p - q));
  });

  it("sorts people in Settings order, former-only after every live person and nobody last in both directions", async () => {
    const { ctx } = await crewOf();
    const by = (dir: "asc" | "desc"): ItemId[] =>
      rowsOf(
        listModel(
          ctx,
          prefs({
            group: "none",
            sort: [{ id: "assignees", dir }],
          }),
          ALL_SHOWN,
        ),
      );
    expect(by("asc")).toEqual(["b", "a", "m", "c", "u", "x"]);
    expect(by("desc")).toEqual(["m", "a", "b", "c", "u", "x"]);
  });
});

describe("grouping", () => {
  it("groups by step, No step first, then live steps in workflow order, empty steps hidden", async () => {
    const { ctx } = await crewOf();
    const m = listModel(ctx, prefs({ group: "step" }), ALL_SHOWN);
    const keys = m.sections.map((s) => s.key);
    expect(m.sections[0]).toEqual({
      key: "step:none",
      of: { k: "step", step: null },
      title: "No step",
      swatch: null,
      group: null,
      rows: ["x"],
    });
    expect(keys.slice(1)).toEqual(ctx.board.steps.map((s) => `step:${s.id}`).filter((k) => keys.includes(k)));
    expect(m.sections.find((s) => s.key === "step:next")?.rows).toEqual(["u"]);
    expect(m.sections.find((s) => s.key === "step:done")?.rows).toEqual(["c"]);
    expect(m.sections.every((s) => s.rows.length > 0)).toBe(true);
    expect(m.sections.flatMap((s) => s.rows).sort()).toEqual(["a", "b", "c", "m", "u", "x"]);
  });

  it("groups by first live assignee, then former-only people, then Unassigned", async () => {
    const { ctx, ids } = await crewOf();
    const m = listModel(ctx, prefs({ group: "assignee" }), ALL_SHOWN);
    expect(m.sections.map((s) => [s.key, s.title, s.rows])).toEqual([
      [`person:${ids.MO}`, "Mira Okafor", ["b"]],
      [`person:${ids.AR}`, "Ana Ruiz", ["a"]],
      [`former:${ids.DL}`, "Former: Dana Lee", ["m"]],
      ["unassigned", "Unassigned", ["c", "u", "x"]],
    ]);
    expect(m.order).toEqual(["b", "a", "m", "c", "u", "x"]);
  });

  it("groups by the outline and by nothing, hiding emptied sections", async () => {
    const { ctx } = await crewOf();
    const outline = listModel(ctx, prefs({ group: "outline" }), ALL_SHOWN);
    expect(outline.sections.map((s) => [s.title, s.rows])).toEqual([
      ["Site", ["a", "b"]],
      ["Not in a group", ["c", "m", "u", "x"]],
    ]);
    const done = listModel(ctx, prefs({ group: "outline" }), only(ctx, { only: "done" }));
    expect(done.sections.map((s) => [s.title, s.rows])).toEqual([["Not in a group", ["c"]]]);
    const none = listModel(ctx, prefs({ group: "none" }), only(ctx, { only: "open" }));
    expect(none.sections.map((s) => [s.key, s.title, s.rows])).toEqual([["all", "", ["a", "b", "m", "u", "x"]]]);
    expect([none.fits, none.shown]).toEqual([5, 5]);
  });

  it("sorts inside each group", async () => {
    const { ctx, ids } = await crewOf();
    const m = listModel(
      ctx,
      prefs({
        group: "assignee",
        sort: [{ id: "name", dir: "desc" }],
      }),
      ALL_SHOWN,
    );
    expect(m.sections.find((s) => s.key === "unassigned")?.rows).toEqual(["u", "x", "c"]);
    expect(m.sections[0].key).toBe(`person:${ids.MO}`);
  });

  it("grouped by step without a sort shows the Board's columns, ranks included, and a sort key still wins", async () => {
    const { ctx, session } = await crewOf();
    const before = ctx.board.columns.find((c) => c.items.length > 1);
    if (before === undefined || before.step === null) throw new Error("no column holds two cards");
    const step = before.step.id;
    const ids = before.items.map((i) => i.id);
    act(() => {
      session.apply({ t: "placeCard", item: ids[ids.length - 1], step, before: ids[0] });
    });
    const after = rowContext(session.view(), (id) => session.note(id).toString(), null, LOG_STYLE);
    const shown = (sort: ListPrefs["sort"]): ItemId[] => [...(listModel(after, prefs({ group: "step", sort }), ALL_SHOWN).sections.find((s) => s.key === `step:${step}`)?.rows ?? [])];
    expect(shown([])).toEqual([ids[ids.length - 1], ...ids.slice(0, -1)]);
    expect(shown([])).toEqual(after.board.columns.find((c) => c.step?.id === step)?.items.map((i) => i.id));
    expect(shown([{ id: "name", dir: "asc" }])).toEqual(sortRows(after, [{ id: "name", dir: "asc" }], ids));
    expect(shown([{ id: "name", dir: "desc" }])).toEqual(sortRows(after, [{ id: "name", dir: "desc" }], ids));
  });
});

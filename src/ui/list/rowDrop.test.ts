import { afterEach, describe, expect, it, vi } from "vitest";
import type { Intent } from "../../actions/intents";
import { LOG_STYLE } from "../../domain/dates";
import type { ItemId, PersonId } from "../../domain/model";
import { peopleOf, storedAssigneesOf } from "../../domain/people";
import { projectBoard, stepModeOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { testSession, type SeedItem } from "../../test/session";
import { rowContext, type RowContext } from "./columns";
import { ALL_SHOWN, BLANK_FILTER, filterMatcher, type Only } from "../filter/filter";
import { listModel, type ListModel } from "./model";
import { DEFAULT_LIST_PREFS, type GroupBy, type ListPrefs } from "./prefs";
import { aimRow, aimRows, nudgeRow, type RowAim, type RowMove, type RowSpot } from "./rowDrop";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const opened = async (seed: readonly SeedItem[]): Promise<PlanSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return t.session;
};

interface Read {
  ctx: RowContext;
  prefs: ListPrefs;
  model: ListModel;
}

const read = (s: PlanSession, group: GroupBy, over: Partial<ListPrefs> = {}, only: Only = "any"): Read => {
  const ctx = rowContext(s.view(), () => "", null, LOG_STYLE);
  const prefs: ListPrefs = { ...DEFAULT_LIST_PREFS, group, ...over };
  return { ctx, prefs, model: listModel(ctx, prefs, { ...ALL_SHOWN, filter: filterMatcher(ctx, { ...BLANK_FILTER, only }, 1) }) };
};

const aim = (r: Read, item: ItemId, spot: RowSpot): RowAim => aimRow(r.ctx, r.prefs, r.model, item, spot);
const nudge = (r: Read, item: ItemId, by: 1 | -1): RowAim => nudgeRow(r.ctx, r.prefs, r.model, item, by);
const aimSet = (r: Read, items: readonly ItemId[], spot: RowSpot) => aimRows(r.ctx, r.model, items, items[0], spot);
const above = (item: ItemId): RowSpot => ({ k: "row", item, after: false });
const below = (item: ItemId): RowSpot => ({ k: "row", item, after: true });
const on = (section: string): RowSpot => ({ k: "head", section });

const moved = (a: RowAim): RowMove => {
  if (a.k !== "move") throw new Error(`expected a move, not ${a.k}`);
  return a;
};

const place = (item: ItemId, parent: ItemId | null, after: ItemId | null): Intent => ({ t: "place", item, parent, after });

const rows = (r: Read): Record<string, readonly ItemId[]> => Object.fromEntries(r.model.sections.map((s) => [s.key, s.rows]));

const SITE: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "s1", name: "Survey", parent: "S", start: "2026-11-10" },
  { id: "s2", name: "Road", parent: "S", start: "2026-11-11" },
  { id: "s3", name: "Power", parent: "S", start: "2026-11-12" },
  { id: "D", name: "Dome", kind: "group" },
  { id: "d1", name: "Shell", parent: "D", start: "2026-11-13" },
  { id: "d2", name: "Shutter", parent: "D", start: "2026-11-16" },
  { id: "n1", name: "Notes", start: "2026-11-17" },
];

const NESTED: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "a", name: "a", parent: "S" },
  { id: "Q", name: "Sub", kind: "group", parent: "S" },
  { id: "q1", name: "q1", parent: "Q" },
  { id: "gone", name: "gone", parent: "S" },
  { id: "b", name: "b", parent: "S" },
  { id: "c", name: "c", parent: "S" },
  { id: "T", name: "Tail", kind: "group", parent: "S" },
  { id: "t1", name: "t1", parent: "T" },
];

describe("the outline by hand", () => {
  it("lands before a row, at the end, on the header, in another group and in no group", async () => {
    const r = read(await opened(SITE), "outline");
    expect(moved(aim(r, "s3", above("s1")))).toEqual({ k: "move", intent: place("s3", "S", null), line: { row: "s1", side: "before" }, lit: null, into: null, say: "Moved “Power”" });
    expect(moved(aim(r, "s1", below("s3")))).toMatchObject({ intent: place("s1", "S", "s3"), line: { row: "s3", side: "after" }, lit: null });
    expect(moved(aim(r, "s1", on("outline:S")))).toMatchObject({ intent: place("s1", "S", "s3"), line: null, lit: "outline:S", say: "Moved “Survey”" });
    expect(moved(aim(r, "s1", above("d2")))).toMatchObject({ intent: place("s1", "D", "d1"), line: { row: "d2", side: "before" }, say: "“Survey” is now in group Dome" });
    expect(moved(aim(r, "s1", on("outline:D")))).toMatchObject({ intent: place("s1", "D", "d2"), line: null, lit: "outline:D" });
    expect(moved(aim(r, "s1", above("n1")))).toMatchObject({ intent: place("s1", null, "D"), say: "“Survey” is no longer in a group" });
  });

  it("gives nothing for the row's own place", async () => {
    const r = read(await opened(SITE), "outline");
    [above("s2"), below("s2"), below("s1"), above("s3")].forEach((spot) => expect(aim(r, "s2", spot)).toEqual({ k: "none" }));
    expect(aim(r, "s3", on("outline:S"))).toEqual({ k: "none" });
  });

  it("names the exact sibling above, a subgroup and a trashed one included, and ends after the last live task", async () => {
    const s = await opened(NESTED);
    s.apply({ t: "trash", items: ["gone"] });
    const r = read(s, "outline");
    expect(rows(r)["outline:S"]).toEqual(["a", "b", "c"]);
    expect(moved(aim(r, "c", above("b"))).intent).toEqual(place("c", "S", "gone"));
    expect(moved(aim(r, "a", below("c"))).intent).toEqual(place("a", "S", "c"));
    expect(moved(aim(r, "q1", on("outline:S"))).intent).toEqual(place("q1", "S", "c"));
    s.apply(moved(aim(r, "c", above("b"))).intent);
    expect(rows(read(s, "outline"))["outline:S"]).toEqual(["a", "c", "b"]);
  });

  it("puts a row directly above the visible row below the line and leaves hidden rows where they are", async () => {
    const s = await opened(SITE.map((i) => (i.id === "s2" || i.id === "s3" ? { ...i, status: "done", progress: 100 } : i)));
    const r = read(s, "outline", {}, "open");
    expect(rows(r)["outline:S"]).toEqual(["s1"]);
    expect(moved(aim(r, "d1", above("s1"))).intent).toEqual(place("d1", "S", null));
    expect(moved(aim(r, "d1", below("s1"))).intent).toEqual(place("d1", "S", "s3"));
    s.apply(moved(aim(r, "d1", below("s1"))).intent);
    expect(rows(read(s, "outline"))["outline:S"]).toEqual(["s1", "s2", "s3", "d1"]);
  });
});

describe("no grouping by hand", () => {
  it("joins the neighbour's group, and the half of the row decides at a border", async () => {
    const r = read(await opened(SITE), "none");
    expect(moved(aim(r, "n1", below("s3")))).toMatchObject({ intent: place("n1", "S", "s3"), line: { row: "d1", side: "before" }, into: "Site", say: "“Notes” is now in group Site" });
    expect(moved(aim(r, "n1", above("d1")))).toMatchObject({ intent: place("n1", "D", null), line: { row: "d1", side: "before" }, into: "Dome" });
    expect(moved(aim(r, "s1", below("n1")))).toMatchObject({ intent: place("s1", null, "n1"), into: "Not in a group", say: "“Survey” is no longer in a group" });
    expect(moved(aim(r, "s3", above("s1")))).toMatchObject({ into: null, say: "Moved “Power”" });
  });

  it("changes only the group when the row stays where it stands", async () => {
    const r = read(await opened(SITE), "none");
    expect(moved(aim(r, "s3", above("d1")))).toMatchObject({ intent: place("s3", "D", null), line: { row: "s3", side: "after" }, into: "Dome" });
  });
});

describe("steps", () => {
  const STEPS: readonly SeedItem[] = [
    { id: "a", name: "a", start: "2026-11-10", dur: 2 },
    { id: "b", name: "b", start: "2026-11-11", dur: 2 },
    { id: "c", name: "c", start: "2026-11-12", dur: 2 },
    { id: "n", name: "n", horizon: "next" },
    { id: "d1", name: "d1", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
    { id: "d2", name: "d2", start: "2026-11-03", dur: 1, status: "done", progress: 100 },
  ];

  const boardOf = (s: PlanSession, step: string): ItemId[] => {
    const v = s.view();
    const column = projectBoard(v.plan, v.derived).columns.find((c) => c.step?.id === step);
    if (column === undefined) throw new Error(`no column ${step}`);
    return column.items.map((i) => i.id);
  };

  it("reorders cards in the own column without switching the plan off its dates", async () => {
    const s = await opened(STEPS);
    const r = read(s, "step");
    expect(moved(aim(r, "c", above("a")))).toMatchObject({ intent: { t: "placeCard", item: "c", step: "now", before: "a" }, line: { row: "a", side: "before" }, say: "Moved “c”" });
    s.apply(moved(aim(r, "c", above("a"))).intent);
    expect([boardOf(s, "now"), rows(read(s, "step"))["step:now"], stepModeOf(s.view().plan)]).toEqual([["c", "a", "b"], ["c", "a", "b"], "dates"]);
  });

  it("sets the step and the place together in another column, and switches the plan", async () => {
    const s = await opened(STEPS);
    const a = moved(aim(read(s, "step"), "n", above("b")));
    expect(a).toMatchObject({ intent: { t: "placeCard", item: "n", step: "now", before: "b" }, line: { row: "b", side: "before" }, say: "“n” is now in step Now" });
    s.apply(a.intent);
    expect([boardOf(s, "now"), stepModeOf(s.view().plan)]).toEqual([["a", "n", "b", "c"], "steps"]);
  });

  it("lands an open row among the done ones of the completing step", async () => {
    const s = await opened(STEPS);
    const r = read(s, "step");
    expect(rows(r)["step:done"]).toEqual(["d1", "d2"]);
    const a = moved(aim(r, "a", below("d1")));
    expect(a).toMatchObject({ line: { row: "d2", side: "before" }, say: "“a” is now in step Done" });
    s.apply(a.intent);
    expect(boardOf(s, "done")).toEqual(["d1", "a", "d2"]);
  });

  it("never takes No step as a target and gives a row the Board does not show no place", async () => {
    const s = await opened(STEPS);
    const r = read(s, "step");
    const board = { ...r.ctx.board, columnOf: new Map([...r.ctx.board.columnOf].filter(([id]) => id !== "d1")) };
    const [first] = r.model.sections;
    const model: ListModel = { ...r.model, sections: [{ ...first, key: "step:none", of: { k: "step", step: null }, rows: ["x"] }, ...r.model.sections] };
    expect(aimRow(r.ctx, r.prefs, model, "a", on("step:none"))).toEqual({ k: "none" });
    expect(aimRow({ ...r.ctx, board }, r.prefs, r.model, "d1", above("a"))).toEqual({ k: "none" });
  });

  it("writes no rank for a drop on another step while a sort key orders the rows", async () => {
    const s = await opened(STEPS);
    const r = read(s, "step", { sort: [{ id: "name", dir: "asc" }] });
    expect(moved(aim(r, "a", above("n")))).toEqual({ k: "move", intent: { t: "toStep", items: ["a"], step: "next" }, line: null, lit: "step:next", into: null, say: "“a” is now in step Next" });
  });
});

describe("assignees", () => {
  const CREW: readonly SeedItem[] = [...SITE, { id: "n2", name: "Paint" }];

  const crew = async (given: Readonly<Record<ItemId, readonly string[]>>): Promise<{ s: PlanSession; ids: Readonly<Record<string, PersonId>> }> => {
    const s = await opened(CREW);
    ["Ada", "Noor", "Ilse"].forEach((name) => {
      const known = peopleOf(s.view().plan);
      s.apply({ t: "person", op: "add", name, initials: name.slice(0, 2).toUpperCase(), colour: "sky", after: known.length === 0 ? null : known[known.length - 1].id });
    });
    const ids = Object.fromEntries(peopleOf(s.view().plan).map((p) => [p.name, p.id]));
    Object.entries(given).forEach(([item, names]) => s.apply({ t: "assignees", item, people: names.map((n) => ids[n]) }));
    return { s, ids };
  };

  it("replaces the person dragged from, keeps everyone else, and lights the header instead of drawing a line", async () => {
    const { s, ids } = await crew({ s1: ["Ada", "Ilse"], s2: ["Noor"] });
    const r = read(s, "assignee");
    const a = moved(aim(r, "s1", above("s2")));
    expect(a).toMatchObject({ line: null, lit: `person:${ids.Noor}`, say: "“Survey” is now assigned to Noor" });
    s.apply(a.intent);
    expect([...storedAssigneesOf(s.view().plan, "s1")].sort()).toEqual([ids.Ilse, ids.Noor].sort());
  });

  it("says under whom the List shows the row when someone who stays comes first", async () => {
    const { s, ids } = await crew({ s1: ["Ada", "Noor"], s2: ["Ilse"] });
    const a = moved(aim(read(s, "assignee"), "s1", on(`person:${ids.Ilse}`)));
    expect(a.say).toBe("“Survey” is now assigned to Ilse. Noor stays, and the List shows it under Noor");
    s.apply(a.intent);
    expect(rows(read(s, "assignee"))[`person:${ids.Noor}`]).toContain("s1");
  });

  it("adds the person to an unassigned row, clears everyone on Unassigned, and does not add a person twice", async () => {
    const { s, ids } = await crew({ s1: ["Ada", "Noor"], s2: ["Noor"] });
    const r = read(s, "assignee");
    expect(moved(aim(r, "s3", above("s1")))).toMatchObject({ intent: { t: "assignees", item: "s3", people: [ids.Ada] } });
    expect(moved(aim(r, "s1", on("unassigned")))).toMatchObject({ intent: { t: "assignees", item: "s1", people: [] }, say: "“Survey” is now unassigned" });
    expect(moved(aim(r, "s1", above("s2")))).toMatchObject({ intent: { t: "assignees", item: "s1", people: [ids.Noor] } });
  });

  it("takes a row from a former person, and is no target itself", async () => {
    const t = await testSession(CREW);
    sessions.push(t.session);
    t.session.apply({ t: "person", op: "add", name: "Dana", initials: "DA", colour: "sky", after: null });
    t.session.apply({ t: "person", op: "add", name: "Ilse", initials: "IL", colour: "sky", after: null });
    const [ilse, dana] = ["Ilse", "Dana"].map((n) => peopleOf(t.session.view().plan).find((p) => p.name === n)?.id ?? "");
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    phone.session.apply({ t: "assign", items: ["s1"], person: dana });
    t.session.apply({ t: "assign", items: ["s2"], person: ilse });
    t.session.apply({ t: "person", op: "remove", person: dana, to: null });
    phone.sync();
    const r = read(t.session, "assignee");
    expect(Object.keys(rows(r))).toContain(`former:${dana}`);
    expect(moved(aim(r, "s1", above("s2")))).toMatchObject({ intent: { t: "assignees", item: "s1", people: [ilse] }, say: "“Survey” is now assigned to Ilse" });
    expect(aim(r, "s2", on(`former:${dana}`))).toEqual({ k: "none" });
  });

  it("draws a line only beside a row of the same group, inside the own section", async () => {
    const { s } = await crew({});
    const r = read(s, "assignee");
    expect(rows(r).unassigned).toEqual(["s1", "s2", "s3", "d1", "d2", "n1", "n2"]);
    expect(moved(aim(r, "s1", below("s3")))).toMatchObject({ intent: place("s1", "S", "s3"), line: { row: "d1", side: "before" }, lit: null, say: "Moved “Survey”" });
    expect(aim(r, "s1", above("d2"))).toEqual({ k: "none" });
    expect(aim(r, "s1", below("n1"))).toEqual({ k: "none" });
  });

  it("does not leave the section by keyboard while other rows stand beyond, and crosses from the last one", async () => {
    const { s, ids } = await crew({ s1: ["Ada"], s2: ["Ada"], s3: ["Noor"] });
    const r = read(s, "assignee");
    expect(moved(nudge(r, "s1", 1))).toMatchObject({ intent: place("s1", "S", "s3"), line: { row: "s2", side: "after" } });
    expect(moved(nudge(r, "s2", 1))).toMatchObject({ intent: { t: "assignees", item: "s2", people: [ids.Noor] } });
    expect(nudge(r, "s1", -1)).toEqual({ k: "none" });
  });
});

describe("with a sort key", () => {
  const sort: ListPrefs["sort"] = [{ id: "start", dir: "asc" }];

  it("refuses the own section in every grouping", async () => {
    const s = await opened(SITE);
    (["outline", "step", "assignee", "none"] as const).forEach((group) => {
      const r = read(s, group, { sort });
      expect([group, aim(r, "s1", above("s2")), aim(r, "s1", above("s1")), nudge(r, "s1", 1)]).toEqual([group, ...Array.from({ length: 3 }, () => ({ k: "sorted" }))]);
    });
  });

  it("still changes the task in another section, lights the header and names no place", async () => {
    const s = await opened(SITE);
    const a = moved(aim(read(s, "outline", { sort }), "s1", above("d1")));
    expect(a).toEqual({ k: "move", intent: place("s1", "D", "d2"), line: null, lit: "outline:D", into: null, say: "“Survey” is now in group Dome" });
    s.apply(a.intent);
    expect(rows(read(s, "outline", { sort }))["outline:D"]).toEqual(["s1", "d1", "d2"]);
  });
});

describe("Alt and an arrow", () => {
  it("moves one visible row, and over a border to the near end of the next section", async () => {
    const r = read(await opened(SITE), "outline");
    expect(moved(nudge(r, "s1", 1)).intent).toEqual(place("s1", "S", "s2"));
    expect(moved(nudge(r, "s3", -1)).intent).toEqual(place("s3", "S", "s1"));
    expect(moved(nudge(r, "s3", 1))).toMatchObject({ intent: place("s3", "D", null), line: { row: "d1", side: "before" } });
    expect(moved(nudge(r, "d1", -1))).toMatchObject({ intent: place("d1", "S", "s3"), line: { row: "s3", side: "after" } });
    expect([nudge(r, "s1", -1), nudge(r, "n1", 1)]).toEqual([{ k: "none" }, { k: "none" }]);
  });

  it("crosses steps to the near end and passes a section that takes no drop", async () => {
    const r = read(await opened([{ id: "a", name: "a", start: "2026-11-10" }, { id: "n", name: "n", horizon: "next" }, { id: "l", name: "l", horizon: "later" }]), "step");
    expect(moved(nudge(r, "a", 1)).intent).toEqual({ t: "placeCard", item: "a", step: "next", before: "n" });
    const [now, next, later] = r.model.sections;
    const blocked: ListModel = { ...r.model, sections: [now, { ...next, of: { k: "step", step: null } }, later] };
    expect(moved(nudgeRow(r.ctx, r.prefs, blocked, "a", 1)).intent).toEqual({ t: "placeCard", item: "a", step: "later", before: "l" });
  });

  it("changes group in place when nothing is grouped", async () => {
    const r = read(await opened(SITE), "none");
    expect(moved(nudge(r, "s1", 1)).intent).toEqual(place("s1", "S", "s2"));
    expect(moved(nudge(r, "d1", -1))).toMatchObject({ intent: place("d1", "S", "s2"), say: "“Shell” is now in group Site" });
  });
});

describe("ghost rows", () => {
  it("cannot be moved and are never an anchor", async () => {
    const { t, p } = await deleteClash();
    sessions.push(t.session, p.session);
    const s = t.session;
    const r = read(s, "none");
    const [ghost] = [...r.ctx.ghosts];
    if (ghost === undefined) throw new Error("the fixture holds no ghost");
    const live = r.model.order.filter((id) => !r.ctx.ghosts.has(id));
    expect([aim(r, ghost, above(live[0])), nudge(r, ghost, 1)]).toEqual([{ k: "none" }, { k: "none" }]);
    const spots = live.flatMap((id) => [aim(r, id, above(ghost)), aim(r, id, below(ghost))]);
    expect(spots.flatMap((a) => (a.k === "move" && a.intent.t === "place" ? [a.intent.parent] : [])).every((p) => p === null || s.view().plan.items.get(p)?.trashed === false)).toBe(true);
  });

  it("take the place from the nearest live row, never from the deleted group they came from", async () => {
    const t = await testSession([
      { id: "G", name: "Gone", kind: "group" },
      { id: "x", name: "x", parent: "G", start: "2026-11-10" },
      { id: "b", name: "b", start: "2026-11-11" },
      { id: "c", name: "c", start: "2026-11-12" },
    ]);
    const phone = await t.peer("iphone");
    sessions.push(t.session, phone.session);
    t.session.apply({ t: "trash", items: ["G"] });
    phone.session.apply({ t: "rename", item: "x", name: "Renamed" });
    phone.sync();
    const r = read(t.session, "none");
    expect([r.model.order, r.ctx.ghosts.has("x"), r.ctx.ghosts.has("b")]).toEqual([["x", "b", "c"], true, false]);
    [above("x"), below("x"), above("b")].forEach((spot) => expect(moved(aim(r, "c", spot))).toMatchObject({ intent: place("c", null, "G"), line: { row: "b", side: "before" }, say: "Moved “c”" }));
  });
});

describe("several rows at once", () => {
  const people = async (s: PlanSession, ...names: readonly string[]): Promise<Record<string, PersonId>> => {
    names.forEach((name) => s.apply({ t: "person", op: "add", name, initials: name.slice(0, 2).toUpperCase(), colour: "sky", after: null }));
    return Object.fromEntries(peopleOf(s.view().plan).map((p) => [p.name, p.id]));
  };

  it("go into the group pointed at, on its header or any of its rows, without a line", async () => {
    const r = read(await opened(SITE), "outline");
    const intoDome = { k: "set", edit: { t: "group", group: "D" }, lit: "outline:D" };
    [on("outline:D"), above("d1"), below("d2")].forEach((spot) => expect(aimSet(r, ["s1", "s3", "n1"], spot)).toEqual(intoDome));
    expect(aimSet(r, ["s1", "s3"], above("n1"))).toMatchObject({ k: "set", edit: { t: "group", group: null } });
  });

  it("do nothing in the dragged row's own section, sorted or not, and in one flat list", async () => {
    const s = await opened(SITE);
    const r = read(s, "outline");
    [on("outline:S"), above("s2"), below("s3")].forEach((spot) => expect(aimSet(r, ["s1", "d1"], spot)).toEqual({ k: "none" }));
    expect(aimSet(read(s, "outline", { sort: [{ id: "start", dir: "asc" }] }), ["s1", "s2"], above("s3"))).toEqual({ k: "none" });
    expect(aimSet(read(s, "none"), ["s1", "s2"], above("d1"))).toEqual({ k: "none" });
  });

  it("take the step pointed at", async () => {
    const s = await opened(SITE);
    s.apply({ t: "toStep", items: ["d1"], step: "next" });
    expect(aimSet(read(s, "step"), ["s1", "s2"], above("d1"))).toEqual({ k: "set", edit: { t: "step", step: "next" }, lit: "step:next" });
  });

  it("swap the person each row stands under for the one pointed at, and keep everyone else", async () => {
    const s = await opened(SITE);
    const { Mara, Noor, Ilse } = await people(s, "Mara", "Noor", "Ilse");
    s.apply({ t: "assignees", item: "s1", people: [Mara] });
    s.apply({ t: "assignees", item: "s2", people: [Noor] });
    s.apply({ t: "assignees", item: "d2", people: [Ilse] });
    const r = read(s, "assignee");
    expect(aimSet(r, ["s1", "s2", "n1"], below("d2"))).toEqual({
      k: "set",
      edit: {
        t: "people",
        person: Ilse,
        sets: [
          { item: "s1", people: [Ilse] },
          { item: "s2", people: [Ilse] },
          { item: "n1", people: [Ilse] },
        ],
      },
      lit: `person:${Ilse}`,
    });
    s.apply({ t: "assignees", item: "s1", people: [Mara, Noor] });
    const both = read(s, "assignee");
    const under = both.model.sections.find((x) => x.rows.includes("s1"))?.of;
    const kept = under?.k === "person" && under.person === Mara ? Noor : Mara;
    expect(aimSet(both, ["s1", "n1"], on(`person:${Ilse}`))).toMatchObject({ edit: { sets: [{ item: "s1", people: [kept, Ilse] }, { item: "n1", people: [Ilse] }] } });
    expect(aimSet(r, ["s1", "s2"], on("unassigned"))).toEqual({ k: "set", edit: { t: "nobody" }, lit: "unassigned" });
  });
});

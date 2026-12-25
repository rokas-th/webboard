import { afterEach, describe, expect, it, vi } from "vitest";
import type { PlanSession } from "../../store/session";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { addAtOf, lostText, withAddSections } from "./addPlaces";
import { rowContext, type RowContext } from "./columns";
import { listModel, type ListSection } from "./model";
import { DEFAULT_LIST_PREFS, type GroupBy } from "./prefs";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (seed: readonly SeedItem[]): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return t;
};

const ctxOf = (t: TestSession): RowContext => rowContext(t.session.view(), () => "", null, null);

const live = (ctx: RowContext, group: GroupBy): readonly ListSection[] => listModel(ctx, { ...DEFAULT_LIST_PREFS, group }, { filter: null, kept: null, search: null }).sections;

const shape = (sections: readonly ListSection[]): [string, string, number][] => sections.map((s) => [s.key, s.title, s.rows.length]);

const SEED: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "a", name: "Survey", parent: "S" },
  { id: "E", name: "Dome", kind: "group" },
  { id: "O", name: "Optics", kind: "group" },
  { id: "I", name: "Mirror", kind: "group", parent: "O" },
  { id: "b", name: "Coat", parent: "I" },
  { id: "n", name: "Permit" },
];

describe("withAddSections", () => {
  it("gives an empty group its place in the outline, and none to a group of subgroups", async () => {
    const ctx = ctxOf(await made(SEED));
    expect(shape(withAddSections(ctx, "outline", live(ctx, "outline"), true))).toEqual([
      ["outline:S", "Site", 1],
      ["outline:E", "Dome", 0],
      ["outline:I", "Optics › Mirror", 1],
      ["outline:none", "Not in a group", 1],
    ]);
  });

  it("counts a group whose tasks are all in the Trash as empty", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "trash", items: ["a"] });
    const ctx = ctxOf(t);
    expect(shape(withAddSections(ctx, "outline", live(ctx, "outline"), true))[0]).toEqual(["outline:S", "Site", 0]);
  });

  it("gives no heading to an empty group in the Trash that a delete choice still lists", async () => {
    const t = await made([
      { id: "S", name: "Site", kind: "group" },
      { id: "a", name: "Survey", parent: "S", start: "2026-11-10" },
    ]);
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    t.session.apply({ t: "trash", items: ["S"] });
    peer.session.apply({ t: "place", item: "a", parent: null, after: null });
    peer.sync();
    const ctx = ctxOf(t);
    expect([...ctx.ghosts]).toEqual(["S"]);
    expect(shape(withAddSections(ctx, "outline", live(ctx, "outline"), true))).toEqual([["outline:none", "Not in a group", 1]]);
  });

  it("adds nothing under a filter, nor by step or person", async () => {
    const ctx = ctxOf(await made(SEED));
    expect(shape(withAddSections(ctx, "outline", live(ctx, "outline"), false)).map(([key]) => key)).toEqual(["outline:S", "outline:I", "outline:none"]);
    (["step", "assignee", "none"] as const).forEach((group) => expect(withAddSections(ctx, group, live(ctx, group), true)).toEqual(live(ctx, group)));
  });

  it("gives an empty plan one section without a heading", async () => {
    const ctx = ctxOf(await made([]));
    (["outline", "step", "assignee", "none"] as const).forEach((group) => expect(shape(withAddSections(ctx, group, live(ctx, group), true))).toEqual([[group === "outline" ? "outline:none" : "all", "", 0]]));
  });
});

describe("addAtOf", () => {
  it("names where a new task of each section goes, and no place without a step or for a former person", async () => {
    const t = await made(SEED);
    const ada = "ada00000001";
    t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "cyan", after: null });
    const ctx = ctxOf(t);
    const [person] = ctx.view.people.people;
    const [step] = ctx.board.steps;
    expect(addAtOf(ctx, { k: "group", group: "S" })).toEqual({ k: "group", group: "S" });
    expect(addAtOf(ctx, { k: "group", group: null })).toEqual({ k: "group", group: null });
    expect(addAtOf(ctx, { k: "step", step: step.id })).toEqual({ k: "step", step: step.id });
    expect(addAtOf(ctx, { k: "person", person: person.id })).toEqual({ k: "person", person: person.id });
    expect(addAtOf(ctx, { k: "unassigned" })).toEqual({ k: "unassigned" });
    expect(addAtOf(ctx, { k: "all" })).toEqual({ k: "all" });
    expect([addAtOf(ctx, { k: "step", step: null }), addAtOf(ctx, { k: "former", person: ada })]).toEqual([null, null]);
  });

  it("names no place in a group in the Trash, nor for a step or person the plan no longer has", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "trash", items: ["S"] });
    const ctx = ctxOf(t);
    expect([addAtOf(ctx, { k: "group", group: "S" }), addAtOf(ctx, { k: "step", step: "gone0000001" }), addAtOf(ctx, { k: "person", person: "gone0000001" })]).toEqual([null, null, null]);
  });
});

describe("lostText", () => {
  it("says what is gone and what was not added, and nothing while the place is there", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "trash", items: ["S"] });
    const ctx = ctxOf(t);
    expect(lostText(ctx, { k: "group", group: "S" }, "Coat")).toBe("The group is gone. Not added: “Coat”");
    expect(lostText(ctx, { k: "step", step: "gone0000001" }, "Coat")).toBe("The step is gone. Not added: “Coat”");
    expect(lostText(ctx, { k: "person", person: "gone0000001" }, "Coat")).toBe("The person is no longer in the plan. Not added: “Coat”");
    expect([lostText(ctx, { k: "group", group: "E" }, "Coat"), lostText(ctx, { k: "all" }, "Coat"), lostText(ctx, { k: "unassigned" }, "Coat")]).toEqual([null, null, null]);
  });
});

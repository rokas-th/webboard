import { afterEach, describe, expect, it, vi } from "vitest";
import type { Built } from "../actions/intents";
import type { PlanSession } from "../store/session";
import { fs, testSession, type SeedItem } from "../test/session";
import { uiState } from "../test/ui";
import { clearToasts } from "../design/ui/Toast";
import { duplicatedItem, duplicateRow } from "./duplicate";
import { BLANK_FILTER } from "./filter/filter";
import type { Viewer } from "./filter/show";
import { BLANK_RECORD, writeFilter } from "./filter/store";
import { runWith } from "./run";
import type { UiState } from "./state";

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  clearToasts();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const UI = uiState();

const SEED: readonly SeedItem[] = [
  { id: "g1", name: "Group", kind: "group" },
  { id: "a", name: "A", parent: "g1", start: "2026-11-10", dur: 3 },
  { id: "b", name: "B", parent: "g1", start: "2026-11-13", dur: 2, deps: [fs("a")] },
  { id: "u", name: "Unscheduled" },
];

const setup = async () => {
  const t = await testSession(SEED);
  sessions.push(t.session);
  const r = runWith(t.session, vi.fn());
  const setUi = vi.fn<(p: Partial<UiState>) => void>();
  return { session: t.session, run: r.run, setUi };
};

const nameOf = (s: PlanSession, id: string): string => {
  const it = s.view().plan.items.get(id);
  if (it === undefined) throw new Error(`no item ${id}`);
  return it.name;
};

const NOBODY: Viewer = { me: null, week: 1 };

describe("duplicateRow (product-7)", () => {
  it("selects and follows the copy on the timeline, without naming it", async () => {
    const { session, run, setUi } = await setup();
    duplicateRow(run, () => session.view(), UI, setUi, NOBODY, "a");
    expect(setUi).toHaveBeenCalledTimes(1);
    const patch = setUi.mock.calls[0][0];
    expect(Object.keys(patch).sort()).toEqual(["follow", "kept", "selected"]);
    const copy = patch.selected;
    if (typeof copy !== "string") throw new Error("no copy selected");
    expect(patch.follow).toBe(copy);
    expect(nameOf(session, copy)).toBe("A copy");
  });

  it("only selects in the List and Board views", async () => {
    const { session, run, setUi } = await setup();
    duplicateRow(run, () => session.view(), { ...UI, view: "list" }, setUi, NOBODY, "a");
    duplicateRow(run, () => session.view(), { ...UI, view: "board" }, setUi, NOBODY, "b");
    expect(setUi.mock.calls.map((c) => Object.keys(c[0]))).toEqual([["selected", "kept"], ["selected", "kept"]]);
  });

  it("does not follow a copy the timeline has no row for: unscheduled, or under a collapsed group", async () => {
    const { session, run, setUi } = await setup();
    duplicateRow(run, () => session.view(), UI, setUi, NOBODY, "u");
    duplicateRow(run, () => session.view(), { ...UI, collapsed: new Set(["g1"]) }, setUi, NOBODY, "a");
    expect(setUi.mock.calls.map((c) => Object.keys(c[0]))).toEqual([["selected", "kept"], ["selected", "kept"]]);
  });

  it("keeps a copy that does not fit the filter in view in every tab, and follows it on the Timeline", async () => {
    const { session, run, setUi } = await setup();
    writeFilter(window.localStorage, session.view().plan.id, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, values: [{ f: "kind", v: "milestone" }] } });
    duplicateRow(run, () => session.view(), { ...UI, view: "list" }, setUi, NOBODY, "a");
    duplicateRow(run, () => session.view(), { ...UI, view: "board" }, setUi, NOBODY, "a");
    duplicateRow(run, () => session.view(), UI, setUi, NOBODY, "a");
    const calls = setUi.mock.calls.map((c) => c[0]);
    expect(calls.map((c) => [c.kept === c.selected, typeof c.kept, c.follow === c.selected])).toEqual([[true, "string", false], [true, "string", false], [true, "string", true]]);
    window.localStorage.clear();
  });

  it("sets nothing when the duplicate is refused", async () => {
    const { session, run, setUi } = await setup();
    run({ t: "trash", items: ["a"] });
    duplicateRow(run, () => session.view(), UI, setUi, NOBODY, "a");
    expect(setUi).not.toHaveBeenCalled();
  });

  it("takes the copy from the first new note and throws on a build without one", () => {
    const built = (newNotes: readonly string[]): Built => ({
      action: { id: "x", dev: "d", ses: "s", at: 0, par: [], lbl: "x", w: [] },
      newNotes,
      toast: "x.",
      sentences: [],
      preview: { itemsChanged: 0, endsChanged: 0, movedLater: 0, stopped: [], conflictsAfter: 0, kept: [] },
    });
    expect(duplicatedItem(built(["c1", "c2"]))).toBe("c1");
    expect(() => duplicatedItem(built([]))).toThrow("Duplicate: “x” made no copy");
  });
});

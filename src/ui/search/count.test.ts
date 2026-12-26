import { afterEach, describe, expect, it, vi } from "vitest";
import { projectBoard } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { ALL_SHOWN, BLANK_FILTER, filterMatcher } from "../filter/filter";
import { rowContext, type NoteText } from "../list/columns";
import type { ViewKind } from "../state";
import { searchCount } from "./count";
import { planMatcher } from "./match";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Dome works", kind: "group" },
  { id: "a", name: "Pour", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "m", name: "Dome set", kind: "milestone", start: "2026-11-20" },
  { id: "b", name: "Bolts", start: "2026-11-12", dur: 1 },
  { id: "d", name: "Done dome", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
  { id: "u", name: "Unscheduled dome", horizon: "next" },
];

const made = async (): Promise<{ t: TestSession; notes: NoteText }> => {
  const t = await testSession(SEED);
  sessions.push(t.session);
  return { t, notes: (id) => t.session.note(id).toString() };
};

describe("searchCount", () => {
  it("is null without a query", async () => {
    const { t, notes } = await made();
    const v = t.session.view();
    expect(searchCount(v, "list", { ...ALL_SHOWN, search: planMatcher(v, notes, " ") })).toBeNull();
  });

  it("counts the List's matches among the tasks its filter fits, without a kept one", async () => {
    const { t, notes } = await made();
    const v = t.session.view();
    const search = planMatcher(v, notes, "dome");
    expect(searchCount(v, "list", { ...ALL_SHOWN, search })).toEqual({ shown: 4, total: 5 });
    const filter = filterMatcher(rowContext(v, notes, null, null), { ...BLANK_FILTER, only: "open" }, 1);
    expect(searchCount(v, "list", { filter, kept: "d", search })).toEqual({ shown: 3, total: 4 });
  });

  it("counts the Timeline's live tasks and milestones, unscheduled ones and those in a collapsed group included, without groups", async () => {
    const { t, notes } = await made();
    const counted = () => {
      const v = t.session.view();
      return searchCount(v, "timeline", { ...ALL_SHOWN, search: planMatcher(v, notes, "dome") });
    };
    expect(counted()).toEqual({ shown: 4, total: 5 });
    t.session.apply({ t: "trash", items: ["m"] });
    expect(counted()).toEqual({ shown: 3, total: 4 });
  });

  it("counts a group without tasks on the Timeline, where it is lit and Return goes to it", async () => {
    const t = await testSession([
      { id: "e", name: "Crane yard", kind: "group" },
      { id: "n", name: "Crane store", kind: "group", parent: "e" },
      { id: "g", name: "Dome", kind: "group" },
      { id: "a", name: "Pour", parent: "g", start: "2026-11-10" },
    ]);
    sessions.push(t.session);
    const v = t.session.view();
    const counted = (tab: ViewKind, query: string) => searchCount(v, tab, { ...ALL_SHOWN, search: planMatcher(v, (id) => t.session.note(id).toString(), query) });
    expect(counted("timeline", "crane")).toEqual({ shown: 2, total: 3 });
    expect(counted("timeline", "dome")).toEqual({ shown: 1, total: 3 });
    expect(counted("list", "crane")).toEqual({ shown: 0, total: 1 });
  });

  it("counts a deleted row that waits for a choice on the Timeline, where it is still drawn", async () => {
    const { t, notes } = await made();
    t.session.apply({ t: "trash", items: ["a"] });
    const v = t.session.view();
    const waiting: PlanView = { ...v, choices: [{ kind: "delete", items: ["a"] } as unknown as PlanView["choices"][number]] };
    expect(searchCount(waiting, "timeline", { ...ALL_SHOWN, search: planMatcher(waiting, notes, "pour") })).toEqual({ shown: 1, total: 6 });
    expect(searchCount(v, "timeline", { ...ALL_SHOWN, search: planMatcher(v, notes, "pour") })).toEqual({ shown: 0, total: 5 });
  });

  it("counts the Board's cards among its column keys", async () => {
    const { t, notes } = await made();
    const v = t.session.view();
    const keys = [...projectBoard(v.plan, v.derived).columnOf.keys()];
    const match = planMatcher(v, notes, "dome");
    if (match === null) throw new Error("no matcher");
    expect(searchCount(v, "board", { ...ALL_SHOWN, search: match })).toEqual({ shown: keys.filter(match).length, total: keys.length });
    expect(keys.filter(match).length).toBeGreaterThan(0);
  });
});

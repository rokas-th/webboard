import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { ItemId } from "../../domain/model";
import type { PlanSession } from "../../store/session";
import { fs, testSession, type SeedItem, type TestSession } from "../../test/session";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { runWith } from "../run";
import { runBulk, type BulkEdit } from "./bulkRun";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const toasts = vi.hoisted(() => ({ said: [] as string[], bad: [] as string[] }));

vi.mock("../../design/ui/Toast", async (importOriginal) => {
  const m = await importOriginal<typeof import("../../design/ui/Toast")>();
  return {
    ...m,
    toast: (text: string, kind?: string) => (kind === "bad" ? toasts.bad : toasts.said).push(text),
    toastWithAction: (text: string) => {
      toasts.said.push(text);
      return () => undefined;
    },
  };
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Pour footings", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "b", name: "Raise walls", parent: "g", start: "2026-11-12", dur: 2, deps: [fs("a")] },
  { id: "h", name: "Opening", kind: "group" },
  { id: "c", name: "Order glass", start: "2026-11-16", dur: 1 },
  { id: "u", name: "Plan opening", horizon: "next" },
  { id: "v", name: "Print posters", horizon: "next" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  toasts.said.length = 0;
  toasts.bad.length = 0;
});

afterEach(async () => {
  clearToasts();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (seed = SEED): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return t;
};

const edit = (t: TestSession, ids: readonly ItemId[], e: BulkEdit): { said: string[]; bad: string[]; applied: boolean } => {
  toasts.said.length = 0;
  toasts.bad.length = 0;
  const built = runBulk(t.session, runWith(t.session, () => undefined).run, ids, e);
  return { said: [...toasts.said], bad: [...toasts.bad], applied: built !== null };
};

const person = (t: TestSession, name: string): string => {
  t.session.apply({ t: "person", op: "add", name, initials: "AB", colour: "cyan", after: null });
  const found = t.session.view().people.people.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no person ${name}`);
  return found.id;
};

describe("runBulk", () => {
  it("moves dates once, names the dependents and what was left out, and is one undo step", async () => {
    const t = await made();
    expect(edit(t, ["a", "u"], { t: "move", days: 5 })).toEqual({
      said: ["1 task moved 1 week later; 1 dependent item moved. “Plan opening” was left out: it has no dates."],
      bad: [],
      applied: true,
    });
    t.session.undo();
    expect(["a", "b"].map((id) => t.session.view().plan.items.get(id)?.schedule?.start)).toEqual(["2026-11-10", "2026-11-12"]);
  });

  it("names days as the bar does, and other counts in working days", async () => {
    const t = await made();
    const said = (days: number): string => edit(t, ["c"], { t: "move", days }).said[0];
    expect([said(1), said(-1), said(10), said(-5), said(3)]).toEqual([
      "1 task moved 1 day later.",
      "1 task moved 1 day earlier.",
      "1 task moved 2 weeks later.",
      "1 task moved 1 week earlier.",
      "1 task moved 3 working days later.",
    ]);
  });

  it("counts what was left out by reason", async () => {
    const t = await made();
    expect(edit(t, ["a", "u", "v", "h"], { t: "move", days: 1 }).said[0]).toContain(". 3 were left out: 3 have no dates.");
    expect(edit(t, ["a", "c", "g"], { t: "step", step: "later" }).said[0]).toMatch(/^2 tasks set to Later\. “Site works” was left out: groups have no step\./);
  });

  it("says in red why nothing could change, without an undo step", async () => {
    const t = await made();
    const before = t.session.nextUndo();
    expect(edit(t, ["u", "v"], { t: "move", days: 1 })).toEqual({ said: [], bad: ["Nothing was changed: 2 have no dates."], applied: false });
    expect(edit(t, ["g"], { t: "step", step: "now" }).bad).toEqual(["Nothing was changed: groups have no step."]);
    expect(t.session.nextUndo()).toBe(before);
  });

  it("assigns, clears and unassigns", async () => {
    const t = await made();
    const ada = person(t, "Ada");
    expect(edit(t, ["a", "c", "g"], { t: "assign", person: ada, adding: true }).said).toEqual(["2 tasks assigned to Ada. “Site works” was left out: groups have no assignees."]);
    expect(edit(t, ["a", "c"], { t: "assign", person: ada, adding: true }).bad).toEqual(["Nothing to change."]);
    expect(edit(t, ["a"], { t: "assign", person: ada, adding: false }).said).toEqual(["1 task no longer assigned to Ada."]);
    expect(edit(t, ["a", "c"], { t: "nobody" }).said).toEqual(["1 task unassigned."]);
  });

  it("gives each task its own people, and names the one they all got", async () => {
    const t = await made();
    const ada = person(t, "Ada");
    const ben = person(t, "Ben");
    t.session.apply({ t: "assign", items: ["a", "c"], person: ada });
    const sets = [
      { item: "a", people: [ben] },
      { item: "c", people: [ben] },
    ];
    expect(edit(t, ["a", "c"], { t: "people", sets, person: ben }).said).toEqual(["2 tasks assigned to Ben."]);
    expect(["a", "c"].map((id) => t.session.view().plan.people.assignees.get(id))).toEqual([[ben], [ben]]);
    expect(edit(t, ["a"], { t: "people", sets, person: "nobody-here" })).toEqual({ said: [], bad: [STALE_CONFIRM], applied: false });
  });

  it("moves into and out of a group, and to the Trash, counting items when a group is among them", async () => {
    const t = await made();
    expect(edit(t, ["c", "u"], { t: "group", group: "g" }).said).toEqual(["2 tasks moved to Site works."]);
    expect(edit(t, ["c"], { t: "group", group: null }).said).toEqual(["1 task no longer in a group."]);
    expect(edit(t, ["g", "a", "h"], { t: "group", group: "h" }).said).toEqual(["1 item moved to Opening. “Opening” was left out: a group cannot go inside itself."]);
    expect(edit(t, ["h", "c"], { t: "trash" }).said).toEqual(["2 items moved to the Trash. Undo brings them back."]);
  });

  it("refuses a step, person or group that is gone", async () => {
    const t = await made();
    const gone: readonly BulkEdit[] = [
      { t: "step", step: "nowhere" },
      { t: "assign", person: "nobody-here", adding: true },
      { t: "group", group: "nowhere" },
    ];
    gone.forEach((e) => expect(edit(t, ["a"], e)).toEqual({ said: [], bad: [STALE_CONFIRM], applied: false }));
    t.session.apply({ t: "trash", items: ["h"] });
    expect(edit(t, ["a"], { t: "group", group: "h" }).bad).toEqual([STALE_CONFIRM]);
  });
});

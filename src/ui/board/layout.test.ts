import { afterEach, describe, expect, it, vi } from "vitest";
import type { ItemId } from "../../domain/model";
import { projectBoard, stepsOf } from "../../domain/steps";
import type { PlanView } from "../../store/doc";
import type { PlanSession } from "../../store/session";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { ALL_SHOWN, type Narrow } from "../filter/filter";
import { boardLayout, cardOrder, filterLayout, nearnessOf, phonePrefs, statusOf, unfoldFor, type BoardColumn, type BoardLayout } from "./layout";
import { EMPTY_BOARD_PREFS, type BoardPrefs } from "./prefs";
import { NO_OPEN_STEP } from "./text";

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

const SEED: SeedItem[] = [
  { name: "soon", start: "2026-11-20", dur: 2 },
  { name: "mid", start: "2026-12-15", dur: 2 },
  { name: "d1", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
  { name: "d2", start: "2026-11-03", dur: 1, status: "done", progress: 100 },
  { name: "u", horizon: "next" },
  { name: "w" },
];

const layoutOf = (view: PlanView, prefs: BoardPrefs = EMPTY_BOARD_PREFS): BoardLayout => boardLayout(view, projectBoard(view.plan, view.derived), prefs);

const shape = (c: BoardColumn): string => {
  if (c.kind === "noStep") return `noStep[${c.items.map((i) => i.id).join(",")}]`;
  if (c.kind === "step") return `${c.step.id}${c.completing ? "!" : ""}[${c.items.map((i) => i.id).join(",")}]`;
  return `${c.kind}:${c.step.id}=${c.found}`;
};

const shapes = (l: BoardLayout): string[] => l.columns.map(shape);

const searched = (search: Narrow["search"]): Narrow => ({ ...ALL_SHOWN, search });

const prefs = (hidden: readonly string[], doneOpen = false, folded: readonly string[] = []): BoardPrefs => ({ v: 2, hidden, folded, doneOpen });

const idsOf = (c: BoardColumn): string => (c.kind === "hiddenStrip" ? "" : c.items.map((i) => i.id).join(","));

describe("boardLayout", () => {
  it("lays a by-dates plan out as three columns and a Done strip of 2", async () => {
    const t = await made(SEED);
    const l = layoutOf(t.session.view());
    expect(l.mode).toBe("dates");
    expect(shapes(l)).toEqual(["now[soon]", "next[mid,u]", "later[w]", "doneStrip:done=2"]);
    expect([l.hiddenDone, l.problems, l.empty]).toEqual([0, [], null]);
  });

  it("puts No step first", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "step", op: "add", name: "QA", colour: "amber", after: "later" });
    const qa = [...t.session.view().plan.workflow.steps.keys()][0];
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    phone.session.apply({ t: "toStep", items: ["w"], step: qa });
    t.session.apply({ t: "step", op: "delete", step: qa, to: null });
    phone.sync();
    const l = layoutOf(t.session.view());
    expect(l.mode).toBe("steps");
    expect(shapes(l)).toEqual(["noStep[w]", "now[soon]", "next[mid,u]", "later[]", "doneStrip:done=2"]);
  });

  it("makes hidden steps 36 px strips, and a hidden Done a hidden strip rather than a Done strip", async () => {
    const t = await made(SEED);
    expect(shapes(layoutOf(t.session.view(), prefs(["next", "gone0000001"])))).toEqual(["now[soon]", "hiddenStrip:next=2", "later[w]", "doneStrip:done=2"]);
    expect(shapes(layoutOf(t.session.view(), prefs(["done"], true)))).toEqual(["now[soon]", "next[mid,u]", "later[w]", "hiddenStrip:done=2"]);
  });

  it("folds a step named in folded into a strip that keeps its items, after the hidden rule", async () => {
    const t = await made(SEED);
    const l = layoutOf(t.session.view(), prefs([], false, ["next", "later"]));
    expect(shapes(l)).toEqual(["now[soon]", "foldStrip:next=2", "foldStrip:later=1", "doneStrip:done=2"]);
    expect(l.columns.map(idsOf)).toEqual(["soon", "mid,u", "w", "d1,d2"]);
    expect(shapes(layoutOf(t.session.view(), prefs(["next"], false, ["next"])))).toEqual(["now[soon]", "hiddenStrip:next=2", "later[w]", "doneStrip:done=2"]);
    expect(l.empty).toBeNull();
  });

  it("never folds the completing step: today's Done rule decides it", async () => {
    const t = await made(SEED);
    expect(shapes(layoutOf(t.session.view(), prefs([], true, ["done"])))).toEqual(["now[soon]", "next[mid,u]", "later[w]", "done![d1,d2]"]);
    expect(shapes(layoutOf(t.session.view(), prefs([], false, ["done"])))).toEqual(["now[soon]", "next[mid,u]", "later[w]", "doneStrip:done=2"]);
  });

  it("opens Done into a full column with doneOpen", async () => {
    const t = await made(SEED);
    expect(shapes(layoutOf(t.session.view(), prefs([], true)))).toEqual(["now[soon]", "next[mid,u]", "later[w]", "done![d1,d2]"]);
  });

  it("keeps Done expanded while it holds open items, open cards first, and reports them", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "toStep", items: ["w"], step: "done" });
    t.session.apply({ t: "step", op: "completes", step: "later", completes: true });
    t.session.apply({ t: "schedule", item: "w", set: { status: "todo", progress: 0 } });
    const l = layoutOf(t.session.view());
    expect(shapes(l)).toEqual(["now[soon]", "next[mid,u]", "later![w,d1,d2]", "done[]"]);
    expect(l.problems).toEqual(["“Later” completes items but holds 1 item that is not done."]);
  });

  it("counts done items as hidden when no step completes, and names the problems in order", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "step", op: "completes", step: "done", completes: false });
    const none = layoutOf(t.session.view());
    expect(shapes(none)).toEqual(["now[soon]", "next[mid,u]", "later[w]", "done[]"]);
    expect([none.hiddenDone, none.problems]).toEqual([2, []]);
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    t.session.apply({ t: "step", op: "rename", step: "later", name: "Review" });
    t.session.apply({ t: "step", op: "completes", step: "done", completes: true });
    phone.session.apply({ t: "step", op: "rename", step: "now", name: "Review" });
    phone.session.apply({ t: "step", op: "add", name: "Shipped", colour: "sky", after: "done" });
    const shipped = stepsOf(phone.session.view().plan).find((s) => s.name === "Shipped");
    if (shipped === undefined) throw new Error("no Shipped");
    phone.session.apply({ t: "step", op: "completes", step: shipped.id, completes: true });
    phone.sync();
    const both = layoutOf(t.session.view());
    expect(both.problems).toEqual(["Several steps complete items: “Done”, “Shipped”. Only “Done” does; clear Completes items on the others.", "More than one step is named “Review”. Rename one."]);
  });

  it("names the reason when every live step completes, with the done count", async () => {
    const t = await made([{ name: "d1", start: "2026-11-02", dur: 1, status: "done", progress: 100 }]);
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    phone.session.apply({ t: "step", op: "delete", step: "now", to: null });
    phone.session.apply({ t: "step", op: "delete", step: "next", to: null });
    t.session.apply({ t: "step", op: "delete", step: "later", to: "done" });
    phone.sync();
    const l = layoutOf(t.session.view());
    expect(shapes(l)).toEqual(["doneStrip:done=1"]);
    expect(l.empty).toBe(`${NO_OPEN_STEP} 1 done item is hidden.`);
  });
});

describe("cardOrder", () => {
  it("lists the cards of No step, the full columns and the Done and folded strips, left to right and top to bottom, never a hidden strip", async () => {
    const t = await made(SEED);
    expect(cardOrder(layoutOf(t.session.view()), "desk")).toEqual(["soon", "mid", "u", "w", "d1", "d2"]);
    expect(cardOrder(layoutOf(t.session.view(), prefs(["next"], true)), "desk")).toEqual(["soon", "w", "d1", "d2"]);
    expect(cardOrder(layoutOf(t.session.view(), prefs(["now"], false, ["next"])), "desk")).toEqual(["mid", "u", "w", "d1", "d2"]);
  });

  it("filters the strips' cards by the search like the others", async () => {
    const t = await made(SEED);
    const match = (id: string): boolean => id === "u" || id === "d2" || id === "soon";
    expect(cardOrder(filterLayout(layoutOf(t.session.view(), prefs([], false, ["next"])), searched(match)), "desk")).toEqual(["soon", "u", "d2"]);
  });

  it("leaves the strips out on the phone, as before", async () => {
    const t = await made(SEED);
    expect(cardOrder(layoutOf(t.session.view()), "phone")).toEqual(["soon", "mid", "u", "w"]);
    expect(() => cardOrder(layoutOf(t.session.view(), prefs([], false, ["next"])), "phone")).toThrow(/phone/);
  });
});

describe("phonePrefs", () => {
  it("drops folded so a folded step is a normal page on the phone, and keeps the rest", () => {
    expect(phonePrefs({ v: 2, hidden: ["a"], folded: ["b"], doneOpen: true })).toEqual({ v: 2, hidden: ["a"], folded: [], doneOpen: true });
  });
});

describe("unfoldFor", () => {
  it("opens Done for an item in the Done strip, takes a folded step out of folded, and is null for an open or hidden column", async () => {
    const t = await made(SEED);
    const p = prefs(["now"], false, ["next", "later"]);
    const l = layoutOf(t.session.view(), p);
    expect(unfoldFor(l, p, "d1")).toEqual({ ...p, doneOpen: true });
    expect(unfoldFor(l, p, "u")).toEqual({ ...p, folded: ["later"] });
    expect(unfoldFor(l, p, "soon")).toBeNull();
    const open = layoutOf(t.session.view(), prefs([], true));
    expect(unfoldFor(open, prefs([], true), "w")).toBeNull();
  });
});

describe("filterLayout", () => {
  const shownOf = (c: BoardColumn): string => (c.kind === "noStep" || c.kind === "step" ? c.shown.map((i) => i.id).join(",") : `${c.kind}=${c.found}`);

  it("is the layout itself without a matcher", async () => {
    const t = await made(SEED);
    const l = layoutOf(t.session.view());
    expect(filterLayout(l, ALL_SHOWN)).toBe(l);
    expect(l.columns.map(shownOf)).toEqual(["soon", "mid,u", "w", "doneStrip=2"]);
  });

  it("drops the cards that do not match from what is shown, keeps every column's items, and orders only the shown cards", async () => {
    const t = await made(SEED);
    const l = filterLayout(layoutOf(t.session.view(), prefs([], true)), searched((id) => id === "u" || id === "d2"));
    expect(l.columns.map(shownOf)).toEqual(["", "u", "", "d2"]);
    expect(shapes(l)).toEqual(["now[soon]", "next[mid,u]", "later[w]", "done![d1,d2]"]);
    expect(cardOrder(l, "desk")).toEqual(["u", "d2"]);
  });

  it("counts only the matches in the Done, folded and hidden strips, and folds and unfolds no column", async () => {
    const t = await made(SEED);
    const p = prefs(["next"], false, ["now", "later"]);
    const all = layoutOf(t.session.view(), p);
    expect(all.columns.map(shownOf)).toEqual(["foldStrip=1", "hiddenStrip=2", "foldStrip=1", "doneStrip=2"]);
    expect(filterLayout(all, searched((id) => id === "u" || id === "d2" || id === "w")).columns.map(shownOf)).toEqual(["foldStrip=0", "hiddenStrip=1", "foldStrip=1", "doneStrip=1"]);
    expect(filterLayout(all, searched(() => false)).columns.map(shownOf)).toEqual(["foldStrip=0", "hiddenStrip=0", "foldStrip=0", "doneStrip=0"]);
  });

  it("keeps three sets per column: every card, those the filter fits, and those the search leaves of them", async () => {
    const t = await made(SEED);
    const l = filterLayout(layoutOf(t.session.view(), prefs(["later"], true)), { filter: (id) => id !== "mid" && id !== "d1", kept: null, search: (id) => id !== "u" });
    const ids = (items: readonly { id: string }[]): string => items.map((i) => i.id).join(",");
    expect(l.columns.map((c) => [ids(c.items), ids(c.fits), ids(c.shown), c.found])).toEqual([
      ["soon", "soon", "soon", 1],
      ["mid,u", "u", "", 0],
      ["w", "w", "w", 1],
      ["d1,d2", "d2", "d2", 1],
    ]);
  });

  it("shows a kept card the filter does not fit, without counting it, while the search still hides it", async () => {
    const t = await made(SEED);
    const all = layoutOf(t.session.view(), prefs([], false, ["later"]));
    const of = (narrow: Narrow): [string, number, number][] => filterLayout(all, narrow).columns.map((c) => [c.shown.map((i) => i.id).join(","), c.fits.length, c.found]);
    const filter = (id: string): boolean => id === "soon";
    expect(of({ filter, kept: "mid", search: null })).toEqual([["soon", 1, 1], ["mid", 0, 0], ["", 0, 0], ["", 0, 0]]);
    expect(of({ filter, kept: "w", search: null })[2]).toEqual(["w", 0, 0]);
    expect(of({ filter, kept: "mid", search: () => false })[1]).toEqual(["", 0, 0]);
  });

  it("counts of the done items without a column only those the filter fits, and not by the search", async () => {
    const t = await made(SEED);
    t.session.apply({ t: "step", op: "rename", step: "next", name: "Review" });
    t.session.apply({ t: "step", op: "completes", step: "done", completes: false });
    const all = layoutOf(t.session.view());
    expect([all.hiddenDone, filterLayout(all, { filter: (id) => id === "d2", kept: null, search: null }).hiddenDone, filterLayout(all, searched(() => false)).hiddenDone]).toEqual([2, 1, 2]);
  });
});

describe("nearnessOf", () => {
  const near = async (seed: readonly SeedItem[], steps: boolean): Promise<(id: ItemId) => unknown> => {
    const t = await made(seed);
    if (steps) t.session.apply({ t: "step", op: "rename", step: "next", name: "Review" });
    const view = t.session.view();
    const mode = projectBoard(view.plan, view.derived).mode;
    return (id) => {
      const item = view.plan.items.get(id);
      if (item === undefined) throw new Error("no item " + id);
      return nearnessOf(view, mode, item);
    };
  };

  const SOON: SeedItem[] = [
    { name: "d1", start: "2026-11-10", dur: 2 },
    { name: "d7", start: "2026-11-16", dur: 2 },
    { name: "d8", start: "2026-11-17", dur: 2 },
    { name: "doing", start: "2026-11-10", dur: 2, status: "doing", progress: 10 },
    { name: "late", start: "2026-11-02", dur: 2 },
    { name: "done", start: "2026-11-10", dur: 1, status: "done", progress: 100 },
    { name: "undated" },
  ];

  it("says starts in 1 and 7 days, nothing at 8, late when late, and nothing for doing, done or undated items", async () => {
    const of = await near(SOON, true);
    expect(["d1", "d7", "d8", "doing", "late", "done", "undated"].map(of)).toEqual([
      { kind: "soon", days: 1 },
      { kind: "soon", days: 7 },
      null,
      null,
      { kind: "late" },
      null,
      null,
    ]);
  });

  it("says nothing by dates", async () => {
    const of = await near(SOON, false);
    expect(["d1", "late"].map(of)).toEqual([null, null]);
  });
});

describe("statusOf", () => {
  it("reads an item's status and throws for an item the derivation has none for", async () => {
    const t = await made(SEED);
    const view = t.session.view();
    expect([statusOf(view, "d1"), statusOf(view, "w")]).toEqual(["done", "todo"]);
    expect(() => statusOf(view, "nope")).toThrow("Board: item nope has no status");
  });
});

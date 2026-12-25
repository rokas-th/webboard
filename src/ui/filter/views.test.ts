import { describe, expect, it } from "vitest";
import { Refused } from "../../actions/intents";
import { BLANK_FILTER } from "./filter";
import { BLANK_RECORD, type SavedView } from "./store";
import { activeView, freeName, isChanged, withRestored, withView } from "./views";

const view = (id: string, name: string, over: Partial<SavedView> = {}): SavedView => ({ id, name, tab: "list", filter: { ...BLANK_FILTER, only: "open" }, ...over });

const names = (views: readonly SavedView[]): string[] => views.map((v) => v.name);

const refusal = (run: () => unknown): string => {
  try {
    run();
  } catch (e) {
    if (e instanceof Refused) return e.message;
    throw e;
  }
  throw new Error("nothing was refused");
};

describe("the active view", () => {
  const ada = view("a", "Ada");
  const record = { ...BLANK_RECORD, view: "a", filter: ada.filter };

  it("is the one the filter names, and All tasks when that one is gone", () => {
    expect([activeView([ada], record), activeView([], record), activeView([ada], BLANK_RECORD)]).toEqual([ada, null, null]);
  });

  it("is changed while the filter differs from its own, whatever the order of the values", () => {
    const two = view("b", "Two", { filter: { ...BLANK_FILTER, values: [{ f: "assignee", v: "ada" }, { f: "assignee", v: "noor" }] } });
    const turned = { ...record, filter: { ...two.filter, values: [...two.filter.values].reverse() } };
    expect([isChanged(record, ada), isChanged(turned, two), isChanged(BLANK_RECORD, ada), isChanged(BLANK_RECORD, null), isChanged(record, null)]).toEqual([false, false, true, false, true]);
  });
});

describe("the name of a view", () => {
  const now = [view("a", "Late work"), view("b", "New view")];

  it("is trimmed, and a line break in it becomes a space", () => {
    expect(names(withView(now, view("c", "  Dome\nwork ")))).toEqual(["Late work", "New view", "Dome work"]);
  });

  it("is refused when it is empty, too long, reserved or taken, without regard to case", () => {
    expect(["   ", "x".repeat(81), "all TASKS", " late WORK "].map((name) => refusal(() => withView(now, view("c", name))))).toEqual([
      "Enter a name.",
      "A name can have at most 80 characters.",
      "“All tasks” is always there. Choose another name.",
      "A view named “Late work” already exists.",
    ]);
    expect(names(withView(now, view("c", "x".repeat(80)))).length).toBe(3);
  });

  it("starts as the first free New view", () => {
    expect([freeName([]), freeName(now), freeName([...now, view("c", "new VIEW 2")])]).toEqual(["New view", "New view 2", "New view 3"]);
  });
});

describe("the limit of views", () => {
  const full = Array.from({ length: 20 }, (_, i) => view(`v${i}`, `View ${i}`));

  it("refuses one more, also one that is put back", () => {
    const limit = "A plan can have at most 20 views on this device. Delete one before saving another.";
    expect([refusal(() => withView(full, view("x", "One more"))), refusal(() => withRestored(full, view("x", "One more"), 0))]).toEqual([limit, limit]);
  });
});

describe("putting a deleted view back", () => {
  const now = [view("a", "One"), view("b", "Two")];

  it("puts it at its place, or last when the list got shorter", () => {
    expect([names(withRestored(now, view("x", "Mid"), 1)), names(withRestored(now, view("x", "End"), 9))]).toEqual([
      ["One", "Mid", "Two"],
      ["One", "Two", "End"],
    ]);
  });

  it("gives it a number when its name was taken meanwhile, within 80 characters", () => {
    expect(names(withRestored([...now, view("c", "one 2")], view("x", "ONE"), 0))[0]).toBe("ONE 3");
    const long = "x".repeat(80);
    expect(names(withRestored([view("a", long)], view("x", long), 0))[0]).toBe(`${"x".repeat(78)} 2`);
  });
});

import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, COPY_DETAILS, Toasts } from "../../design/ui/Toast";
import { DEFAULT_LIST_PREFS, listKey, writeListPrefs, type OldChip, type OldListFilter, type OldScope } from "../list/prefs";
import { BLANK_FILTER, type PlanFilter } from "./filter";
import {
  BLANK_RECORD,
  carriedFilter,
  dropUnreadableViews,
  filterKey,
  readFilter,
  readFilterRecord,
  readSavedFilter,
  readSavedViews,
  updateViews,
  useFilter,
  useViews,
  viewsKey,
  writeFilter,
  type FilterRecord,
  type SavedView,
  type ViewsRead,
} from "./store";
import { FILTER_UNREADABLE, VALUE_LIMIT } from "./text";

const PLAN = "planMesa001";
const OTHER = "planOther01";

const storage = window.localStorage;

beforeEach(() => {
  storage.clear();
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
  storage.clear();
});

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const copied = async (): Promise<string[]> => {
  const written: string[] = [];
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: (text: string) => Promise.resolve(void written.push(text)) } });
  fireEvent.click(screen.getByRole("button", { name: COPY_DETAILS }));
  await act(async () => {
    await Promise.resolve();
  });
  return written;
};

const FULL: FilterRecord = {
  v: 1,
  filter: {
    values: [
      { f: "step", v: "stepQa00001" },
      { f: "assignee", v: null },
      { f: "kind", v: "milestone" },
      { f: "group", v: "g1" },
    ],
    when: "next",
    only: "open",
  },
  view: "view_-00001",
  others: "dim",
};

const filter = (over: Partial<PlanFilter>): PlanFilter => ({ ...BLANK_FILTER, ...over });

const groupChips = (n: number): OldChip[] => Array.from({ length: n }, (_, i) => ({ f: "group", v: `g${i}` }));

const saveList = (over: Partial<OldListFilter>): string => {
  const text = JSON.stringify({ ...DEFAULT_LIST_PREFS, v: 2, scope: "open", chips: [], ...over });
  storage.setItem(listKey(PLAN), text);
  return text;
};

describe("the stored record", () => {
  it("keys a plan's filter by its id and starts blank, All tasks, others hidden", () => {
    expect(filterKey(PLAN)).toBe("webboard.filter.planMesa001");
    expect(readFilter(storage, PLAN)).toEqual({ v: 1, filter: { values: [], when: "any", only: "any" }, view: null, others: "hide" });
    expect(readSavedFilter(storage, PLAN)).toEqual({ ok: true, value: BLANK_RECORD });
    expect(storage.length).toBe(0);
  });

  it("round-trips a full record and leaves other plans alone", () => {
    writeFilter(storage, PLAN, FULL);
    expect(JSON.parse(storage.getItem(filterKey(PLAN)) ?? "null")).toEqual(FULL);
    expect(readFilter(storage, PLAN)).toEqual(FULL);
    expect(readSavedFilter(storage, PLAN)).toEqual({ ok: true, value: FULL });
    expect(readFilter(storage, OTHER)).toEqual(BLANK_RECORD);
  });

  const raw = (over: Record<string, unknown>): string => JSON.stringify({ ...FULL, ...over });
  const inner = (over: Record<string, unknown>): string => raw({ filter: { ...FULL.filter, ...over } });

  it.each([
    ["an array", "[]", "the record is [], not {filter, others, v, view}"],
    ["an extra key", raw({ x: 1 }), "the record is {v, filter, view, others, x}, not {filter, others, v, view}"],
    ["a missing key", JSON.stringify({ v: 1, filter: FULL.filter, view: null }), "the record is {v, filter, view}, not {filter, others, v, view}"],
    ["v 2", raw({ v: 2 }), "v is 2, not 1"],
    ["a filter that is no object", raw({ filter: null }), "filter is null, not {only, values, when}"],
    ["a filter with an extra key", inner({ x: 1 }), "filter is {values, when, only, x}, not {only, values, when}"],
    ["values that are no list", inner({ values: "g1" }), "filter.values is \"g1\", not a list"],
    ["34 values", inner({ values: groupChips(34) }), "filter.values holds 34 values, not at most 33"],
    ["a value with an extra key", inner({ values: [{ f: "step", v: null, x: 1 }] }), "filter.values[0] is {f, v, x}, not {f, v}"],
    ["an unknown field", inner({ values: [{ f: "label", v: "x" }] }), "filter.values[0].f is \"label\", not one of step, assignee, kind, group"],
    ["a value that is no id", inner({ values: [{ f: "step", v: "a b" }] }), "filter.values[0].v is \"a b\", not null or an id"],
    ["a kind that is no kind", inner({ values: [{ f: "kind", v: "group" }] }), "filter.values[0].v is \"group\", not task or milestone"],
    ["a kind of null", inner({ values: [{ f: "kind", v: null }] }), "filter.values[0].v is null, not task or milestone"],
    ["a repeated value", inner({ values: [{ f: "step", v: null }, { f: "group", v: "g" }, { f: "step", v: null }] }), "filter.values[2] repeats step null"],
    ["unknown dates", inner({ when: "soon" }), "filter.when is \"soon\", not one of any, now, next, late"],
    ["an unknown state", inner({ only: "late" }), "filter.only is \"late\", not one of any, open, soon, blocked, unscheduled, done, mine"],
    ["a view that is no id", raw({ view: "my view" }), "view is \"my view\", not null or an id"],
    ["an unknown way to show others", raw({ others: "blur" }), "others is \"blur\", not one of hide, dim"],
  ])("refuses %s with its reason", (_, text, reason) => {
    expect(readFilterRecord(text)).toEqual({ ok: false, reason });
  });

  it("lets an error other than a SyntaxError propagate", () => {
    const parse = vi.spyOn(JSON, "parse").mockImplementation(() => {
      throw new RangeError("deep");
    });
    try {
      expect(() => readFilterRecord("{}")).toThrow("deep");
    } finally {
      parse.mockRestore();
    }
  });

  it("throws rather than write a record it could not read back", () => {
    expect(() => writeFilter(storage, PLAN, { ...FULL, view: "my view" })).toThrow("view is \"my view\", not null or an id");
    expect(storage.length).toBe(0);
  });
});

describe("carrying the List's scope and chips over", () => {
  const chips: readonly OldChip[] = [
    { f: "assignee", v: "ada" },
    { f: "kind", v: "task" },
    { f: "step", v: null },
  ];
  const cases: readonly (readonly [OldScope, readonly OldChip[], PlanFilter])[] = [
    ["open", [], BLANK_FILTER],
    ["open", chips, filter({ values: chips, only: "open" })],
    ["soon", [], filter({ only: "soon" })],
    ["soon", chips, filter({ values: chips, only: "soon" })],
    ["blocked", [], filter({ only: "blocked" })],
    ["unscheduled", [], filter({ only: "unscheduled" })],
    ["done", [], filter({ only: "done" })],
    ["mine", [], filter({ only: "mine" })],
    ["late", [], filter({ when: "late" })],
    ["late", chips, filter({ values: chips, when: "late" })],
    ["all", [], BLANK_FILTER],
    ["all", chips, filter({ values: chips })],
    ["unassigned", [], filter({ values: [{ f: "assignee", v: null }] })],
    ["unassigned", chips, filter({ values: [chips[1], chips[2], { f: "assignee", v: null }] })],
    ["milestones", [], filter({ values: [{ f: "kind", v: "milestone" }] })],
    ["milestones", chips, filter({ values: [chips[0], chips[2], { f: "kind", v: "milestone" }] })],
  ];

  it.each(cases)("turns the scope %s with chips %j into its filter", (scope, list, expected) => {
    expect(carriedFilter({ scope, chips: list })).toEqual(expected);
    const text = saveList({ scope, chips: list });
    expect(readSavedFilter(storage, PLAN)).toEqual({ ok: true, value: { ...BLANK_RECORD, filter: expected } });
    expect(readFilter(storage, PLAN)).toEqual({ ...BLANK_RECORD, filter: expected });
    expect([storage.length, storage.getItem(listKey(PLAN))]).toEqual([1, text]);
  });

  it("reads a version 1 List record too", () => {
    const text = JSON.stringify({ v: 1, cols: [{ id: "name", w: 300 }], sort: [], scope: "late", chips: [], group: "outline" });
    storage.setItem(listKey(PLAN), text);
    expect(readFilter(storage, PLAN).filter).toEqual(filter({ when: "late" }));
    expect([storage.length, storage.getItem(listKey(PLAN))]).toEqual([1, text]);
  });

  it("carries nothing from an unreadable List record and leaves it alone", () => {
    storage.setItem(listKey(PLAN), "{");
    expect(readSavedFilter(storage, PLAN)).toEqual({ ok: true, value: BLANK_RECORD });
    expect(readFilter(storage, PLAN)).toEqual(BLANK_RECORD);
    expect([storage.length, storage.getItem(listKey(PLAN))]).toEqual([1, "{"]);
  });

  it("prefers a stored filter, a blank one included", () => {
    saveList({ scope: "done" });
    writeFilter(storage, PLAN, BLANK_RECORD);
    expect(readFilter(storage, PLAN)).toEqual(BLANK_RECORD);
  });

  it.each<OldScope>(["unassigned", "milestones"])("keeps 32 chips and %s, 33 values in all, through a write and a read", (scope) => {
    saveList({ scope, chips: groupChips(32) });
    const carried = readFilter(storage, PLAN);
    expect(carried.filter.values).toHaveLength(33);
    writeFilter(storage, PLAN, carried);
    expect(readFilter(storage, PLAN)).toEqual(carried);
  });
});

describe("an unreadable filter", () => {
  it("becomes a stored blank one with one toast and its details, so the List's old scope stays away", async () => {
    render(<Toasts />);
    const list = saveList({ scope: "done" });
    storage.setItem(filterKey(PLAN), '{"v":7}');
    storage.setItem(filterKey(OTHER), JSON.stringify(FULL));
    act(() => {
      expect(readFilter(storage, PLAN)).toEqual(BLANK_RECORD);
      expect(readFilter(storage, PLAN)).toEqual(BLANK_RECORD);
    });
    expect(storage.getItem(filterKey(PLAN))).toBe(JSON.stringify(BLANK_RECORD));
    expect([storage.getItem(listKey(PLAN)), storage.getItem(filterKey(OTHER))]).toEqual([list, JSON.stringify(FULL)]);
    expect(toastTexts()).toEqual([FILTER_UNREADABLE]);
    expect(document.querySelector(".toasts .toast")?.className).toBe("toast bad");
    expect(await copied()).toEqual(['the record is {v}, not {filter, others, v, view}. The record was: {"v":7}']);
  });

  it("is reported and left alone by the reader that exports use", () => {
    render(<Toasts />);
    storage.setItem(filterKey(PLAN), '{"v":7}');
    expect(readSavedFilter(storage, PLAN)).toEqual({ ok: false, detail: 'the record is {v}, not {filter, others, v, view}. The record was: {"v":7}' });
    expect(storage.getItem(filterKey(PLAN))).toBe('{"v":7}');
    expect(toastTexts()).toEqual([]);
  });

  it("names the JSON error and shows the first 200 characters", () => {
    const text = `{"v":1,"filter":[${'"x",'.repeat(400)}`;
    storage.setItem(filterKey(PLAN), text);
    const read = readSavedFilter(storage, PLAN);
    if (read.ok) throw new Error("read a broken record");
    expect(read.detail).toMatch(/^it is not JSON \(.+\)\. The record was: /);
    expect(read.detail.endsWith(`The record was: ${text.slice(0, 200)}… (${text.length} characters)`)).toBe(true);
  });
});

describe("useFilter", () => {
  const seen: FilterRecord[] = [];

  function Probe(p: { plan: string | null }) {
    seen.push(useFilter(p.plan));
    return null;
  }

  const last = (): FilterRecord => {
    const record = seen[seen.length - 1];
    if (record === undefined) throw new Error("the probe did not render");
    return record;
  };

  const shown = (plan: string | null) => (
    <>
      <Toasts />
      <Probe plan={plan} />
    </>
  );

  beforeEach(() => {
    seen.splice(0);
  });

  it("is blank without a plan and follows the plan, then every write", () => {
    writeFilter(storage, PLAN, FULL);
    const view = render(shown(null));
    expect(last()).toEqual(BLANK_RECORD);
    view.rerender(shown(PLAN));
    expect(last()).toEqual(FULL);
    act(() => writeFilter(storage, PLAN, { ...FULL, others: "hide" }));
    expect(last()).toEqual({ ...FULL, others: "hide" });
    view.rerender(shown(OTHER));
    expect(last()).toEqual(BLANK_RECORD);
  });

  it("keeps the filter carried from an old List record when the List writes its settings, and leaves a stored one alone", () => {
    saveList({ scope: "late" });
    render(shown(PLAN));
    expect([last().filter, storage.getItem(filterKey(PLAN))]).toEqual([filter({ when: "late" }), null]);
    act(() => writeListPrefs(storage, PLAN, DEFAULT_LIST_PREFS));
    expect(last().filter).toEqual(filter({ when: "late" }));
    expect(storage.getItem(filterKey(PLAN))).toBe(JSON.stringify(last()));
    act(() => writeFilter(storage, PLAN, BLANK_RECORD));
    const before = last();
    act(() => writeListPrefs(storage, PLAN, { ...DEFAULT_LIST_PREFS, group: "step" }));
    expect([last(), last() === before]).toEqual([BLANK_RECORD, true]);
  });

  it("replaces an unreadable record with one toast", () => {
    storage.setItem(filterKey(PLAN), "{");
    saveList({ scope: "done" });
    render(shown(PLAN));
    expect(last()).toEqual(BLANK_RECORD);
    expect(storage.getItem(filterKey(PLAN))).toBe(JSON.stringify(BLANK_RECORD));
    expect(toastTexts()).toEqual([FILTER_UNREADABLE]);
    expect(seen.every((r) => r.filter.only === "any")).toBe(true);
  });
});

describe("the saved views", () => {
  const ADA: SavedView = { id: "view1", name: "Ada’s open work", tab: "list", filter: filter({ values: [{ f: "assignee", v: "ada" }], only: "open" }) };
  const LATE: SavedView = { id: "view2", name: "Late", tab: "timeline", filter: filter({ when: "late" }) };

  const saveViews = (views: unknown, v: unknown = 1): string => {
    const text = JSON.stringify({ v, views });
    storage.setItem(viewsKey(PLAN), text);
    return text;
  };

  const detailOf = (): string => {
    const read = readSavedViews(storage, PLAN);
    if (read.k !== "unreadable") throw new Error(`the views read as ${read.k}`);
    return read.detail;
  };

  it("are none at first, each plan with its own, and round-trip", () => {
    expect([viewsKey(PLAN), readSavedViews(storage, PLAN), storage.length]).toEqual(["webboard.views.planMesa001", { k: "ok", views: [] }, 0]);
    updateViews(storage, PLAN, (now) => [...now, ADA, LATE]);
    expect(storage.getItem(viewsKey(PLAN))).toBe(JSON.stringify({ v: 1, views: [ADA, LATE] }));
    expect(readSavedViews(storage, PLAN)).toEqual({ k: "ok", views: [ADA, LATE] });
    expect(readSavedViews(storage, OTHER)).toEqual({ k: "ok", views: [] });
  });

  it("keep the views of both writers, since each change starts from what is stored", () => {
    updateViews(storage, PLAN, (now) => [...now, ADA]);
    saveViews([ADA, LATE]);
    updateViews(storage, PLAN, (now) => [...now, { ...LATE, id: "view3", name: "Late too" }]);
    const read = readSavedViews(storage, PLAN);
    expect(read.k === "ok" && read.views.map((x) => x.id)).toEqual(["view1", "view2", "view3"]);
  });

  it.each<[string, unknown, string]>([
    ["no list", null, "views is null, not a list"],
    ["a view with an extra key", [{ ...ADA, x: 1 }], "views[0] is {id, name, tab, filter, x}, not {filter, id, name, tab}"],
    ["an id that is no id", [{ ...ADA, id: "a b" }], 'views[0].id is "a b", not an id'],
    ["a repeated id", [ADA, { ...LATE, id: "view1" }], "views[1] repeats the id view1"],
    ["a name of spaces", [{ ...ADA, name: "  " }], 'views[0].name is "  ", not a name of 1 to 80 characters'],
    ["a name of 81 characters", [{ ...ADA, name: "x".repeat(81) }], `views[0].name is "${"x".repeat(81)}", not a name of 1 to 80 characters`],
    ["an unknown tab", [{ ...ADA, tab: "chart" }], 'views[0].tab is "chart", not one of timeline, board, list'],
    ["a broken filter", [ADA, { ...LATE, filter: { ...LATE.filter, when: "soon" } }], 'views[1].filter.when is "soon", not one of any, now, next, late'],
    ["21 views", Array.from({ length: 21 }, (_, i) => ({ ...ADA, id: `v${i}` })), "views holds 21 views, not at most 20"],
  ])("say why %s cannot be read and stay stored byte for byte", (_, views, reason) => {
    const text = saveViews(views);
    expect(detailOf()).toBe(`${reason}. The record was: ${text}`);
    expect(() => updateViews(storage, PLAN, (now) => [...now, LATE])).toThrow("cannot be changed");
    expect(storage.getItem(viewsKey(PLAN))).toBe(text);
  });

  it("give the whole stored text in the details, however long it is", () => {
    const text = `{"v":1,"views":[${'"x",'.repeat(400)}`;
    storage.setItem(viewsKey(PLAN), text);
    expect(detailOf().endsWith(`The record was: ${text}`)).toBe(true);
  });

  it("are left alone when a newer WebBoard wrote them", () => {
    const text = saveViews({ list: [] }, 2);
    expect(readSavedViews(storage, PLAN)).toEqual({ k: "newer" });
    expect(() => updateViews(storage, PLAN, () => [])).toThrow("cannot be changed");
    expect(() => dropUnreadableViews(storage, PLAN)).toThrow("are newer, not unreadable");
    expect(storage.getItem(viewsKey(PLAN))).toBe(text);
  });

  it("start over only when they are unreadable", () => {
    saveViews([ADA]);
    expect(() => dropUnreadableViews(storage, PLAN)).toThrow("are ok, not unreadable");
    storage.setItem(viewsKey(PLAN), "{");
    dropUnreadableViews(storage, PLAN);
    expect([storage.getItem(viewsKey(PLAN)), readSavedViews(storage, PLAN)]).toEqual([null, { k: "ok", views: [] }]);
  });

  it("are not written when they would not read back, nor when the change refuses", () => {
    const text = saveViews([ADA]);
    expect(() => updateViews(storage, PLAN, (now) => [...now, ADA])).toThrow("views[1] repeats the id view1");
    expect(() =>
      updateViews(storage, PLAN, () => {
        throw new Error("refused");
      }),
    ).toThrow("refused");
    expect(storage.getItem(viewsKey(PLAN))).toBe(text);
  });

  it("reach the hook: none without a plan, then every change", () => {
    const seen: ViewsRead[] = [];
    function Probe(p: { plan: string | null }) {
      seen.push(useViews(p.plan));
      return null;
    }
    saveViews([ADA]);
    const view = render(<Probe plan={null} />);
    expect(seen.slice(-1)).toEqual([{ k: "ok", views: [] }]);
    view.rerender(<Probe plan={PLAN} />);
    expect(seen.slice(-1)).toEqual([{ k: "ok", views: [ADA] }]);
    act(() => updateViews(storage, PLAN, (now) => [LATE, ...now]));
    expect(seen.slice(-1)).toEqual([{ k: "ok", views: [LATE, ADA] }]);
  });
});

describe("texts", () => {
  it("says what happened in whole sentences", () => {
    expect([FILTER_UNREADABLE, VALUE_LIMIT]).toEqual(["The saved filter for this plan could not be read; it was reset.", "A filter holds at most 32 values."]);
  });
});

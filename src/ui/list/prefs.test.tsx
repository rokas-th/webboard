import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, COPY_DETAILS, Toasts } from "../../design/ui/Toast";
import { BLANK_RECORD, filterKey, readFilter } from "../filter/store";
import { DEFAULT_LIST_PREFS, listKey, readListPrefs, readListPrefsRecord, readListRecord, useListPrefs, writeListPrefs, type ColumnId, type ListPrefs, type SortKey } from "./prefs";
import { LIST_PREFS_UNREADABLE, SORT_LIMIT } from "./text";

const PLAN = "planMesa001";
const OTHER = "planOther01";

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

const asc = (id: ColumnId): SortKey => ({ id, dir: "asc" });

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const FULL: ListPrefs = {
  v: 3,
  cols: [
    { id: "name", w: null },
    { id: "step", w: 160 },
    { id: "note", w: null },
  ],
  sort: [
    { id: "step", dir: "asc" },
    { id: "name", dir: "desc" },
  ],
  group: "step",
};

const OLD = {
  scope: "late",
  chips: [
    { f: "step", v: "stepQa00001" },
    { f: "assignee", v: null },
    { f: "kind", v: "milestone" },
    { f: "group", v: "g1" },
  ],
};

const FULL_V2 = { ...FULL, v: 2, ...OLD };

const copied = async (): Promise<string[]> => {
  const written: string[] = [];
  vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: (text: string) => Promise.resolve(void written.push(text)) } });
  fireEvent.click(screen.getByRole("button", { name: COPY_DETAILS }));
  await act(async () => {
    await Promise.resolve();
  });
  return written;
};

describe("list prefs", () => {
  it("keys a plan's record by its id and defaults to six columns, By hand and the outline", () => {
    expect(listKey(PLAN)).toBe("webboard.list.planMesa001");
    expect(DEFAULT_LIST_PREFS).toEqual({
      v: 3,
      cols: [
        { id: "name", w: null },
        { id: "step", w: null },
        { id: "assignees", w: null },
        { id: "start", w: null },
        { id: "end", w: null },
        { id: "status", w: null },
      ],
      sort: [],
      group: "outline",
    });
  });

  it("round-trips a full record through storage", () => {
    writeListPrefs(window.localStorage, PLAN, FULL);
    expect(JSON.parse(window.localStorage.getItem(listKey(PLAN)) ?? "null")).toEqual(FULL);
    expect(readListPrefs(window.localStorage, PLAN)).toEqual(FULL);
    expect(readListPrefsRecord(JSON.stringify(FULL))).toEqual({ ok: true, value: FULL });
  });

  it("takes every column once, each automatic, at its minimum, at 1 and at 4000", () => {
    const ids = ["name", "step", "status", "assignees", "start", "end", "days", "progress", "late", "deps", "blocks", "group", "kind", "note"];
    const mins = [180, 90, 90, 110, 78, 78, 70, 110, 88, 120, 120, 110, 80, 140];
    const at = (w: (i: number) => number | null) => ({ ...DEFAULT_LIST_PREFS, cols: ids.map((id, i) => ({ id, w: w(i) })) });
    expect(readListPrefsRecord(JSON.stringify(at(() => null))).ok).toBe(true);
    expect(readListPrefsRecord(JSON.stringify(at((i) => mins[i]))).ok).toBe(true);
    expect(readListPrefsRecord(JSON.stringify(at(() => 1))).ok).toBe(true);
    expect(readListPrefsRecord(JSON.stringify(at(() => 4000))).ok).toBe(true);
  });

  it("keeps a version 3 width set below today's minimum, as a record written before the minimum rose holds it", () => {
    const stored = { ...DEFAULT_LIST_PREFS, cols: [{ id: "name", w: null }, { id: "late", w: 70 }, { id: "days", w: 1 }] };
    expect(readListPrefsRecord(JSON.stringify(stored))).toEqual({ ok: true, value: stored });
  });

  const V1_ALL = (over: Partial<Record<ColumnId, number>>) => ({
    v: 1,
    cols: (
      [
        ["name", 300],
        ["step", 140],
        ["status", 110],
        ["assignees", 170],
        ["start", 88],
        ["end", 88],
        ["days", 64],
        ["progress", 110],
        ["late", 84],
        ["deps", 180],
        ["blocks", 180],
        ["group", 160],
        ["kind", 90],
        ["note", 240],
      ] as const
    ).map(([id, w]) => ({ id, w: over[id] ?? w })),
    sort: [],
    scope: "open",
    chips: [],
    group: "outline",
  });

  it("reads a version 1 record against the version 1 sizes: its defaults, also for days and late, become automatic", () => {
    const read = readListPrefsRecord(JSON.stringify(V1_ALL({})));
    expect(read.ok && read.value.cols.map((c) => c.w)).toEqual(Array.from({ length: 14 }, () => null));
  });

  it("keeps a version 1 width that lies below today's minimum as stored", () => {
    const read = readListPrefsRecord(JSON.stringify(V1_ALL({ late: 70, days: 60, start: 72 })));
    expect(read.ok && Object.fromEntries(read.value.cols.filter((c) => c.w !== null).map((c) => [c.id, c.w]))).toEqual({ late: 70, days: 60, start: 72 });
  });

  const V1 = {
    v: 1,
    cols: [
      { id: "name", w: 300 },
      { id: "step", w: 160 },
      { id: "note", w: 240 },
      { id: "days", w: 640 },
    ],
    sort: [{ id: "step", dir: "asc" }],
    scope: "late",
    chips: [],
    group: "step",
  };

  it("upgrades a version 1 record on read: a default width becomes automatic, any other width stays set", () => {
    const upgraded: ListPrefs = {
      v: 3,
      cols: [
        { id: "name", w: null },
        { id: "step", w: 160 },
        { id: "note", w: null },
        { id: "days", w: 640 },
      ],
      sort: [{ id: "step", dir: "asc" }],
      group: "step",
    };
    expect(readListPrefsRecord(JSON.stringify(V1))).toEqual({ ok: true, value: upgraded });
    window.localStorage.setItem(listKey(PLAN), JSON.stringify(V1));
    expect(readListPrefs(window.localStorage, PLAN)).toEqual(upgraded);
    expect(window.localStorage.getItem(listKey(PLAN))).toBe(JSON.stringify(V1));
    writeListPrefs(window.localStorage, PLAN, { ...upgraded, group: "none" });
    expect(JSON.parse(window.localStorage.getItem(listKey(PLAN)) ?? "null")).toEqual({ ...upgraded, group: "none" });
  });

  it("reads the scope and chips of a version 2 record apart from its settings, and none from version 3", () => {
    expect(readListRecord(JSON.stringify(FULL_V2))).toEqual({ ok: true, value: { prefs: FULL, old: OLD } });
    expect(readListRecord(JSON.stringify({ ...FULL_V2, scope: "mine", chips: [] }))).toEqual({ ok: true, value: { prefs: FULL, old: { scope: "mine", chips: [] } } });
    expect(readListRecord(JSON.stringify(FULL))).toEqual({ ok: true, value: { prefs: FULL, old: null } });
    expect(readListPrefsRecord(JSON.stringify(FULL_V2))).toEqual({ ok: true, value: FULL });
  });

  it("keeps an old record's scope and chips as the filter through the first write", () => {
    window.localStorage.setItem(listKey(PLAN), JSON.stringify(FULL_V2));
    const carried = readFilter(window.localStorage, PLAN);
    expect(carried).toEqual({ ...BLANK_RECORD, filter: { values: OLD.chips, when: "late", only: "any" } });
    writeListPrefs(window.localStorage, PLAN, { ...FULL, group: "none" });
    expect(JSON.parse(window.localStorage.getItem(listKey(PLAN)) ?? "null")).toEqual({ ...FULL, group: "none" });
    expect(readFilter(window.localStorage, PLAN)).toEqual(carried);
  });

  it("writes no filter for a new record, and leaves a stored one alone", () => {
    writeListPrefs(window.localStorage, PLAN, FULL);
    expect(window.localStorage.getItem(filterKey(PLAN))).toBeNull();
    window.localStorage.setItem(listKey(PLAN), JSON.stringify(FULL_V2));
    window.localStorage.setItem(filterKey(PLAN), JSON.stringify(BLANK_RECORD));
    writeListPrefs(window.localStorage, PLAN, FULL);
    expect(window.localStorage.getItem(filterKey(PLAN))).toBe(JSON.stringify(BLANK_RECORD));
  });

  it("leaves the List's record as it was when the carried filter cannot be written", () => {
    const text = JSON.stringify(FULL_V2);
    window.localStorage.setItem(listKey(PLAN), text);
    const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation((key) => {
      throw new Error(`no room for ${key}`);
    });
    try {
      expect(() => writeListPrefs(window.localStorage, PLAN, FULL)).toThrow(`no room for ${filterKey(PLAN)}`);
    } finally {
      setItem.mockRestore();
    }
    expect([window.localStorage.getItem(listKey(PLAN)), window.localStorage.getItem(filterKey(PLAN))]).toEqual([text, null]);
  });

  it("reads nothing stored as the defaults and writes nothing", () => {
    expect(readListPrefs(window.localStorage, PLAN)).toEqual(DEFAULT_LIST_PREFS);
    expect(window.localStorage.length).toBe(0);
  });

  const raw = (over: Record<string, unknown>): string => JSON.stringify({ ...FULL, ...over });
  const old = (over: Record<string, unknown>): string => JSON.stringify({ ...FULL_V2, ...over });

  it.each([
    ["an unknown column id", raw({ cols: [{ id: "name", w: 300 }, { id: "owner", w: 100 }] }), "cols[1].id is \"owner\", not a List column"],
    ["name not first", raw({ cols: [{ id: "step", w: 140 }, { id: "name", w: 300 }], sort: [] }), "cols[0] is step, not name"],
    ["a width of 0", raw({ cols: [{ id: "name", w: 0 }], sort: [] }), "cols[0].w is 0, not null or a whole number from 1 to 4000"],
    ["a negative width", raw({ cols: [{ id: "name", w: -5 }], sort: [] }), "cols[0].w is -5, not null or a whole number from 1 to 4000"],
    ["a width over 4000", raw({ cols: [{ id: "name", w: 4001 }], sort: [] }), "cols[0].w is 4001, not null or a whole number from 1 to 4000"],
    ["a fractional width", raw({ cols: [{ id: "name", w: 200.5 }], sort: [] }), "cols[0].w is 200.5, not null or a whole number from 1 to 4000"],
    ["a width that is text", raw({ cols: [{ id: "name", w: "auto" }], sort: [] }), "cols[0].w is \"auto\", not null or a whole number from 1 to 4000"],
    ["a version 1 width over 640", JSON.stringify({ ...V1, cols: [{ id: "name", w: 641 }], sort: [] }), "cols[0].w is 641, not a whole number from 180 to 640"],
    ["a version 1 width under its minimum", JSON.stringify({ ...V1, cols: [{ id: "name", w: 179 }], sort: [] }), "cols[0].w is 179, not a whole number from 180 to 640"],
    ["a version 1 days width under the version 1 minimum", JSON.stringify({ ...V1, cols: [{ id: "name", w: 300 }, { id: "days", w: 55 }], sort: [] }), "cols[1].w is 55, not a whole number from 56 to 640"],
    ["a version 1 automatic width", JSON.stringify({ ...V1, cols: [{ id: "name", w: null }], sort: [] }), "cols[0].w is null, not a whole number from 180 to 640"],
    ["a repeated column", raw({ cols: [{ id: "name", w: 300 }, { id: "step", w: 140 }, { id: "step", w: 140 }], sort: [] }), "cols[2] repeats step"],
    ["no columns", raw({ cols: [], sort: [] }), "cols holds 0 columns, not 1 to 14"],
    ["a sort id outside the columns", raw({ sort: [{ id: "status", dir: "asc" }] }), "sort[0].id is status, which is not among the columns"],
    ["a bad sort direction", raw({ sort: [{ id: "name", dir: "up" }] }), "sort[0].dir is \"up\", not asc or desc"],
    ["four sort keys", raw({ cols: [{ id: "name", w: 300 }, { id: "step", w: 140 }, { id: "start", w: 88 }, { id: "end", w: 88 }], sort: ["name", "step", "start", "end"].map((id) => ({ id, dir: "asc" })) }), "sort holds 4 keys, not at most 3"],
    ["a repeated sort key", raw({ sort: [{ id: "name", dir: "asc" }, { id: "name", dir: "desc" }] }), "sort[1] repeats name"],
    ["an unknown scope", old({ scope: "theirs" }), "scope is \"theirs\", not one of open, soon, late, blocked, unscheduled, unassigned, milestones, done, all, mine"],
    ["a bad chip field", old({ chips: [{ f: "label", v: "x" }] }), "chips[0].f is \"label\", not step, assignee, kind or group"],
    ["a bad chip value", old({ chips: [{ f: "step", v: "a b" }] }), "chips[0].v is \"a b\", not null or an id"],
    ["a bad kind chip", old({ chips: [{ f: "kind", v: "group" }] }), "chips[0].v is \"group\", not task or milestone"],
    ["a chip with an extra key", old({ chips: [{ f: "step", v: null, x: 1 }] }), "chips[0] is {f, v, x}, not {f, v}"],
    ["a repeated chip", old({ chips: [{ f: "step", v: null }, { f: "step", v: null }] }), "chips[1] repeats step null"],
    ["33 chips", old({ chips: Array.from({ length: 33 }, (_, i) => ({ f: "group", v: `g${i}` })) }), "chips holds 33 chips, not at most 32"],
    ["a bad group", raw({ group: "kind" }), "group is \"kind\", not outline, step, assignee or none"],
    ["an extra key", raw({ x: 1 }), "the record is {v, cols, sort, group, x}, not {cols, group, sort, v}"],
    ["a version 2 record without its scope", raw({ v: 2 }), "the record is {v, cols, sort, group}, not {chips, cols, group, scope, sort, v}"],
    ["a version 3 record with a scope", raw({ scope: "all" }), "the record is {v, cols, sort, group, scope}, not {cols, group, sort, v}"],
    ["v 4", raw({ v: 4 }), "v is 4, not 1, 2 or 3"],
    ["v 0", raw({ v: 0 }), "v is 0, not 1, 2 or 3"],
    ["an array", "[]", "the record is [], not {cols, group, sort, v}"],
  ])("refuses %s with its reason", (_, text, reason) => {
    expect(readListPrefsRecord(text)).toEqual({ ok: false, reason });
  });

  it("names the JSON error of a record that is not JSON", () => {
    const read = readListPrefsRecord("{v:1");
    expect(read.ok).toBe(false);
    if (read.ok) return;
    expect(read.reason).toMatch(/^it is not JSON \(.+\)$/);
  });

  it.each([
    ["an unknown column id", raw({ cols: [{ id: "name", w: 300 }, { id: "owner", w: 100 }] }), "cols[1].id is \"owner\", not a List column"],
    ["name not first", raw({ cols: [{ id: "step", w: 140 }, { id: "name", w: 300 }], sort: [] }), "cols[0] is step, not name"],
    ["a width of 0", raw({ cols: [{ id: "name", w: 0 }], sort: [] }), "cols[0].w is 0, not null or a whole number from 1 to 4000"],
    ["a sort id outside the columns", raw({ sort: [{ id: "status", dir: "asc" }] }), "sort[0].id is status, which is not among the columns"],
    ["an unknown scope", old({ scope: "theirs" }), "scope is \"theirs\", not one of open, soon, late, blocked, unscheduled, unassigned, milestones, done, all, mine"],
    ["a bad chip", old({ chips: [{ f: "kind", v: "group" }] }), "chips[0].v is \"group\", not task or milestone"],
    ["an extra key", raw({ x: 1 }), "the record is {v, cols, sort, group, x}, not {cols, group, sort, v}"],
  ])("resets %s, removing only this plan's key, and toasts the reason", async (_, text, reason) => {
    render(<Toasts />);
    window.localStorage.setItem(listKey(PLAN), text);
    window.localStorage.setItem(listKey(OTHER), JSON.stringify(FULL));
    window.localStorage.setItem("webboard.board.planMesa001", "{}");
    act(() => {
      expect(readListPrefs(window.localStorage, PLAN)).toEqual(DEFAULT_LIST_PREFS);
      expect(readListPrefs(window.localStorage, PLAN)).toEqual(DEFAULT_LIST_PREFS);
    });
    expect(window.localStorage.getItem(listKey(PLAN))).toBeNull();
    expect(window.localStorage.getItem(listKey(OTHER))).toBe(JSON.stringify(FULL));
    expect(window.localStorage.getItem("webboard.board.planMesa001")).toBe("{}");
    expect(toastTexts()).toEqual([LIST_PREFS_UNREADABLE]);
    expect(document.querySelector(".toasts .toast")?.className).toBe("toast bad");
    const shown = text.length > 200 ? `${text.slice(0, 200)}… (${text.length} characters)` : text;
    expect(await copied()).toEqual([`${reason}. The record was: ${shown}`]);
  });

  it("resets a record that is not JSON and shows its first 200 characters", async () => {
    render(<Toasts />);
    const text = `{"v":1,"cols":[${'"x",'.repeat(400)}`;
    window.localStorage.setItem(listKey(PLAN), text);
    act(() => {
      expect(readListPrefs(window.localStorage, PLAN)).toEqual(DEFAULT_LIST_PREFS);
    });
    expect(window.localStorage.getItem(listKey(PLAN))).toBeNull();
    expect(toastTexts()).toEqual([LIST_PREFS_UNREADABLE]);
    const [details] = await copied();
    expect(details).toMatch(/^it is not JSON \(.+\)\. The record was: /);
    expect(details.endsWith(`The record was: ${text.slice(0, 200)}… (${text.length} characters)`)).toBe(true);
  });

  it("lets an error other than a SyntaxError propagate", () => {
    const parse = vi.spyOn(JSON, "parse").mockImplementation(() => {
      throw new RangeError("deep");
    });
    try {
      expect(() => readListPrefsRecord("{}")).toThrow("deep");
    } finally {
      parse.mockRestore();
    }
  });

  it("refuses a fourth sort key with a toast and keeps the record", () => {
    render(<Toasts />);
    const three: ListPrefs = { ...DEFAULT_LIST_PREFS, sort: [asc("name"), asc("step"), asc("start")] };
    writeListPrefs(window.localStorage, PLAN, three);
    act(() => {
      writeListPrefs(window.localStorage, PLAN, { ...three, sort: [...three.sort, asc("end")] });
    });
    expect(readListPrefs(window.localStorage, PLAN)).toEqual(three);
    expect(toastTexts()).toEqual([SORT_LIMIT]);
  });

  it("throws rather than write a record it could not read back", () => {
    expect(() => writeListPrefs(window.localStorage, PLAN, { ...DEFAULT_LIST_PREFS, cols: [{ id: "step", w: 140 }] })).toThrow("cols[0] is step, not name");
    expect(window.localStorage.getItem(listKey(PLAN))).toBeNull();
  });

  it("follows writes and resets in the hook, with one toast", () => {
    window.localStorage.setItem(listKey(PLAN), JSON.stringify(FULL));
    function Probe() {
      const prefs = useListPrefs(PLAN);
      return <span data-group={prefs.group} />;
    }
    const view = render(
      <>
        <Toasts />
        <Probe />
      </>,
    );
    const group = (): string | null | undefined => document.querySelector("[data-group]")?.getAttribute("data-group");
    expect(group()).toBe("step");
    act(() => writeListPrefs(window.localStorage, PLAN, { ...FULL, group: "none" }));
    expect(group()).toBe("none");
    window.localStorage.setItem(listKey(PLAN), "{");
    view.rerender(
      <>
        <Toasts />
        <Probe />
      </>,
    );
    expect(window.localStorage.getItem(listKey(PLAN))).toBeNull();
    expect(toastTexts()).toEqual([LIST_PREFS_UNREADABLE]);
    expect(group()).toBe("outline");
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useMemo } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { peopleOf } from "../../domain/people";
import { stepsOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { coverWindow, IPHONE, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { TEST_PLAN, testSession, fs, type SeedItem, type TestSession } from "../../test/session";
import { OpenChoice } from "../run";
import { UiContext, useUi } from "../state";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { BLANK_FILTER, type PlanFilter } from "../filter/filter";
import { BLANK_RECORD, readFilter, writeFilter } from "../filter/store";
import { DEFAULT_LIST_PREFS, listKey } from "../list/prefs";
import { LONG_PRESS_MS } from "../timeline/touch";
import { FilteredList } from "../../test/filtered";
import { deviced } from "../../test/theme";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

const noChoice = (choice: string): void => {
  throw new Error(`opened the choice ${choice}`);
};

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const made = async (...a: Parameters<typeof testSession>): Promise<TestSession> => {
  const t = await testSession(...a);
  sessions.push(t.session);
  return t;
};

function Phone(p: { session: PlanSession; onOpen: (item: string) => void }) {
  const [ui, setUi] = useUi("list");
  const value = useMemo(() => ({ ui, setUi }), [ui, setUi]);
  return deviced(
    <UiContext.Provider value={value}>
      <OpenChoice.Provider value={noChoice}>
        <FilteredList session={p.session} onOpen={p.onOpen} />
      </OpenChoice.Provider>
    </UiContext.Provider>
  );
}

const SPRINT: readonly SeedItem[] = [
  { id: "S4", name: "Sprint 4", kind: "group" },
  { name: "Review", parent: "S4", start: "2026-11-10" },
  { name: "Ship", parent: "S4", start: "2026-12-14" },
  { name: "Old", parent: "S4", start: "2026-11-02", status: "done", progress: 100 },
  { name: "Idea", parent: "S4", status: "done", progress: 100 },
  { name: "QA", kind: "group", parent: "S4" },
  { name: "Test", parent: "QA", start: "2026-11-12" },
  { name: "Notes", start: "2026-11-11" },
];

const CLASH = [{ unit: "s:Review", mac: ["2026-11-10", 2, "todo", 0, "now"], iphone: ["2026-11-12", 2, "todo", 0, "now"] }];

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const all = (sel: string, root: ParentNode = document): HTMLElement[] =>
  [...root.querySelectorAll(sel)].filter((e): e is HTMLElement => e instanceof HTMLElement);

const filterBy = (filter: Partial<PlanFilter>): void => {
  act(() => writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter } }));
};

const stored = (): PlanFilter => readFilter(window.localStorage, TEST_PLAN).filter;

const sections = (): [string, string[]][] =>
  all(".psec").map((s) => [s.querySelector(".psec-title")?.textContent ?? "", all(".prow-name", s).map((n) => n.textContent ?? "")]);

const row = (name: string): HTMLElement => {
  const hit = all(".prow").find((r) => r.querySelector(".prow-name")?.textContent === name);
  if (hit === undefined) throw new Error("no row " + name);
  return hit;
};

const meta = (name: string): string => {
  const r = row(name);
  const id = r.getAttribute("aria-describedby");
  if (id === null) throw new Error("row " + name + " has no description");
  const described = document.getElementById(id);
  if (described === null) throw new Error("row " + name + " names a missing description");
  return described.textContent ?? "";
};

const dims = (): string[] => all(".phone-list > p.dim").map((p) => p.textContent ?? "");

const search = (q: string): void => {
  act(() => {
    fireEvent.change(screen.getByRole("searchbox", { name: "Search this plan" }), { target: { value: q } });
  });
};

const openSort = (): HTMLElement => {
  act(() => {
    fireEvent.click(screen.getByRole("button", { name: "Sort and group" }));
  });
  return screen.getByRole("menu", { name: "Sort and group" });
};

const menuGroups = (menu: HTMLElement): [string | null, [string | null, string | null][]][] =>
  all('[role="group"]', menu).map((g) => [g.getAttribute("aria-label"), all('[role="menuitemcheckbox"]', g).map((r) => [r.textContent, r.getAttribute("aria-checked")])]);

const choose = (menu: HTMLElement, group: string, title: string): void => {
  const g = all('[role="group"]', menu).find((x) => x.getAttribute("aria-label") === group);
  if (g === undefined) throw new Error("no menu group " + group);
  act(() => {
    fireEvent.click(within(g).getByRole("menuitemcheckbox", { name: title }));
  });
};

describe("PhoneList", () => {
  it("puts search and Sort and group first, then the status line", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    const list = one(".phone-list");
    const top = one(":scope > .plist-top", list);
    expect(list.firstElementChild).toBe(top);
    const field = one("label.search-field", top);
    const input = one('input[type="search"]', field);
    expect([input.getAttribute("placeholder"), input.getAttribute("aria-label")]).toEqual(["Search", "Search this plan"]);
    const sort = one('button.icon-button[data-list="sort"]', top);
    expect([sort.getAttribute("aria-label"), sort.getAttribute("title"), sort.getAttribute("aria-haspopup")]).toEqual(["Sort and group", "Sort and group", "menu"]);
    expect(all(":scope > *", list).map((e) => e.className)).toEqual(["plist-top", "list-status", "psec", "psec", "psec", ""]);
    expect(all('[role="tab"]', list)).toEqual([]);
    expect(all("[data-list=filter], [data-list=group]", list)).toEqual([]);
  });

  it("starts with all tasks and shows the filter's rows under the outline's sections", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect(sections()).toEqual([
      ["Sprint 4", ["Review", "Ship", "Old", "Idea"]],
      ["Sprint 4 › QA", ["Test"]],
      ["Not in a group", ["Notes"]],
    ]);
    expect(one(".list-status .list-count").textContent).toBe("6 items");
    filterBy({ only: "done" });
    expect(sections()).toEqual([["Sprint 4", ["Old", "Idea"]]]);
    expect(all(".list-status .list-count")).toEqual([]);
  });

  it("lists every untrashed item, done ones included, and opens rows and group headers", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    const onOpen = vi.fn();
    render(<Phone session={t.session} onOpen={onOpen} />);
    expect(sections()).toEqual([
      ["Sprint 4", ["Review", "Ship", "Old", "Idea"]],
      ["Sprint 4 › QA", ["Test"]],
      ["Not in a group", ["Notes"]],
    ]);
    fireEvent.click(row("Old"));
    expect(onOpen.mock.calls).toEqual([["Old"]]);
    fireEvent.click(screen.getByRole("button", { name: "Sprint 4 › QA" }));
    expect(onOpen.mock.calls).toEqual([["Old"], ["QA"]]);
    expect(screen.queryByRole("button", { name: "Not in a group" })).toBeNull();
    expect(one("h2.psec-title").textContent).toBe("Not in a group");
  });

  it("empty plan: one dim line and no filter, whatever is stored", async () => {
    const t = await made([]);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect([dims(), sections(), all(".phone-filter")]).toEqual([["No items yet. Add one with +."], [["", []]], []]);
    expect([all(".padd input").length, one("p.dim").previousElementSibling?.className]).toEqual([1, "psec"]);
    filterBy({ only: "done" });
    expect([dims(), all(".none-fits")]).toEqual([["No items yet. Add one with +."], []]);
  });

  it("a filter that nothing fits: one sentence with its own Clear, search and sort still above it", async () => {
    const t = await made([
      { name: "A", start: "2026-12-14" },
      { name: "B", start: "2026-12-21" },
    ]);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    filterBy({ when: "late" });
    expect([one(".none-fits p").textContent, sections(), dims(), all(".plist-top").length]).toEqual(["No task fits this filter. Press Clear to see all tasks.", [], [], 1]);
    fireEvent.click(within(one(".none-fits")).getByRole("button", { name: "Clear" }));
    expect([stored(), sections().length, document.activeElement]).toEqual([BLANK_FILTER, 1, within(one(".phone-filter")).getByRole("button", { name: "Filter" })]);
  });

  it("an empty search says whether a filter is on", async () => {
    const t = await made([
      { name: "A", start: "2026-12-14" },
      { name: "B", start: "2026-12-21" },
    ]);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    search("zz");
    expect([dims(), sections()]).toEqual([["Nothing here matches “zz”."], []]);
    filterBy({ only: "open" });
    expect([dims(), sections()]).toEqual([["No task in this filter matches “zz”."], []]);
  });

  it("empty group: its section is hidden under a filter, and has only a field without one", async () => {
    const t = await made([...SPRINT, { name: "Empty", kind: "group" }], { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect(sections()).toContainEqual(["Empty", []]);
    filterBy({ only: "open" });
    expect(sections().map(([n]) => n)).not.toContain("Empty");
    expect(screen.queryByRole("button", { name: "Empty" })).toBeNull();
  });

  it("ghost rows: a trashed item of an open delete choice lists under every filter, dimmed, and opens", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    t.session.apply({ t: "trash", items: ["Notes"] });
    peer.session.apply({ t: "move", items: ["Notes"], days: 1 });
    peer.sync();
    expect(t.session.view().choices.filter((c) => c.kind === "delete")).toHaveLength(1);
    const onOpen = vi.fn();
    render(<Phone session={t.session} onOpen={onOpen} />);
    expect(sections()).toEqual([
      ["Sprint 4", ["Review", "Ship", "Old", "Idea"]],
      ["Sprint 4 › QA", ["Test"]],
      ["Not in a group", ["Notes"]],
    ]);
    expect(row("Notes").classList.contains("ghost-row")).toBe(true);
    expect(meta("Notes")).toBe("held");
    filterBy({ only: "done" });
    expect(sections()).toEqual([
      ["Sprint 4", ["Old", "Idea"]],
      ["Not in a group", ["Notes"]],
    ]);
    fireEvent.click(row("Notes"));
    expect(onOpen.mock.calls).toEqual([["Notes"]]);
  });

  it("day off marker", async () => {
    const t = await made([...SPRINT, { name: "Sat", start: "2026-11-14", dur: 1 }], { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect(row("Sat").classList.contains("dayoff")).toBe(true);
    expect(row("Review").classList.contains("dayoff")).toBe(false);
  });

  it("two-line rows: the name, then step · assignees · dates, the name labelling the row and the meta describing it", async () => {
    const t = await made([
      { id: "a", name: "Pour footings", start: "2026-11-02", dur: 3 },
      { id: "m", name: "Dome set", kind: "milestone", start: "2026-11-20" },
      { id: "u", name: "Undated", horizon: "next" },
      { id: "x", name: "Orphan", horizon: "now" },
      { id: "e", name: "Build", start: "2026-11-16", dur: 1, deps: [fs("a")] },
    ]);
    act(() => {
      [
        ["Mira Okafor", "MO"],
        ["Ana Ruiz", "AR"],
      ].forEach(([name, initials]) => {
        const known = peopleOf(t.session.view().plan);
        t.session.apply({ t: "person", op: "add", name, initials, colour: "sky", after: known.length === 0 ? null : known[known.length - 1].id });
      });
      peopleOf(t.session.view().plan).forEach((p) => t.session.apply({ t: "assign", items: ["a"], person: p.id }));
      t.session.apply({ t: "assign", items: ["e"], person: peopleOf(t.session.view().plan)[1].id });
      t.session.apply({ t: "step", op: "add", name: "QA", colour: "lime", after: "later" });
    });
    const qa = stepsOf(t.session.view().plan).find((s) => s.name === "QA");
    if (qa === undefined) throw new Error("no QA step");
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    peer.session.apply({ t: "toStep", items: ["x"], step: qa.id });
    act(() => {
      t.session.apply({ t: "step", op: "delete", step: qa.id, to: null });
      peer.sync();
    });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect(all(".prow-name").map((n) => n.textContent)).toEqual(["Pour footings", "◆ Dome set", "Undated", "Orphan", "Build"]);
    expect(["Pour footings", "◆ Dome set", "Undated", "Orphan", "Build"].map(meta)).toEqual([
      "late · Now · Mira Okafor +1 · 2 Nov – 4 Nov",
      "Now · Unassigned · 20 Nov",
      "Next · Unassigned · No dates",
      "No step · Unassigned · No dates",
      "Now · Ana Ruiz · 16 Nov",
    ]);
    const r = row("Pour footings");
    const name = one(".prow-name", r);
    expect([r.tagName, r.getAttribute("aria-labelledby"), r.getAttribute("aria-describedby")]).toEqual(["BUTTON", name.id, one(".prow-meta", r).id]);
    expect(screen.getByRole("button", { name: "Pour footings" })).toBe(r);
  });

  it("keeps the dates of the meta in a part of their own, after the step and the people", async () => {
    const t = await made([...SPRINT, { name: "Footings", start: "2026-11-02" }]);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    const parts = (name: string): [string, string | null][] => [...one(".prow-meta", row(name)).children].map((e) => [e.className, e.textContent]);
    expect([parts("Footings"), parts("Ship"), parts("Idea")]).toEqual([
      [["st late", "late"], ["prow-lead", " · Now · Unassigned"], ["prow-when", " · 2 Nov – 4 Nov"]],
      [["prow-lead", "Next · Unassigned"], ["prow-when", " · 14 Dec – 16 Dec"]],
      [["prow-lead", "Done · Unassigned"], ["prow-when", " · No dates"]],
    ]);
  });

  it("leads the meta with a tinted conflict, held or late, and marks the selected row", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    const held = one(".prow-meta .st", row("Review"));
    expect([held.className, held.textContent, meta("Review").startsWith("held · ")]).toEqual(["st held", "held", true]);
    expect([row("Ship").querySelector(".st"), meta("Ship").startsWith("held")]).toEqual([null, false]);
    expect(all(".prow.selected")).toEqual([]);
  });

  it("marks the row of the selected item", async () => {
    const t = await made(SPRINT);
    function Selected(p: { session: PlanSession }) {
      const [ui, setUi] = useUi("list");
      const value = useMemo(() => ({ ui: { ...ui, selected: "Ship" }, setUi }), [ui, setUi]);
      return (
        <UiContext.Provider value={value}>
          <OpenChoice.Provider value={noChoice}>
            <FilteredList session={p.session} onOpen={vi.fn()} />
          </OpenChoice.Provider>
        </UiContext.Provider>
      );
    }
    render(deviced(<Selected session={t.session} />));
    expect(all(".prow.selected").map((r) => one(".prow-name", r).textContent)).toEqual(["Ship"]);
  });

  it("search narrows the rows, highlights the match and counts them among the tasks that fit", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    search("es");
    expect(sections()).toEqual([["Sprint 4 › QA", ["Test"]], ["Not in a group", ["Notes"]]]);
    expect(one(".list-status .list-count").textContent).toBe("2 of 6");
    filterBy({ only: "open" });
    expect(one(".list-status .list-count").textContent).toBe("2 of 4");
    filterBy({});
    expect(all(".prow-name mark").map((m) => m.textContent)).toEqual(["es", "es"]);
    search("");
    expect(one(".list-status .list-count").textContent).toBe("6 items");
  });

  it("Sort and group: sorts by By hand or a shown column, flips the primary, and groups", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    filterBy({ only: "open" });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    const sort = screen.getByRole("button", { name: "Sort and group" });
    expect(sort.getAttribute("aria-expanded")).toBe("false");
    const menu = openSort();
    expect(sort.getAttribute("aria-expanded")).toBe("true");
    expect(menuGroups(menu)).toEqual([
      [
        "Sort by",
        [
          ["By hand", "true"],
          ["Name", "false"],
          ["Step", "false"],
          ["Assignees", "false"],
          ["Start", "false"],
          ["End", "false"],
          ["Status", "false"],
        ],
      ],
      [
        "Group by",
        [
          ["Plan outline", "true"],
          ["Step", "false"],
          ["Assignee", "false"],
          ["None", "false"],
        ],
      ],
    ]);
    choose(menu, "Sort by", "Name");
    expect(sections()).toEqual([
      ["Sprint 4", ["Review", "Ship"]],
      ["Sprint 4 › QA", ["Test"]],
      ["Not in a group", ["Notes"]],
    ]);
    expect(one(".list-status .sort-summary").textContent).toBe("Sorted by Name ↑By hand");
    const again = openSort();
    expect(menuGroups(again)[0][1].filter(([, c]) => c === "true")).toEqual([["Name ↑", "true"]]);
    choose(again, "Sort by", "Name ↑");
    expect(sections()[0]).toEqual(["Sprint 4", ["Ship", "Review"]]);
    expect(menuGroups(openSort())[0][1].filter(([, c]) => c === "true")).toEqual([["Name ↓", "true"]]);
    choose(screen.getByRole("menu", { name: "Sort and group" }), "Group by", "None");
    expect([all(".psec-title"), all(".prow-name").map((n) => n.textContent)]).toEqual([[], ["Test", "Ship", "Review", "Notes"]]);
    choose(openSort(), "Sort by", "By hand");
    expect(all(".prow-name").map((n) => n.textContent)).toEqual(["Review", "Ship", "Test", "Notes"]);
  });

  it("group by step: headers are titles, not buttons", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    const onOpen = vi.fn();
    render(<Phone session={t.session} onOpen={onOpen} />);
    choose(openSort(), "Group by", "Step");
    expect(all("button.psec-title")).toEqual([]);
    expect(all("h2.psec-title").length).toBeGreaterThan(0);
  });

  it("re-renders when the plan changes", async () => {
    const t = await made(SPRINT, { clashes: CLASH });
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    act(() => {
      t.session.apply({ t: "move", items: ["Ship"], days: -20 });
    });
    expect(sections()[0]).toEqual(["Sprint 4", ["Review", "Ship", "Old", "Idea"]]);
  });
});

describe("the phone's filter line", () => {
  const line = (): string | null => one(".phone-filter").textContent;

  const openSheet = (): HTMLElement => {
    fireEvent.click(within(one(".phone-filter")).getByRole("button"));
    return screen.getByRole("dialog", { name: "Filter" });
  };

  const tick = (sheet: HTMLElement, name: string): void => {
    const label = all("label", sheet).find((l) => l.textContent === name);
    const input = label?.querySelector("input");
    if (input === null || input === undefined) throw new Error("no " + name);
    act(() => input.click());
  };

  it("says All tasks beside the Filter button, then how many fit and how many parts are in use", async () => {
    const t = await made(SPRINT);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    expect(line()).toBe("All tasksFilter");
    filterBy({ only: "open", when: "next", values: [{ f: "kind", v: "task" }] });
    expect([line(), sections()]).toEqual([
      "All tasks (changed)Filter · 23 of 6 tasks",
      [
        ["Sprint 4", ["Review"]],
        ["Sprint 4 › QA", ["Test"]],
        ["Not in a group", ["Notes"]],
      ],
    ]);
  });

  it("opens a sheet with every part, applies ticks at once, stays open, and clears at its foot", async () => {
    const t = await made(SPRINT);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    const sheet = openSheet();
    expect(all("legend", sheet).map((l) => l.textContent)).toEqual(["Views", "Person", "Step", "Dates", "Show", "Kind", "Group"]);
    expect(within(sheet).getByRole("button", { name: "Close" })).toBeInstanceOf(HTMLElement);
    tick(sheet, "Unassigned");
    tick(sheet, "Running this week");
    tick(sheet, "Open");
    expect(stored()).toEqual({ values: [{ f: "assignee", v: null }], when: "now", only: "open" });
    expect([line(), sheet.isConnected]).toEqual(["All tasks (changed)Filter · 33 of 6 tasks", true]);
    fireEvent.click(within(sheet).getByRole("button", { name: "Clear" }));
    expect([stored(), line(), within(sheet).queryByRole("button", { name: "Clear" })]).toEqual([BLANK_FILTER, "All tasksFilter", null]);
    expect(sheet.contains(document.activeElement)).toBe(true);
  });

  it("names a removed part and the missing person of Mine under the line", async () => {
    const t = await made(SPRINT);
    render(<Phone session={t.session} onOpen={vi.fn()} />);
    filterBy({ values: [{ f: "step", v: "gone1" }], only: "mine" });
    expect(all(".filter-notes > p").map((p) => p.textContent)).toEqual([
      "This filter names a person, step or group that was removed. That part matches nothing.",
      "Mine needs “This is me”. Choose who you are in Settings › General. Choose…",
    ]);
  });
});

describe("dragging a row on the phone", () => {
  const TOP = 100;
  const HEIGHT = 600;
  const HEAD_H = 32;
  const ROW_H = 56;
  const ADD_H = 44;

  const SITE: readonly SeedItem[] = [
    { id: "S", name: "Site", kind: "group" },
    { id: "a", name: "Survey", parent: "S", start: "2026-11-10" },
    { id: "b", name: "Road", parent: "S", start: "2026-11-11" },
    { id: "D", name: "Dome", kind: "group" },
    { id: "d", name: "Shell", parent: "D", start: "2026-11-13" },
  ];

  let scrolled = 0;

  beforeEach(() => {
    scrolled = 0;
    setPlatform(IPHONE);
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      if (this.classList.contains("phone-main")) return new DOMRect(0, TOP, 390, HEIGHT);
      const parts = all("[data-psec-head], [data-lrow], .padd");
      const at = parts.indexOf(this);
      if (at < 0) return new DOMRect(0, 0, 0, 0);
      const h = (e: HTMLElement): number => (e.dataset.add !== undefined ? ADD_H : e.dataset.lrow === undefined ? HEAD_H : ROW_H);
      return new DOMRect(16, TOP - scrolled + parts.slice(0, at).reduce((sum, e) => sum + h(e), 0), 358, h(this));
    });
  });

  afterEach(() => {
    clearToasts();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    setPlatform(MAC);
  });

  const wait = async (ms: number): Promise<void> => {
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, ms));
    });
  };

  const item = (id: string): HTMLElement => one(`[data-lrow="${id}"]`);
  const upper = (id: string): number => item(id).getBoundingClientRect().top + 5;
  const lower = (id: string): number => item(id).getBoundingClientRect().bottom - 5;
  const lines = (): (string | undefined)[][] => all("[data-insert]").map((e) => [e.dataset.lrow, e.dataset.insert]);

  const fire = (type: "pointerDown" | "pointerMove" | "pointerUp", el: Element | Window, y: number, pointerId = 1): void => {
    act(() => {
      fireEvent[type](el, { clientX: 30, clientY: y, button: 0, pointerId, pointerType: "touch" });
    });
  };

  const hold = async (id: string): Promise<void> => {
    fire("pointerDown", one(".row-grip", item(id)), upper(id));
    await wait(LONG_PRESS_MS + 30);
  };

  const shown = (t: TestSession, onOpen = vi.fn()): void => {
    render(
      <>
        <main className="phone-main">
          <Phone session={t.session} onOpen={onOpen} />
        </main>
        <Toasts />
      </>,
    );
  };

  it("holds, moves and drops inside a section and across, with the line and the lit header", async () => {
    const t = await made(SITE);
    const onOpen = vi.fn();
    shown(t, onOpen);
    await hold("a");
    fire("pointerMove", window, lower("b"));
    expect([lines(), one(".row-label").textContent, all(".row-lifted").length]).toEqual([[["b", "after"]], "Survey", 1]);
    fire("pointerUp", window, lower("b"));
    expect([sections()[0], lines(), all(".row-label")]).toEqual([["Site", ["Road", "Survey"]], [], []]);
    await hold("a");
    fire("pointerMove", window, one('[data-psec-head="outline:D"]').getBoundingClientRect().top + 5);
    expect([lines(), all(".lit").map((e) => e.dataset.psecHead)]).toEqual([[], ["outline:D"]]);
    fire("pointerUp", window, one('[data-psec-head="outline:D"]').getBoundingClientRect().top + 5);
    expect(sections()).toEqual([
      ["Site", ["Road"]],
      ["Dome", ["Shell", "Survey"]],
    ]);
    expect(all(".toast-offer .toast").map((e) => e.textContent)).toEqual(["Moved “Survey”.", "“Survey” is now in group Dome."]);
    expect(document.activeElement).toBe(one(".prow", item("a")));
    expect(onOpen).not.toHaveBeenCalled();
  });

  it("drops on the field at the end of a group after that group's last row, and nowhere on an empty group's field, as in the table", async () => {
    const t = await made([...SITE, { id: "E", name: "Empty", kind: "group" }]);
    shown(t);
    const field = (key: string): number => one(`.padd[data-add="${key}"]`).getBoundingClientRect().bottom - 5;
    await hold("d");
    fire("pointerMove", window, field("outline:S"));
    expect(lines()).toEqual([["b", "after"]]);
    fire("pointerMove", window, field("outline:E"));
    expect([lines(), all(".psec-title.lit")]).toEqual([[], []]);
    fire("pointerMove", window, field("outline:S"));
    fire("pointerUp", window, field("outline:S"));
    expect(t.session.view().plan.items.get("d")?.place.parent).toBe("S");
    expect(sections()[0]).toEqual(["Site", ["Survey", "Road", "Shell"]]);
  });

  it("opens a row on a tap, and moves nothing when the finger moves before the hold or a second one comes", async () => {
    const t = await made(SITE);
    const onOpen = vi.fn();
    shown(t, onOpen);
    fireEvent.click(one(".prow", item("a")));
    expect(onOpen.mock.calls).toEqual([["a"]]);
    fire("pointerDown", one(".row-grip", item("a")), upper("a"));
    fire("pointerMove", window, lower("b"));
    await wait(LONG_PRESS_MS + 30);
    fire("pointerUp", window, lower("b"));
    await hold("a");
    fire("pointerMove", window, lower("b"));
    fire("pointerDown", document.body, 400, 2);
    expect([lines(), all(".row-label")]).toEqual([[], []]);
    fire("pointerUp", window, lower("b"));
    expect(sections()[0]).toEqual(["Site", ["Survey", "Road"]]);
  });

  it("scrolls the page near its edge and stops at the end", async () => {
    const t = await made(SITE);
    shown(t);
    Object.defineProperty(one(".phone-main"), "scrollTop", { configurable: true, get: () => scrolled, set: (v: number) => (scrolled = Math.max(0, Math.min(40, v))) });
    await hold("a");
    fire("pointerMove", window, TOP + HEIGHT - 2);
    await wait(300);
    expect([scrolled, lines()]).toEqual([40, [["d", "after"]]]);
    fire("pointerUp", window, TOP + HEIGHT - 2);
    expect(sections()[1]).toEqual(["Dome", ["Shell", "Survey"]]);
  });

  it("refuses a place in a sorted List with the line, its button and its close control", async () => {
    window.localStorage.setItem(listKey(TEST_PLAN), JSON.stringify({ ...DEFAULT_LIST_PREFS, sort: [{ id: "name", dir: "asc" }] }));
    const t = await made(SITE);
    shown(t);
    const refuse = async (): Promise<void> => {
      await hold("a");
      fire("pointerMove", window, upper("b"));
      fire("pointerUp", window, upper("b"));
    };
    await refuse();
    expect(one(".sorted-note-text").textContent).toBe("The list is sorted by Name, so rows keep that order. To place rows yourself, switch the order to By hand.");
    fireEvent.click(one(".sorted-note-x"));
    expect(all(".sorted-note")).toEqual([]);
    await refuse();
    fireEvent.click(screen.getByRole("button", { name: "Arrange by hand" }));
    expect([all(".sorted-note"), sections()[0]]).toEqual([[], ["Site", ["Survey", "Road"]]]);
  });

  it("shows no handle on a read-only plan", async () => {
    const t = await made(SITE);
    vi.spyOn(t.session, "readOnly", "get").mockReturnValue(true);
    shown(t);
    expect([all(".row-grip"), all(".phone-list.rows-move")]).toEqual([[], []]);
  });

  it("moves the focused row with Alt and an arrow, and it keeps the focus in its new section", async () => {
    const t = await made(SITE);
    shown(t);
    act(() => one(".prow", item("b")).focus());
    act(() => {
      fireEvent.keyDown(one(".prow", item("b")), { key: "ArrowDown", altKey: true });
    });
    expect([sections(), document.activeElement]).toEqual([
      [
        ["Site", ["Survey"]],
        ["Dome", ["Road", "Shell"]],
      ],
      one(".prow", item("b")),
    ]);
  });
});

describe("adding tasks on the phone", () => {
  const SITE: readonly SeedItem[] = [
    { id: "S", name: "Site", kind: "group" },
    { id: "a", name: "Survey", parent: "S", start: "2026-11-10" },
    { id: "b", name: "Road", parent: "S", start: "2026-11-11" },
    { id: "D", name: "Dome", kind: "group" },
    { id: "d", name: "Shell", parent: "D", start: "2026-11-13" },
  ];

  let unstub = (): void => undefined;

  beforeEach(() => {
    setPlatform(IPHONE);
    unstub = stubVisualViewport();
  });

  afterEach(() => {
    cleanup();
    unstub();
    clearToasts();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    setPlatform(MAC);
  });

  const wait = async (): Promise<void> => {
    await act(async () => {
      await new Promise<void>((done) => setTimeout(done, 5));
    });
  };

  const show = async (seed: readonly SeedItem[] = SITE, onOpen = vi.fn()): Promise<TestSession> => {
    const t = await made(seed);
    render(
      <>
        <main className="phone-main">
          <Phone session={t.session} onOpen={onOpen} />
        </main>
        <Toasts />
      </>,
    );
    return t;
  };

  const field = (key: string): HTMLInputElement => {
    const el = one(`.prows > li.padd[data-add="${key}"] input`);
    if (!(el instanceof HTMLInputElement)) throw new Error("no field in " + key);
    return el;
  };

  const add = (el: HTMLInputElement, name: string): void => {
    act(() => el.focus());
    fireEvent.change(el, { target: { value: name } });
    fireEvent.keyDown(el, { key: "Enter" });
  };

  const paste = (el: HTMLInputElement, text: string): void => {
    fireEvent.paste(el, { clipboardData: { getData: () => text } });
  };

  it("ends every section with a field that keeps the focus, so the keyboard stays, and shows each task above it", async () => {
    await show();
    expect(all(".psec .prows").map((ul) => ul.lastElementChild?.getAttribute("data-add"))).toEqual(["outline:S", "outline:D"]);
    const el = field("outline:S");
    expect([el.getAttribute("aria-label"), el.getAttribute("enterkeyhint")]).toEqual(["Add a task to Site", "enter"]);
    ["Coat", "Balance", "Test"].forEach((name) => add(el, name));
    expect([sections(), el.isConnected, document.activeElement === el, el.value]).toEqual([
      [
        ["Site", ["Survey", "Road", "Coat", "Balance", "Test"]],
        ["Dome", ["Shell"]],
      ],
      true,
      true,
      "",
    ]);
    expect(all(".toast")).toEqual([]);
  });

  it("brings the field back into view after each add", async () => {
    await show();
    const el = field("outline:S");
    act(() => el.focus());
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    add(el, "Coat");
    expect(vi.mocked(Element.prototype.scrollIntoView).mock.contexts).toEqual([el.closest("li")]);
  });

  it("keeps what is scrolled into view, the field above the keyboard too, clear of the notice while it stands", async () => {
    await show();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("list-notice") ? new DOMRect(16, 540, 358, 60) : new DOMRect(0, 0, 0, 0);
    });
    const seen: string[] = [];
    vi.mocked(Element.prototype.scrollIntoView).mockImplementation(() => void seen.push(one(".phone-main").style.scrollPaddingBottom));
    add(field("outline:S"), "Coat");
    expect(seen).toEqual(["60px"]);
    fireEvent.click(within(one(".list-notice")).getByRole("button", { name: "Close" }));
    expect(one(".phone-main").style.scrollPaddingBottom).toBe("");
  });

  it("ends the list above the keyboard while the field has the focus, and brings the field there", async () => {
    await show();
    const main = one(".phone-main");
    vi.spyOn(main, "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 100, 390, window.innerHeight - 100 - Number.parseFloat(main.style.marginBottom || "0")));
    const el = field("outline:D");
    act(() => el.focus());
    vi.mocked(Element.prototype.scrollIntoView).mockClear();
    act(() => coverWindow(300));
    expect([main.style.marginBottom, vi.mocked(Element.prototype.scrollIntoView).mock.contexts]).toEqual(["300px", [el.closest("li")]]);
    act(() => el.blur());
    expect(main.style.marginBottom).toBe("");
  });

  it("adds pasted lines as one step, says so in the notice and undoes it there", async () => {
    const t = await show();
    const before = t.session.view().plan;
    paste(field("outline:D"), "- Coat\n- Balance");
    expect([sections()[1], one('.phone-list > .list-notice [role="status"]').textContent]).toEqual([["Dome", ["Shell", "Coat", "Balance"]], "Added 2 tasks to “Dome”."]);
    fireEvent.click(within(one(".list-notice")).getByRole("button", { name: "Undo" }));
    expect(t.session.view().plan).toEqual(before);
    fireEvent.click(within(one(".list-notice")).getByRole("button", { name: "Close" }));
    expect(all(".list-notice")).toEqual([]);
  });

  it("holds the order while the field has the focus, and lets go when it is left or a handle is pressed", async () => {
    window.localStorage.setItem(listKey(TEST_PLAN), JSON.stringify({ ...DEFAULT_LIST_PREFS, sort: [{ id: "name", dir: "asc" }] }));
    await show();
    add(field("outline:S"), "Coat");
    expect(sections()[0]).toEqual(["Site", ["Road", "Survey", "Coat"]]);
    act(() => field("outline:S").blur());
    await wait();
    expect([sections()[0], all('li[data-flash="land"] .prow-name').map((e) => e.textContent)]).toEqual([["Site", ["Coat", "Road", "Survey"]], ["Coat"]]);
    add(field("outline:S"), "Zero");
    add(field("outline:S"), "Align");
    expect(sections()[0]).toEqual(["Site", ["Coat", "Road", "Survey", "Zero", "Align"]]);
    fireEvent.pointerDown(one('[data-lrow="b"] .row-grip'), { pointerId: 1, button: 0, pointerType: "touch" });
    expect(sections()[0]).toEqual(["Site", ["Align", "Coat", "Road", "Survey", "Zero"]]);
    fireEvent.pointerCancel(window, { pointerId: 1 });
  });

  it("keeps a new task the filter hides until the field is left", async () => {
    const t = await show();
    act(() => {
      t.session.apply({ t: "schedule", item: "a", set: { start: null } });
    });
    filterBy({ only: "unscheduled" });
    add(field("outline:S"), "Coat");
    expect(sections()).toEqual([["Site", ["Survey", "Coat"]]]);
    act(() => field("outline:S").blur());
    await wait();
    expect([sections(), one('.list-notice [role="status"]').textContent]).toEqual([[["Site", ["Survey"]]], "“Coat” is saved. This view does not show it."]);
  });

  it("still opens a row on a tap, and none on a tap in the field", async () => {
    const onOpen = vi.fn();
    await show(SITE, onOpen);
    fireEvent.click(field("outline:S"));
    expect(onOpen).not.toHaveBeenCalled();
    fireEvent.click(row("Road"));
    expect(onOpen.mock.calls).toEqual([["b"]]);
  });

  it("has no field during a search or on a read-only plan", async () => {
    const t = await show();
    search("Road");
    expect(all(".padd")).toEqual([]);
    search("");
    expect(all(".padd")).toHaveLength(2);
    act(() => t.session.setReadOnly("This plan is read-only."));
    expect(all(".padd")).toEqual([]);
  });
});

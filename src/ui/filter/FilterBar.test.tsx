import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonId } from "../../domain/model";
import { peopleOf } from "../../domain/people";
import type { PlanSession } from "../../store/session";
import { LINUX, setPlatform } from "../../test/platform";
import { fs, TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { DEFAULT_DEVICE, DEVICE_KEY } from "../device";
import { useUi, type UiState } from "../state";
import { BLANK_FILTER, MAX_VALUES, type PlanFilter } from "./filter";
import { BLANK_RECORD, filterKey, readFilter, readSavedViews, updateViews, viewsKey, type FilterRecord, type SavedView } from "./store";
import { VALUE_LIMIT } from "./text";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(LINUX);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const SEED: readonly SeedItem[] = [
  { id: "site", name: "Site", kind: "group" },
  { id: "pier", name: "Pier", kind: "group", parent: "site" },
  { id: "pour", name: "Pour", parent: "pier", start: "2026-11-02", dur: 2 },
  { id: "bolt", name: "Bolt", parent: "site", start: "2026-11-10", dur: 3, deps: [fs("pour")] },
  { id: "crane", name: "Crane", start: "2026-11-11", dur: 1, status: "done", progress: 100 },
  { id: "set", name: "Dome set", kind: "milestone", start: "2026-11-30" },
  { id: "idea", name: "Idea" },
];

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

interface Crew {
  t: TestSession;
  ada: PersonId;
  noor: PersonId;
}

const crewed = async (seed: readonly SeedItem[] = SEED): Promise<Crew> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "sky", after: null });
  const [{ id: ada }] = peopleOf(t.session.view().plan);
  t.session.apply({ t: "person", op: "add", name: "Noor", initials: "NO", colour: "lime", after: ada });
  const [, { id: noor }] = peopleOf(t.session.view().plan);
  return { t, ada, noor };
};

const assigned = async (): Promise<Crew> => {
  const c = await crewed();
  c.t.session.apply({ t: "assign", items: ["pour", "bolt"], person: c.ada });
  c.t.session.apply({ t: "assign", items: ["set"], person: c.noor });
  return c;
};

const store = (filter: Partial<PlanFilter>): void => {
  window.localStorage.setItem(filterKey(TEST_PLAN), JSON.stringify({ ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter } }));
};

const stored = (): PlanFilter => readFilter(window.localStorage, TEST_PLAN).filter;

const show = async (t: TestSession, tab = "List"): Promise<void> => {
  render(withSync(shellFor(t).ui));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: tab }));
};

const one = (sel: string): HTMLElement => {
  const el = document.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll(sel)].filter((e): e is HTMLElement => e instanceof HTMLElement);

const rowIds = (): (string | undefined)[] => all("tbody tr[data-lrow]").map((r) => r.dataset.lrow);

const button = (part: string): HTMLElement => one(`.filter-bar [data-filter="${part}"]`);

const labels = (): (string | null)[] => all(".filter-bar [data-filter]").map((b) => b.textContent);

const open = (part: string): void => {
  button(part).focus();
  fireEvent.click(button(part));
};

const ticks = (): (string | boolean | null)[][] => all(".filter-pop label").map((l) => [l.textContent, l.querySelector("input")?.checked ?? null]);

const tick = (name: string): HTMLInputElement => {
  const label = all(".filter-pop label").find((l) => l.textContent === name);
  const input = label?.querySelector("input");
  if (input === null || input === undefined) throw new Error(`no tick ${name}`);
  return input;
};

const press = (name: string): void => {
  act(() => tick(name).click());
};

const uiNow = (): UiState => {
  const { results } = vi.mocked(useUi).mock;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value[0];
};

const setUiNow = (patch: Partial<UiState>): void => {
  const { results } = vi.mocked(useUi).mock;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  act(() => r.value[1](patch));
};

const count = (): string | null => document.querySelector(".filter-count")?.textContent ?? null;

const toasts = (): (string | null)[] => all(".toast").map((t) => t.textContent);

describe("the filter bar", () => {
  it("stands over the List with four buttons, all tasks shown, and without Clear or a count", async () => {
    const { t } = await assigned();
    await show(t);
    expect(one(".filter-bar .filter-title").textContent).toBe("Filter");
    expect(labels()).toEqual(["Person: all ▾", "Step: all ▾", "Any dates ▾", "More ▾"]);
    expect(all(".filter-bar [data-filter]").map((b) => [b.getAttribute("aria-haspopup"), b.getAttribute("aria-expanded"), b.classList.contains("on")])).toEqual(
      Array.from({ length: 4 }, () => ["dialog", "false", false]),
    );
    expect([count(), rowIds()]).toEqual([null, ["bolt", "pour", "crane", "set", "idea"]]);
  });

  it("stands over the Board with the same filter, and over the Timeline, and is not over a plan without tasks", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t, "Board");
    expect([labels(), count()]).toEqual([["Person: Ada ▾", "Step: all ▾", "Any dates ▾", "More ▾", "Clear", "Save as view…"], "2 of 5 tasks"]);
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect([labels(), count()]).toEqual([["Person: Ada ▾", "Step: all ▾", "Any dates ▾", "More ▾", "Clear", "Save as view…"], "2 of 5 tasks"]);
    cleanup();
    const { t: bare } = await crewed([]);
    await show(bare);
    expect(all(".filter-bar")).toEqual([]);
  });

  it("asks on the Timeline, while a filter is on, whether the other tasks are hidden or dimmed, and keeps the answer", async () => {
    const { t, ada } = await assigned();
    await show(t, "Timeline");
    expect(all(".filter-others")).toEqual([]);
    open("person");
    press("Ada");
    const others = screen.getByRole("group", { name: "Other tasks in the Timeline" });
    const pressed = (): [string | null, string | null][] => [...others.querySelectorAll("button")].map((b) => [b.textContent, b.getAttribute("aria-pressed")]);
    expect(one(".filter-others > span").textContent).toBe("In the Timeline, other tasks are");
    expect(pressed()).toEqual([["hidden", "true"], ["dimmed", "false"]]);
    fireEvent.click(others.querySelectorAll("button")[1]);
    expect(pressed()).toEqual([["hidden", "false"], ["dimmed", "true"]]);
    expect(readFilter(window.localStorage, TEST_PLAN)).toEqual({ ...BLANK_RECORD, filter: { ...BLANK_FILTER, values: [{ f: "assignee", v: ada }] }, others: "dim" });
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect(all(".filter-others")).toEqual([]);
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    fireEvent.click(one('[data-filter="clear"]'));
    expect(all(".filter-others")).toEqual([]);
    expect(readFilter(window.localStorage, TEST_PLAN).others).toBe("dim");
  });

  it("keeps the Person popover open over two ticks, shows the tasks of either, and closes with its button", async () => {
    const { t, ada, noor } = await assigned();
    await show(t);
    open("person");
    expect([one(".filter-pop h3").textContent, one(".filter-pop").getAttribute("aria-label"), button("person").getAttribute("aria-expanded")]).toEqual(["Person", "Person", "true"]);
    expect(ticks()).toEqual([
      ["Ada", false],
      ["Noor", false],
      ["Unassigned", false],
    ]);
    expect(document.activeElement).toBe(tick("Ada"));
    press("Ada");
    expect([button("person").textContent, button("person").classList.contains("on"), rowIds(), count()]).toEqual(["Person: Ada ▾", true, ["bolt", "pour"], "2 of 5 tasks"]);
    press("Noor");
    expect([button("person").textContent, rowIds(), count()]).toEqual(["Person: 2 chosen ▾", ["bolt", "pour", "set"], "3 of 5 tasks"]);
    expect(stored().values).toEqual([
      { f: "assignee", v: ada },
      { f: "assignee", v: noor },
    ]);
    fireEvent.click(one('.filter-pop button[aria-label="Close"]'));
    expect([all(".filter-pop"), document.activeElement]).toEqual([[], button("person")]);
  });

  it("goes from one open popover straight to another, which returns the focus to its own button", async () => {
    const { t } = await assigned();
    await show(t);
    open("person");
    open("step");
    expect([all(".filter-pop").length, one(".filter-pop").getAttribute("aria-label")]).toEqual([1, "Step"]);
    fireEvent.click(one('.filter-pop button[aria-label="Close"]'));
    expect(document.activeElement).toBe(button("step"));
  });

  it("leaves the plan and the view alone when Delete or 2 is pressed on a tick", async () => {
    const { t } = await assigned();
    await show(t);
    fireEvent.pointerDown(one('[data-lrow="bolt"]'), { button: 0, clientX: 1, clientY: 1, pointerId: 1 });
    fireEvent.pointerUp(one('[data-lrow="bolt"]'), { button: 0, clientX: 1, clientY: 1, pointerId: 1 });
    expect(uiNow().selected).toBe("bolt");
    open("person");
    const before = t.session.view().plan;
    tick("Ada").focus();
    fireEvent.keyDown(tick("Ada"), { key: "Delete" });
    fireEvent.keyDown(tick("Ada"), { key: "2" });
    expect([t.session.view().plan === before, uiNow().view]).toEqual([true, "list"]);
  });

  it("filters by step, with No step last", async () => {
    const { t } = await assigned();
    await show(t);
    open("step");
    expect(one(".filter-pop h3").textContent).toBe("Step");
    expect(ticks().slice(-1)[0]).toEqual(["No step", false]);
    press("No step");
    expect(button("step").textContent).toBe("Step: No step ▾");
    expect(stored().values).toEqual([{ f: "step", v: null }]);
  });

  it("closes Dates after one pick, marks it, and takes it back with Any dates", async () => {
    const { t } = await assigned();
    await show(t);
    open("dates");
    expect(all(".filter-pop .filter-when").map((b) => [b.textContent, b.getAttribute("aria-pressed")])).toEqual([
      ["✓Any dates", "true"],
      ["Running this week", "false"],
      ["Starts in the next 30 days", "false"],
      ["Late", "false"],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Running this week" }));
    expect([all(".filter-pop"), button("dates").textContent, rowIds()]).toEqual([[], "Running this week ▾", ["bolt", "crane"]]);
    open("dates");
    fireEvent.click(one('.filter-when[data-when="any"]'));
    expect([stored(), rowIds().length]).toEqual([BLANK_FILTER, 5]);
  });

  it("holds the rest under More, in three parts, and names a single choice on the button", async () => {
    const { t } = await assigned();
    await show(t);
    open("more");
    expect(all(".filter-pop fieldset").map((f) => [f.querySelector("legend")?.textContent, [...f.querySelectorAll("label")].map((l) => l.textContent)])).toEqual([
      ["Show", ["Everything", "Open", "Due soon", "Blocked", "Unscheduled", "Done"]],
      ["Kind", ["Task", "Milestone"]],
      ["Group", ["Site", "Site › Pier", "Not in a group"]],
    ]);
    press("Open");
    expect([button("more").textContent, rowIds()]).toEqual(["More: Open ▾", ["bolt", "pour", "set", "idea"]]);
    press("Task");
    press("Site");
    expect([button("more").textContent, rowIds(), count()]).toEqual(["More: 3 chosen ▾", ["bolt", "pour"], "2 of 5 tasks"]);
  });

  it("offers Mine once this device knows who you are", async () => {
    const { t, ada } = await assigned();
    window.localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...DEFAULT_DEVICE, me: { [TEST_PLAN]: ada } }));
    await show(t);
    open("more");
    press("Mine");
    expect([rowIds(), button("more").textContent, tick("Mine").closest("label")?.title]).toEqual([["bolt", "pour"], "More: Mine ▾", "Open items assigned to Ada (This is me)"]);
  });

  it("says that Mine needs a person, with the way to choose one", async () => {
    const { t } = await assigned();
    store({ only: "mine" });
    await show(t);
    expect(one(".filter-notes").textContent).toContain("Mine needs “This is me”.");
    fireEvent.click(one(".filter-notes .mine-choose"));
    expect(uiNow().settings).toBe("general");
  });

  it("clears everything with one press and gives the focus to Person", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }], when: "late", only: "open" });
    await show(t);
    expect(rowIds()).toEqual(["pour"]);
    button("clear").focus();
    fireEvent.click(button("clear"));
    expect([stored(), rowIds().length, count(), document.activeElement]).toEqual([BLANK_FILTER, 5, null, button("person")]);
    expect(all('.filter-bar [data-filter="clear"]')).toEqual([]);
  });

  it("names a removed person, says that this part matches nothing, and lets it be unticked", async () => {
    const { t, noor } = await assigned();
    t.session.apply({ t: "person", op: "remove", person: noor, to: null });
    store({ values: [{ f: "assignee", v: noor }] });
    await show(t);
    expect(one(".filter-notes").textContent).toBe("This filter names a person, step or group that was removed. That part matches nothing.");
    open("person");
    const [last] = ticks().slice(-1);
    expect([button("person").textContent, last?.[1]]).toEqual([`Person: ${String(last?.[0])} ▾`, true]);
    press(String(last?.[0]));
    expect([stored(), ticks().map((x) => x[0]), all(".filter-notes"), document.activeElement]).toEqual([BLANK_FILTER, ["Ada", "Unassigned"], [], tick("Ada")]);
  });

  it("names a removed step and a removed group", async () => {
    const { t } = await assigned();
    store({ values: [{ f: "step", v: "gone1" }] });
    await show(t);
    expect(button("step").textContent).toBe("Step: a removed step ▾");
    cleanup();
    store({ values: [{ f: "group", v: "gone1" }] });
    await show(t);
    expect(button("more").textContent).toBe("More: a removed group ▾");
  });

  it("refuses one value too many with the limit", async () => {
    const { t } = await assigned();
    const values = Array.from({ length: MAX_VALUES }, (_, i) => ({ f: "group" as const, v: `gone${i}` }));
    store({ values });
    await show(t);
    open("person");
    press("Ada");
    expect([stored().values.length, toasts()]).toEqual([MAX_VALUES, [VALUE_LIMIT]]);
  });

  it("puts one sentence in the place of a List in which nothing fits, and Columns still opens", async () => {
    const { t, noor } = await assigned();
    store({ values: [{ f: "assignee", v: noor }], only: "done" });
    await show(t);
    expect([one(".none-fits").textContent, all("table.list"), count()]).toEqual(["No task fits this filter. Press Clear to see all tasks.", [], "0 of 5 tasks"]);
    setUiNow({ columnsAsk: uiNow().columnsAsk + 1 });
    expect(one(".cols-pop").getAttribute("aria-label")).toBe("Columns");
    setUiNow({ rowAsk: { item: "bolt", by: 1 } });
    expect(toasts()).toEqual(["“Bolt” is not shown in this List, so it cannot be moved here."]);
    fireEvent.click(one('.cols-pop button[aria-label="Close"]'));
    fireEvent.click(button("clear"));
    expect(rowIds().length).toBe(5);
  });

  it("tells a search without a match inside the filter from one without any filter", async () => {
    const { t } = await assigned();
    store({ only: "open" });
    await show(t);
    setUiNow({ query: "crane" });
    expect(one(".list-wrap .note").textContent).toBe("No task in this filter matches “crane”.");
    fireEvent.click(button("clear"));
    expect(rowIds()).toEqual(["crane"]);
    setUiNow({ query: "zebra" });
    expect(one(".list-wrap .note").textContent).toBe("Nothing here matches “zebra”.");
  });

  it("keeps a new task that does not fit in view while it is selected, says so, and does not count it", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t);
    act(() => {
      fireEvent.keyDown(window, { key: "n" });
    });
    const made = uiNow().selected;
    if (made === null) throw new Error("N selected nothing");
    expect([uiNow().kept, rowIds().includes(made), rowIds().length, count()]).toEqual([made, true, 3, "2 of 6 tasks"]);
    expect(toasts().slice(-1)).toEqual(["“New task” does not fit the filter. It stays in view while it is selected."]);
    setUiNow({ selected: "pour" });
    expect([uiNow().kept, rowIds()]).toEqual([null, ["bolt", "pour"]]);
  });

  it("lets the kept task go when the filter changes", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t);
    setUiNow({ selected: "idea", kept: "idea" });
    expect(rowIds()).toEqual(["bolt", "pour", "idea"]);
    open("person");
    press("Noor");
    expect([uiNow().kept, uiNow().selected, rowIds()]).toEqual([null, "idea", ["bolt", "pour", "set"]]);
  });

  it("follows a change of the plan from another device without a break", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t);
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    peer.session.apply({ t: "assign", items: ["idea"], person: ada });
    act(() => peer.sync());
    expect([rowIds(), count()]).toEqual([["bolt", "pour", "idea"], "3 of 5 tasks"]);
  });
});

describe("the Select button", () => {
  it("stands after Save as view and before the count, in every view", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t);
    expect([...one(".filter-bar").children].map((e) => e.textContent).slice(-3)).toEqual(["Save as view…", "Select", "2 of 5 tasks"]);
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(screen.queryByRole("button", { name: "Select" })).not.toBeNull();
  });
});

describe("the saved views over the filter", () => {
  const OPEN: SavedView = { id: "view1", name: "Open work", tab: "board", filter: { ...BLANK_FILTER, only: "open" } };
  const LATE: SavedView = { id: "view2", name: "Late", tab: "list", filter: { ...BLANK_FILTER, when: "late" } };

  const save = (...views: SavedView[]): void => updateViews(window.localStorage, TEST_PLAN, () => views);

  const savedViews = (): readonly SavedView[] => {
    const read = readSavedViews(window.localStorage, TEST_PLAN);
    if (read.k !== "ok") throw new Error(`the views read as ${read.k}`);
    return read.views;
  };

  const record = () => readFilter(window.localStorage, TEST_PLAN);

  const showWith = async (t: TestSession, tab: string, over: Partial<FilterRecord>): Promise<void> => {
    window.localStorage.setItem(filterKey(TEST_PLAN), JSON.stringify({ ...BLANK_RECORD, ...over }));
    await show(t, tab);
  };

  const viewButtons = (): (string | null)[][] => all(".views-bar [data-view-id]").map((b) => [b.textContent, b.getAttribute("aria-pressed")]);

  const viewButton = (id: string): HTMLElement => one(`.views-bar [data-view-id="${id}"]`);

  const more = (): HTMLElement => one('.views-bar button[aria-label="View menu"]');

  const rowsOfMenu = (): (string | null)[] => all('.context-menu [role="menuitem"]').map((r) => r.textContent);

  const choose = (row: string): void => {
    more().focus();
    fireEvent.click(more());
    fireEvent.click(screen.getByRole("menuitem", { name: row }));
  };

  const nameField = (): HTMLInputElement => {
    const el = one(".modal .view-field input");
    if (!(el instanceof HTMLInputElement)) throw new Error("the name is no input");
    return el;
  };

  const startSaving = (name: string): void => {
    button("save").focus();
    fireEvent.click(button("save"));
    fireEvent.change(nameField(), { target: { value: name } });
  };

  const submit = (): void => {
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
  };

  it("starts with All tasks alone, which says changed while a filter is on, and has no menu", async () => {
    const { t } = await assigned();
    await show(t);
    expect([one(".views-bar .filter-title").textContent, one(".views-bar").getAttribute("aria-label"), viewButtons(), all(".views-bar .view-more")]).toEqual(["Views", "Views", [["All tasks", "true"]], []]);
    expect(all('.filter-bar [data-filter="save"]')).toEqual([]);
    open("more");
    press("Open");
    expect(viewButtons()).toEqual([["All tasks (changed)", "true"]]);
    fireEvent.click(viewButton(""));
    expect([viewButtons(), stored(), rowIds().length]).toEqual([[["All tasks", "true"]], BLANK_FILTER, 5]);
  });

  it("saves the filter and the tab under a name, says so, and gives the focus to the new view", async () => {
    const { t, ada } = await assigned();
    store({ values: [{ f: "assignee", v: ada }] });
    await show(t);
    button("save").focus();
    fireEvent.click(button("save"));
    const dialog = screen.getByRole("dialog", { name: "Save as view" });
    expect([nameField().value, document.activeElement, dialog.querySelector(".view-note")?.textContent]).toEqual([
      "New view",
      nameField(),
      "A view keeps the filter and whether you look at Timeline, Board or List. It stays on this device.",
    ]);
    expect(dialog.querySelector('button[aria-label="Close"]')).not.toBeNull();
    fireEvent.change(nameField(), { target: { value: " Ada’s work " } });
    submit();
    const [made] = savedViews();
    expect(made).toEqual({ id: made?.id, name: "Ada’s work", tab: "list", filter: { ...BLANK_FILTER, values: [{ f: "assignee", v: ada }] } });
    expect([record().view, viewButtons(), toasts()]).toEqual([made?.id, [["All tasks", "false"], ["Ada’s work", "true"]], ["View “Ada’s work” saved."]]);
    expect([screen.queryByRole("dialog"), all('.filter-bar [data-filter="save"]'), document.activeElement]).toEqual([null, [], viewButton(made?.id ?? "none")]);
  });

  it("refuses a name under the field, keeps the dialog, and gives the focus back on Cancel", async () => {
    const { t } = await assigned();
    save(LATE);
    store({ only: "open" });
    await show(t);
    startSaving("late");
    submit();
    const error = one('.modal [role="alert"]');
    expect([error.textContent, nameField().getAttribute("aria-invalid"), nameField().getAttribute("aria-describedby"), document.activeElement]).toEqual(["A view named “Late” already exists.", "true", error.id, nameField()]);
    fireEvent.change(nameField(), { target: { value: "" } });
    expect(all('.modal [role="alert"]')).toEqual([]);
    submit();
    expect(one('.modal [role="alert"]').textContent).toBe("Enter a name.");
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect([screen.queryByRole("dialog"), document.activeElement, savedViews(), record().view]).toEqual([null, button("save"), [LATE], null]);
  });

  it("refuses the 21st view with the limit and opens no dialog", async () => {
    const { t } = await assigned();
    save(...Array.from({ length: 20 }, (_, i) => ({ ...LATE, id: `v${i}`, name: `View ${i}` })));
    store({ only: "open" });
    await show(t);
    fireEvent.click(button("save"));
    expect([screen.queryByRole("dialog"), toasts()]).toEqual([null, ["A plan can have at most 20 views on this device. Delete one before saving another."]]);
  });

  it("shows a view with its filter and its tab, and leaves how other tasks show as it was", async () => {
    const { t } = await assigned();
    save(OPEN, LATE);
    await showWith(t, "List", { others: "dim" });
    fireEvent.click(viewButton("view1"));
    expect([uiNow().view, record(), viewButtons()]).toEqual([
      "board",
      { v: 1, filter: OPEN.filter, view: "view1", others: "dim" },
      [["All tasks", "false"], ["Open work", "true"], ["Late", "false"]],
    ]);
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect(viewButtons()[1]).toEqual(["Open work", "true"]);
    fireEvent.click(viewButton(""));
    expect([uiNow().view, record().view, stored()]).toEqual(["timeline", null, BLANK_FILTER]);
  });

  it("goes back to the view's own filter when the changed view is pressed again", async () => {
    const { t } = await assigned();
    save(LATE);
    await showWith(t, "List", { filter: { ...LATE.filter, only: "open" }, view: "view2" });
    expect(viewButtons()[1]).toEqual(["Late (changed)", "true"]);
    fireEvent.click(viewButton("view2"));
    expect([viewButtons()[1], stored()]).toEqual([["Late", "true"], LATE.filter]);
  });

  it("names the view over its menu, which offers to save or undo changes only while there are some", async () => {
    const { t } = await assigned();
    save(LATE);
    await showWith(t, "List", { filter: LATE.filter, view: "view2" });
    expect(all('.filter-bar [data-filter="save"]')).toEqual([]);
    fireEvent.click(more());
    expect([one(".context-menu-heading").textContent, screen.getByRole("menu").getAttribute("aria-label"), more().getAttribute("aria-expanded"), rowsOfMenu()]).toEqual(["Late", "View menu", "true", ["Delete this view"]]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect(all(".context-menu")).toEqual([]);
    open("more");
    press("Open");
    fireEvent.click(one('.filter-pop button[aria-label="Close"]'));
    fireEvent.click(more());
    expect(rowsOfMenu()).toEqual(["Save the changes", "Undo the changes", "Delete this view"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Undo the changes" }));
    expect([stored(), viewButtons()[1], record().view]).toEqual([LATE.filter, ["Late", "true"], "view2"]);
  });

  it("leaves the plan alone while its menu is open, wherever the focus went, and closes on Escape after a press on the title", async () => {
    const { t } = await assigned();
    save(LATE);
    await showWith(t, "List", { view: "view2" });
    setUiNow({ selected: "bolt" });
    const before = t.session.view().plan;
    more().focus();
    fireEvent.click(more());
    const title = one(".context-menu-heading");
    fireEvent.pointerDown(title);
    if (fireEvent.mouseDown(title, { detail: 1 }) && document.activeElement instanceof HTMLElement) document.activeElement.blur();
    expect(document.activeElement).toBe(one('.context-menu [role="menuitem"]'));
    ["Delete", "2"].forEach((k) => fireEvent.keyDown(document.body, { key: k }));
    expect([t.session.view().plan === before, uiNow().view, uiNow().selected]).toEqual([true, "list", "bolt"]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    expect([all(".context-menu"), uiNow().selected, document.activeElement]).toEqual([[], "bolt", more()]);
  });

  it("saves the changes, the tab included", async () => {
    const { t } = await assigned();
    save(LATE, OPEN);
    await showWith(t, "Board", { filter: { ...LATE.filter, only: "open" }, view: "view2" });
    choose("Save the changes");
    expect([savedViews(), toasts(), viewButtons()[1]]).toEqual([[{ ...LATE, tab: "board", filter: { ...LATE.filter, only: "open" } }, OPEN], ["View “Late” saved."], ["Late", "true"]]);
  });

  it("deletes a view, shows all tasks, and puts it back at its place with Undo without switching to it", async () => {
    const { t } = await assigned();
    save(LATE, OPEN);
    await showWith(t, "List", { filter: LATE.filter, view: "view2" });
    const before = t.session.view().plan;
    choose("Delete this view");
    expect([savedViews(), record().view, stored(), toasts(), document.activeElement]).toEqual([[OPEN], null, BLANK_FILTER, ["View “Late” deleted. No task was changed."], viewButton("")]);
    fireEvent.click(one(".toast-actions .button-small"));
    expect([savedViews(), record().view, viewButtons()[0], t.session.view().plan === before]).toEqual([[LATE, OPEN], null, ["All tasks", "true"], true]);
  });

  it("says that a view deleted elsewhere is gone instead of saving into nothing", async () => {
    const { t } = await assigned();
    save(LATE);
    await showWith(t, "List", { filter: { ...LATE.filter, only: "open" }, view: "view2" });
    fireEvent.click(more());
    window.localStorage.setItem(viewsKey(TEST_PLAN), JSON.stringify({ v: 1, views: [] }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Save the changes" }));
    expect([toasts(), savedViews(), viewButtons()]).toEqual([["View “Late” was deleted in another window. Nothing was changed."], [], [["All tasks (changed)", "true"]]]);
  });

  it("goes back to All tasks with Clear", async () => {
    const { t } = await assigned();
    save(LATE);
    await showWith(t, "List", { filter: LATE.filter, view: "view2" });
    fireEvent.click(button("clear"));
    expect([record(), viewButtons()]).toEqual([BLANK_RECORD, [["All tasks", "true"], ["Late", "false"]]]);
  });

  it("keeps a removed person in a view and says so", async () => {
    const { t, noor } = await assigned();
    t.session.apply({ t: "person", op: "remove", person: noor, to: null });
    save({ ...LATE, name: "Noor", filter: { ...BLANK_FILTER, values: [{ f: "assignee", v: noor }] } });
    await show(t);
    fireEvent.click(viewButton("view2"));
    expect([count(), one(".filter-notes").textContent, viewButtons()[1]]).toEqual(["0 of 5 tasks", "This filter names a person, step or group that was removed. That part matches nothing.", ["Noor", "true"]]);
  });

  it("says that the views cannot be read, copies all of their text, and starts over only after a question", async () => {
    const { t } = await assigned();
    const text = `{"v":1,"views":[${'"x",'.repeat(200)}`;
    window.localStorage.setItem(viewsKey(TEST_PLAN), text);
    store({ only: "open" });
    const written: string[] = [];
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: (x: string) => Promise.resolve(void written.push(x)) } });
    await show(t);
    expect([one('.views-trouble p[role="status"]').textContent, viewButtons(), all('.filter-bar [data-filter="save"]')]).toEqual([
      "The saved views for this plan could not be read. They were not changed.",
      [["All tasks (changed)", "true"]],
      [],
    ]);
    fireEvent.click(screen.getByRole("button", { name: "Copy details" }));
    await settle();
    vi.unstubAllGlobals();
    expect([written.length, written[0]?.endsWith(text), toasts()]).toEqual([1, true, ["Details copied"]]);
    const ask = (): HTMLElement => screen.getByRole("dialog", { name: "Delete the unreadable views of this plan on this device?" });
    const answer = (label: string): void => {
      fireEvent.click(screen.getByRole("button", { name: "Start over…" }));
      fireEvent.click(within(ask()).getByRole("button", { name: label }));
    };
    answer("Cancel");
    expect(window.localStorage.getItem(viewsKey(TEST_PLAN))).toBe(text);
    answer("Delete");
    expect([window.localStorage.getItem(viewsKey(TEST_PLAN)), all(".views-trouble"), screen.queryByRole("dialog"), stored().only, document.activeElement]).toEqual([null, [], null, "open", viewButton("")]);
    expect(all('.filter-bar [data-filter="save"]')).toHaveLength(1);
  });

  it("offers nothing but an update for views from a newer WebBoard", async () => {
    const { t } = await assigned();
    window.localStorage.setItem(viewsKey(TEST_PLAN), '{"v":2,"all":[]}');
    store({ only: "open" });
    await show(t);
    expect([one(".views-trouble").textContent, all(".views-trouble button"), all('.filter-bar [data-filter="save"]')]).toEqual(["The saved views for this plan come from a newer WebBoard. Update WebBoard to use them.", [], []]);
    expect(window.localStorage.getItem(viewsKey(TEST_PLAN))).toBe('{"v":2,"all":[]}');
  });
});

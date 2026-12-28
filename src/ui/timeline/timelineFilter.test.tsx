import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toDay } from "../../domain/dates";
import type { ItemId } from "../../domain/model";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { clearToasts } from "../../design/ui/Toast";
import { fs, TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { MAC, setPlatform } from "../../test/platform";
import { shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { BLANK_FILTER, type Others, type PlanFilter } from "../filter/filter";
import { BLANK_RECORD, filterKey, writeFilter } from "../filter/store";
import { useUi, type UiState } from "../state";
import { geometry, ROW } from "./geometry";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const sessions: PlanSession[] = [];
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tl-scroll") ? 700 : 0;
    },
  });
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  if (clientHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  else Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const SEED: readonly SeedItem[] = [
  { id: "crane", name: "Crane", start: "2026-11-02", dur: 1 },
  { id: "site", name: "Site", kind: "group" },
  { id: "pour", name: "Pour", parent: "site", start: "2026-11-10", dur: 2, deps: [fs("crane")] },
  { id: "set", name: "Dome set", kind: "milestone", parent: "site", start: "2026-11-30", deps: [fs("pour")] },
  { id: "fit", name: "Fit-out", kind: "group" },
  { id: "bolt", name: "Bolt", parent: "fit", start: "2026-12-07", dur: 3 },
  { id: "hand", name: "Handover", kind: "milestone", start: "2026-12-14", deps: [fs("set")] },
  { id: "idea", name: "Idea" },
  { id: "dome", name: "Dome idea" },
];

const MILESTONES: Partial<PlanFilter> = { values: [{ f: "kind", v: "milestone" }] };
const UNDATED: Partial<PlanFilter> = { only: "unscheduled" };
const NOTHING: Partial<PlanFilter> = { only: "done" };
const ONLY_UNDATED = "Only tasks without dates fit this filter. Board and List show them.";

const recordOf = (filter: Partial<PlanFilter>, others: Others) => ({ ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter }, others });

const change = (filter: Partial<PlanFilter>, others: Others = "hide"): void => act(() => writeFilter(window.localStorage, TEST_PLAN, recordOf(filter, others)));

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const shown = async (filter: Partial<PlanFilter>, others: Others = "hide", seed: readonly SeedItem[] = SEED): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  window.localStorage.setItem(filterKey(TEST_PLAN), JSON.stringify(recordOf(filter, others)));
  render(withSync(shellFor(t).ui));
  await settle();
  return t;
};

const uiNow = (): [UiState, (patch: Partial<UiState>) => void] => {
  const { results } = vi.mocked(useUi).mock;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const setUi = (patch: Partial<UiState>): void => act(() => uiNow()[1](patch));

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll(sel)].filter((e): e is HTMLElement => e instanceof HTMLElement);

const one = (sel: string): HTMLElement => {
  const el = document.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const nameOf = (row: HTMLElement): string | null => row.querySelector(".name")?.textContent ?? null;
const rows = (): (string | null)[] => all(".tl-row").map(nameOf);
const asides = (): (string | null)[] => all(".tl-row.aside").map(nameOf);
const bars = (): (string | undefined)[] => all("[data-bar]").map((b) => b.dataset.bar);
const chips = (): (string | null)[] => all("[data-chip]").map((c) => c.textContent).sort();
const trayTitle = (): string | null => one(".tray-title").textContent;
const toasts = (): (string | null)[] => all(".toast").map((t) => t.textContent);
const linkClasses = (): (string | null)[] => [...document.querySelectorAll(".tl-links > path")].map((p) => p.getAttribute("class"));
const NO_FIT = (name: string): string => `“${name}” does not fit the filter. It stays in view while it is selected.`;

const key = (k: string, o: Partial<KeyboardEventInit> = {}, el: Element = document.body): void => {
  act(() => {
    fireEvent.keyDown(el, { key: k, ...o });
  });
};

const pointer = (el: Element, kind: "down" | "move" | "up", x: number, y = 0): void => {
  const init = { clientX: x, clientY: y, button: 0, pointerId: 1, pointerType: "mouse" };
  act(() => {
    if (kind === "down") fireEvent.pointerDown(el, init);
    else if (kind === "move") fireEvent.pointerMove(el, init);
    else fireEvent.pointerUp(el, init);
  });
};

const click = (el: Element, x = 5): void => {
  pointer(el, "down", x);
  pointer(el, "up", x);
  act(() => {
    fireEvent.click(el);
  });
};

const fromPalette = (text: string): void => {
  key("k", { metaKey: true });
  const input = within(screen.getByRole("dialog", { name: "Command palette" })).getByRole("combobox", { name: "Command" });
  act(() => {
    fireEvent.change(input, { target: { value: text } });
  });
  key("Enter", {}, input);
};

const rowTop = (id: ItemId): number => {
  const row = one(`[data-row="${id}"]`);
  return Number.parseFloat(row.style.top);
};

describe("other tasks hidden in the Timeline", () => {
  it("shows the rows that fit with their groups, and closes the gaps", async () => {
    await shown(MILESTONES);
    expect(rows()).toEqual(["Site", "Dome set", "Handover"]);
    expect([bars(), all(".aside")]).toEqual([["set", "hand"], []]);
    expect(all(".tl-row").map((r) => r.style.top)).toEqual(["0px", `${ROW}px`, `${2 * ROW}px`]);
    expect(one(".tl-rows").style.height).toBe(`${3 * ROW}px`);
  });

  it("keeps the scale, the places of the bars and the group's span of the whole plan", async () => {
    await shown({});
    const seen = (): (string | undefined)[] => [one(".tl-chart").style.width, one('[data-bar="set"]').style.left, one('[data-gbar="site"]').style.left, one('[data-gbar="site"]').style.width];
    const whole = seen();
    change(MILESTONES);
    expect(rows()).toHaveLength(3);
    expect(seen()).toEqual(whole);
  });

  it("draws no link to a hidden task", async () => {
    await shown(MILESTONES);
    expect(linkClasses()).toHaveLength(1);
    change({});
    expect(linkClasses()).toHaveLength(3);
  });

  it("dims what a search does not match inside the filtered rows", async () => {
    await shown(MILESTONES);
    setUi({ query: "dome" });
    expect(rows()).toEqual(["Site", "Dome set", "Handover"]);
    expect(all(".tl-row.dimmed").map(nameOf)).toEqual(["Handover"]);
  });

  it("steps with the arrows through the rows that are left", async () => {
    await shown(MILESTONES);
    const walked = Array.from({ length: 4 }, () => {
      key("ArrowDown");
      return uiNow()[0].selected;
    });
    expect(walked).toEqual(["site", "set", "hand", "hand"]);
  });

  it("mounts the rows that are left after a filter shortens a scrolled Timeline", async () => {
    const many: SeedItem[] = Array.from({ length: 200 }, (_, i) => ({ id: `t${i}`, name: `T${i}`, kind: i < 30 ? "milestone" : "task", start: "2026-11-10", ...(i < 30 ? {} : { dur: 1 }) }));
    await shown({}, "hide", many);
    const scroll = one(".tl-scroll");
    act(() => {
      scroll.scrollTop = 150 * ROW;
      fireEvent.scroll(scroll);
    });
    expect(rows()).toContain("T150");
    change(MILESTONES);
    expect(rows().length).toBeGreaterThan(20);
    expect(rows()).toContain("T29");
  });
});

describe("other tasks dimmed in the Timeline", () => {
  it("keeps every row, sets the tasks that do not fit aside, and no group", async () => {
    await shown({});
    const whole = [rows(), all(".tl-row").map((r) => r.style.top)];
    change(MILESTONES, "dim");
    expect([rows(), all(".tl-row").map((r) => r.style.top)]).toEqual(whole);
    expect(asides()).toEqual(["Crane", "Pour", "Bolt"]);
    expect(all(".tl-row.aside").map((r) => [r.getAttribute("aria-disabled"), r.hasAttribute("tabindex")])).toEqual(Array.from({ length: 3 }, () => ["true", false]));
    expect(bars()).toEqual(["set", "hand"]);
    expect(all(".bar.aside").map((b) => [b.dataset.aside, b.querySelectorAll(".nub, .h").length])).toEqual([["crane", 0], ["pour", 0], ["bolt", 0]]);
    expect(all(".bar-label.aside").map((l) => l.firstChild?.textContent)).toEqual(["Crane", "Pour", "Bolt"]);
  });

  it("dims a link with an end that is set aside, and leaves the others", async () => {
    await shown(MILESTONES, "dim");
    expect(linkClasses().sort()).toEqual(["aside", "aside", null].sort());
  });

  it("keeps the selection when a dimmed row or bar is pressed or dragged, and changes nothing", async () => {
    const t = await shown(MILESTONES, "dim");
    const apply = vi.spyOn(t.session, "apply");
    setUi({ selected: "hand" });
    click(one('.tl-row[data-aside="pour"]'));
    click(one('.bar[data-aside="pour"]'));
    pointer(one('.bar[data-aside="pour"]'), "down", 5);
    pointer(one('.bar[data-aside="pour"]'), "move", 90);
    expect(all(".drop-ghost")).toEqual([]);
    pointer(one('.bar[data-aside="pour"]'), "up", 90);
    expect([uiNow()[0].selected, apply.mock.calls]).toEqual(["hand", []]);
    click(one(".tl-chart"));
    expect(uiNow()[0].selected).toBeNull();
  });

  it("ends no link on a dimmed bar, on its row line or in the outline", async () => {
    const t = await shown(MILESTONES, "dim");
    const apply = vi.spyOn(t.session, "apply");
    vi.spyOn(one(".tl-chart"), "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 4000, 700));
    const under = vi.spyOn(document, "elementFromPoint");
    const nub = one('[data-bar="hand"] .nub');
    const drop = (at: HTMLElement, y: number): void => {
      under.mockReturnValue(at);
      pointer(nub, "down", 100, 7 * ROW + 5);
      pointer(nub, "up", 900, y);
    };
    drop(one('.bar[data-aside="bolt"]'), 5 * ROW + 10);
    drop(one(".tl-rowline"), 5 * ROW + 10);
    drop(one('.tl-row[data-aside="bolt"]'), 5 * ROW + 10);
    expect(apply).not.toHaveBeenCalled();
    drop(one(".tl-rowline"), 3 * ROW + 10);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("puts the Tab stop on the first row that fits, and the arrows skip the dimmed ones", async () => {
    await shown(MILESTONES, "dim");
    const stops = (): (string | null)[] => all(".tl-row").filter((r) => r.getAttribute("tabindex") === "0").map(nameOf);
    expect(stops()).toEqual(["Site"]);
    setUi({ selected: "crane" });
    expect(stops()).toEqual(["Site"]);
    setUi({ selected: null });
    const walked = Array.from({ length: 5 }, () => {
      key("ArrowDown");
      return uiNow()[0].selected;
    });
    expect(walked).toEqual(["site", "set", "fit", "hand", "hand"]);
  });

  it("cancels a drag whose task no longer fits after a change from another device", async () => {
    const t = await shown({ only: "open" }, "dim");
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    const before = t.session.view().plan.items.get("pour")?.schedule?.start;
    pointer(one('[data-bar="pour"]'), "down", 5);
    pointer(one('[data-bar="pour"]'), "move", 90);
    expect(all(".drop-ghost")).toHaveLength(1);
    peer.session.apply({ t: "schedule", item: "pour", set: { status: "done", progress: 100 } });
    act(() => peer.sync());
    expect(asides()).toContain("Pour");
    pointer(one('.bar[data-aside="pour"]'), "move", 120);
    expect(all(".drop-ghost")).toEqual([]);
    pointer(one('.bar[data-aside="pour"]'), "up", 120);
    expect(t.session.view().plan.items.get("pour")?.schedule?.start).toBe(before);
  });
});

describe("a Timeline without a row that fits", () => {
  it.each(["hide", "dim"] as const)("puts the sentence in the place of the whole view, and brings the view back on Clear: %s", async (others) => {
    await shown(NOTHING, others);
    expect([one(".tl-scroll").textContent, all(".tl-canvas"), all(".outline-resizer")]).toEqual(["No task fits this filter. Press Clear to see all tasks.", [], []]);
    key("ArrowDown");
    expect(uiNow()[0].selected).toBeNull();
    fireEvent.click(one('[data-filter="clear"]'));
    expect([rows().length, all(".none-fits")]).toEqual([7, []]);
  });

  it("comes back at the day it was left at", async () => {
    await shown({});
    const scroll = one(".tl-scroll");
    act(() => {
      scroll.scrollLeft = 333;
      fireEvent.scroll(scroll);
    });
    change(NOTHING);
    act(() => {
      scroll.scrollLeft = 0;
      fireEvent.scroll(scroll);
    });
    change({});
    expect(scroll.scrollLeft).toBe(333);
  });

  it("says where the tasks are when only tasks without dates fit, over a chart that still takes a chip from the tray", async () => {
    const t = await shown(UNDATED);
    expect(one(".tl-over .none-fits").textContent).toBe(ONLY_UNDATED);
    expect([rows(), chips(), one(".tray-hint").textContent]).toEqual([[], ["Dome idea", "Idea"], "Drag one onto the timeline to give it dates."]);
    const chart = one(".tl-chart");
    vi.spyOn(chart, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 4000, 200));
    vi.spyOn(document, "elementFromPoint").mockReturnValue(chart);
    pointer(one('[data-chip="idea"]'), "down", 0);
    pointer(one('[data-chip="idea"]'), "move", 120);
    pointer(one('[data-chip="idea"]'), "up", geometry(t.session.view(), "W", 1).x(toDay("2026-11-10")) + 1);
    expect([t.session.view().plan.items.get("idea")?.schedule?.start, chips(), one(".tl-over .none-fits").textContent]).toEqual(["2026-11-10", ["Dome idea"], ONLY_UNDATED]);
    change(UNDATED, "dim");
    expect([all(".none-fits"), asides().length]).toEqual([[], 6]);
  });

  it("keeps the chart for a plan with undated tasks only, all of which fit", async () => {
    await shown({ values: [{ f: "assignee", v: null }] }, "hide", [{ id: "idea", name: "Idea" }, { id: "dome", name: "Dome idea" }]);
    expect([one(".filter-count").textContent, all(".tl-chart").length, one(".tl-over .none-fits").textContent]).toEqual(["2 of 2 tasks", 1, ONLY_UNDATED]);
  });

  it("puts the same sentence in the place of the chart in a read-only plan, where nothing can be dropped", async () => {
    const t = await shown(UNDATED);
    act(() => t.session.setReadOnly(READ_ONLY));
    await settle();
    expect([one(".tl-scroll").textContent, all(".tl-chart"), all(".tl-over"), all(".tray-hint")]).toEqual([ONLY_UNDATED, [], [], []]);
  });

  it("ignores a filter left over in a plan without tasks", async () => {
    await shown(MILESTONES, "hide", [{ id: "site", name: "Site", kind: "group" }]);
    expect([rows(), all(".filter-bar")]).toEqual([["Site"], []]);
    fromPalette("Site");
    expect([uiNow()[0].kept, toasts()]).toEqual([null, []]);
  });
});

describe("an item of the Timeline that does not fit the filter but was asked for", () => {
  it.each(["hide", "dim"] as const)("goes to it from the palette, keeps it in view and says so: %s", async (others) => {
    await shown(MILESTONES, others);
    fromPalette("Bolt");
    expect([uiNow()[0].selected, uiNow()[0].kept, uiNow()[0].reveal]).toEqual(["bolt", "bolt", null]);
    expect(rows()).toContain("Bolt");
    expect(asides()).not.toContain("Bolt");
    expect(one(".filter-count").textContent).toBe("2 of 7 tasks");
    expect(toasts()).toEqual([NO_FIT("Bolt")]);
    click(one('[data-bar="hand"]'));
    expect([uiNow()[0].selected, uiNow()[0].kept]).toEqual(["hand", null]);
    expect(rows().includes("Bolt")).toBe(others === "dim");
  });

  it("keeps a group without a task that fits while others are hidden, and has nothing to say while they are dimmed", async () => {
    await shown(MILESTONES);
    fromPalette("Fit-out");
    expect([uiNow()[0].kept, rows(), toasts()]).toEqual(["fit", ["Site", "Dome set", "Fit-out", "Handover"], [NO_FIT("Fit-out")]]);
    setUi({ selected: null });
    act(() => clearToasts());
    change(MILESTONES, "dim");
    fromPalette("Fit-out");
    expect([uiNow()[0].selected, uiNow()[0].kept, toasts()]).toEqual(["fit", null, []]);
  });

  it("opens the Timeline from the Board on such an item", async () => {
    await shown(MILESTONES);
    setUi({ view: "board", collapsed: new Set(["fit"]) });
    fromPalette("Bolt");
    expect([uiNow()[0].view, uiNow()[0].kept, rows().includes("Bolt"), rowTop("bolt")]).toEqual(["timeline", "bolt", true, 3 * ROW]);
  });

  it("goes to the first conflict", async () => {
    const seed: SeedItem[] = [
      { id: "a", name: "A", start: "2026-11-10", dur: 5 },
      { id: "b", name: "B", start: "2026-11-11", dur: 1, status: "doing", progress: 10, deps: [fs("a")] },
      { id: "m", name: "M", kind: "milestone", start: "2026-12-10" },
    ];
    await shown(MILESTONES, "hide", seed);
    fireEvent.click(screen.getByRole("button", { name: "Go to first conflict" }));
    expect([uiNow()[0].selected, uiNow()[0].kept, uiNow()[0].reveal, rows()]).toEqual(["b", "b", null, ["B", "M"]]);
    expect(toasts()).toEqual([NO_FIT("B")]);
  });

  it("keeps a new task and a copy", async () => {
    const t = await shown(MILESTONES);
    key("n");
    const fresh = uiNow()[0].selected;
    if (fresh === null) throw new Error("N selected nothing");
    expect(uiNow()[0].kept).toBe(fresh);
    fromPalette("Pour");
    key("d", { metaKey: true });
    const copy = uiNow()[0].selected;
    if (copy === null) throw new Error("no copy");
    expect([t.session.view().plan.items.get(copy)?.name, uiNow()[0].kept === copy, uiNow()[0].follow, rows()]).toEqual(["Pour copy", true, null, ["Site", "Pour copy", "Dome set", "Handover"]]);
  });

  it("keeps an undated one in the tray, uncounted, and the sentence in the place of the rows", async () => {
    await shown(NOTHING);
    fromPalette("Dome idea");
    expect([uiNow()[0].kept, chips(), trayTitle()]).toEqual(["dome", ["Dome idea"], "Unscheduled · 0 of 2"]);
    expect(one(".tl-scroll").textContent).toBe("No task fits this filter. Press Clear to see all tasks.");
  });

  it("does not break when another device makes the item fit no more between the press and the row", async () => {
    const t = await shown({ only: "open" });
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    peer.session.apply({ t: "schedule", item: "pour", set: { status: "done", progress: 100 } });
    act(() => {
      uiNow()[1]({ selected: "pour", follow: "pour", kept: null });
      peer.sync();
    });
    expect([uiNow()[0].follow, uiNow()[0].selected, rows().includes("Pour")]).toEqual([null, "pour", false]);
    peer.session.apply({ t: "schedule", item: "bolt", set: { status: "done", progress: 100 } });
    act(() => {
      uiNow()[1]({ selected: "bolt", reveal: "bolt", kept: null });
      peer.sync();
    });
    expect([uiNow()[0].reveal, uiNow()[0].selected, rows().includes("Bolt")]).toEqual([null, "bolt", false]);
  });
});

describe("the tray under a filter", () => {
  it("holds the chips that fit the filter and the search, in both modes", async () => {
    await shown(UNDATED);
    expect([trayTitle(), chips()]).toEqual(["Unscheduled · 2 of 2", ["Dome idea", "Idea"]]);
    setUi({ query: "dome" });
    expect([trayTitle(), chips()]).toEqual(["Unscheduled · 1 of 2", ["Dome idea"]]);
    setUi({ query: "" });
    change(MILESTONES, "dim");
    expect([trayTitle(), chips(), one(".tray-hint").textContent]).toEqual(["Unscheduled · 0 of 2", [], "No unscheduled task fits."]);
  });
});

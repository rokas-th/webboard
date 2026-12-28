import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { focusByKeyboard } from "../../test/keyboard";
import { ANDROID_TABLET, IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { emitFromRust, resetTauri, tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { PLACE_KEY } from "../state";
import { MEDIUM_MIN, ROOMY_MIN } from "./planListMode";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];
let unstub = (): void => undefined;
const ON_IPAD: Partial<Registry> = { device: { deviceId: "ipad", name: "iPad", platform: "ios" } };
const ON_ANDROID: Partial<Registry> = { device: { deviceId: "droid", name: "Tablet", platform: "android" } };
const BOARD = "Board";

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  setPlatform(IPAD);
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const at = async (width: number, o: { place?: object; over?: Partial<Registry> } = {}): Promise<TestSession> => {
  setScreen(width, 1194);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "timeline", zoom: "W", ...o.place }));
  render(withSync(shellFor(t, o.over ?? ON_IPAD).ui));
  await settle();
  return t;
};

const bar = (): HTMLElement => {
  const el = document.querySelector("header.toolbar");
  if (!(el instanceof HTMLElement)) throw new Error("no toolbar");
  return el;
};

const inline = (): string[] =>
  Array.from(bar().querySelectorAll<HTMLElement>(".seg, button:not(.seg button)")).map((el) =>
    el.classList.contains("seg") ? `[${el.getAttribute("aria-label") ?? ""}]` : (el.getAttribute("aria-label") ?? el.textContent ?? ""),
  );

const more = (): HTMLElement => within(bar()).getByRole("button", { name: "More" });

interface Asked {
  token: string;
  sections: { title: string | null; rows: { id: string; title: string; checked: boolean }[] }[];
}

const lastAsk = (): Asked => {
  const all = tauri.calls.filter((c) => c.cmd === "menu_show").map((c) => (c.args as { menu: Asked }).menu);
  const last = all[all.length - 1];
  if (last === undefined) throw new Error("More sent no menu_show");
  return last;
};

const opened = async (): Promise<Asked> => {
  fireEvent.click(more());
  await settle();
  expect(screen.queryByRole("menu")).toBeNull();
  return lastAsk();
};

const rows = (m: Asked): string[] => m.sections.flatMap((s) => [...(s.title === null ? [] : [`group ${s.title}`]), ...s.rows.map((r) => r.title)]);

const checks = (m: Asked): boolean[] => m.sections.filter((s) => s.title === "Zoom").flatMap((s) => s.rows.map((r) => r.checked));

const choose = (m: Asked, title: string): void => {
  const row = m.sections.flatMap((s) => s.rows).find((r) => r.title === title);
  if (row === undefined) throw new Error(`More has no row ${title}`);
  act(() => {
    emitFromRust("menu-ended", { token: m.token });
    emitFromRust("menu-chosen", { token: m.token, id: row.id });
  });
};

const gone = (): void => {
  expect(screen.queryByRole("menu")).toBeNull();
  expect(more().getAttribute("aria-expanded")).toBe("false");
};

const tab = (name: string): HTMLElement => within(bar()).getByRole("tab", { name });

describe("the iPad toolbar tiers", () => {
  it("shows everything inline in the roomy tier, with no More button", async () => {
    await at(ROOMY_MIN);
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "[Zoom]", "Today", "Undo", "Redo", "Search", "+ New", "Settings", "Inspector"]);
    expect(within(bar()).queryByRole("button", { name: "More" })).toBeNull();
    expect(tab(BOARD).textContent).toBe(BOARD);
    expect(bar().querySelector(".sync-chip-text")?.textContent).toBe("Local only");
  });

  it("moves Settings into More in the medium tier, with short view labels, the sync dot and the Inspector button last", async () => {
    await at(ROOMY_MIN - 1);
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "[Zoom]", "Today", "Undo", "Redo", "+ New", "More", "Inspector"]);
    expect(bar().lastElementChild?.lastElementChild).toBe(within(bar()).getByRole("button", { name: "Inspector" }));
    expect(bar().lastElementChild?.lastElementChild?.previousElementSibling?.firstElementChild).toBe(more());
    expect(Array.from(bar().querySelectorAll(".seg-modes button")).map((b) => [b.textContent, b.getAttribute("aria-label"), b.getAttribute("title")])).toEqual([
      ["Timeline", "Timeline", "Timeline"],
      ["Board", BOARD, BOARD],
      ["List", "List", "List"],
    ]);
    expect(rows(await opened())).toEqual(["Search…", "Settings"]);
  });

  it("is the narrow tier at 834 and the medium tier at MEDIUM_MIN", async () => {
    await at(834);
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "Undo", "Redo", "+ New", "More", "Inspector"]);
    cleanup();
    await at(MEDIUM_MIN);
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "[Zoom]", "Today", "Undo", "Redo", "+ New", "More", "Inspector"]);
  });

  it("moves zoom and Today into More in the narrow tier", async () => {
    await at(MEDIUM_MIN - 1);
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "Undo", "Redo", "+ New", "More", "Inspector"]);
    expect([tab(BOARD).textContent, tab(BOARD).title]).toEqual(["Board", BOARD]);
    const m = await opened();
    expect(rows(m)).toEqual(["Search…", "group Zoom", "Year", "Quarter", "2 months", "Month", "2 weeks", "Week", "Days", "Fit", "Go to today", "Settings"]);
    expect(checks(m)).toEqual([false, false, false, false, false, true, false, false]);
  });

  it("leads with Plans below 700 in the narrow tier", async () => {
    await at(600);
    expect(inline()).toEqual(["Plans", "Local only", "[Views]", "Undo", "Redo", "+ New", "More"]);
    expect(rows(await opened())).toEqual(["Search…", "group Zoom", "Year", "Quarter", "2 months", "Month", "2 weeks", "Week", "Days", "Fit", "Go to today", "Settings", "Plan"]);
  });

  it("leaves out the zoom rows off the timeline, as the toolbar leaves out the zoom", async () => {
    await at(760, { place: { view: "board" } });
    expect(rows(await opened())).toEqual(["Search…", "Expand the Done column", "group Steps", "Now", "Next", "Later", "Done", "Go to today", "Settings"]);
  });

  it("leaves out the plan rows with no plan open", async () => {
    setScreen(760, 1194);
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    render(withSync(shellFor(t, { ...ON_IPAD, plans: () => [] }).ui));
    await settle();
    expect(inline()).toEqual(["Plan list", "Local only", "More"]);
    expect(rows(await opened())).toEqual(["Settings"]);
  });

  it("keeps the toolbar untouched on macOS at the same widths", async () => {
    setPlatform(MAC);
    await at(MEDIUM_MIN - 1, { over: { device: { deviceId: "d", name: "D", platform: "macos" } } });
    expect(within(bar()).queryByRole("button", { name: "More" })).toBeNull();
    expect(tab(BOARD).textContent).toBe(BOARD);
    expect(tab(BOARD).hasAttribute("aria-label")).toBe(false);
    expect(bar().querySelector(".sync-chip-text")?.textContent).toBe("Local only");
    expect(within(bar()).getByRole("button", { name: "Settings" })).toBeTruthy();
    expect(within(bar()).getByRole("button", { name: "Today" })).toBeTruthy();
  });

  it("keeps the full form untouched on an iPad", async () => {
    setScreen(1194, 834);
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    render(withSync(shellFor(t, ON_IPAD).ui));
    await settle();
    expect(within(bar()).queryByRole("button", { name: "More" })).toBeNull();
    expect(tab(BOARD).textContent).toBe(BOARD);
  });
});

describe("the Display rows in More", () => {
  it("follow Search on the List in the medium and narrow tiers, with no Display button", async () => {
    await at(ROOMY_MIN - 1, { place: { view: "list" } });
    expect(within(bar()).queryByRole("button", { name: "Display options" })).toBeNull();
    expect(rows(await opened())).toEqual(["Search…", "group Group by", "Plan outline", "Step", "Assignee", "None", "Columns…", "Reset columns", "Settings"]);
    cleanup();
    await at(MEDIUM_MIN - 1, { place: { view: "list" } });
    expect(rows(await opened())).toEqual(["Search…", "group Group by", "Plan outline", "Step", "Assignee", "None", "Columns…", "Reset columns", "Go to today", "Settings"]);
  });

  it("carry the display: prefix and run the Display menu's rows", async () => {
    const t = await at(ROOMY_MIN - 1, { place: { view: "list" } });
    const m = await opened();
    expect(m.sections.flatMap((s) => s.rows).filter((r) => r.id.startsWith("display:")).map((r) => [r.id, r.checked])).toEqual([
      ["display:group:outline", true],
      ["display:group:step", false],
      ["display:group:assignee", false],
      ["display:group:none", false],
      ["display:columns", false],
      ["display:reset-columns", false],
    ]);
    choose(m, "Step");
    gone();
    expect(JSON.parse(window.localStorage.getItem(`webboard.list.${t.session.view().plan.id}`) ?? "null").group).toBe("step");
    const again = await opened();
    expect(again.sections.find((s) => s.title === "Group by")?.rows.map((r) => [r.title, r.checked])).toEqual([
      ["Plan outline", false],
      ["Step", true],
      ["Assignee", false],
      ["None", false],
    ]);
  });

  it("toggle a Board step from More", async () => {
    const t = await at(MEDIUM_MIN - 1, { place: { view: "board" } });
    choose(await opened(), "Later");
    gone();
    expect(JSON.parse(window.localStorage.getItem(`webboard.board.${t.session.view().plan.id}`) ?? "null")).toEqual({ v: 2, hidden: ["later"], folded: [], doneOpen: false });
  });

  it("are absent on the Timeline", async () => {
    await at(ROOMY_MIN - 1);
    expect(rows(await opened())).toEqual(["Search…", "Settings"]);
  });

  it("give way to the Display button in the roomy tier, which asks for a native menu", async () => {
    await at(ROOMY_MIN, { place: { view: "board" } });
    expect(inline()).toEqual(["Plan list", "Local only", "[Views]", "Today", "Undo", "Redo", "Search", "+ New", "Display options", "Settings", "Inspector"]);
    const display = within(bar()).getByRole("button", { name: "Display options" });
    fireEvent.click(display);
    await settle();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(rows(lastAsk())).toEqual(["Expand the Done column", "group Steps", "Now", "Next", "Later", "Done"]);
    expect(display.getAttribute("aria-expanded")).toBe("true");
  });
});

describe("the More menu", () => {
  it("is an ellipsis button that asks for a native menu and renders no HTML list", async () => {
    await at(834);
    const b = more();
    expect([b.textContent, b.getAttribute("aria-haspopup"), b.getAttribute("aria-expanded")]).toEqual(["⋯", "menu", "false"]);
    await opened();
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(document.querySelector(".plan-menu-list")).toBeNull();
  });

  it("goes back to closed when the menu ends without a choice", async () => {
    await at(834);
    const m = await opened();
    act(() => emitFromRust("menu-ended", { token: m.token }));
    gone();
    expect(screen.queryAllByRole("dialog")).toEqual([]);
  });

  it("sets the zoom from a Zoom row, and the check follows", async () => {
    await at(MEDIUM_MIN - 1);
    choose(await opened(), "Quarter");
    gone();
    const again = await opened();
    expect(again.sections.filter((x) => x.title === "Zoom").flatMap((x) => x.rows.map((r) => [r.title, r.checked]))).toEqual([
      ["Year", false],
      ["Quarter", true],
      ["2 months", false],
      ["Month", false],
      ["2 weeks", false],
      ["Week", false],
      ["Days", false],
      ["Fit", false],
    ]);
  });

  it("runs Go to today as the Today button does", async () => {
    await at(MEDIUM_MIN - 1, { place: { view: "board" } });
    expect(tab(BOARD).getAttribute("aria-selected")).toBe("true");
    choose(await opened(), "Go to today");
    gone();
    expect(tab("Timeline").getAttribute("aria-selected")).toBe("true");
  });

  it("opens Settings from its row once", async () => {
    await at(834);
    choose(await opened(), "Settings");
    gone();
    expect(screen.getAllByRole("dialog").map((d) => [d.getAttribute("aria-label"), d.hasAttribute("data-settings-modal")])).toEqual([["General", true]]);
  });

  it("puts Search… in More at the medium tier, opens the Search popover from it with the field focused, and gives focus back to More on close", async () => {
    await at(ROOMY_MIN - 1);
    expect(within(bar()).queryByRole("button", { name: "Search" })).toBeNull();
    expect(bar().querySelector(".search-field")).toBeNull();
    choose(await opened(), "Search…");
    gone();
    await settle();
    const pop = screen.getByRole("dialog", { name: "Search" });
    const field = within(pop).getByRole("searchbox", { name: "Search this plan" });
    expect(document.activeElement).toBe(field);
    fireEvent.change(field, { target: { value: "dome" } });
    expect(within(pop).getByText(/^\d+ of \d+$/)).toBeTruthy();
    fireEvent.click(within(pop).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog", { name: "Search" })).toBeNull();
    expect(document.activeElement).toBe(more());
  });

  it("opens the Plan sheet from its row below 700", async () => {
    await at(600);
    choose(await opened(), "Plan");
    gone();
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Plan"]);
  });

  it("opens from the toolbar while the plan list is open, and its Settings row adds the Settings modal", async () => {
    await at(834);
    fireEvent.click(within(bar()).getByRole("button", { name: "Plan list" }));
    expect(screen.getByRole("dialog", { name: "Plans" })).toBeTruthy();
    choose(await opened(), "Settings");
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Plans", "General"]);
  });

  it("keeps the plan list open when a tap reaches its scrim while the native menu is up", async () => {
    await at(834);
    fireEvent.click(within(bar()).getByRole("button", { name: "Plan list" }));
    const m = await opened();
    const scrim = document.querySelector(".plan-overlay-scrim");
    if (!(scrim instanceof HTMLElement)) throw new Error("no scrim");
    const under = vi.spyOn(document, "elementFromPoint").mockReturnValue(scrim);
    fireEvent.pointerDown(scrim, { button: 0, pointerType: "touch", clientX: 600, clientY: 400 });
    fireEvent.pointerUp(scrim, { button: 0, pointerType: "touch", clientX: 600, clientY: 400 });
    fireEvent.click(scrim, { button: 0, clientX: 600, clientY: 400 });
    under.mockRestore();
    expect(within(bar()).getByRole("button", { name: "Plan list" }).getAttribute("aria-expanded")).toBe("true");
    act(() => emitFromRust("menu-ended", { token: m.token }));
    gone();
  });

  it("dismisses its menu when a resize takes its zoom rows away, and drops a late choice", async () => {
    await at(800);
    const m = await opened();
    act(() => setScreen(900, 1194));
    await settle();
    expect(tauri.calls.filter((c) => c.cmd === "menu_dismiss").map((c) => c.args)).toEqual([{ token: m.token }]);
    choose(m, "Settings");
    gone();
    expect(screen.queryAllByRole("dialog")).toEqual([]);
  });

  it("hands focus to the Settings button when a resize takes the focused More button away, and dismisses its menu", async () => {
    await at(900);
    more().focus();
    const m = await opened();
    act(() => setScreen(ROOMY_MIN, 1194));
    await settle();
    expect(within(bar()).queryByRole("button", { name: "More" })).toBeNull();
    expect(document.activeElement).toBe(within(bar()).getByRole("button", { name: "Settings" }));
    expect(tauri.calls.filter((c) => c.cmd === "menu_dismiss").map((c) => c.args)).toEqual([{ token: m.token }]);
  });
});

describe("the sync chip's place", () => {
  const placeOf = (): [boolean, boolean] => {
    const chip = bar().querySelector(".sync-chip");
    if (chip === null) throw new Error("no sync chip in the toolbar");
    return [chip.closest(".toolbar-start") !== null, chip.closest(".toolbar-end") !== null];
  };

  it("sits in the leading group on the desk, not the trailing one", async () => {
    setPlatform(MAC);
    await at(1440, { over: { device: { deviceId: "d", name: "D", platform: "macos" } } });
    expect([placeOf(), bar().querySelector(".toolbar-start .sync-chip-text")?.textContent]).toEqual([[true, false], "Local only"]);
  });

  it.each([
    ["roomy", ROOMY_MIN, false],
    ["medium", ROOMY_MIN - 1, true],
    ["medium at its minimum", MEDIUM_MIN, true],
    ["narrow", MEDIUM_MIN - 1, true],
    ["narrow below 700", 600, true],
  ])("sits in the leading group in the iPad %s tier, compact only when folded", async (_tier, width, compact) => {
    await at(width);
    expect([placeOf(), bar().querySelector(".toolbar-start .sync-chip")?.classList.contains("chip-compact")]).toEqual([[true, false], compact]);
  });
});

describe("the sync dot", () => {
  it("carries the chip's text as its label and opens sync", async () => {
    await at(834);
    const dot = within(bar()).getByRole("button", { name: "Local only" });
    expect([dot.classList.contains("chip-compact"), dot.querySelector(".sync-chip-text")]).toEqual([true, null]);
    fireEvent.click(dot);
    expect(screen.getByRole("dialog", { name: "Sync" })).toBeTruthy();
  });
});

describe("the More menu on an Android tablet", () => {
  type HtmlRow = [string | null, string | null];

  const menu = (): HTMLElement => within(bar()).getByRole("menu", { name: "More" });
  const htmlRows = (): HTMLElement[] => [...menu().querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const shown = (): { title: string | null; rows: HtmlRow[] }[] =>
    within(menu())
      .getAllByRole("group")
      .map((g) => ({ title: g.getAttribute("aria-label"), rows: [...g.querySelectorAll('[role^="menuitem"]')].map((r): HtmlRow => [r.textContent, r.getAttribute("aria-checked")]) }));
  const open = (): void => {
    focusByKeyboard(more());
    fireEvent.click(more());
  };
  const pick = (title: string): void => {
    const row = htmlRows().find((r) => r.textContent === title);
    if (row === undefined) throw new Error(`More has no row ${title}`);
    fireEvent.click(row);
  };
  const nativeAsks = (): string[] => tauri.calls.filter((c) => c.cmd.startsWith("menu_")).map((c) => c.cmd);
  const onAndroid = (width: number, place: object = {}): Promise<TestSession> => {
    setPlatform(ANDROID_TABLET);
    return at(width, { place, over: ON_ANDROID });
  };

  it.each<[string, number, object]>([
    ["the narrow Timeline", 800, {}],
    ["the narrow Timeline below 700", 600, {}],
    ["the medium Timeline", ROOMY_MIN - 1, {}],
    ["the medium List", ROOMY_MIN - 1, { view: "list" }],
    ["the narrow List", MEDIUM_MIN - 1, { view: "list" }],
    ["the narrow Board", 760, { view: "board" }],
  ])("shows the iPad's rows, groups and checks in the same order on %s", async (_, width, place) => {
    await at(width, { place });
    const asked = await opened();
    const native = asked.sections.map((s) => ({ title: s.title, rows: s.rows.map((r) => [r.title, r.checked]) }));
    cleanup();
    window.localStorage.clear();
    resetTauri({});
    await onAndroid(width, place);
    open();
    expect(shown().map((s) => ({ title: s.title, rows: s.rows.map(([title, checked]) => [title, checked === "true"]) }))).toEqual(native);
    expect(nativeAsks()).toEqual([]);
  });

  it("folds the toolbar as an iPad's, and marks only the rows that can be checked", async () => {
    await onAndroid(800);
    expect(inline()).toEqual(["Plan list", "[Views]", "Undo", "Redo", "+ New", "More", "Inspector"]);
    open();
    expect(more().getAttribute("aria-expanded")).toBe("true");
    expect(shown().map((s) => s.rows.map(([, checked]) => checked))).toEqual([[null], ["false", "false", "false", "false", "false", "true", "false", "false"], [null, null]]);
    expect(document.activeElement).toBe(htmlRows()[0]);
  });

  it("closes on a second tap, a tap outside and Escape, and gives the focus back to More", async () => {
    await onAndroid(800);
    open();
    fireEvent.pointerDown(more());
    fireEvent.click(more());
    gone();
    open();
    fireEvent.pointerDown(tab(BOARD));
    gone();
    open();
    fireEvent.keyDown(menu(), { key: "Escape" });
    gone();
    expect(document.activeElement).toBe(more());
    expect(screen.queryAllByRole("dialog")).toEqual([]);
  });

  it("sets the zoom from a Zoom row, and the check follows", async () => {
    await onAndroid(800);
    open();
    pick("Quarter");
    gone();
    open();
    expect(shown()[1].rows.filter(([, checked]) => checked === "true")).toEqual([["Quarter", "true"]]);
  });

  it("runs Go to today, a Display row, and opens Settings once", async () => {
    const t = await onAndroid(800, { view: "board" });
    open();
    pick("Later");
    gone();
    expect(JSON.parse(window.localStorage.getItem(`webboard.board.${t.session.view().plan.id}`) ?? "null").hidden).toEqual(["later"]);
    open();
    pick("Go to today");
    gone();
    expect(tab("Timeline").getAttribute("aria-selected")).toBe("true");
    open();
    pick("Settings");
    gone();
    expect(screen.getAllByRole("dialog").map((d) => [d.getAttribute("aria-label"), d.contains(document.activeElement)])).toEqual([["General", true]]);
  });

  it("opens Search with its field focused, which gives the focus back to More on close", async () => {
    await onAndroid(800);
    open();
    pick("Search…");
    gone();
    await settle();
    const pop = screen.getByRole("dialog", { name: "Search" });
    expect(document.activeElement).toBe(within(pop).getByRole("searchbox", { name: "Search this plan" }));
    fireEvent.click(within(pop).getByRole("button", { name: "Close" }));
    expect(document.activeElement).toBe(more());
  });

  it("opens the Plan sheet from its row below 700", async () => {
    await onAndroid(600);
    open();
    pick("Plan");
    gone();
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Plan"]);
  });

  it("closes when a resize takes its zoom rows away", async () => {
    await onAndroid(800);
    open();
    act(() => setScreen(900, 1194));
    await settle();
    gone();
  });

  it("hands the focus to the Settings button when a resize takes the open menu away", async () => {
    await onAndroid(900);
    open();
    expect(menu().contains(document.activeElement)).toBe(true);
    act(() => setScreen(ROOMY_MIN, 1194));
    await settle();
    expect([screen.queryByRole("menu"), within(bar()).queryByRole("button", { name: "More" })]).toEqual([null, null]);
    expect(document.activeElement).toBe(within(bar()).getByRole("button", { name: "Settings" }));
  });
});

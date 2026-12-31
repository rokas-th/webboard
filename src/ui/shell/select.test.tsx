import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { ItemId } from "../../domain/model";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { seedPanesClosed } from "../../test/panes";
import { IPAD, LINUX, setPlatform } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import type { PaneKey } from "../../design/ui/panes";
import { BLANK_FILTER } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { PLACE_KEY, useUi, type UiState } from "../state";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Pour footings", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "b", name: "Raise walls", parent: "g", start: "2026-11-12", dur: 2 },
  { id: "c", name: "Order glass", start: "2026-11-16", dur: 1 },
  { id: "u", name: "Plan opening", horizon: "next" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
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

const shown = async (o: { seed?: readonly SeedItem[]; closed?: readonly PaneKey[]; view?: string; ipad?: boolean } = {}): Promise<TestSession> => {
  const t = await testSession(o.seed ?? SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: o.view ?? "list", zoom: "W" }));
  if (o.closed !== undefined) seedPanesClosed(o.closed);
  render(withSync(shellFor(t, o.ipad === true ? { device: { deviceId: "mac", name: "iPad", platform: "ios" } } : undefined).ui));
  await settle();
  return t;
};

const uiValue = (): [UiState, (patch: Partial<UiState>) => void] => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const uiNow = (): UiState => uiValue()[0];

const setUiNow = (patch: Partial<UiState>): void => act(() => uiValue()[1](patch));

const pick = (...ids: ItemId[]): void => setUiNow({ picked: new Set(ids), pickAnchor: ids[ids.length - 1] ?? null });

const picked = (): ItemId[] => [...uiNow().picked].sort();

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const offeredUndo = (): HTMLElement[] => within(document.querySelector<HTMLElement>(".toasts") ?? document.body).queryAllByRole("button", { name: "Undo" });

const panelTitle = (): string | null | undefined => document.querySelector("#inspector .panel h2")?.textContent;

const otherDevice = async (t: TestSession, items: readonly ItemId[]): Promise<void> => {
  const p = await t.peer("iphone");
  sessions.push(p.session);
  act(() => {
    p.session.apply({ t: "trash", items });
    p.sync();
  });
};

describe("a selection of several tasks", () => {
  it("shows the plan in the inspector", async () => {
    await shown();
    setUiNow({ selected: "a" });
    expect(panelTitle()).not.toBe("Plan");
    pick("a", "b");
    expect([uiNow().selected, panelTitle()]).toEqual([null, "Plan"]);
  });

  it("loses what a search hides, keeps the rest, and gets nothing back when the search is cleared", async () => {
    await shown();
    pick("a", "b", "c");
    setUiNow({ query: "site works" });
    expect(picked()).toEqual(["a", "b"]);
    setUiNow({ query: "" });
    expect(picked()).toEqual(["a", "b"]);
  });

  it("opens no closed inspector when a search leaves one", async () => {
    await shown({ closed: ["inspector"] });
    pick("a", "b");
    setUiNow({ query: "footings" });
    expect([picked(), uiNow().selected]).toEqual([[], "a"]);
    expect(document.querySelector("#inspector")).toBeNull();
  });

  it("stays when the inspector drawer closes", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    pick("a", "b");
    const toggle = screen.getByRole("button", { name: "Inspector" });
    fireEvent.click(toggle);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Inspector" })).getByRole("button", { name: "Close" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(picked()).toEqual(["a", "b"]);
  });

  it("ends, with select mode, when the plan turns read-only", async () => {
    const t = await shown();
    pick("a", "b");
    setUiNow({ selecting: true });
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([picked(), uiNow().selecting]).toEqual([[], false]);
  });

  it("steps on from the last picked row", async () => {
    await shown();
    pick("a", "b");
    fireEvent.keyDown(document.body, { key: "j", code: "KeyJ" });
    expect([picked(), uiNow().selected]).toEqual([[], "c"]);
  });
});

describe("picked tasks another device trashed", () => {
  it("leave the set with one toast", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    await otherDevice(t, ["a", "c"]);
    expect(picked()).toEqual(["b", "u"]);
    expect(toastTexts()).toEqual(["2 selected tasks were moved to the Trash on another device. Restore them from the Trash."]);
  });

  it("name the one group that took them", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    await otherDevice(t, ["g"]);
    expect(picked()).toEqual(["c", "u"]);
    expect(toastTexts()).toEqual(["“Site works” was moved to the Trash on iPhone. Restore it from the Trash."]);
  });

  it("say nothing when this device trashed them", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    act(() => {
      t.session.apply({ t: "trash", items: ["a", "b"] });
    });
    expect(picked()).toEqual(["c", "u"]);
    expect(toastTexts()).toEqual([]);
  });
});

const row = (id: ItemId): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`tr[data-lrow="${id}"]`);
  if (el === null) throw new Error(`no row ${id}`);
  return el;
};

const boxes = (): HTMLElement[] => screen.queryAllByRole("checkbox", { name: /^Select “/ });

const box = (name: string): HTMLElement => screen.getByRole("checkbox", { name: `Select “${name}”` });

const ticked = (): (string | null)[] => boxes().filter((b) => b.getAttribute("aria-checked") === "true").map((b) => b.getAttribute("aria-label"));

type Mods = { metaKey?: boolean; ctrlKey?: boolean; shiftKey?: boolean };

const pressOn = (el: Element, mods: Mods & { pointerType?: string } = {}): void => {
  const at = { bubbles: true, button: 0, pointerId: 1, pointerType: "mouse", clientX: 60, clientY: 60, ...mods };
  act(() => {
    el.dispatchEvent(new PointerEvent("pointerdown", at));
    el.dispatchEvent(new PointerEvent("pointerup", at));
  });
};

const press = (id: ItemId, mods: Mods = {}): void => pressOn(row(id), mods);

const bar = (): HTMLElement | null => screen.queryByRole("toolbar", { name: "Selected tasks" });

const barButton = (name: string): HTMLElement => {
  const el = bar();
  if (el === null) throw new Error("no selection bar");
  return within(el).getByRole("button", { name });
};

const said = (): string | null | undefined => bar()?.querySelector('[role="status"]')?.textContent;

const key = (k: string, mods: Mods & { altKey?: boolean; code?: string } = {}, on: Element = document.body): boolean => fireEvent.keyDown(on, { key: k, code: mods.code ?? k, ...mods });

const menuRows = (): [string | null, string | null][] => [...document.querySelectorAll(".context-menu-row")].map((r) => [r.textContent, r.getAttribute("aria-checked")]);

const choose = (menu: string, name: string): void => {
  act(() => barButton(menu).focus());
  fireEvent.click(barButton(menu));
  const found = [...document.querySelectorAll<HTMLElement>(".context-menu-row")].find((r) => r.textContent === name);
  if (found === undefined) throw new Error(`no row ${name} in ${menu}`);
  fireEvent.click(found, { detail: 0 });
};

const startOf = (t: TestSession, id: ItemId): string | null | undefined => t.session.view().plan.items.get(id)?.schedule?.start;

const parentOf = (t: TestSession, id: ItemId): ItemId | null | undefined => t.session.view().plan.items.get(id)?.place.parent;

const addPerson = (t: TestSession, name: string): string => {
  act(() => {
    t.session.apply({ t: "person", op: "add", name, initials: name.slice(0, 2).toUpperCase(), colour: "sky", after: null });
  });
  const found = t.session.view().people.people.find((p) => p.name === name);
  if (found === undefined) throw new Error(`no person ${name}`);
  clearToasts();
  return found.id;
};

describe("picking rows in the List", () => {
  it("gives every task a tick box, and one tick opens the task as a click does", async () => {
    await shown();
    expect(boxes().map((b) => b.getAttribute("aria-label"))).toEqual(["Select “Pour footings”", "Select “Raise walls”", "Select “Order glass”", "Select “Plan opening”"]);
    expect(ticked()).toEqual([]);
    fireEvent.click(box("Raise walls"));
    expect([uiNow().selected, ticked(), bar()]).toEqual(["b", ["Select “Raise walls”"], null]);
  });

  it("shows the bar and the plan from the second tick on, marks the rows, and hides the bar again at one", async () => {
    await shown();
    fireEvent.click(box("Pour footings"));
    fireEvent.click(box("Order glass"));
    expect([picked(), said(), panelTitle()]).toEqual([["a", "c"], "2 selected", "Plan"]);
    expect(["a", "b", "c"].map((id) => row(id).classList.contains("selected"))).toEqual([true, false, true]);
    fireEvent.click(box("Pour footings"));
    expect([uiNow().selected, bar()]).toEqual(["c", null]);
  });

  it("adds with ⌘, takes a range with Shift on a row or a box, and ends the set on a plain click", async () => {
    await shown();
    press("a");
    press("c", { metaKey: true });
    expect(picked()).toEqual(["a", "c"]);
    press("a");
    press("c", { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c"]);
    fireEvent.click(box("Plan opening"), { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c", "u"]);
    press("b");
    expect([picked(), uiNow().selected, bar()]).toEqual([[], "b", null]);
  });

  it("never opens the item modal on two quick ⌘ clicks", async () => {
    await shown();
    press("a", { metaKey: true });
    press("a", { metaKey: true });
    expect([uiNow().dialog, uiNow().selected]).toEqual([null, null]);
  });

  it("leaves a macOS Ctrl click to the system and takes it as a pick elsewhere", async () => {
    await shown();
    press("a");
    press("c", { ctrlKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "a"]);
    cleanup();
    setPlatform(LINUX);
    await shown();
    press("a");
    press("c", { ctrlKey: true });
    expect(picked()).toEqual(["a", "c"]);
  });

  it("marks no page text on a Shift click, and focuses the row instead", async () => {
    await shown();
    expect(fireEvent.mouseDown(row("b"), { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(row("b"));
    expect(fireEvent.mouseDown(row("c"))).toBe(true);
  });

  it("offers nothing to pick in a read-only plan", async () => {
    const t = await shown();
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([boxes(), screen.queryByRole("button", { name: "Select" }), document.querySelector("table.rows-pick")]).toEqual([[], null, null]);
    press("a");
    press("c", { metaKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "c"]);
    expect(key("a", { metaKey: true })).toBe(true);
  });
});

describe("select mode", () => {
  it("picks with plain clicks, shows the bar for one, and clears when it is done", async () => {
    await shown();
    press("a");
    const button = screen.getByRole("button", { name: "Select" });
    expect(button.getAttribute("aria-pressed")).toBe("false");
    fireEvent.click(button);
    expect([picked(), said(), panelTitle()]).toEqual([["a"], "1 selected", "Plan"]);
    press("b");
    press("a");
    expect([picked(), said()]).toEqual([["b"], "1 selected"]);
    const done = screen.getByRole("button", { name: "Done selecting" });
    expect(done.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(done);
    expect([picked(), uiNow().selecting, uiNow().selected, bar()]).toEqual([[], false, null, null]);
  });

  it("starts with a tick where the inspector would cover the rows", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    fireEvent.click(box("Pour footings"));
    expect([picked(), uiNow().selecting, said(), screen.queryByRole("dialog", { name: "Inspector" })]).toEqual([["a"], true, "1 selected", null]);
  });
});

describe("a tap on the grip of a List row", () => {
  const grip = (id: ItemId): HTMLElement => {
    const el = row(id).querySelector<HTMLElement>(".row-grip");
    if (el === null) throw new Error(`no grip on ${id}`);
    return el;
  };

  it.each(["touch", "mouse"])("ticks its row in select mode only, with a %s", async (pointerType) => {
    setPlatform(IPAD);
    await shown({ ipad: true });
    pressOn(grip("a"), { pointerType });
    expect([picked(), uiNow().selected]).toEqual([[], null]);
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    pressOn(grip("a"), { pointerType });
    pressOn(grip("c"), { pointerType });
    expect(picked()).toEqual(["a", "c"]);
    pressOn(grip("a"), { pointerType });
    expect(picked()).toEqual(["c"]);
  });

  it("takes a range with Shift", async () => {
    await shown();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    pressOn(grip("a"));
    pressOn(grip("c"), { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c"]);
  });
});

describe("keys with several tasks selected", () => {
  it("takes ⌘A for all shown, and Esc clears the set and select mode", async () => {
    await shown();
    expect(key("a", { metaKey: true, code: "KeyA" })).toBe(false);
    expect(picked()).toEqual(["a", "b", "c", "u"]);
    setUiNow({ selecting: true });
    key("Escape");
    expect([picked(), uiNow().selecting, uiNow().selected]).toEqual([[], false, null]);
    setUiNow({ query: "site works" });
    key("a", { metaKey: true, code: "KeyA" });
    expect(picked()).toEqual(["a", "b"]);
  });

  it("closes an open menu on Esc before it clears the set", async () => {
    await shown();
    pick("a", "b");
    fireEvent.click(barButton("Step"));
    key("Escape", {}, document.activeElement ?? document.body);
    expect([document.querySelector(".context-menu"), picked()]).toEqual([null, ["a", "b"]]);
    key("Escape", {}, document.activeElement ?? document.body);
    expect(picked()).toEqual([]);
  });

  it("closes the inspector drawer on ⌘A", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    press("a");
    const expanded = (): string | null => screen.getByRole("button", { name: "Inspector" }).getAttribute("aria-expanded");
    expect(expanded()).toBe("true");
    key("a", { metaKey: true, code: "KeyA" });
    expect(expanded()).toBe("false");
    expect([picked(), uiNow().selecting]).toEqual([["a", "b", "c", "u"], true]);
  });

  it("adds the next and the previous task on Shift with an arrow, from the selected one on", async () => {
    await shown();
    press("a");
    expect(key("ArrowDown", { shiftKey: true })).toBe(false);
    expect([picked(), uiNow().pickAnchor]).toEqual([["a", "b"], "b"]);
    key("ArrowDown", { shiftKey: true });
    expect([picked(), said()]).toEqual([["a", "b", "c"], "3 selected"]);
    key("Escape");
    press("c");
    key("ArrowUp", { shiftKey: true });
    expect(picked()).toEqual(["b", "c"]);
  });

  it("adds the task after a range on Shift with an arrow, and does not scroll when all are picked", async () => {
    await shown();
    press("a");
    press("c", { shiftKey: true });
    key("ArrowDown", { shiftKey: true });
    expect([picked(), uiNow().pickAnchor]).toEqual([["a", "b", "c", "u"], "u"]);
    key("Escape");
    press("a");
    key("a", { metaKey: true, code: "KeyA" });
    const wrap = document.querySelector<HTMLElement>(".list-wrap");
    if (wrap === null) throw new Error("no List");
    wrap.scrollTop = 900;
    key("ArrowDown", { shiftKey: true });
    expect([picked(), uiNow().pickAnchor, uiNow().follow, wrap.scrollTop]).toEqual([["a", "b", "c", "u"], "a", null, 900]);
  });

  it("stays as it is on Shift with an arrow at the end", async () => {
    await shown();
    pick("c", "u");
    key("ArrowDown", { shiftKey: true });
    expect([picked(), uiNow().pickAnchor]).toEqual([["c", "u"], "u"]);
  });

  it("closes the inspector drawer on Shift with an arrow", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    press("a");
    const expanded = (): string | null => screen.getByRole("button", { name: "Inspector" }).getAttribute("aria-expanded");
    expect(expanded()).toBe("true");
    key("ArrowDown", { shiftKey: true });
    expect([expanded(), picked(), uiNow().selecting]).toEqual(["false", ["a", "b"], true]);
  });

  it("scrolls the List to the added task, clear of the bar", async () => {
    await shown();
    const wrap = document.querySelector<HTMLElement>(".list-wrap");
    if (wrap === null) throw new Error("no List");
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
      return this === wrap ? 136 : 0;
    });
    wrap.style.scrollPaddingBottom = "68px";
    press("a");
    expect(wrap.scrollTop).toBe(0);
    key("ArrowDown", { shiftKey: true });
    expect([picked(), wrap.scrollTop, uiNow().follow]).toEqual([["a", "b"], 3 * 34 - 68, null]);
  });

  it("moves the set by days, sets its step and trashes it, each one undo step", async () => {
    const t = await shown();
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    key("ArrowRight");
    expect([startOf(t, "a"), startOf(t, "c")]).toEqual(["2026-11-11", "2026-11-17"]);
    key("ArrowLeft", { altKey: true });
    key("3", { metaKey: true, altKey: true, code: "Digit3" });
    key("Delete");
    expect(apply.mock.calls.map(([i]) => i)).toEqual([
      { t: "move", items: ["a", "c"], days: 1 },
      { t: "move", items: ["a", "c"], days: -5 },
      { t: "toStep", items: ["a", "c"], step: "later" },
      { t: "trash", items: ["a", "c"] },
    ]);
    act(() => {
      t.session.undo();
    });
    expect(["a", "c"].map((id) => t.session.view().plan.items.get(id)?.trashed)).toEqual([false, false]);
  });

  it.each([
    ["an arrow", "timeline", () => key("ArrowRight"), "Moved “Order glass” later by 1 working day."],
    ["Shift and an arrow", "timeline", () => key("ArrowRight", { shiftKey: true }), "Resized “Order glass” to 2 working days."],
    ["Alt and an arrow", "timeline", () => key("ArrowUp", { altKey: true }), "Reordered “Order glass”."],
    ["Delete", "timeline", () => key("Delete"), "Moved “Order glass” to the Trash. Undo brings it back."],
    ["the inspector", "list", () => fireEvent.click(within(document.querySelector<HTMLElement>("#inspector .panel") ?? document.body).getByRole("button", { name: "Delete" })), "Moved “Order glass” to the Trash. Undo brings it back."],
  ])("offers Undo for one task changed by %s, which takes back just that", async (_by, view, change, text) => {
    const t = await shown({ view });
    act(() => {
      t.session.apply({ t: "rename", item: "a", name: "Dig footings" });
    });
    const before = JSON.stringify(t.session.view().plan.items.get("c"));
    setUiNow({ selected: "c" });
    change();
    expect(JSON.stringify(t.session.view().plan.items.get("c"))).not.toBe(before);
    expect(toastTexts()).toEqual([text]);
    fireEvent.click(offeredUndo()[0]);
    expect([JSON.stringify(t.session.view().plan.items.get("c")), t.session.view().plan.items.get("a")?.name]).toEqual([before, "Dig footings"]);
  });

  it("takes the offer back once another change came after it", async () => {
    const t = await shown({ view: "timeline" });
    setUiNow({ selected: "c" });
    key("ArrowRight");
    expect(offeredUndo()).toHaveLength(1);
    act(() => {
      t.session.apply({ t: "rename", item: "a", name: "Dig footings" });
    });
    expect([offeredUndo(), startOf(t, "c")]).toEqual([[], "2026-11-17"]);
    key("ArrowRight");
    key("ArrowRight");
    expect(offeredUndo()).toHaveLength(1);
    fireEvent.click(offeredUndo()[0]);
    expect(startOf(t, "c")).toBe("2026-11-18");
  });

  it("keeps one Undo while Shift and an arrow repeats, with as many messages as an arrow", async () => {
    const t = await shown({ view: "timeline" });
    const durOf = (): number | undefined => t.session.view().plan.items.get("c")?.schedule?.dur;
    setUiNow({ selected: "c" });
    [1, 2, 3].forEach(() => key("ArrowRight"));
    const moved = [toastTexts().length, offeredUndo().length];
    act(clearToasts);
    [1, 2, 3].forEach(() => key("ArrowRight", { shiftKey: true }));
    expect([durOf(), [toastTexts().length, offeredUndo().length]]).toEqual([4, moved]);
    expect(offeredUndo()).toHaveLength(1);
    fireEvent.click(offeredUndo()[0]);
    expect([durOf(), offeredUndo()]).toEqual([3, []]);
  });

  it("undoes only its own resize when another device changed something after it", async () => {
    const t = await shown({ view: "timeline" });
    setUiNow({ selected: "c" });
    key("ArrowRight", { shiftKey: true });
    const p = await t.peer("iphone");
    sessions.push(p.session);
    act(() => {
      p.session.apply({ t: "rename", item: "a", name: "Dig footings" });
      p.sync();
    });
    fireEvent.click(offeredUndo()[0]);
    const { items } = t.session.view().plan;
    expect([items.get("c")?.schedule?.dur, items.get("a")?.name]).toEqual([1, "Dig footings"]);
  });

  it("says why an arrow moved nothing when no picked task has dates", async () => {
    await shown({ seed: [...SEED, { id: "v", name: "Choose paint" }] });
    pick("u", "v");
    expect(key("ArrowRight")).toBe(false);
    expect(toastTexts()).toEqual(["Nothing was changed: 2 have no dates."]);
  });

  it("does nothing on a row for Space, Return and Alt with the arrows", async () => {
    const t = await shown();
    pick("a", "b");
    const apply = vi.spyOn(t.session, "apply");
    act(() => row("b").focus());
    expect([key(" ", {}, row("b")), key("Enter", {}, row("b"))]).toEqual([false, false]);
    key("ArrowDown", { altKey: true }, row("b"));
    key("ArrowDown", { metaKey: true }, row("b"));
    key("ArrowRight", { shiftKey: true }, row("b"));
    key("d", { metaKey: true }, row("b"));
    expect([picked(), uiNow().dialog, uiNow().naming]).toEqual([["a", "b"], null, null]);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("the palette over the inspector drawer", () => {
  const expanded = (): string | null => screen.getByRole("button", { name: "Inspector" }).getAttribute("aria-expanded");

  const command = (label: string): void => {
    key("k", { metaKey: true, code: "KeyK" });
    fireEvent.mouseDown(within(screen.getByRole("dialog", { name: "Command palette" })).getByRole("option", { name: new RegExp(`^Edit ?${label}`) }));
  };

  it.each([
    ["Select all shown", ["a", "b", "c", "u"]],
    ["Add the next task to the selection", ["a", "b"]],
    ["Select several", ["a"]],
  ] as const)("closes it for %s", async (label, ids) => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    press("a");
    expect(expanded()).toBe("true");
    command(label);
    expect([expanded(), picked(), uiNow().selecting]).toEqual(["false", [...ids], true]);
  });
});

describe("the selection bar", () => {
  it("is one Tab stop, and the arrows move between its buttons and move no dates", async () => {
    const t = await shown();
    pick("a", "b");
    const apply = vi.spyOn(t.session, "apply");
    const el = bar();
    if (el === null) throw new Error("no selection bar");
    const buttons = within(el).getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label") ?? b.textContent)).toEqual(["Step", "Assign", "Move dates", "Group", "Delete", "Clear selection"]);
    expect(buttons.map((b) => b.tabIndex)).toEqual([0, -1, -1, -1, -1, -1]);
    act(() => buttons[0].focus());
    key("ArrowRight", {}, buttons[0]);
    expect(document.activeElement).toBe(buttons[1]);
    expect(buttons.map((b) => b.tabIndex)).toEqual([-1, 0, -1, -1, -1, -1]);
    key("ArrowLeft", {}, buttons[1]);
    key("ArrowLeft", {}, buttons[0]);
    expect(document.activeElement).toBe(buttons[5]);
    key("ArrowLeft", { altKey: true }, buttons[5]);
    expect(apply).not.toHaveBeenCalled();
  });

  it("tells the page its height while it shows", async () => {
    await shown();
    const root = document.documentElement;
    pick("a", "b");
    expect([root.dataset.selbar, root.style.getPropertyValue("--selbar-h")]).toEqual(["", "0px"]);
    setUiNow({ selected: null });
    expect([root.dataset.selbar, root.style.getPropertyValue("--selbar-h")]).toEqual([undefined, ""]);
  });

  it("keeps the set on Up and Down, which open the menu of a button that has one", async () => {
    await shown();
    pick("a", "b");
    act(() => barButton("Step").focus());
    key("ArrowDown", {}, barButton("Step"));
    expect([picked(), screen.queryByRole("menu") !== null]).toEqual([["a", "b"], true]);
    key("Escape", {}, document.activeElement ?? document.body);
    expect(document.activeElement).toBe(barButton("Step"));
    key("ArrowUp", {}, barButton("Step"));
    expect(screen.queryByRole("menu")).not.toBeNull();
    key("Escape", {}, document.activeElement ?? document.body);
    act(() => barButton("Delete").focus());
    key("ArrowDown", {}, barButton("Delete"));
    key("ArrowUp", {}, barButton("Delete"));
    expect([picked(), screen.queryByRole("menu")]).toEqual([["a", "b"], null]);
  });

  it("names each menu by its title", async () => {
    await shown();
    pick("a", "b");
    const names = ["Step", "Assign", "Move dates", "Group"].map((name) => {
      fireEvent.click(barButton(name));
      return screen.getByRole("menu").getAttribute("aria-label");
    });
    expect(names).toEqual(["Set the step", "Assign to", "Move by working days", "Move to group"]);
  });

  it("sets the step from a titled menu with a close button, keeps the set, and gives the focus back", async () => {
    const t = await shown();
    pick("a", "b");
    act(() => barButton("Step").focus());
    fireEvent.click(barButton("Step"));
    expect(barButton("Step").getAttribute("aria-expanded")).toBe("true");
    expect([document.querySelector(".context-menu-heading")?.textContent, document.querySelector(".context-menu .menu-close") !== null]).toEqual(["Set the step", true]);
    expect(menuRows().map(([title]) => title)).toEqual(["Now", "Next", "Later", "Done"]);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(screen.getByRole("menuitem", { name: "Later" }), { detail: 0 });
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "b"], step: "later" }]);
    expect(toastTexts()[0]).toMatch(/^2 tasks set to Later\./);
    expect([picked(), document.activeElement]).toEqual([["a", "b"], barButton("Step")]);
  });

  it("ticks a person every picked task has, adds one to the rest, takes one off all, and clears everybody", async () => {
    const t = await shown();
    const ada = addPerson(t, "Ada");
    addPerson(t, "Noor");
    act(() => {
      t.session.apply({ t: "assign", items: ["a"], person: ada });
    });
    pick("a", "b");
    const held = (): (readonly string[])[] => ["a", "b"].map((id) => (t.session.view().people.assignees.get(id) ?? []).flatMap((x) => (x.kind === "live" ? [x.person.name] : [])));
    fireEvent.click(barButton("Assign"));
    expect(menuRows().sort()).toEqual([["Ada", "false"], ["Nobody", null], ["Noor", "false"]]);
    fireEvent.click(barButton("Assign"));
    choose("Assign", "Ada");
    expect(held()).toEqual([["Ada"], ["Ada"]]);
    fireEvent.click(barButton("Assign"));
    expect(menuRows().sort()).toEqual([["Ada", "true"], ["Nobody", null], ["Noor", "false"]]);
    fireEvent.click(barButton("Assign"));
    choose("Assign", "Ada");
    expect(held()).toEqual([[], []]);
    choose("Assign", "Noor");
    choose("Assign", "Nobody");
    expect(held()).toEqual([[], []]);
  });

  it("moves dates by days and by the plan's own week", async () => {
    const t = await shown();
    pick("a", "c");
    fireEvent.click(barButton("Move dates"));
    expect([document.querySelector(".context-menu-heading")?.textContent, menuRows().map(([title]) => title)]).toEqual([
      "Move by working days",
      ["1 week earlier", "1 day earlier", "1 day later", "1 week later", "2 weeks later"],
    ]);
    fireEvent.click(barButton("Move dates"));
    choose("Move dates", "1 week later");
    expect([startOf(t, "a"), startOf(t, "c")]).toEqual(["2026-11-17", "2026-11-23"]);
  });

  it("moves into a group by its path, and out of every group", async () => {
    const t = await shown({ seed: [...SEED, { id: "h", name: "North wing", kind: "group", parent: "g" }] });
    pick("c", "u");
    fireEvent.click(barButton("Group"));
    expect(menuRows().map(([title]) => title)).toEqual(["Site works", "Site works › North wing", "Not in a group"]);
    fireEvent.click(barButton("Group"));
    choose("Group", "Site works › North wing");
    expect([parentOf(t, "c"), parentOf(t, "u")]).toEqual(["h", "h"]);
    choose("Group", "Not in a group");
    expect([parentOf(t, "c"), parentOf(t, "u")]).toEqual([null, null]);
  });

  it("deletes the set, goes, and hands the focus to the first row", async () => {
    const t = await shown();
    pick("a", "b");
    act(() => barButton("Delete").focus());
    fireEvent.click(barButton("Delete"));
    expect(["a", "b"].map((id) => t.session.view().plan.items.get(id)?.trashed)).toEqual([true, true]);
    expect([picked(), bar(), document.activeElement]).toEqual([[], null, row("c")]);
    expect(toastTexts()).toEqual([expect.stringMatching(/^2 tasks moved to the Trash\./)]);
    fireEvent.click(within(document.querySelector<HTMLElement>(".toasts") ?? document.body).getByRole("button", { name: "Undo" }));
    expect(["a", "b"].map((id) => t.session.view().plan.items.get(id)?.trashed)).toEqual([false, false]);
  });

  it("clears on its close button and hands the focus to the last picked row", async () => {
    await shown();
    pick("a", "b");
    act(() => barButton("Clear selection").focus());
    fireEvent.click(barButton("Clear selection"));
    expect([picked(), uiNow().selected, bar(), document.activeElement]).toEqual([[], null, null, row("b")]);
  });

  it("hands the focus to the plan head when no row is left", async () => {
    await shown();
    key("a", { metaKey: true, code: "KeyA" });
    act(() => barButton("Delete").focus());
    fireEvent.click(barButton("Delete"));
    expect(document.activeElement?.closest(".plan-head")).not.toBeNull();
  });

  it("changes nothing when the chosen group went to the Trash while the menu was open", async () => {
    const t = await shown({ seed: [...SEED, { id: "h", name: "North wing", kind: "group" }] });
    pick("c", "u");
    fireEvent.click(barButton("Group"));
    await otherDevice(t, ["h"]);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(screen.getByRole("menuitem", { name: "North wing" }), { detail: 0 });
    expect(apply).not.toHaveBeenCalled();
    expect(toastTexts()).toContain(STALE_CONFIRM);
  });

  it("edits what is still picked when a task left the set while the menu was open", async () => {
    const t = await shown();
    pick("a", "b", "c");
    fireEvent.click(barButton("Step"));
    await otherDevice(t, ["b"]);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(screen.getByRole("menuitem", { name: "Later" }), { detail: 0 });
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "c"], step: "later" }]);
  });
});

const DONE: SeedItem = { id: "d", name: "Survey site", start: "2026-11-02", dur: 1, status: "done", progress: 100 };

const card = (id: ItemId): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`[data-card="${id}"]`);
  if (el === null) throw new Error(`no card ${id}`);
  return el;
};

const cardIds = (sel: string): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>(sel)].map((c) => c.dataset.card);

describe("picking cards on the Board", () => {
  it("gives every card a tick box, and the bar shows from the second tick on", async () => {
    await shown({ view: "board" });
    expect(cardIds("[data-card]")).toEqual(["a", "b", "c", "u"]);
    expect(boxes().map((b) => b.closest<HTMLElement>("[data-card]")?.dataset.card)).toEqual(["a", "b", "c", "u"]);
    expect(document.querySelector(".board.cards-pick:not(.picking)")).not.toBeNull();
    fireEvent.click(box("Pour footings"));
    expect([uiNow().selected, ticked(), bar()]).toEqual(["a", ["Select “Pour footings”"], null]);
    fireEvent.click(box("Plan opening"));
    expect([picked(), said(), panelTitle(), cardIds(".card.selected")]).toEqual([["a", "u"], "2 selected", "Plan", ["a", "u"]]);
    expect(document.querySelector(".board.cards-pick.picking")).not.toBeNull();
  });

  it("adds with ⌘, takes a range in the shown order across columns, and ends the set on a plain click", async () => {
    await shown({ view: "board" });
    pressOn(card("b"));
    pressOn(card("u"), { shiftKey: true });
    expect(picked()).toEqual(["b", "c", "u"]);
    pressOn(card("c"), { metaKey: true });
    expect(picked()).toEqual(["b", "u"]);
    pressOn(card("c"));
    expect([picked(), uiNow().selected, bar()]).toEqual([[], "c", null]);
  });

  it("leaves a macOS Ctrl click to the card menu", async () => {
    await shown({ view: "board" });
    pressOn(card("a"));
    pressOn(card("c"), { ctrlKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "a"]);
  });

  it("marks no page text on a Shift click, and focuses the card instead", async () => {
    await shown({ view: "board" });
    expect(fireEvent.mouseDown(card("b"), { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(card("b"));
    expect(fireEvent.mouseDown(card("c"))).toBe(true);
  });

  it("does nothing on a card for Space and Return while several are picked", async () => {
    await shown({ view: "board" });
    pick("a", "b");
    expect([key(" ", {}, card("b")), key("Enter", {}, card("b"))]).toEqual([false, false]);
    expect([picked(), uiNow().dialog, uiNow().naming]).toEqual([["a", "b"], null, null]);
  });

  it("toggles with a tap in select mode, and a touch on the box neither lifts nor opens the card", async () => {
    setPlatform(IPAD);
    await shown({ view: "board", ipad: true });
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    pressOn(card("a"), { pointerType: "touch" });
    pressOn(card("b"), { pointerType: "touch" });
    expect([picked(), said(), uiNow().dialog]).toEqual([["a", "b"], "2 selected", null]);
    pressOn(card("a"), { pointerType: "touch" });
    pressOn(box("Raise walls"), { pointerType: "touch" });
    expect(picked()).toEqual(["b"]);
    fireEvent.click(box("Raise walls"));
    expect([picked(), uiNow().selecting]).toEqual([[], true]);
  });

  it("takes ⌘ with a touch tap", async () => {
    setPlatform(IPAD);
    await shown({ view: "board", ipad: true });
    pressOn(card("a"), { pointerType: "touch" });
    pressOn(card("c"), { pointerType: "touch", metaKey: true });
    expect(picked()).toEqual(["a", "c"]);
  });

  it("takes ⌘A for the cards on screen, not for those in a strip", async () => {
    await shown({ view: "board", seed: [...SEED, DONE] });
    expect(document.querySelector('[data-strip="done"]')).not.toBeNull();
    key("a", { metaKey: true, code: "KeyA" });
    expect(picked()).toEqual(["a", "b", "c", "u"]);
  });

  it("keeps the set between the List and the Board, less what the Board has in a strip", async () => {
    await shown({ seed: [...SEED, DONE] });
    pick("a", "d", "u");
    setUiNow({ view: "board" });
    expect(picked()).toEqual(["a", "u"]);
    setUiNow({ view: "list" });
    expect(picked()).toEqual(["a", "u"]);
  });

  it("lets go of cards that a bulk step puts into a strip, and hands the focus to a card", async () => {
    const t = await shown({ view: "board" });
    pick("a", "b");
    const apply = vi.spyOn(t.session, "apply");
    choose("Step", "Done");
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "b"], step: "done" }]);
    expect([picked(), bar(), document.activeElement]).toEqual([[], null, card("c")]);
  });

  it("adds the next card on Shift with an arrow, over a column's end too, and scrolls to it", async () => {
    await shown({ view: "board" });
    const seen: (string | undefined)[] = [];
    vi.spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(function (this: HTMLElement) {
      seen.push(this.dataset.card);
    });
    pressOn(card("c"));
    key("ArrowDown", { shiftKey: true });
    expect([picked(), seen, uiNow().follow]).toEqual([["c", "u"], ["u"], null]);
  });

  it("hands the focus to the last picked card when the bar is closed", async () => {
    await shown({ view: "board" });
    pick("a", "b");
    act(() => barButton("Clear selection").focus());
    fireEvent.click(barButton("Clear selection"));
    expect([picked(), document.activeElement]).toEqual([[], card("b")]);
  });

  it("offers nothing to pick in a read-only plan", async () => {
    const t = await shown({ view: "board" });
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([boxes(), screen.queryByRole("button", { name: "Select" }), document.querySelector(".cards-pick")]).toEqual([[], null, null]);
    pressOn(card("a"));
    pressOn(card("c"), { metaKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "c"]);
  });
});

const column = (step: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(`.col[data-drop="${step}"], .col-strip[data-drop="${step}"]`);
  if (el === null) throw new Error(`no column ${step}`);
  return el;
};

const cargo = () => ({ setData: vi.fn(), setDragImage: vi.fn(), effectAllowed: "none" });

const lit = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>(".over[data-drop]")].map((c) => c.dataset.drop);

const lifted = (): (string | undefined)[] => cardIds(".card.lifted");

describe("dragging several cards on the Board", () => {
  it("sets the step of every picked card, lights the column without a line, and keeps the set", async () => {
    const t = await shown({ view: "board" });
    pick("a", "b");
    const apply = vi.spyOn(t.session, "apply");
    const dataTransfer = cargo();
    fireEvent.dragStart(card("a"), { dataTransfer });
    expect(lifted()).toEqual(["a", "b"]);
    fireEvent.dragOver(column("next"), { dataTransfer });
    expect([lit(), document.querySelector("[data-insert]")]).toEqual([["next"], null]);
    fireEvent.drop(column("next"), { dataTransfer });
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "b"], step: "next" }]);
    expect([picked(), lifted(), lit()]).toEqual([["a", "b"], [], []]);
    expect(toastTexts()[0]).toMatch(/^2 tasks set to Next\./);
  });

  it("drags the one card with the count on it, and leaves nothing of that picture on the page", async () => {
    await shown({ view: "board" });
    pick("a", "b", "u");
    const dataTransfer = cargo();
    fireEvent.dragStart(card("a"), { dataTransfer });
    const [picture] = dataTransfer.setDragImage.mock.calls[0];
    expect([picture.querySelector(".drag-count").textContent, picture.querySelector(".card-name").textContent]).toEqual(["3", "Pour footings"]);
    expect([picture.getAttribute("aria-hidden"), picture.querySelector("[data-card], [tabindex]:not([tabindex='-1'])")]).toEqual(["true", null]);
    await settle();
    expect(document.querySelector(".drag-picture")).toBeNull();
    fireEvent.dragEnd(card("a"), { dataTransfer });
    expect(lifted()).toEqual([]);
  });

  it("does nothing on the dragged card's own column, and does not light it", async () => {
    const t = await shown({ view: "board" });
    pick("a", "u");
    const apply = vi.spyOn(t.session, "apply");
    const own = card("a").closest<HTMLElement>("[data-drop]")?.dataset.drop;
    if (own === undefined) throw new Error("the card is in no column");
    const dataTransfer = cargo();
    fireEvent.dragStart(card("a"), { dataTransfer });
    fireEvent.dragOver(column(own), { dataTransfer });
    expect([lit(), document.querySelector("[data-insert]")]).toEqual([[], null]);
    fireEvent.drop(column(own), { dataTransfer });
    expect([apply.mock.calls, toastTexts(), picked()]).toEqual([[], [], ["a", "u"]]);
  });

  it("moves an unpicked card alone and leaves the set", async () => {
    const t = await shown({ view: "board" });
    pick("a", "b");
    const dataTransfer = cargo();
    fireEvent.dragStart(card("c"), { dataTransfer });
    expect([lifted(), dataTransfer.setDragImage.mock.calls]).toEqual([[], []]);
    fireEvent.dragOver(column("next"), { dataTransfer });
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.drop(column("next"), { dataTransfer });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(apply.mock.calls[0][0])).toContain('"c"');
    expect(JSON.stringify(apply.mock.calls[0][0])).not.toMatch(/"items":\["a"|"item":"[ab]"/);
    expect(picked()).toEqual(["a", "b"]);
  });

  it("ends when another device moves the dragged card to another column", async () => {
    const t = await shown({ view: "board" });
    const p = await t.peer("iphone");
    sessions.push(p.session);
    pick("a", "b");
    const dataTransfer = cargo();
    const source = card("a");
    fireEvent.dragStart(source, { dataTransfer });
    fireEvent.dragOver(column("next"), { dataTransfer });
    expect([lifted(), lit()]).toEqual([["a", "b"], ["next"]]);
    act(() => {
      p.session.apply({ t: "toStep", items: ["a"], step: "next" });
      p.sync();
    });
    expect([source.isConnected, card("a").closest<HTMLElement>("[data-drop]")?.dataset.drop]).toEqual([false, "next"]);
    expect([lifted(), lit(), picked()]).toEqual([[], [], ["a", "b"]]);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.dragOver(column("later"), { dataTransfer });
    fireEvent.drop(column("later"), { dataTransfer });
    expect([apply.mock.calls, lit()]).toEqual([[], []]);
  });

  describe("by touch", () => {
    const finger = (type: "pointerDown" | "pointerMove" | "pointerUp", x: number): void => {
      act(() => {
        fireEvent[type](card("a"), { button: 0, pointerId: 3, pointerType: "touch", clientX: x, clientY: 60 });
      });
    };

    const lift = async (): Promise<TestSession> => {
      setPlatform(IPAD);
      const t = await shown({ view: "board", ipad: true });
      fireEvent.click(screen.getByRole("button", { name: "Select" }));
      pressOn(card("a"), { pointerType: "touch" });
      pressOn(card("b"), { pointerType: "touch" });
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => column("next") });
      finger("pointerDown", 60);
      await act(async () => {
        await new Promise<void>((r) => setTimeout(r, 520));
      });
      return t;
    };

    afterEach(() => {
      Reflect.deleteProperty(document, "elementFromPoint");
    });

    it("lifts every picked card, and drops them together", async () => {
      const t = await lift();
      expect(lifted()).toEqual(["a", "b"]);
      const apply = vi.spyOn(t.session, "apply");
      finger("pointerMove", 300);
      expect([lit(), document.querySelector("[data-insert]")]).toEqual([["next"], null]);
      finger("pointerUp", 300);
      expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "b"], step: "next" }]);
      expect([lifted(), picked()]).toEqual([[], ["a", "b"]]);
    });

    it("puts them back on Escape and keeps the set", async () => {
      const t = await lift();
      const apply = vi.spyOn(t.session, "apply");
      finger("pointerMove", 300);
      key("Escape");
      expect([lifted(), lit(), picked(), uiNow().selecting]).toEqual([[], [], ["a", "b"], true]);
      finger("pointerUp", 300);
      expect(apply).not.toHaveBeenCalled();
    });
  });
});

const OUTLINED: readonly SeedItem[] = [...SEED, { id: "h", name: "Fit out", kind: "group" }, { id: "e", name: "Hang doors", parent: "h", start: "2026-11-18", dur: 2 }];

const found = (sel: string): HTMLElement => {
  const el = document.querySelector<HTMLElement>(sel);
  if (el === null) throw new Error(`no ${sel}`);
  return el;
};

const line = (id: ItemId): HTMLElement => found(`.tl-row[data-row="${id}"]`);

const mark = (id: ItemId): HTMLElement => found(`.tl-row[data-row="${id}"] > .pick-box`);

const barOf = (id: ItemId): HTMLElement => found(`[data-bar="${id}"]`);

const lines = (sel: string): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>(`.tl-row${sel}`)].map((r) => r.dataset.row);

const dragAt = (clientX: number, mods: Mods = {}) => ({ button: 0, pointerId: 1, pointerType: "mouse", clientX, clientY: 60, ...mods });

const dragBar = (el: Element, dx: number, mods: Mods = {}): void => {
  fireEvent.pointerDown(el, dragAt(100, mods));
  fireEvent.pointerMove(el, dragAt(100 + dx, mods));
  fireEvent.pointerUp(el, dragAt(100 + dx, mods));
};

const timeline = (o: { seed?: readonly SeedItem[]; ipad?: boolean } = {}): Promise<TestSession> => shown({ seed: OUTLINED, view: "timeline", ...o });

describe("what a screen reader is told", () => {
  it("names a Board card, describes it by its details and marks the selected one", async () => {
    await shown({ view: "board" });
    setUiNow({ selected: "c" });
    const cards = [...document.querySelectorAll<HTMLElement>(".card")];
    expect(cards.length).toBeGreaterThan(1);
    cards.forEach((c) => {
      const pointed = (attribute: string): HTMLElement | null => document.getElementById(c.getAttribute(attribute) ?? "");
      const [name, meta] = [c.querySelector(".card-name"), c.querySelector(".card-meta")];
      expect([name, meta]).not.toContain(null);
      expect([c.getAttribute("role"), pointed("aria-labelledby"), pointed("aria-describedby")]).toEqual(["group", name, meta]);
    });
    expect(cards.filter((c) => c.getAttribute("aria-current") === "true").map((c) => c.dataset.card)).toEqual(["c"]);
  });

  it("says which List rows are selected, one or several", async () => {
    await shown();
    const rowsSaid = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>('tr[data-lrow][aria-selected="true"]')].map((r) => r.dataset.lrow);
    expect([rowsSaid(), document.querySelectorAll('tr[data-lrow][aria-selected="false"]').length]).toEqual([[], document.querySelectorAll("tr[data-lrow]").length]);
    setUiNow({ selected: "b" });
    expect(rowsSaid()).toEqual(["b"]);
    pick("a", "c");
    expect(rowsSaid().sort()).toEqual(["a", "c"]);
  });

  it("makes a tray chip a button and marks the selected one", async () => {
    await shown({ view: "timeline" });
    const chip = (): HTMLElement => screen.getByRole("button", { name: "Plan opening" });
    expect([chip().dataset.chip, chip().getAttribute("aria-current")]).toEqual(["u", null]);
    fireEvent.keyDown(chip(), { key: "Enter" });
    expect([uiNow().selected, chip().getAttribute("aria-current")]).toEqual(["u", "true"]);
  });
});

describe("picking rows and bars in the Timeline", () => {
  it("draws a box on every task and milestone, none on a group, and says the state on the row itself", async () => {
    await timeline({ seed: [...OUTLINED, { id: "m", name: "Handover", kind: "milestone", start: "2026-11-23" }] });
    expect(lines("")).toEqual(["g", "a", "b", "c", "h", "e", "m"]);
    expect([...document.querySelectorAll<HTMLElement>(".pick-box")].map((b) => [b.parentElement?.dataset.row, b.getAttribute("aria-hidden"), b.tabIndex])).toEqual(["a", "b", "c", "e", "m"].map((id) => [id, "true", -1]));
    expect(boxes()).toEqual([]);
    expect(found('.tl-rows[role="tree"]').getAttribute("aria-multiselectable")).toBe("true");
    fireEvent.click(mark("a"));
    expect([uiNow().selected, bar(), lines('[aria-selected="true"]')]).toEqual(["a", null, ["a"]]);
    fireEvent.click(mark("e"));
    expect([picked(), said(), panelTitle(), lines('[aria-selected="true"]')]).toEqual([["a", "e"], "2 selected", "Plan", ["a", "e"]]);
    expect(lines(":has(> .pick-box.on)")).toEqual(["a", "e"]);
    expect(document.querySelector(".tl-frame.rows-pick.picking")).not.toBeNull();
  });

  it("marks the bars and the lines of the picked rows, and no link of theirs", async () => {
    await timeline({ seed: [SEED[0], SEED[1], { ...SEED[2], deps: [{ from: "a", type: "FS", lag: 0 }] }, SEED[3]] });
    fireEvent.click(line("a"));
    expect([document.querySelectorAll(".tl-links path.hot").length, barOf("a").className]).toEqual([1, expect.not.stringContaining("picked")]);
    fireEvent.click(line("c"), { metaKey: true });
    expect([...document.querySelectorAll<HTMLElement>(".bar.selected.picked")].map((b) => b.dataset.bar)).toEqual(["a", "c"]);
    expect([document.querySelectorAll(".tl-rowline.selected").length, document.querySelectorAll(".tl-links path.hot").length]).toEqual([2, 0]);
  });

  it("adds with ⌘ on a row or a bar, takes a range of tasks past a group with Shift, and ends the set on a plain click", async () => {
    await timeline();
    fireEvent.click(line("b"));
    pressOn(barOf("c"), { metaKey: true });
    expect(picked()).toEqual(["b", "c"]);
    fireEvent.click(line("b"));
    pressOn(barOf("e"), { shiftKey: true });
    expect(picked()).toEqual(["b", "c", "e"]);
    fireEvent.click(mark("a"), { shiftKey: true });
    expect(picked()).toEqual(["a", "b", "c", "e"]);
    pressOn(barOf("c"));
    expect([picked(), uiNow().selected, bar()]).toEqual([[], "c", null]);
  });

  it("lets a group join by a ⌘ click, and in select mode by a plain one", async () => {
    await timeline();
    fireEvent.click(line("c"));
    fireEvent.click(line("g"), { metaKey: true });
    expect([picked(), lines('[aria-selected="true"]')]).toEqual([["c", "g"], ["g", "c"]]);
    key("Escape");
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(line("h"));
    expect([picked(), said()]).toEqual([["h"], "1 selected"]);
  });

  it("takes a group for a plain click while a filter is on", async () => {
    writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "open" } });
    await timeline();
    fireEvent.click(line("c"));
    fireEvent.click(line("g"), { metaKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "g"]);
  });

  it("leaves a clicked, folded group and what it hides out of ⌘A and of a range", async () => {
    const t = await timeline();
    setUiNow({ collapsed: new Set(["h"]) });
    fireEvent.click(line("h"));
    fireEvent.click(line("b"), { shiftKey: true });
    expect(picked()).toEqual(["b", "c"]);
    fireEvent.click(line("h"));
    key("a", { metaKey: true, code: "KeyA" });
    expect(picked()).toEqual(["a", "b", "c"]);
    key("Delete");
    expect(["a", "b", "c", "h", "e"].map((id) => t.session.view().plan.items.get(id)?.trashed)).toEqual([true, true, true, false, false]);
    expect(toastTexts()).toEqual([expect.stringMatching(/^3 tasks moved to the Trash\./)]);
  });

  it("does nothing in select mode on a row that cannot be picked: a dimmed one, or a group under a filter", async () => {
    await timeline();
    setUiNow({ query: "site works" });
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(line("a"));
    fireEvent.click(line("b"));
    fireEvent.click(line("c"));
    fireEvent.click(line("c"));
    pressOn(barOf("c"));
    expect([picked(), uiNow().selected, uiNow().selecting, uiNow().dialog]).toEqual([["a", "b"], null, true, null]);
    cleanup();
    writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "open" } });
    await timeline();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    fireEvent.click(line("a"));
    fireEvent.click(line("g"));
    expect([picked(), uiNow().selected]).toEqual([["a"], null]);
  });

  it("gives no box to a row a search only dims", async () => {
    await timeline();
    setUiNow({ query: "footings" });
    expect([lines(".dimmed").includes("c"), lines(":has(> .pick-box)")]).toEqual([true, ["a"]]);
  });

  it("never opens the item modal on two quick ⌘ clicks", async () => {
    await timeline();
    pressOn(barOf("a"), { metaKey: true });
    pressOn(barOf("a"), { metaKey: true });
    expect([uiNow().dialog, uiNow().selected]).toEqual([null, null]);
  });

  it("leaves a macOS Ctrl click alone and takes it as a pick elsewhere", async () => {
    await timeline();
    fireEvent.click(line("a"));
    fireEvent.click(line("c"), { ctrlKey: true });
    pressOn(barOf("c"), { ctrlKey: true });
    pressOn(found(".tl-chart"), { ctrlKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "a"]);
    cleanup();
    setPlatform(LINUX);
    await timeline();
    fireEvent.click(line("a"));
    pressOn(barOf("c"), { ctrlKey: true });
    fireEvent.click(line("e"), { ctrlKey: true });
    expect(picked()).toEqual(["a", "c", "e"]);
  });

  it("marks no page text on a Shift click, and focuses the row instead", async () => {
    await timeline();
    expect(fireEvent.mouseDown(line("b"), { shiftKey: true })).toBe(false);
    expect(document.activeElement).toBe(line("b"));
    expect(fireEvent.mouseDown(line("c"))).toBe(true);
  });

  it("clears the set on a blank click, but not in select mode", async () => {
    await timeline();
    pick("a", "c");
    pressOn(found(".tl-chart"));
    expect([picked(), bar()]).toEqual([[], null]);
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    pressOn(barOf("a"));
    pressOn(found(".tl-chart"));
    expect([picked(), uiNow().selecting]).toEqual([["a"], true]);
  });

  it("moves every picked task with a drag of one of their bars, with or without a modifier, and keeps the set", async () => {
    const t = await timeline();
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    dragBar(barOf("a"), 40, { metaKey: true });
    dragBar(barOf("c"), -40);
    expect(apply.mock.calls.map(([i]) => i)).toEqual([
      { t: "move", items: ["a", "c"], days: 1 },
      { t: "move", items: ["a", "c"], days: -1 },
    ]);
    expect(toastTexts()[0]).toMatch(/^2 tasks moved 1 day later\./);
    expect(picked()).toEqual(["a", "c"]);
  });

  it("counts every moved task beside the dragged bar, and shows one landing place", async () => {
    await timeline();
    pick("a", "c", "e");
    fireEvent.pointerDown(barOf("a"), dragAt(100));
    fireEvent.pointerMove(barOf("a"), dragAt(140));
    expect([...document.querySelectorAll(".drop-ghost")].map((g) => g.textContent)).toEqual(["moves 3"]);
    fireEvent.pointerUp(barOf("a"), dragAt(140));
  });

  it("moves an unpicked bar alone and leaves the set", async () => {
    const t = await timeline();
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    dragBar(barOf("e"), 40);
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "move", items: ["e"], days: 1 }]);
    expect(picked()).toEqual(["a", "c"]);
  });

  it("changes the length and the start of the one bar", async () => {
    const t = await timeline();
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    dragBar(found('[data-bar="a"] [data-h="r"]'), 40);
    dragBar(found('[data-bar="a"] [data-h="l"]'), 40);
    expect(apply.mock.calls.map(([i]) => [i.t, "item" in i ? i.item : null])).toEqual([
      ["resize", "a"],
      ["schedule", "a"],
    ]);
  });

  it("names a picked task without dates that a drag leaves out", async () => {
    const t = await timeline({ seed: [...OUTLINED, { id: "k", name: "Snag list", kind: "group" }] });
    pick("a", "k");
    dragBar(barOf("a"), 40);
    expect(startOf(t, "a")).toBe("2026-11-11");
    expect(toastTexts()[0]).toMatch(/^1 task moved 1 day later\. “Snag list” was left out: it has no dates\./);
  });

  it("drops the drag on Escape and keeps the set", async () => {
    const t = await timeline();
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.pointerDown(barOf("a"), dragAt(100));
    fireEvent.pointerMove(barOf("a"), dragAt(140));
    key("Escape");
    fireEvent.pointerUp(barOf("a"), dragAt(140));
    expect([apply.mock.calls, picked(), document.querySelector(".drop-ghost")]).toEqual([[], ["a", "c"], null]);
  });

  it("drops a touch drag on Escape and keeps the set", async () => {
    setPlatform(IPAD);
    const t = await timeline({ ipad: true });
    pick("a", "c");
    const apply = vi.spyOn(t.session, "apply");
    const finger = (type: "pointerDown" | "pointerMove" | "pointerUp", clientX: number): void => {
      act(() => {
        fireEvent[type](barOf("a"), { button: 0, pointerId: 3, isPrimary: true, pointerType: "touch", clientX, clientY: 60 });
      });
    };
    finger("pointerDown", 100);
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 520));
    });
    finger("pointerMove", 140);
    expect(document.querySelector(".drop-ghost")).not.toBeNull();
    expect(key("Escape")).toBe(false);
    expect([document.querySelector(".drop-ghost"), picked()]).toEqual([null, ["a", "c"]]);
    finger("pointerMove", 180);
    finger("pointerUp", 180);
    expect([apply.mock.calls, picked(), document.querySelector(".drop-ghost")]).toEqual([[], ["a", "c"], null]);
    key("Escape");
    expect(picked()).toEqual([]);
  });

  it("moves what is still picked when a task left the set during the drag", async () => {
    const t = await timeline();
    pick("a", "c", "e");
    fireEvent.pointerDown(barOf("a"), dragAt(100));
    fireEvent.pointerMove(barOf("a"), dragAt(140));
    await otherDevice(t, ["c"]);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.pointerUp(barOf("a"), dragAt(140));
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "move", items: ["a", "e"], days: 1 }]);
  });

  it("takes ⌘A for the tasks shown, without groups, folded or undated ones", async () => {
    await timeline();
    setUiNow({ collapsed: new Set(["h"]) });
    key("a", { metaKey: true, code: "KeyA" });
    expect(picked()).toEqual(["a", "b", "c"]);
  });

  it("adds the next task past a group on Shift with an arrow, and keeps it in view", async () => {
    await timeline();
    fireEvent.click(line("c"));
    const scroller = found(".tl-scroll");
    scroller.scrollTop = 900;
    key("ArrowDown", { shiftKey: true });
    expect([picked(), uiNow().follow]).toEqual([["c", "e"], null]);
    expect(scroller.scrollTop).toBeLessThan(900);
  });

  it("keeps the set coming from the List, less what has no dates", async () => {
    await shown({ seed: OUTLINED });
    pick("a", "e", "u");
    setUiNow({ view: "timeline" });
    expect(picked()).toEqual(["a", "e"]);
  });

  it("stops Tab at the last picked row", async () => {
    await timeline();
    pick("a", "c");
    expect(lines('[tabindex="0"]')).toEqual(["c"]);
  });

  it("hands the focus to the last picked row when the bar is closed, and to the plan head when the outline is shut", async () => {
    await timeline();
    pick("a", "c");
    act(() => barButton("Clear selection").focus());
    fireEvent.click(barButton("Clear selection"));
    expect(document.activeElement).toBe(line("c"));
    cleanup();
    await shown({ seed: OUTLINED, view: "timeline", closed: ["outline"] });
    pick("a", "c");
    act(() => barButton("Clear selection").focus());
    fireEvent.click(barButton("Clear selection"));
    expect(document.activeElement?.closest(".plan-head")).not.toBeNull();
  });

  it("tells the page the height of the Tray, which the bar stands on, while it shows", async () => {
    const heights = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList.contains("tray") ? 47 : 0;
    });
    await timeline();
    const height = (): string => document.documentElement.style.getPropertyValue("--tray-h");
    expect(height()).toBe("47px");
    setUiNow({ view: "list" });
    expect(height()).toBe("");
    heights.mockRestore();
  });

  it("offers nothing to pick in a read-only plan", async () => {
    const t = await timeline();
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([document.querySelector(".pick-box"), document.querySelector(".rows-pick"), screen.queryByRole("button", { name: "Select" }), found('.tl-rows[role="tree"]').getAttribute("aria-multiselectable")]).toEqual([null, null, null, null]);
    fireEvent.click(line("a"));
    pressOn(barOf("c"), { metaKey: true });
    expect([picked(), uiNow().selected]).toEqual([[], "c"]);
  });
});

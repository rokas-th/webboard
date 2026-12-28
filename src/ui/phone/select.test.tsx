import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { ItemId } from "../../domain/model";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { phoneRegistry } from "../../test/phone";
import { ANDROID_PHONE, setPlatform, stubVisualViewport } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { resetTauri, tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { BLANK_FILTER } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { Shell } from "../shell/Shell";
import { PLACE_KEY, useUi, type UiState, type ViewKind } from "../state";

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
const registries: { close(): Promise<void> }[] = [];
let unstub = (): void => undefined;

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  await Promise.all(registries.splice(0).map((r) => r.close()));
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

const fold = async (): Promise<void> => {
  act(() => setScreen(412, 915));
  await settle();
};

const unfold = async (): Promise<void> => {
  act(() => setScreen(1812, 2176));
  await settle();
};

const opened = async (view: ViewKind = "list", size: () => Promise<void> = fold): Promise<TestSession> => {
  setPlatform(ANDROID_PHONE);
  await size();
  const t = await testSession(SEED);
  sessions.push(t.session);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: "android" });
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view, zoom: "W" }));
  const registry = await phoneRegistry(t);
  registries.push(registry);
  render(withSync(<Shell registry={registry} clock={t.clock} />));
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

const picked = (): ItemId[] => [...uiNow().picked].sort();

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no ${sel}`);
  return el;
};

const row = (id: ItemId): HTMLElement => one(`li[data-lrow="${id}"] .prow`);

const card = (id: ItemId): HTMLElement => one(`[data-card="${id}"]`);

const line = (id: ItemId): HTMLElement => one(`.tl-row[data-row="${id}"]`);

const tap = (el: Element): void => {
  const at = { bubbles: true, button: 0, pointerId: 1, isPrimary: true, pointerType: "touch", clientX: 60, clientY: 60 };
  act(() => {
    el.dispatchEvent(new PointerEvent("pointerdown", at));
    el.dispatchEvent(new PointerEvent("pointerup", at));
  });
};

const button = (name: string): HTMLElement => screen.getByRole("button", { name });

const select = (): void => void fireEvent.click(button("Select"));

const bar = (): HTMLElement | null => screen.queryByRole("toolbar", { name: "Selected tasks" });

const barButton = (name: string): HTMLElement => {
  const el = bar();
  if (el === null) throw new Error("no selection bar");
  return within(el).getByRole("button", { name });
};

const said = (): string | null | undefined => bar()?.querySelector('[role="status"]')?.textContent;

const sheets = (): HTMLElement[] => screen.queryAllByRole("dialog");

const marks = (): NodeListOf<Element> => document.querySelectorAll(".pick-mark");

const toastTexts = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((e) => e.textContent);

describe("the Select button on the phone", () => {
  it.each(["list", "board", "timeline"] as const)("stands after Filter and before the count in the %s", async (view) => {
    writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "open" } });
    await opened(view);
    const parts = [...one(".phone-filter").children].map((e) => (e.matches("[data-select-mode]") ? "select" : e.matches("[data-filter]") ? "filter" : e.className));
    expect(parts).toEqual(["phone-filter-name", "filter", "select", "filter-count"]);
  });

  it("shortens the count while it reads Done selecting", async () => {
    writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "open" } });
    await opened();
    const count = (): string | null => one(".phone-filter .filter-count").textContent;
    expect(count()).toBe("4 of 4 tasks");
    select();
    expect(count()).toBe("4 of 4");
  });

  it("turns select mode on and off, and reads Done selecting while it is on", async () => {
    await opened();
    expect([button("Select").getAttribute("aria-pressed"), marks().length]).toEqual(["false", 0]);
    select();
    expect([button("Done selecting").getAttribute("aria-pressed"), uiNow().selecting, marks().length, bar()]).toEqual(["true", true, 4, null]);
    fireEvent.click(row("a"));
    fireEvent.click(button("Done selecting"));
    expect([uiNow().selecting, picked(), marks().length, sheets().length]).toEqual([false, [], 0, 0]);
  });

  it("is not there in a read-only plan, and select mode ends when the plan turns read-only", async () => {
    const t = await opened();
    select();
    fireEvent.click(row("a"));
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([screen.queryByRole("button", { name: /^(Select|Done selecting)$/ }), bar(), marks().length, picked(), uiNow().selecting]).toEqual([null, null, 0, [], false]);
    expect(document.querySelector('.phone-filter [data-filter="open"]')).not.toBeNull();
    fireEvent.click(row("a"));
    expect(sheets()).toHaveLength(1);
  });
});

describe("selecting tasks in the phone's List", () => {
  it("opens the sheet with a tap outside select mode, as before", async () => {
    await opened();
    expect([row("a").getAttribute("role"), row("a").hasAttribute("aria-checked")]).toEqual([null, false]);
    fireEvent.click(row("a"));
    expect(screen.getByRole("dialog", { name: "Pour footings" })).toBeTruthy();
  });

  it("ticks with a tap on the row, opens no sheet, and shows the bar from the first tick on", async () => {
    await opened();
    select();
    const rows = screen.getAllByRole("checkbox").filter((r) => r.classList.contains("prow"));
    expect(rows.map((r) => r.closest<HTMLElement>("[data-lrow]")?.dataset.lrow)).toEqual(["a", "b", "c", "u"]);
    fireEvent.click(row("a"));
    expect([said(), sheets().length, row("a").getAttribute("aria-checked"), row("a").classList.contains("selected")]).toEqual(["1 selected", 0, "true", true]);
    fireEvent.click(row("u"));
    expect([picked(), said()]).toEqual([["a", "u"], "2 selected"]);
    fireEvent.click(row("a"));
    expect([picked(), row("a").getAttribute("aria-checked")]).toEqual([["u"], "false"]);
    expect(row("u").querySelector('.pick-box.on[aria-hidden="true"]')).not.toBeNull();
  });

  it("ticks with a tap on the grip as on the row, and not after a scroll or a hold that starts on it", async () => {
    await opened();
    const grip = (id: ItemId): HTMLElement => one(`li[data-lrow="${id}"] .row-grip`);
    const at = (y: number) => ({ button: 0, pointerId: 5, isPrimary: true, pointerType: "touch", clientX: 60, clientY: y });
    tap(grip("a"));
    expect([picked(), sheets().length]).toEqual([[], 0]);
    select();
    tap(grip("a"));
    tap(grip("c"));
    expect([picked(), said(), sheets().length]).toEqual([["a", "c"], "2 selected", 0]);
    tap(grip("a"));
    expect(picked()).toEqual(["c"]);
    fireEvent.pointerDown(grip("b"), at(60));
    fireEvent.pointerMove(window, at(100));
    fireEvent.pointerUp(window, at(100));
    expect(picked()).toEqual(["c"]);
    fireEvent.pointerDown(grip("b"), at(60));
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 520));
    });
    fireEvent.pointerUp(window, at(60));
    expect(picked()).toEqual(["c"]);
  });

  it("names a row by its task and keeps its description", async () => {
    await opened();
    select();
    expect(screen.getByRole("checkbox", { name: "Pour footings" })).toBe(row("a"));
    expect(row("a").getAttribute("aria-describedby")).not.toBeNull();
  });

  it("puts the add fields away in select mode and brings a typed name back after it", async () => {
    await opened();
    const fields = (): string[] => [...document.querySelectorAll<HTMLInputElement>(".padd input")].map((f) => f.value);
    const [first] = document.querySelectorAll(".padd input");
    fireEvent.change(first, { target: { value: "Coat" } });
    const before = fields();
    expect(before[0]).toBe("Coat");
    select();
    expect(fields()).toEqual([]);
    fireEvent.click(button("Done selecting"));
    expect(fields()).toEqual(before);
  });

  it("does nothing on a group heading in select mode", async () => {
    await opened();
    const head = (): HTMLElement => one("[data-psec-head]");
    expect(head().tagName).toBe("BUTTON");
    select();
    fireEvent.click(row("a"));
    expect(head().tagName).toBe("H2");
    fireEvent.click(head());
    expect([picked(), sheets().length]).toEqual([["a"], 0]);
  });

  it("does not move a row with Alt and an arrow in select mode", async () => {
    const t = await opened();
    select();
    fireEvent.click(row("a"));
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.keyDown(row("b"), { key: "ArrowUp", altKey: true });
    expect([apply.mock.calls.length, picked()]).toEqual([0, ["a"]]);
  });

  it("edits all picked tasks as one step of Undo", async () => {
    const t = await opened();
    select();
    fireEvent.click(row("a"));
    fireEvent.click(row("c"));
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(barButton("Step"));
    const menu = screen.getByRole("menu", { name: "Set the step" });
    fireEvent.click(within(menu).getByRole("menuitem", { name: "Done" }), { detail: 0 });
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "c"], step: "done" }]);
    expect(toastTexts()).toHaveLength(1);
    expect(toastTexts()[0]).toContain("2 tasks set to Done");
  });

  it("deletes the set, stays in select mode, and gives the focus to the Select button", async () => {
    const t = await opened();
    select();
    fireEvent.click(row("a"));
    fireEvent.click(row("b"));
    act(() => barButton("Delete").focus());
    fireEvent.click(barButton("Delete"));
    expect(["a", "b"].map((id) => t.session.view().plan.items.get(id)?.trashed)).toEqual([true, true]);
    expect([bar(), uiNow().selecting, document.activeElement]).toEqual([null, true, button("Done selecting")]);
  });

  it("ends select mode with the close button of the bar", async () => {
    await opened();
    select();
    fireEvent.click(row("a"));
    act(() => barButton("Clear selection").focus());
    fireEvent.click(barButton("Clear selection"));
    expect([bar(), uiNow().selecting, uiNow().selected, sheets().length, document.activeElement]).toEqual([null, false, null, 0, button("Select")]);
  });

  it("stands between the view and the tabs", async () => {
    await opened();
    select();
    fireEvent.click(row("a"));
    const order = [...one(".app.phone").children].map((e) => e.className);
    expect(order.slice(order.indexOf("phone-main"), order.indexOf("phone-main") + 3)).toEqual(["phone-main", "selbar-host", "seg phone-views"]);
  });
});

describe("selecting cards on the phone's Board", () => {
  it("ticks with a tap, across pages, and opens no sheet", async () => {
    await opened("board");
    expect([card("a").getAttribute("role"), card("a").getAttribute("aria-haspopup"), marks().length]).toEqual(["button", "menu", 0]);
    select();
    expect([card("a").getAttribute("role"), card("a").hasAttribute("aria-haspopup"), card("a").hasAttribute("aria-expanded"), marks().length]).toEqual(["checkbox", false, false, 4]);
    tap(card("a"));
    tap(card("u"));
    expect(card("a").closest(".board-page")).not.toBe(card("u").closest(".board-page"));
    expect([picked(), said(), sheets().length, card("a").getAttribute("aria-checked"), card("a").classList.contains("selected")]).toEqual([["a", "u"], "2 selected", 0, "true", true]);
    tap(card("a"));
    expect(picked()).toEqual(["u"]);
  });

  it("ticks with a mouse click, Space and Return", async () => {
    await opened("board");
    select();
    const at = { button: 0, pointerType: "mouse", clientX: 5, clientY: 5 };
    fireEvent.pointerDown(card("a"), at);
    fireEvent.pointerUp(card("a"), at);
    fireEvent.keyDown(card("b"), { key: " " });
    fireEvent.keyDown(card("c"), { key: "Enter" });
    expect([picked(), sheets().length]).toEqual([["a", "b", "c"], 0]);
  });
});

describe("selecting rows and bars in the phone's Timeline", () => {
  const box = (): HTMLElement => one('.tl-grid [role="tree"]');

  it("ticks with a tap on an outline row or a bar, and marks the rows", async () => {
    await opened("timeline");
    expect(box().hasAttribute("aria-multiselectable")).toBe(false);
    select();
    expect(box().getAttribute("aria-multiselectable")).toBe("true");
    expect(document.querySelectorAll(".tl-row .pick-mark")).toHaveLength(3);
    expect([line("c").style.paddingLeft, line("a").style.paddingLeft]).toEqual(["32px", "48px"]);
    fireEvent.click(line("a"));
    tap(one('[data-bar="c"]'));
    expect([picked(), said(), sheets().length]).toEqual([["a", "c"], "2 selected", 0]);
    expect(line("a").getAttribute("aria-selected")).toBe("true");
  });

  it("takes a group with a tap in select mode", async () => {
    await opened("timeline");
    select();
    fireEvent.click(line("g"));
    expect([picked(), sheets().length]).toEqual([["g"], 0]);
  });

  it("opens the sheet with a tap outside select mode, and shows no marks", async () => {
    await opened("timeline");
    expect(marks()).toHaveLength(0);
    fireEvent.click(line("a"));
    expect(screen.getByRole("dialog", { name: "Pour footings" })).toBeTruthy();
  });
});

describe("dragging several tasks on the phone", () => {
  const finger = (el: Element | Window, type: "pointerDown" | "pointerMove" | "pointerUp", x: number, y: number): void => {
    act(() => {
      fireEvent[type](el, { button: 0, pointerId: 5, isPrimary: true, pointerType: "touch", clientX: x, clientY: y });
    });
  };

  const hold = async (): Promise<void> => {
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 520));
    });
  };

  const lifted = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>(".card.lifted")].map((c) => c.dataset.card);

  it("sets the step of every picked card on the page it is let go on, and lights that page", async () => {
    const t = await opened("board");
    select();
    tap(card("a"));
    tap(card("b"));
    finger(card("a"), "pointerDown", 60, 60);
    await hold();
    expect(lifted()).toEqual(["a", "b"]);
    finger(card("a"), "pointerMove", 60, 80);
    expect([document.querySelector("[data-insert]"), document.querySelector(".page-head.lit")]).toEqual([null, null]);
    fireEvent.click(screen.getByRole("tab", { name: /^Next/ }));
    finger(card("a"), "pointerMove", 60, 90);
    expect([one(".page-head.lit h2").textContent, document.querySelector("[data-insert]")]).toEqual(["NEXT", null]);
    const apply = vi.spyOn(t.session, "apply");
    finger(card("a"), "pointerUp", 60, 90);
    expect(apply.mock.calls.map(([i]) => i)).toEqual([{ t: "toStep", items: ["a", "b"], step: "next" }]);
    expect([picked(), lifted(), document.querySelector(".page-head.lit")]).toEqual([["a", "b"], [], null]);
  });

  it("does nothing when let go on the card's own page", async () => {
    const t = await opened("board");
    select();
    tap(card("a"));
    tap(card("u"));
    finger(card("a"), "pointerDown", 60, 60);
    await hold();
    finger(card("a"), "pointerMove", 60, 80);
    const apply = vi.spyOn(t.session, "apply");
    finger(card("a"), "pointerUp", 60, 80);
    expect([apply.mock.calls.length, picked(), lifted()]).toEqual([0, ["a", "u"], []]);
  });

  it("dims every picked row of the List with the one in the hand, and counts them by the finger", async () => {
    await opened();
    select();
    fireEvent.click(row("a"));
    fireEvent.click(row("b"));
    const grip = one('li[data-lrow="a"] .row-grip');
    finger(grip, "pointerDown", 10, 60);
    await hold();
    finger(window, "pointerMove", 10, 90);
    expect([[...document.querySelectorAll(".row-lifted")].length, one(".row-label").textContent]).toEqual([2, "2 tasks"]);
    finger(window, "pointerUp", 10, 90);
    expect(picked()).toEqual(["a", "b"]);
  });
});

describe("a selection on the phone", () => {
  it("survives a change of view, less what the new view cannot show", async () => {
    await opened();
    select();
    fireEvent.click(row("a"));
    fireEvent.click(row("u"));
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect([picked(), said()]).toEqual([["a", "u"], "2 selected"]);
    fireEvent.click(screen.getByRole("tab", { name: "Timeline" }));
    expect([picked(), uiNow().selecting]).toEqual([["a"], true]);
  });

  it("says once when another device trashed picked tasks", async () => {
    const t = await opened();
    select();
    ["a", "b", "c"].forEach((id) => fireEvent.click(row(id)));
    const p = await t.peer("iphone");
    sessions.push(p.session);
    act(() => {
      p.session.apply({ t: "trash", items: ["a", "b"] });
      p.sync();
    });
    expect([picked(), toastTexts()]).toEqual([["c"], ["2 selected tasks were moved to the Trash on another device. Restore them from the Trash."]]);
  });

  it("comes over in select mode when a foldable is folded, and stays when it is unfolded again", async () => {
    await opened("list", unfold);
    setUiNow({ picked: new Set(["a", "b"]), pickAnchor: "b" });
    expect(uiNow().selecting).toBe(false);
    await fold();
    expect(document.querySelector(".app.phone")).not.toBeNull();
    expect([picked(), uiNow().selecting, said(), sheets().length]).toEqual([["a", "b"], true, "2 selected", 0]);
    await unfold();
    expect([document.querySelector(".app.phone"), picked(), said()]).toEqual([null, ["a", "b"], "2 selected"]);
  });

  it("starts no select mode when a foldable is folded with nothing picked", async () => {
    await opened("list", unfold);
    await fold();
    expect(uiNow().selecting).toBe(false);
  });
});

describe("text in an add field", () => {
  const field = (): HTMLInputElement => {
    const el = one('[data-add="outline:g"] input');
    if (!(el instanceof HTMLInputElement)) throw new Error("no add field");
    return el;
  };

  it("outlives a change of view and a fold", async () => {
    const t = await opened();
    const before = t.session.nextUndo();
    fireEvent.change(field(), { target: { value: "Order steel" } });
    setUiNow({ view: "board" });
    await settle();
    setUiNow({ view: "list" });
    await settle();
    expect(field().value).toBe("Order steel");
    await unfold();
    expect(field().value).toBe("Order steel");
    await fold();
    expect([field().value, t.session.nextUndo()]).toEqual(["Order steel", before]);
  });
});

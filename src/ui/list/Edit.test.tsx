import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { HeldRefused } from "../../actions/intents";
import type { ItemId } from "../../domain/model";
import { stepsOf } from "../../domain/steps";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { ANDROID_TABLET, coverWindow, IPAD, LINUX, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { pressBack, resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { followSystemBack } from "../common/systemBack";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { DATE_UNREADABLE, DUR_NOT_WHOLE } from "../copy";
import { BLANK_FILTER, type PlanFilter } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { ADD_PEOPLE_IN_SETTINGS } from "../people/text";
import { useUi, type UiState } from "../state";
import type { EditCol } from "./cells";
import { DEFAULT_LIST_PREFS, listKey, type ColumnId, type ListPrefs } from "./prefs";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const SEED: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "a", name: "Survey", parent: "S", start: "2026-11-10", dur: 2 },
  { id: "b", name: "Road", parent: "S", start: "2026-11-16", dur: 3 },
  { id: "D", name: "Dome", kind: "group" },
  { id: "d", name: "Shell", parent: "D", start: "2026-11-20" },
  { id: "m", name: "Dome set", parent: "D", kind: "milestone", start: "2026-11-27" },
];

const HUNDRED: readonly SeedItem[] = [{ id: "S", name: "Site", kind: "group" }, ...Array.from({ length: 100 }, (_, i): SeedItem => ({ id: `s${i}`, name: `Stone ${i}`, parent: "S" }))];

const COLS: readonly ColumnId[] = ["name", "status", "start", "end", "days", "progress"];

const sessions: PlanSession[] = [];

let unstub = (): void => undefined;

beforeEach(() => {
  unstub = stubVisualViewport();
  window.localStorage.clear();
  setPlatform(MAC);
});

afterEach(async () => {
  cleanup();
  unstub();
  clearToasts();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  setPlatform(MAC);
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const store = (over: Partial<ListPrefs>): void => {
  act(() => window.localStorage.setItem(listKey(TEST_PLAN), JSON.stringify({ ...DEFAULT_LIST_PREFS, cols: COLS.map((id) => ({ id, w: null })), ...over })));
};

const show = async (t: TestSession, prefs: Partial<ListPrefs> = {}): Promise<TestSession> => {
  sessions.push(t.session);
  store(prefs);
  render(withSync(shellFor(t).ui));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: "List" }));
  return t;
};

const list = async (prefs: Partial<ListPrefs> = {}, seed: readonly SeedItem[] = SEED): Promise<TestSession> => show(await testSession(seed), prefs);

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(sel)];

const one = (sel: string): HTMLElement => {
  const [el] = all(sel);
  if (el === undefined) throw new Error("no " + sel);
  return el;
};

const row = (id: ItemId): HTMLElement => one(`tr[data-lrow="${id}"]`);

const cell = (id: ItemId, col: EditCol): HTMLElement => one(`tr[data-lrow="${id}"] td[data-cell="${col}"]`);

const opener = (id: ItemId, col: EditCol): HTMLElement => {
  const el = cell(id, col).querySelector<HTMLElement>(".cell-open");
  if (el === null) throw new Error(`no button in ${id}.${col}`);
  return el;
};

const plain = (id: ItemId, col: ColumnId): HTMLElement => {
  const td = row(id).children[COLS.indexOf(col)];
  if (!(td instanceof HTMLElement)) throw new Error(`no ${col} in ${id}`);
  return td;
};

const editor = (): HTMLInputElement => {
  const [el, more] = all(".cell-edit input");
  if (!(el instanceof HTMLInputElement) || more !== undefined) throw new Error("not one open cell");
  return el;
};

const at = (): string | null => {
  const [el] = all(".cell-edit");
  return el === undefined ? null : `${el.closest<HTMLElement>("tr")?.dataset.lrow}.${el.closest<HTMLElement>("td")?.dataset.cell}`;
};

const MOUSE = { clientX: 10, clientY: 10, button: 0, pointerId: 1, pointerType: "mouse" };

const pressWith =
  (kind: "mouse" | "touch") =>
  (el: HTMLElement, keys: object = {}): void => {
    const init = { ...MOUSE, pointerType: kind, ...keys };
    fireEvent.pointerDown(el, init);
    if (kind === "mouse" && fireEvent.mouseDown(el, init)) {
      const takes = el.closest<HTMLElement>("button, input, tr[tabindex]");
      act(() => (takes === null ? undefined : takes.focus()));
    }
    fireEvent.pointerUp(el, init);
    if (el.isConnected) fireEvent.click(el, { ...init, detail: 1 });
  };

const press = pressWith("mouse");

const tap = pressWith("touch");

const open = (id: ItemId, col: EditCol): HTMLInputElement => {
  press(opener(id, col));
  expect(at()).toBe(`${id}.${col}`);
  return editor();
};

const type = (value: string): void => {
  fireEvent.change(editor(), { target: { value } });
};

const key = (name: string, more: object = {}): boolean => fireEvent.keyDown(document.activeElement ?? document.body, { key: name, ...more });

const rowIds = (): (string | undefined)[] => all("tbody tr[data-lrow]").map((r) => r.dataset.lrow);

const nameOf = (t: TestSession, id: ItemId): string | undefined => t.session.view().plan.items.get(id)?.name;

const schedule = (t: TestSession, id: ItemId) => t.session.view().plan.items.get(id)?.schedule;

const said = (): (string | null)[] => all('.list-body + div [role="status"]').map((e) => e.textContent);

const refused = (): (string | null)[] => all('.list-body + div [role="alert"]').map((e) => e.textContent);

const button = (name: string): HTMLElement => within(one(".list-body + div")).getByRole("button", { name });

const uiNow = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value[0];
};

const setUiNow = (patch: Partial<UiState>): void => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  act(() => r.value[1](patch));
};

const filterBy = (filter: Partial<PlanFilter>): void => {
  act(() => writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter } }));
};

const tall = (px: number | (() => number)): (() => void) => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement): number {
      if (!this.classList.contains("list-wrap")) return 0;
      return typeof px === "number" ? px : px();
    },
  });
  return () => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  };
};

const scrollTo = (top: number): void => {
  const wrap = one(".list-wrap");
  act(() => {
    wrap.scrollTop = top;
    fireEvent.scroll(wrap);
  });
};

const badInput = (el: HTMLInputElement): void => {
  Object.defineProperty(el, "validity", { configurable: true, value: { badInput: true } });
};

const turn = (state: DocumentVisibilityState): void => {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

const nameTyped = (value: string): void => {
  const field = one('#inspector [data-detail-field="name"]');
  act(() => field.focus());
  fireEvent.change(field, { target: { value } });
};

const peerOf = async (t: TestSession): Promise<{ session: PlanSession; sync(): void }> => {
  const p = await t.peer("iphone");
  sessions.push(p.session);
  return p;
};

describe("a cell in the list", () => {
  it("is a button that says its column, task and value, and no Tab stop", async () => {
    await list();
    expect(all('tr[data-lrow="a"] .cell-open').map((b) => [b.getAttribute("aria-label"), b.tabIndex])).toEqual([
      ["Name of “Survey”: Survey", -1],
      ["Start of “Survey”: 10 Nov", -1],
      ["End of “Survey”: 11 Nov", -1],
      ["Days of “Survey”: 2", -1],
      ["Progress of “Survey”: 0%", -1],
    ]);
    expect([all('tr[data-lrow="m"] .cell-open').length, plain("a", "status").querySelector(".cell-open")]).toEqual([2, null]);
  });

  it("says that it is empty, and shows the dash", async () => {
    await list({}, [{ id: "u", name: "Paint" }]);
    expect([opener("u", "start").getAttribute("aria-label"), cell("u", "start").classList.contains("nil"), plain("u", "end").classList.contains("nil")]).toEqual(["Start of “Paint”: empty", true, true]);
  });

  it("opens on a plain click with its text selected, and selects its row alone", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    press(plain("d", "status"), { metaKey: true });
    press(plain("b", "status"), { metaKey: true });
    expect(uiNow().picked.size).toBe(2);
    const field = open("a", "name");
    expect([field.value, field.selectionStart, field.selectionEnd, document.activeElement === field, field.getAttribute("aria-label")]).toEqual(["Survey", 0, 6, true, "Name of “Survey”"]);
    expect([uiNow().selected, uiNow().picked.size, t.session.nextUndo()]).toEqual(["a", 0, before]);
  });

  it("keeps today's markup on a read-only plan and in an open delete choice", async () => {
    const { t, p } = await deleteClash();
    sessions.push(p.session);
    await show(t);
    expect([all('tr[data-lrow="A"] .cell-open'), all('tr[data-lrow="B"] .cell-open').length]).toEqual([[], 5]);
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([all(".cell-open"), all("td[data-cell]")]).toEqual([[], []]);
    press(row("B"));
    expect([at(), uiNow().selected]).toEqual([null, "B"]);
  });

  it("only picks with Cmd or Shift, and in select mode", async () => {
    await list();
    press(plain("a", "status"));
    press(opener("b", "name"), { metaKey: true });
    expect([at(), [...uiNow().picked]]).toEqual([null, ["a", "b"]]);
    press(opener("d", "name"), { shiftKey: true });
    expect([at(), [...uiNow().picked].sort()]).toEqual([null, ["a", "b", "d"]]);
    setUiNow({ picked: new Set(), selecting: true });
    press(opener("a", "name"));
    tap(opener("b", "start"));
    expect([at(), [...uiNow().picked]]).toEqual([null, ["a", "b"]]);
    fireEvent.click(opener("d", "name"), { detail: 0 });
    expect([at(), [...uiNow().picked]]).toEqual([null, ["a", "b", "d"]]);
  });

  it("leaves the focus on the row after a press that picks, so that Enter and Space keep the set", async () => {
    setPlatform(LINUX);
    await list();
    press(opener("a", "name"), { ctrlKey: true });
    expect(document.activeElement === row("a")).toBe(true);
    press(opener("b", "name"), { ctrlKey: true });
    expect(document.activeElement === row("b")).toBe(true);
    [" ", "Enter"].forEach((name) => {
      const goes = key(name);
      if (goes && document.activeElement instanceof HTMLButtonElement) fireEvent.click(document.activeElement, { detail: 0 });
      expect([goes, at(), [...uiNow().picked], uiNow().dialog]).toEqual([false, null, ["a", "b"], null]);
    });
    setUiNow({ picked: new Set(), selecting: true });
    press(opener("d", "name"));
    expect([document.activeElement === row("d"), [...uiNow().picked]]).toEqual([true, ["d"]]);
  });

  it("does nothing on a Ctrl click on macOS, and picks with it on Linux", async () => {
    await list();
    press(opener("a", "name"), { ctrlKey: true });
    expect([at(), uiNow().selected, uiNow().picked.size]).toEqual([null, null, 0]);
    cleanup();
    setPlatform(LINUX);
    await list();
    press(plain("a", "status"));
    press(opener("b", "name"), { ctrlKey: true });
    expect([at(), [...uiNow().picked]]).toEqual([null, ["a", "b"]]);
  });

  it("opens by touch in the same press, and for a click without a pointer", async () => {
    setPlatform(IPAD);
    await list();
    tap(opener("a", "name"));
    expect([at(), document.activeElement === editor()]).toEqual(["a.name", true]);
    fireEvent.click(opener("b", "days"), { detail: 0 });
    expect([at(), uiNow().selected]).toEqual(["b.days", "b"]);
  });

  it("does not open for a press that moved", async () => {
    await list();
    fireEvent.pointerDown(opener("a", "name"), MOUSE);
    fireEvent.pointerUp(opener("a", "name"), { ...MOUSE, clientX: 90 });
    expect(at()).toBeNull();
  });
});

describe("the keys in a cell", () => {
  it("Enter saves and goes down, Shift+Enter goes up, over the groups and past what cannot be edited", async () => {
    const t = await list();
    open("b", "days");
    type("4");
    expect(key("Enter")).toBe(false);
    expect([schedule(t, "b")?.dur, at(), uiNow().selected]).toEqual([4, "d.days", "d"]);
    type("2");
    key("Enter", { shiftKey: true });
    expect([schedule(t, "d")?.dur, at()]).toEqual([2, "b.days"]);
  });

  it("Tab saves and goes to the next cell and row, Shift+Tab back", async () => {
    const t = await list();
    open("a", "progress");
    type("30");
    expect(key("Tab")).toBe(false);
    expect([schedule(t, "a")?.progress, at()]).toEqual([30, "b.name"]);
    key("Tab");
    expect(at()).toBe("b.start");
    key("Tab", { shiftKey: true });
    key("Tab", { shiftKey: true });
    expect(at()).toBe("a.progress");
  });

  it("closes past the last row and puts the focus on the row", async () => {
    const t = await list();
    open("m", "name");
    type("Dome closed");
    key("Enter");
    expect([nameOf(t, "m"), at(), document.activeElement === row("m")]).toEqual(["Dome closed", null, true]);
    open("m", "start");
    key("Tab");
    expect([at(), document.activeElement === row("m")]).toEqual([null, true]);
  });

  it("Escape cancels, puts the focus on the row and leaves the selection to the next Escape", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    open("a", "name");
    type("Land survey");
    key("Escape");
    expect([nameOf(t, "a"), t.session.nextUndo(), at(), document.activeElement === row("a"), uiNow().selected]).toEqual(["Survey", before, null, true, "a"]);
    await settle();
    key("Escape");
    expect(uiNow().selected).toBeNull();
  });

  it("does not act while an input method composes", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    open("a", "name");
    type("Kuppel");
    key("Enter", { isComposing: true });
    key("Enter", { keyCode: 229 });
    key("Tab", { isComposing: true });
    key("Escape", { isComposing: true });
    expect([at(), editor().value, t.session.nextUndo()]).toEqual(["a.name", "Kuppel", before]);
  });

  it("moves on from a name on Android while the keyboard still composes the last word", async () => {
    setPlatform(ANDROID_TABLET);
    const t = await list();
    open("a", "name");
    type("Kuppel");
    key("Enter", { isComposing: true });
    expect([t.session.view().plan.items.get("a")?.name, at()]).toEqual(["Kuppel", "b.name"]);
  });

  it("keeps letters, arrows and Delete to the text", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    open("a", "name");
    ["n", "j", "1", "Delete", "ArrowDown", "ArrowRight", " "].forEach((k) => key(k));
    expect([t.session.nextUndo(), at(), uiNow().selected, uiNow().view]).toEqual([before, "a.name", "a", "list"]);
  });

  it("writes nothing and says nothing for an unchanged value", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    open("a", "name");
    key("Enter");
    key("Tab");
    expect([at(), t.session.nextUndo(), said(), refused()]).toEqual(["b.start", before, [""], [""]]);
  });

  it("goes on past an End cell that lost its start to this edit", async () => {
    const t = await list();
    open("a", "start");
    type("");
    key("Tab");
    expect([schedule(t, "a")?.start, at()]).toEqual([null, "a.days"]);
  });

  it("opens the next cell with the value this save gave it", async () => {
    const t = await list({ cols: [{ id: "name", w: null }, { id: "days", w: null }, { id: "end", w: null }] });
    open("a", "days");
    type("4");
    key("Tab");
    expect([at(), editor().value, t.session.view().plan.items.get("a")?.schedule?.dur]).toEqual(["a.end", "2026-11-13", 4]);
  });
});

describe("Enter on a row", () => {
  it("opens the name in place", async () => {
    await list();
    act(() => row("b").focus());
    expect(key("Enter")).toBe(false);
    expect([at(), uiNow().selected, uiNow().naming]).toEqual(["b.name", "b", null]);
  });

  it("does nothing in select mode with nothing ticked, like Space, and keeps the focus", async () => {
    await list();
    setUiNow({ selecting: true });
    act(() => row("b").focus());
    ["Enter", " "].forEach((name) => {
      expect(key(name)).toBe(false);
      expect([at(), document.activeElement === row("b"), uiNow().selected, uiNow().picked.size, uiNow().dialog]).toEqual([null, true, null, 0, null]);
    });
  });

  it("still selects a row of a read-only plan", async () => {
    const t = await list();
    act(() => t.session.setReadOnly(READ_ONLY));
    act(() => row("b").focus());
    key("Enter");
    expect([at(), uiNow().selected]).toEqual([null, "b"]);
  });
});

describe("leaving a cell", () => {
  it("saves once when another cell is pressed, also by touch and without a pointer", async () => {
    const t = await list();
    open("a", "name");
    type("Land survey");
    press(opener("b", "name"));
    expect([nameOf(t, "a"), at()]).toEqual(["Land survey", "b.name"]);
    type("Track");
    tap(opener("d", "name"));
    expect([nameOf(t, "b"), at()]).toEqual(["Track", "d.name"]);
    const last = t.session.nextUndo();
    type("Hull");
    fireEvent.click(opener("a", "days"), { detail: 0 });
    expect([nameOf(t, "d"), at()]).toEqual(["Hull", "a.days"]);
    act(() => {
      t.session.undo();
    });
    expect(t.session.nextUndo()).toBe(last);
  });

  it("saves when the focus goes elsewhere in the app, also by a touch that moves no focus", async () => {
    const t = await list();
    open("a", "name");
    type("Land survey");
    press(screen.getByRole("button", { name: "Columns" }));
    expect([nameOf(t, "a"), at()]).toEqual(["Land survey", null]);
    open("b", "name");
    type("Track");
    tap(screen.getByRole("tab", { name: "Board" }));
    expect(nameOf(t, "b")).toBe("Track");
  });

  it("stays open and saves nothing when the window loses the focus", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = open("a", "name");
    type("Land survey");
    fireEvent.blur(field);
    expect([at(), editor().value, t.session.nextUndo()]).toEqual(["a.name", "Land survey", before]);
  });

  it("saves the typed value once when the app goes to the background, and stays open", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    open("a", "name");
    turn("hidden");
    expect([t.session.nextUndo(), said()]).toEqual([before, [""]]);
    turn("visible");
    type("Land survey ");
    turn("hidden");
    const saved = t.session.nextUndo();
    expect([nameOf(t, "a"), at(), editor().value, document.activeElement === editor(), saved === before]).toEqual(["Land survey", "a.name", "Land survey ", true, false]);
    turn("visible");
    turn("hidden");
    turn("visible");
    key("Enter");
    expect([t.session.nextUndo(), at()]).toEqual([saved, "b.name"]);
  });

  it("saves a date for the background too, and keeps a refused value open without a word", async () => {
    const t = await list();
    open("b", "start");
    type("2026-11-21");
    turn("hidden");
    expect([schedule(t, "b")?.start, editor().value, at()]).toEqual(["2026-11-23", "2026-11-23", "b.start"]);
    key("Tab");
    key("Tab");
    expect(at()).toBe("b.days");
    const before = t.session.nextUndo();
    type("x");
    turn("hidden");
    expect([t.session.nextUndo(), at(), editor().value, refused()]).toEqual([before, "b.days", "x", [""]]);
    key("Enter");
    expect(refused()).toEqual([DUR_NOT_WHOLE]);
  });

  it("does not take text selected past the edge of the cell for a press elsewhere", async () => {
    const t = await list();
    const field = open("a", "name");
    type("Surv");
    fireEvent.pointerDown(field, MOUSE);
    fireEvent.pointerUp(plain("a", "status"), { ...MOUSE, clientX: 300 });
    fireEvent.click(row("a"), { ...MOUSE, clientX: 300, detail: 1 });
    expect([at(), document.activeElement === field, nameOf(t, "a")]).toEqual(["a.name", true, "Survey"]);
    fireEvent.pointerDown(field, MOUSE);
    fireEvent.click(one("tbody"), { detail: 0 });
    expect([at(), nameOf(t, "a")]).toEqual([null, "Surv"]);
    open("b", "name");
    type("Track");
    tap(one("tr.grp"));
    expect([at(), nameOf(t, "b")]).toEqual([null, "Track"]);
  });

  it("does not take a press in the open cell for a press on the row", async () => {
    await list();
    const field = open("a", "name");
    type("Land survey");
    press(field);
    press(field);
    expect([at(), editor().value, uiNow().dialog]).toEqual(["a.name", "Land survey", null]);
  });
});

describe("a refused value", () => {
  it("keeps the cell open on Enter and Tab, marks it and says why, until something is typed", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = open("a", "days");
    type("two");
    key("Enter");
    const id = field.getAttribute("aria-describedby");
    expect([at(), editor().value, refused(), field.getAttribute("aria-invalid"), id === null ? null : document.getElementById(id)?.textContent]).toEqual(["a.days", "two", [DUR_NOT_WHOLE], "true", DUR_NOT_WHOLE]);
    type("0");
    expect(editor().hasAttribute("aria-invalid")).toBe(false);
    key("Tab");
    expect([at(), refused(), t.session.nextUndo(), document.activeElement === field]).toEqual(["a.days", [refusal.taskDur], before, true]);
  });

  it("keeps the old value when the cell is left, and says so", async () => {
    const t = await list();
    open("a", "end");
    type("2026-11-14");
    press(opener("b", "name"));
    expect([at(), refused(), schedule(t, "a")?.dur]).toEqual(["b.name", ["14 Nov is not a working day. Pick a working day for the end. The old value stays."], 2]);
  });

  it("does not take a half-typed date for an empty one", async () => {
    const t = await list();
    const field = open("a", "start");
    type("");
    badInput(field);
    key("Enter");
    expect([at(), refused(), schedule(t, "a")?.start]).toEqual(["a.start", [DATE_UNREADABLE], "2026-11-10"]);
    press(plain("b", "status"));
    expect([at(), refused(), schedule(t, "a")?.start]).toEqual([null, [`${DATE_UNREADABLE} The old value stays.`], "2026-11-10"]);
  });

  it("goes on when a day off is moved to the date the task already has", async () => {
    const t = await list({}, [{ id: "a", name: "Survey", start: "2026-11-16" }, { id: "b", name: "Road" }]);
    const before = t.session.nextUndo();
    open("a", "start");
    type("2026-11-14");
    key("Enter");
    expect([refused(), at(), t.session.nextUndo()]).toEqual([[refusal.nothing], "b.start", before]);
  });

  it("closes without a second message when a choice has to be made first", async () => {
    const t = await testSession([{ id: "a", name: "Survey", start: "2026-11-10" }]);
    const p = await peerOf(t);
    t.session.apply({ t: "schedule", item: "a", set: { start: "2026-11-12" } });
    p.session.apply({ t: "schedule", item: "a", set: { start: "2026-11-17" } });
    p.sync();
    const [choice] = t.session.view().choices;
    vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new HeldRefused("held", choice.id);
    });
    await show(t);
    open("a", "days");
    type("4");
    key("Enter");
    expect([uiNow().dialog?.t, at(), refused(), all(".toast")]).toEqual(["choice", null, [""], []]);
  });
});

describe("the notice of an edit", () => {
  it("says what was changed and undoes it, while the next cell stays open", async () => {
    const t = await list();
    open("a", "name");
    type("Land survey");
    key("Enter");
    expect([said(), all(".toast")]).toEqual([["Renamed “Survey” to “Land survey”."], []]);
    const undo = button("Undo");
    expect(fireEvent.mouseDown(undo)).toBe(false);
    fireEvent.click(undo, { detail: 1 });
    expect([nameOf(t, "a"), at(), document.activeElement === editor()]).toEqual(["Survey", "b.name", true]);
  });
});

describe("the order while a cell is open", () => {
  const SORTED: Partial<ListPrefs> = { sort: [{ id: "name", dir: "asc" }], group: "none" };

  it("stays, so that the pressed cell is the one that opens; then the row takes its place", async () => {
    const t = await list(SORTED);
    expect(rowIds()).toEqual(["m", "b", "d", "a"]);
    open("a", "name");
    type("Arch");
    const target = opener("b", "name");
    fireEvent.pointerDown(target, MOUSE);
    act(() => target.focus());
    expect([nameOf(t, "a"), rowIds()]).toEqual(["Arch", ["m", "b", "d", "a"]]);
    await settle();
    expect(rowIds()).toEqual(["m", "b", "d", "a"]);
    fireEvent.pointerUp(target, MOUSE);
    expect([at(), rowIds()]).toEqual(["b.name", ["m", "b", "d", "a"]]);
    await settle();
    key("Escape");
    await settle();
    expect([rowIds(), all('tr[data-flash="land"]').map((r) => r.dataset.lrow), document.activeElement === row("b")]).toEqual([["a", "m", "b", "d"], ["a"], true]);
  });

  it("goes down in the order on screen after a save that sorts elsewhere", async () => {
    const t = await list(SORTED);
    open("m", "name");
    type("Zenith");
    key("Enter");
    expect([nameOf(t, "m"), at(), rowIds()]).toEqual(["Zenith", "b.name", ["m", "b", "d", "a"]]);
  });

  it("scrolls to the edited row in its new place, unless another row was selected since", async () => {
    const restore = tall(340);
    try {
      await list({ sort: [{ id: "name", dir: "asc" }] }, HUNDRED);
      open("s0", "name");
      type("Zenith");
      press(plain("s0", "status"));
      await settle();
      expect([one(".list-wrap").scrollTop > 80 * 34, row("s0").isConnected]).toEqual([true, true]);
      scrollTo(0);
      open("s1", "name");
      type("Zinc");
      press(plain("s10", "status"));
      await settle();
      expect([one(".list-wrap").scrollTop, rowIds().includes("s1")]).toEqual([0, false]);
    } finally {
      restore();
    }
  });

  it("says when an edited task no longer fits the view, with its Undo", async () => {
    const t = await list({}, [...SEED, { id: "x", name: "Paint", start: "2026-11-02", dur: 1 }]);
    filterBy({ when: "late" });
    expect(rowIds()).toEqual(["x"]);
    open("x", "start");
    type("2027-01-12");
    key("Enter");
    expect(rowIds()).toEqual(["x"]);
    await settle();
    expect([rowIds(), said()]).toEqual([[], ["“Paint” is saved. This view does not show it."]]);
    fireEvent.click(button("Undo"));
    expect(schedule(t, "x")?.start).toBe("2026-11-02");
  });

  it("works while a search is typed", async () => {
    const t = await list();
    setUiNow({ query: "Road" });
    expect(rowIds()).toEqual(["b"]);
    open("b", "name");
    type("Track");
    key("Enter");
    expect([nameOf(t, "b"), at()]).toEqual(["Track", null]);
  });

  it("saves and closes when select mode starts", async () => {
    const t = await list();
    open("a", "name");
    type("Land survey");
    setUiNow({ selecting: true });
    expect([nameOf(t, "a"), at()]).toEqual(["Land survey", null]);
  });

  it("saves before a grip is pressed, and lets the order go at once", async () => {
    const t = await list({ sort: [{ id: "name", dir: "asc" }] });
    expect(rowIds()).toEqual(["b", "a", "m", "d"]);
    open("a", "name");
    type("Arch");
    const grip = row("b").querySelector<HTMLElement>(".row-grip");
    if (grip === null) throw new Error("no grip");
    fireEvent.pointerDown(grip, MOUSE);
    expect([nameOf(t, "a"), at(), rowIds()]).toEqual(["Arch", null, ["a", "b", "m", "d"]]);
    fireEvent.pointerCancel(grip, MOUSE);
  });

  it("saves before a column edge is pressed", async () => {
    const t = await list();
    open("a", "name");
    type("Arch");
    const edge = one('th[data-col="name"] .th-edge');
    fireEvent.pointerDown(edge, MOUSE);
    expect([nameOf(t, "a"), at()]).toEqual(["Arch", null]);
    fireEvent.pointerUp(edge, MOUSE);
  });
});

describe("a cell whose row is out of the window", () => {
  it("stays mounted with its text while the list scrolls, and the next one is brought into view", async () => {
    const restore = tall(340);
    try {
      await list({}, HUNDRED);
      const field = open("s3", "name");
      type("Slab");
      scrollTo(80 * 34);
      expect([field.isConnected, editor().value, document.activeElement === field, rowIds().includes("s4")]).toEqual([true, "Slab", true, false]);
      key("Tab");
      expect([at(), one(".list-wrap").scrollTop < 6 * 34]).toEqual(["s3.start", true]);
    } finally {
      restore();
    }
  });
});

describe("a cell and the keyboard of an iPad", () => {
  it("ends the list above the keyboard while a cell is open, so that the next cell and the notice stay in sight", async () => {
    const slot = (): HTMLElement => one('.slot[data-slot="list"]');
    const room = (): number => Number.parseFloat(slot().style.marginBottom || "0");
    const restore = tall(() => 700 - room());
    try {
      setPlatform(IPAD);
      await list({}, HUNDRED);
      vi.spyOn(slot(), "getBoundingClientRect").mockImplementation(() => new DOMRect(0, 200, 1000, 700 - room()));
      tap(opener("s10", "name"));
      expect([slot().style.marginBottom, one(".list-wrap").scrollTop]).toEqual(["", 0]);
      act(() => coverWindow(400));
      expect([slot().style.marginBottom, one(".list-wrap").scrollTop]).toEqual(["400px", 12 * 34 - 300]);
      key("Enter");
      expect([at(), one(".list-wrap").scrollTop]).toEqual(["s11.name", 13 * 34 - 300]);
      key("Escape");
      expect(slot().style.marginBottom).toBe("");
    } finally {
      restore();
    }
  });
});

describe("a change from another device while a cell is open", () => {
  it("wins when nothing was typed, and loses to the typed value", async () => {
    const t = await testSession(SEED);
    const p = await peerOf(t);
    await show(t);
    const renamed = (item: ItemId, name: string): void =>
      act(() => {
        p.session.apply({ t: "rename", item, name });
        p.sync();
      });
    open("b", "name");
    renamed("b", "Lane");
    press(plain("a", "status"));
    expect([nameOf(t, "b"), said(), refused()]).toEqual(["Lane", [""], [""]]);
    open("b", "name");
    type("Track");
    renamed("b", "Path");
    key("Enter");
    expect(nameOf(t, "b")).toBe("Track");
  });

  it("closes the cell of a task that went to the Trash, and says so only when something was typed", async () => {
    const t = await testSession(SEED);
    const p = await peerOf(t);
    await show(t);
    const trash = (item: ItemId): void =>
      act(() => {
        p.session.apply({ t: "trash", items: [item] });
        p.sync();
      });
    open("a", "name");
    trash("a");
    expect([at(), refused()]).toEqual([null, [""]]);
    open("b", "name");
    type("Track");
    trash("b");
    expect([at(), refused()]).toEqual([null, ["“Road” is no longer in the plan. Your change was not saved."]]);
  });

  it("closes a cell that can no longer be edited", async () => {
    const t = await testSession(SEED);
    const p = await peerOf(t);
    await show(t);
    open("a", "end");
    type("2026-11-13");
    act(() => {
      p.session.apply({ t: "schedule", item: "a", set: { start: null } });
      p.sync();
    });
    expect([at(), refused()]).toEqual([null, ["“Survey” changed on another device. Your change was not saved."]]);
  });

  it("closes when the plan becomes read-only, with the reason", async () => {
    const t = await list();
    open("a", "name");
    type("Track");
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([at(), refused(), nameOf(t, "a")]).toEqual([null, [READ_ONLY], "Survey"]);
  });
});

describe("the inspector and a cell", () => {
  it("does not open for an edit, and opens for a press on another cell of the same row", async () => {
    await list();
    press(plain("a", "status"));
    press(one("#inspector .inspector-close"));
    expect(document.querySelector("#inspector")).toBeNull();
    open("b", "name");
    expect([uiNow().selected, document.querySelector("#inspector")]).toEqual(["b", null]);
    key("Escape");
    press(plain("b", "status"));
    expect(document.querySelector("#inspector")).not.toBeNull();
  });

  it("opens no sheet over the list in a narrow window, until the row itself is pressed", async () => {
    setScreen(800, 900);
    await list();
    open("b", "name");
    expect([screen.queryByRole("dialog"), document.activeElement === editor()]).toEqual([null, true]);
    key("Escape");
    press(plain("b", "status"));
    expect(screen.getByRole("dialog", { name: "Road" })).toBeTruthy();
  });

  it("saves what is typed in the inspector before a tap turns it to another row", async () => {
    setPlatform(IPAD);
    const t = await list();
    tap(plain("a", "status"));
    nameTyped("Land survey");
    tap(opener("b", "name"));
    expect([nameOf(t, "a"), at(), document.activeElement === editor(), uiNow().selected]).toEqual(["Land survey", "b.name", true, "b"]);
    key("Escape");
    nameTyped("Track");
    tap(plain("d", "status"));
    expect([nameOf(t, "b"), uiNow().selected]).toEqual(["Track", "d"]);
    nameTyped("Hull");
    tap(opener("d", "name"));
    expect([nameOf(t, "d"), at(), editor().value]).toEqual(["Hull", "d.name", "Hull"]);
  });

  it("saves what is typed in the inspector before a press that picks takes it away", async () => {
    setPlatform(IPAD);
    const t = await list();
    tap(plain("a", "status"));
    nameTyped("Land survey");
    tap(plain("b", "status"), { metaKey: true });
    expect([nameOf(t, "a"), [...uiNow().picked]]).toEqual(["Land survey", ["a", "b"]]);
  });

  it("opens the task on Space after an edit in a narrow window", async () => {
    setScreen(800, 900);
    await list();
    open("b", "name");
    key("Escape");
    key(" ");
    expect(uiNow().dialog).toEqual({ t: "item" });
    fireEvent.click(within(one("[data-item-modal]")).getByRole("button", { name: "Close" }));
    expect(screen.getByRole("dialog", { name: "Road" })).toBeTruthy();
  });
});

describe("Android back from a cell", () => {
  it("saves it like a press elsewhere", async () => {
    resetTauri({});
    setPlatform(ANDROID_TABLET);
    setScreen(1280, 800);
    const t = await testSession(SEED);
    sessions.push(t.session);
    store({});
    render(withSync(shellFor(t, { device: { deviceId: "robot", name: "Android", platform: "android" } }).ui));
    followSystemBack(async () => undefined);
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    tap(opener("a", "name"));
    type("Land survey");
    act(() => pressBack());
    await settle();
    expect([nameOf(t, "a"), at()]).toEqual(["Land survey", null]);
  });
});

const CHOICES: Partial<ListPrefs> = { cols: (["name", "step", "assignees", "group"] as const).map((id) => ({ id, w: null })) };

const picker = (): HTMLSelectElement => {
  const [el, more] = all(".cell-edit select");
  if (!(el instanceof HTMLSelectElement) || more !== undefined) throw new Error("not one open select");
  return el;
};

const openPick = (id: ItemId, col: EditCol): HTMLSelectElement => {
  press(opener(id, col));
  expect(at()).toBe(`${id}.${col}`);
  return picker();
};

const choose = (value: string): void => {
  fireEvent.change(picker(), { target: { value } });
};

const options = (): [string | null, boolean][] => [...picker().options].map((o) => [o.textContent, o.disabled]);

const parentOf = (t: TestSession, id: ItemId): ItemId | null | undefined => t.session.view().plan.items.get(id)?.place.parent;

describe("the step cell", () => {
  it("offers the steps, saves on Enter and not on each change, and goes down", async () => {
    const t = await list(CHOICES);
    const before = t.session.nextUndo();
    const el = openPick("a", "step");
    expect([el === document.activeElement, el.getAttribute("aria-label"), options()]).toEqual([
      true,
      "Step of “Survey”",
      [
        ["Now", false],
        ["Next", false],
        ["Later", false],
        ["Done", false],
      ],
    ]);
    choose("next");
    choose("later");
    expect([t.session.nextUndo(), picker().value]).toEqual([before, "later"]);
    key("Enter");
    expect([cell("a", "step").textContent, at(), said()[0]?.includes("Survey")]).toEqual(["Later", "b.step", true]);
    fireEvent.click(button("Undo"));
    expect([cell("a", "step").textContent, t.session.nextUndo()]).toEqual(["Now", before]);
  });

  it("leaves the arrow keys to the select, and drops the choice on Escape", async () => {
    const t = await list(CHOICES);
    openPick("a", "step");
    expect(key("ArrowDown")).toBe(true);
    choose("later");
    key("Escape");
    expect([at(), cell("a", "step").textContent, document.activeElement === row("a"), t.session.nextUndo()]).toEqual([null, "Now", true, null]);
  });

  it("saves on Tab, and on leaving", async () => {
    await list(CHOICES);
    openPick("a", "step");
    choose("next");
    key("Tab");
    expect([cell("a", "step").textContent, at()]).toEqual(["Next", "a.assignees"]);
    key("Escape");
    openPick("b", "step");
    choose("later");
    press(cell("a", "name"));
    expect([cell("b", "step").textContent, at()]).toEqual(["Later", "a.name"]);
  });

  it("saves and closes on the change itself on a touch device", async () => {
    setPlatform(IPAD);
    await list(CHOICES);
    tap(opener("a", "step"));
    choose("later");
    expect([cell("a", "step").textContent, at()]).toEqual(["Later", null]);
  });

  it("refuses a milestone what its predecessors decide, and says why", async () => {
    await list(CHOICES, [
      { id: "a", name: "Survey", start: "2026-11-10", dur: 2 },
      { id: "m", name: "Dome set", kind: "milestone", start: "2026-11-27", deps: [{ from: "a", type: "FS", lag: 0 }] },
    ]);
    openPick("m", "step");
    choose("done");
    key("Enter");
    expect([at(), picker().getAttribute("aria-invalid"), refused()[0] === ""]).toEqual(["m.step", "true", false]);
    choose("later");
    expect(picker().getAttribute("aria-invalid")).toBeNull();
    key("Enter");
    expect(cell("m", "step").textContent).toBe("Later");
  });

  it("follows a change from another device until something is chosen here", async () => {
    const t = await testSession(SEED);
    const p = await peerOf(t);
    await show(t, CHOICES);
    openPick("a", "step");
    act(() => {
      p.session.apply({ t: "toStep", items: ["a"], step: "later" });
      p.sync();
    });
    expect(picker().value).toBe("later");
    choose("now");
    expect(picker().value).toBe("now");
    key("Enter");
    expect(cell("a", "step").textContent).toBe("Now");
  });

  it("closes with a notice when the chosen step was deleted on another device", async () => {
    const t = await testSession(SEED);
    t.session.apply({ t: "step", op: "add", name: "Review", colour: "cyan", after: "next" });
    const review = stepsOf(t.session.view().plan).find((s) => s.name === "Review")?.id;
    if (review === undefined) throw new Error("no Review step");
    const p = await peerOf(t);
    await show(t, CHOICES);
    openPick("a", "step");
    choose(review);
    act(() => {
      p.session.apply({ t: "step", op: "delete", step: review, to: "now" });
      p.sync();
    });
    expect([at(), refused(), cell("a", "step").textContent]).toEqual([null, [STALE_CONFIRM], "Now"]);
  });
});

describe("the group cell", () => {
  it("puts the task at the end of the chosen group, and keeps its place on screen until it is left", async () => {
    const t = await list(CHOICES);
    openPick("a", "group");
    expect([options().map(([label]) => label), picker().value]).toEqual([["Top level", "Site", "Dome"], "S"]);
    choose("D");
    key("Enter");
    expect([parentOf(t, "a"), at(), rowIds()]).toEqual(["D", "b.group", ["a", "b", "d", "m"]]);
    key("Escape");
    await settle();
    expect(rowIds()).toEqual(["b", "d", "m", "a"]);
  });

  it("takes a milestone out of its group", async () => {
    const t = await list(CHOICES);
    openPick("m", "group");
    choose("");
    key("Enter");
    expect(parentOf(t, "m")).toBeNull();
  });

  it("lets a row be dragged right after it", async () => {
    await list(CHOICES);
    openPick("a", "group");
    choose("D");
    const grip = row("b").querySelector<HTMLElement>(".row-grip");
    if (grip === null) throw new Error("no grip");
    fireEvent.pointerDown(grip, MOUSE);
    fireEvent.pointerMove(window, { ...MOUSE, clientY: 60 });
    expect([at(), rowIds()]).toEqual([null, ["b", "d", "m", "a"]]);
    fireEvent.pointerUp(window, { ...MOUSE, clientY: 60 });
    await settle();
    expect(rowIds()).toHaveLength(4);
  });

  it("closes with a notice when the chosen group went to the Trash", async () => {
    const t = await testSession(SEED);
    const p = await peerOf(t);
    await show(t, CHOICES);
    openPick("a", "group");
    choose("D");
    act(() => {
      p.session.apply({ t: "trash", items: ["D"] });
      p.sync();
    });
    expect([at(), refused(), parentOf(t, "a")]).toEqual([null, [STALE_CONFIRM], "S"]);
  });
});

describe("the people cell", () => {
  const CREW = ["Ada", "Bo", "Cy"];

  const crewed = async (names: readonly string[] = CREW): Promise<{ t: TestSession; ids: Record<string, string> }> => {
    const t = await testSession(SEED);
    names.forEach((name) => {
      const known = t.session.view().people.people;
      t.session.apply({ t: "person", op: "add", name, initials: name.slice(0, 2), colour: "cyan", after: known.length === 0 ? null : known[known.length - 1].id });
    });
    return { t, ids: Object.fromEntries(t.session.view().people.people.map((p) => [p.name, p.id])) };
  };

  const held = (t: TestSession, id: ItemId): string[] => (t.session.view().people.assignees.get(id) ?? []).map((a) => (a.kind === "live" ? a.person.name : `former ${a.name}`)).sort();

  const pop = (): HTMLElement => screen.getByRole("dialog", { name: "Assignees" });

  const tick = (name: string): HTMLInputElement => within(pop()).getByRole<HTMLInputElement>("checkbox", { name });

  const ticked = (): string[] =>
    within(pop())
      .getAllByRole<HTMLInputElement>("checkbox")
      .filter((b) => b.checked)
      .map((b) => b.closest("label")?.textContent ?? "");

  const openPeople = (id: ItemId): void => {
    press(opener(id, "assignees"));
    expect(at()).toBe(`${id}.assignees`);
  };

  const pressScrim = (): void => {
    const scrim = one(".popover-scrim");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(scrim);
    fireEvent.pointerDown(scrim, MOUSE);
    fireEvent.pointerUp(scrim, MOUSE);
    fireEvent.click(scrim, { ...MOUSE, detail: 1 });
  };

  it("ticks people and writes them as one change on Enter", async () => {
    const { t, ids } = await crewed();
    t.session.apply({ t: "assignees", item: "a", people: [ids.Ada] });
    const before = t.session.nextUndo();
    await show(t, CHOICES);
    openPeople("a");
    expect([ticked(), document.activeElement === tick("Ada"), within(pop()).getByRole("list", { name: "Assignees of “Survey”" }) !== null]).toEqual([["Ada"], true, true]);
    fireEvent.click(tick("Ada"));
    fireEvent.click(tick("Bo"));
    fireEvent.click(tick("Cy"));
    expect([ticked(), t.session.nextUndo(), at()]).toEqual([["Bo", "Cy"], before, "a.assignees"]);
    key("Enter");
    expect([held(t, "a"), at()]).toEqual([["Bo", "Cy"], "b.assignees"]);
    key("Escape");
    act(() => void t.session.undo());
    expect([held(t, "a"), t.session.nextUndo()]).toEqual([["Ada"], before]);
  });

  it("saves on Tab, the close button and a press outside, and not on Escape", async () => {
    const { t } = await crewed();
    await show(t, CHOICES);
    openPeople("a");
    fireEvent.click(tick("Ada"));
    key("Tab");
    expect([held(t, "a"), at()]).toEqual([["Ada"], "a.group"]);
    key("Escape");
    openPeople("a");
    fireEvent.click(tick("Bo"));
    fireEvent.click(within(pop()).getByRole("button", { name: "Close" }));
    expect([held(t, "a"), at(), document.activeElement === row("a")]).toEqual([["Ada", "Bo"], null, true]);
    openPeople("a");
    fireEvent.click(tick("Cy"));
    pressScrim();
    expect([held(t, "a"), at()]).toEqual([["Ada", "Bo", "Cy"], null]);
    openPeople("a");
    fireEvent.click(tick("Cy"));
    key("Escape");
    expect([held(t, "a"), at(), uiNow().selected, document.activeElement === row("a")]).toEqual([["Ada", "Bo", "Cy"], null, "a", true]);
  });

  it("moves between the ticks with the arrows, Home and End", async () => {
    const { t } = await crewed();
    await show(t, CHOICES);
    openPeople("a");
    const active = (): string | null | undefined => document.activeElement?.closest("label")?.textContent;
    const walked = ["ArrowDown", "ArrowDown", "ArrowDown", "ArrowUp", "Home", "ArrowUp", "End"].map((k) => {
      key(k);
      return active();
    });
    expect(walked).toEqual(["Bo", "Cy", "Cy", "Bo", "Ada", "Ada", "Cy"]);
  });

  it("keeps every other key from the plan", async () => {
    const { t } = await crewed();
    await show(t, CHOICES);
    openPeople("a");
    const before = t.session.nextUndo();
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    ["n", "1", "j", "Delete", "Backspace", " ", "ArrowDown"].forEach((k) => key(k));
    expect(heard).not.toHaveBeenCalled();
    key("k", { metaKey: true });
    expect(heard).toHaveBeenCalledTimes(1);
    window.removeEventListener("keydown", heard);
    expect([t.session.nextUndo(), uiNow().selected, t.session.view().plan.items.get("a")?.trashed]).toEqual([before, "a", false]);
  });

  it("keeps a former person and what another device changed meanwhile", async () => {
    const { t, ids } = await crewed();
    const p = await peerOf(t);
    act(() => {
      p.session.apply({ t: "person", op: "remove", person: ids.Ada, to: null });
      t.session.apply({ t: "assignees", item: "a", people: [ids.Ada] });
      p.sync();
    });
    expect(held(t, "a")).toEqual(["former Ada"]);
    await show(t, CHOICES);
    openPeople("a");
    fireEvent.click(tick("Cy"));
    act(() => {
      p.session.apply({ t: "assign", items: ["a"], person: ids.Bo });
      p.sync();
    });
    expect(ticked()).toEqual(["Bo", "Cy"]);
    key("Enter");
    expect(held(t, "a")).toEqual(["Bo", "Cy", "former Ada"]);
  });

  it("closes with a notice when a person ticked here was removed on another device", async () => {
    const { t, ids } = await crewed();
    const p = await peerOf(t);
    await show(t, CHOICES);
    openPeople("a");
    fireEvent.click(tick("Bo"));
    act(() => {
      p.session.apply({ t: "person", op: "remove", person: ids.Bo, to: null });
      p.sync();
    });
    expect([at(), refused(), held(t, "a")]).toEqual([null, [STALE_CONFIRM], []]);
  });

  it("does not tick a ninth person, and says why", async () => {
    const nine = Array.from({ length: 9 }, (_, i) => `P${i + 1}`);
    const { t, ids } = await crewed(nine);
    t.session.apply({ t: "assignees", item: "a", people: nine.slice(0, 8).map((n) => ids[n]) });
    await show(t, CHOICES);
    openPeople("a");
    fireEvent.click(tick("P9"));
    expect([tick("P9").checked, ticked().length, refused()]).toEqual([false, 8, [refusal.assigneesMax]]);
    fireEvent.click(tick("P1"));
    fireEvent.click(tick("P9"));
    key("Enter");
    expect(held(t, "a")).toEqual(nine.slice(1));
  });

  it("leads to the People settings while the plan has nobody", async () => {
    await list(CHOICES);
    openPeople("a");
    const go = within(pop()).getByRole("button", { name: ADD_PEOPLE_IN_SETTINGS });
    expect(document.activeElement).toBe(go);
    key("Enter");
    expect(at()).toBe("a.assignees");
    fireEvent.click(go);
    expect([uiNow().settings, screen.queryByRole("dialog", { name: "Assignees" })]).toEqual(["people", null]);
  });

  it("is saved by Android's Back", async () => {
    resetTauri({});
    setPlatform(ANDROID_TABLET);
    setScreen(1280, 800);
    const { t } = await crewed();
    sessions.push(t.session);
    store(CHOICES);
    render(withSync(shellFor(t, { device: { deviceId: "robot", name: "Android", platform: "android" } }).ui));
    followSystemBack(async () => undefined);
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    tap(opener("a", "assignees"));
    fireEvent.click(tick("Ada"));
    act(() => pressBack());
    await settle();
    expect([held(t, "a"), at()]).toEqual([["Ada"], null]);
  });
});

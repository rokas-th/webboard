import { act, cleanup, createEvent, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemId } from "../../domain/model";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { ANDROID_TABLET, MAC, setPlatform } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { commandsSince, pressBack, resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { followSystemBack } from "../common/systemBack";
import { BLANK_FILTER, type PlanFilter } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { useUi, type UiState } from "../state";
import { DEFAULT_LIST_PREFS, listKey, type ListPrefs } from "./prefs";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const SEED: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "a", name: "Survey", parent: "S", start: "2026-11-10" },
  { id: "b", name: "Road", parent: "S", start: "2026-11-11" },
  { id: "D", name: "Dome", kind: "group" },
  { id: "d", name: "Shell", parent: "D", start: "2026-11-13" },
];

const HUNDRED: readonly SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  ...Array.from({ length: 100 }, (_, i): SeedItem => ({ id: `s${i}`, name: `Stone ${i}`, parent: "S" })),
  { id: "D", name: "Dome", kind: "group" },
  { id: "d", name: "Shell", parent: "D" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
});

afterEach(async () => {
  cleanup();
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

const show = async (t: TestSession): Promise<TestSession> => {
  sessions.push(t.session);
  render(withSync(shellFor(t).ui));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: "List" }));
  return t;
};

const list = async (seed: readonly SeedItem[] = SEED): Promise<TestSession> => show(await testSession(seed));

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(sel)];

const one = (sel: string): HTMLElement => {
  const [el] = all(sel);
  if (el === undefined) throw new Error("no " + sel);
  return el;
};

const fieldOf = (key: string): HTMLInputElement => {
  const el = one(`tr.add-row[data-add="${key}"] input`);
  if (!(el instanceof HTMLInputElement)) throw new Error(`no field in ${key}`);
  return el;
};

const fields = (): (string | undefined)[] => all("tr.add-row").map((r) => r.dataset.add);

const shown = (): string[] => all("tbody tr:not(.list-pad)").map((r) => r.dataset.lrow ?? (r.dataset.add === undefined ? `# ${r.querySelector(".grp-name")?.textContent}` : `+ ${r.dataset.add}`));

const store = (over: Partial<ListPrefs>): void => {
  act(() => window.localStorage.setItem(listKey(TEST_PLAN), JSON.stringify({ ...DEFAULT_LIST_PREFS, ...over })));
};

const filterBy = (filter: Partial<PlanFilter>): void => {
  act(() => writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter } }));
};

const focus = (el: HTMLElement): void => act(() => el.focus());

const type = (el: HTMLInputElement, value: string): void => {
  focus(el);
  fireEvent.change(el, { target: { value } });
};

const enter = (el: HTMLElement, more: object = {}): boolean => fireEvent.keyDown(el, { key: "Enter", ...more });

const add = (el: HTMLInputElement, name: string): void => {
  type(el, name);
  enter(el);
};

const paste = (el: HTMLInputElement, text: string): boolean => {
  const e = createEvent.paste(el, { clipboardData: { getData: (type: string) => (type === "text/plain" ? text : "") } });
  fireEvent(el, e);
  return e.defaultPrevented;
};

const names = (t: TestSession, ids: readonly (string | undefined)[]): (string | undefined)[] => ids.map((id) => (id === undefined ? undefined : t.session.view().plan.items.get(id)?.name));

const inGroup = (t: TestSession, group: ItemId | null): string[] =>
  [...t.session.view().plan.items.values()]
    .filter((i) => i.place.parent === group && !i.trashed)
    .sort((x, y) => (x.place.order < y.place.order ? -1 : 1))
    .map((i) => i.name);

const rowNames = (t: TestSession): (string | undefined)[] => names(t, all("tbody tr[data-lrow]").map((r) => r.dataset.lrow));

const said = (): (string | null)[] => all('.list-body + div [role="status"]').map((e) => e.textContent);

const refused = (): (string | null)[] => all('.list-body + div [role="alert"]').map((e) => e.textContent);

const buttonIn = (name: string): HTMLElement | null => within(one(".list-body + div")).queryByRole("button", { name });

const button = (name: string): HTMLElement => {
  const el = buttonIn(name);
  if (el === null) throw new Error(`no ${name} in the notice`);
  return el;
};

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

const tall = (px: number): (() => void) => {
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement): number {
      return this.classList.contains("list-wrap") ? px : 0;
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

describe("the field at the end of a group", () => {
  it("stands after the rows of each section and says where it adds", async () => {
    await list();
    expect(shown()).toEqual(["# Site", "a", "b", "+ outline:S", "# Dome", "d", "+ outline:D"]);
    expect(all("tr.add-row input").map((e) => [e.getAttribute("aria-label"), e.getAttribute("placeholder")])).toEqual([
      ["Add a task to Site", "Add a task"],
      ["Add a task to Dome", "Add a task"],
    ]);
  });

  it("adds one task for each Enter, in order, empties itself and keeps the focus", async () => {
    const t = await list();
    const field = fieldOf("outline:S");
    add(field, "Coat the mirror");
    expect([field.value, document.activeElement === field, field.isConnected]).toEqual(["", true, true]);
    add(field, "Balance the arm");
    type(field, "Test");
    enter(field, { shiftKey: true });
    expect(inGroup(t, "S")).toEqual(["Survey", "Road", "Coat the mirror", "Balance the arm", "Test"]);
    expect([document.activeElement === field, field.isConnected, rowNames(t)]).toEqual([true, true, ["Survey", "Road", "Coat the mirror", "Balance the arm", "Test", "Shell"]]);
    expect([all(".toast"), uiNow().selected]).toEqual([[], null]);
  });

  it("does nothing for an empty name, and for Enter while an input method composes", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = fieldOf("outline:S");
    add(field, "   ");
    type(field, "Kuppel");
    enter(field, { isComposing: true });
    enter(field, { keyCode: 229 });
    fireEvent.keyDown(field, { key: "Escape", isComposing: true });
    expect([t.session.nextUndo(), field.value, document.activeElement === field]).toEqual([before, "Kuppel", true]);
  });

  it("adds on Android while the keyboard still composes the last word", async () => {
    setPlatform(ANDROID_TABLET);
    const t = await list();
    const field = fieldOf("outline:S");
    type(field, "Kuppel");
    enter(field, { isComposing: true });
    expect([field.getAttribute("enterkeyhint"), inGroup(t, "S"), field.value, document.activeElement === field]).toEqual(["done", ["Survey", "Road", "Kuppel"], "", true]);
  });

  it("empties itself and lets go of the focus on Escape", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = fieldOf("outline:S");
    type(field, "Coat");
    fireEvent.keyDown(field, { key: "Escape" });
    expect([field.value, document.activeElement === field, t.session.nextUndo()]).toEqual(["", false, before]);
  });

  it("keeps its text as a draft when it is left, and over scrolling", async () => {
    const restore = tall(340);
    try {
      const t = await list(HUNDRED);
      const before = t.session.nextUndo();
      scrollTo(95 * 34);
      type(fieldOf("outline:S"), "Coat");
      focus(fieldOf("outline:D"));
      await settle();
      scrollTo(0);
      expect(fields()).toEqual(["outline:D"]);
      scrollTo(95 * 34);
      expect([fieldOf("outline:S").value, fieldOf("outline:D").value, t.session.nextUndo()]).toEqual(["Coat", "", before]);
    } finally {
      restore();
    }
  });

  it("stays mounted with the focus while it is scrolled out of the window", async () => {
    const restore = tall(340);
    try {
      const t = await list(HUNDRED);
      scrollTo(95 * 34);
      const field = fieldOf("outline:S");
      focus(field);
      scrollTo(0);
      expect([field.isConnected, document.activeElement === field, all("tr.list-pad").length]).toEqual([true, true, 2]);
      expect(all("tr.list-pad").reduce((sum, r) => sum + parseFloat(r.style.height), all("tbody tr:not(.list-pad)").length * 34)).toBe(105 * 34);
      add(field, "Coat");
      expect([one(".list-wrap").scrollTop > 90 * 34, inGroup(t, "S").slice(-1), field.isConnected]).toEqual([true, ["Coat"], true]);
    } finally {
      restore();
    }
  });

  it("keeps typed letters and Delete away from the plan", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    setUiNow({ selected: "a" });
    const field = fieldOf("outline:S");
    focus(field);
    ["n", "j", "1", "m", "Delete", "Backspace", " "].forEach((key) => fireEvent.keyDown(field, { key }));
    expect([t.session.nextUndo(), uiNow().selected, uiNow().view, all('[role="dialog"]')]).toEqual([before, "a", "list", []]);
  });

  it("does not open a task when it is pressed", async () => {
    await list();
    const at = { clientX: 40, clientY: 40, button: 0, pointerId: 1, pointerType: "mouse" };
    fireEvent.pointerDown(fieldOf("outline:S"), at);
    fireEvent.pointerUp(fieldOf("outline:S"), at);
    fireEvent.click(fieldOf("outline:S"));
    expect(uiNow().selected).toBeNull();
  });

  it("flashes what it added", async () => {
    const t = await list();
    paste(fieldOf("outline:S"), "Coat\nBalance");
    expect(names(t, all('tr[data-flash="land"]').map((r) => r.dataset.lrow))).toEqual(["Coat", "Balance"]);
  });
});

describe("where the fields stand", () => {
  it("one per step, and none under No step", async () => {
    store({ group: "step" });
    const t = await show(await testSession(SEED, { raw: { gone0000001: ["iphone", "s1", 0, ["seed0000000"], "Moved “Survey”", ["wi:a", "stepGone001", "o"]] } }));
    expect(shown().slice(0, 3)).toEqual(["# No step", "a", "# Later"]);
    const keys = fields();
    expect([keys.length, keys.includes("step:none")]).toEqual([1, false]);
    add(fieldOf("step:later"), "Coat");
    const coat = [...t.session.view().plan.items.values()].find((i) => i.name === "Coat");
    expect(t.session.view().plan.workflow.items.get(coat?.id ?? "")).toBe("later");
  });

  it("one at the end when nothing groups the list", async () => {
    store({ group: "none" });
    await list();
    expect(shown()).toEqual(["a", "b", "d", "+ all"]);
    expect(fieldOf("all").getAttribute("aria-label")).toBe("Add a task");
  });

  it("one for a person and for Unassigned, which assigns them or nobody", async () => {
    store({ group: "assignee" });
    const t = await testSession(SEED);
    t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "cyan", after: null });
    const [ada] = t.session.view().people.people;
    t.session.apply({ t: "assignees", item: "a", people: [ada.id] });
    await show(t);
    expect(fields().sort()).toEqual([`person:${ada.id}`, "unassigned"].sort());
    add(fieldOf(`person:${ada.id}`), "Coat");
    const coat = [...t.session.view().plan.items.values()].find((i) => i.name === "Coat");
    expect(t.session.view().people.assignees.get(coat?.id ?? "")).toEqual([{ kind: "live", person: ada }]);
  });

  it("in a group without tasks too, with its heading, but not under a filter", async () => {
    const t = await list([...SEED, { id: "E", name: "Optics", kind: "group" }]);
    expect(shown().slice(-2)).toEqual(["# Optics", "+ outline:E"]);
    expect(all(".grp-count").map((e) => e.textContent)).toEqual(["2", "1", "0"]);
    add(fieldOf("outline:E"), "Coat");
    expect(inGroup(t, "E")).toEqual(["Coat"]);
    act(() => {
      t.session.undo();
    });
    fireEvent.keyDown(fieldOf("outline:E"), { key: "Escape" });
    filterBy({ only: "open" });
    expect(fields()).toEqual(["outline:S", "outline:D"]);
  });

  it("one in an empty plan, with the note under the table, and it keeps the focus for the next name", async () => {
    const t = await list([]);
    const field = fieldOf("outline:none");
    expect([shown(), one(".list-wrap .note").previousElementSibling?.tagName]).toEqual([["+ outline:none"], "TABLE"]);
    add(field, "Coat");
    add(field, "Balance");
    expect([inGroup(t, null), field.isConnected, document.activeElement === field]).toEqual([["Coat", "Balance"], true, true]);
  });

  it("nowhere while a search is typed, in select mode, or on a read-only plan", async () => {
    const t = await list();
    setUiNow({ query: "Road" });
    expect(fields()).toEqual([]);
    setUiNow({ query: "" });
    setUiNow({ selecting: true });
    expect(fields()).toEqual([]);
    setUiNow({ selecting: false });
    expect(fields()).toHaveLength(2);
    act(() => t.session.setReadOnly(READ_ONLY));
    expect(fields()).toEqual([]);
  });

  it("stays while tasks are picked without select mode, and leaves the set alone", async () => {
    await list();
    const at = { clientX: 10, clientY: 10, button: 0, pointerId: 1, pointerType: "mouse" };
    ["a", "b"].forEach((id, n) => {
      fireEvent.pointerDown(one(`tr[data-lrow="${id}"]`), { ...at, metaKey: n > 0 });
      fireEvent.pointerUp(one(`tr[data-lrow="${id}"]`), { ...at, metaKey: n > 0 });
    });
    const picked = [...uiNow().picked];
    add(fieldOf("outline:S"), "Coat");
    expect([picked, [...uiNow().picked], fields()]).toEqual([["a", "b"], ["a", "b"], ["outline:S", "outline:D"]]);
  });
});

describe("pasting several lines", () => {
  it("adds them all in order as one step to undo", async () => {
    const t = await list();
    const before = t.session.view().plan;
    const field = fieldOf("outline:S");
    type(field, "Coat ");
    field.setSelectionRange(5, 5);
    expect(paste(field, "the mirror\n- Balance\n\n1. Test")).toBe(true);
    expect([inGroup(t, "S"), field.value, document.activeElement === field]).toEqual([["Survey", "Road", "Coat the mirror", "Balance", "1. Test"], "", true]);
    act(() => {
      t.session.undo();
    });
    expect(t.session.view().plan).toEqual(before);
  });

  it("leaves one line to the field, cleaned, with the caret after it", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = fieldOf("outline:S");
    type(field, "The ridge");
    field.setSelectionRange(4, 4);
    expect(paste(field, "north")).toBe(false);
    expect(paste(field, "- north \n")).toBe(true);
    expect([field.value, field.selectionStart, field.selectionEnd, t.session.nextUndo()]).toEqual(["The northridge", 9, 9, before]);
  });

  it("refuses more than 200 lines, keeps the draft and says so by the field", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    const field = fieldOf("outline:S");
    type(field, "Coat");
    paste(field, Array.from({ length: 201 }, (_, i) => `Task ${i}`).join("\n"));
    expect([refused(), field.value, t.session.nextUndo()]).toEqual([["That is 201 lines. Paste at most 200 at a time."], "Coat", before]);
    const id = field.getAttribute("aria-describedby");
    expect([field.getAttribute("aria-invalid"), id === null ? null : document.getElementById(id)?.textContent]).toEqual(["true", "That is 201 lines. Paste at most 200 at a time."]);
    type(field, "Coat it");
    expect(field.hasAttribute("aria-invalid")).toBe(false);
  });
});

describe("the notice under the table", () => {
  it("says what was added and undoes it, while the field keeps its focus", async () => {
    const t = await list();
    const field = fieldOf("outline:S");
    add(field, "Coat");
    expect([said(), refused(), buttonIn("Undo") === null]).toEqual([["Added task “Coat”."], [""], false]);
    expect([fireEvent.mouseDown(button("Undo")), fireEvent.mouseDown(button("Close"))]).toEqual([false, false]);
    fireEvent.click(button("Undo"));
    expect([inGroup(t, "S"), said(), buttonIn("Undo"), document.activeElement === field, all(".toast")]).toEqual([["Survey", "Road"], [expect.stringMatching(/^Undid/)], null, true, []]);
    fireEvent.click(button("Close"));
    expect([said(), refused(), buttonIn("Close")]).toEqual([[""], [""], null]);
  });

  it("offers no Undo once another change was made", async () => {
    const t = await list();
    add(fieldOf("outline:S"), "Coat");
    act(() => {
      t.session.apply({ t: "rename", item: "a", name: "Land survey" });
    });
    expect([said(), buttonIn("Undo")]).toEqual([["Added task “Coat”."], null]);
  });

  it("gives the focus back to the field when it was pressed with the keyboard", async () => {
    await list();
    const field = fieldOf("outline:S");
    add(field, "Coat");
    focus(button("Undo"));
    await settle();
    fireEvent.click(button("Undo"));
    expect(document.activeElement).toBe(field);
  });

  it("goes by itself after 8 seconds when all went well, and stays when something was refused", async () => {
    await list();
    vi.useFakeTimers();
    add(fieldOf("outline:S"), "Coat");
    act(() => vi.advanceTimersByTime(7900));
    expect(said()).toEqual(["Added task “Coat”."]);
    act(() => vi.advanceTimersByTime(200));
    expect(said()).toEqual([""]);
    paste(fieldOf("outline:S"), "x\n".repeat(201));
    act(() => vi.advanceTimersByTime(60_000));
    expect(refused()).toEqual(["That is 201 lines. Paste at most 200 at a time."]);
  });
});

describe("the held order", () => {
  it("keeps new tasks where they were typed, and sorts them in when the field is left", async () => {
    store({ sort: [{ id: "name", dir: "asc" }] });
    const t = await list();
    expect(rowNames(t)).toEqual(["Road", "Survey", "Shell"]);
    const field = fieldOf("outline:S");
    add(field, "Coat");
    add(field, "Balance");
    expect([rowNames(t), field.isConnected]).toEqual([["Road", "Survey", "Coat", "Balance", "Shell"], true]);
    await settle();
    expect(rowNames(t)).toEqual(["Road", "Survey", "Coat", "Balance", "Shell"]);
    act(() => field.blur());
    expect(rowNames(t)).toEqual(["Road", "Survey", "Coat", "Balance", "Shell"]);
    await settle();
    expect([rowNames(t), names(t, all('tr[data-flash="land"]').map((r) => r.dataset.lrow))]).toEqual([["Balance", "Coat", "Road", "Survey", "Shell"], ["Balance"]]);
  });

  it("does not let go while a pointer is down", async () => {
    store({ sort: [{ id: "name", dir: "asc" }] });
    const t = await list();
    const field = fieldOf("outline:S");
    add(field, "Coat");
    fireEvent.pointerDown(one('tr[data-lrow="d"]'), { pointerId: 1, button: 0, pointerType: "mouse" });
    act(() => field.blur());
    await settle();
    expect(rowNames(t)).toEqual(["Road", "Survey", "Coat", "Shell"]);
    fireEvent.pointerCancel(window, { pointerId: 1 });
    await settle();
    expect(rowNames(t)).toEqual(["Coat", "Road", "Survey", "Shell"]);
  });

  it("shows own new tasks a filter hides until the field is left, then says that they are saved", async () => {
    const t = await list();
    filterBy({ only: "unscheduled" });
    act(() => {
      t.session.apply({ t: "schedule", item: "a", set: { start: null } });
    });
    const field = fieldOf("outline:S");
    add(field, "Coat");
    add(field, "Balance");
    expect(rowNames(t)).toEqual(["Survey", "Coat", "Balance"]);
    act(() => field.blur());
    await settle();
    expect([rowNames(t), said()]).toEqual([["Survey"], ["2 tasks are saved. This view does not show them."]]);
    add(fieldOf("outline:S"), "Test");
    act(() => fieldOf("outline:S").blur());
    await settle();
    expect(said()).toEqual(["“Test” is saved. This view does not show it."]);
    expect(button("Undo")).toBeTruthy();
  });

  it("opens a held task the filter hides when it is pressed, with and without Shift", async () => {
    const t = await list();
    act(() => {
      t.session.apply({ t: "schedule", item: "a", set: { start: null } });
    });
    filterBy({ only: "unscheduled" });
    const press = (id: string, shiftKey: boolean): void => {
      const at = { clientX: 10, clientY: 10, button: 0, pointerId: 1, pointerType: "mouse", shiftKey };
      fireEvent.pointerDown(one(`tr[data-lrow="${id}"]`), at);
      act(() => fieldOf("outline:S").blur());
      fireEvent.pointerUp(one(`tr[data-lrow="${id}"]`), at);
    };
    press("a", false);
    await settle();
    add(fieldOf("outline:S"), "Coat");
    const coat = all("tbody tr[data-lrow]")[1].dataset.lrow ?? "";
    expect([names(t, [coat]), all(`tr[data-lrow="${coat}"] :is(.pick-box, .row-grip)`)]).toEqual([["Coat"], []]);
    press(coat, true);
    expect(uiNow().selected).toBe(coat);
    await settle();
    expect(rowNames(t)).toEqual(["Survey"]);
  });

  it("lets go at once when the sort changes", async () => {
    store({ group: "none" });
    const t = await list();
    add(fieldOf("all"), "Coat");
    expect(rowNames(t)).toEqual(["Survey", "Road", "Shell", "Coat"]);
    fireEvent.click(one('thead th[data-col="name"] .th-sort'));
    expect(rowNames(t)).toEqual(["Coat", "Road", "Shell", "Survey"]);
  });

  it("lets go when a row's handle is pressed, although the field keeps the focus", async () => {
    store({ group: "none", sort: [{ id: "name", dir: "asc" }] });
    const t = await list();
    const field = fieldOf("all");
    add(field, "Coat");
    expect(rowNames(t)).toEqual(["Road", "Shell", "Survey", "Coat"]);
    fireEvent.pointerDown(one('tr[data-lrow="b"] .row-grip'), { pointerId: 1, button: 0, pointerType: "mouse" });
    expect([rowNames(t), document.activeElement === field]).toEqual([["Coat", "Road", "Shell", "Survey"], true]);
    fireEvent.pointerCancel(window, { pointerId: 1 });
  });

  it("keeps the field and its text when a change elsewhere leaves nothing that fits the filter", async () => {
    const t = await list();
    act(() => {
      t.session.apply({ t: "schedule", item: "a", set: { start: null } });
    });
    filterBy({ only: "unscheduled" });
    const field = fieldOf("outline:S");
    type(field, "Coat");
    act(() => {
      t.session.apply({ t: "schedule", item: "a", set: { start: "2026-11-10" } });
    });
    expect([field.isConnected, field.value, document.activeElement === field]).toEqual([true, "Coat", true]);
  });
});

describe("changes from elsewhere", () => {
  it("a group that goes takes its field away and gives the text back in a refusal", async () => {
    const t = await list();
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    type(fieldOf("outline:S"), "Coat");
    act(() => {
      phone.session.apply({ t: "trash", items: ["S"] });
      phone.sync();
    });
    await settle();
    expect([shown(), refused()]).toEqual([["# Dome", "d", "+ outline:D"], ["The group is gone. Not added: “Coat”"]]);
  });

  it("a plan that turns read-only closes the open field and says why", async () => {
    const t = await list();
    type(fieldOf("outline:S"), "Coat");
    act(() => t.session.setReadOnly(READ_ONLY));
    await settle();
    expect([fields(), refused()]).toEqual([[], [READ_ONLY]]);
  });

  it("a row from another device appears at the end of its section, and the field stays", async () => {
    store({ sort: [{ id: "name", dir: "asc" }] });
    const t = await list();
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    const field = fieldOf("outline:S");
    type(field, "Coat");
    act(() => {
      phone.session.apply({ t: "create", kind: "task", name: "Access", parent: "S", after: null, start: null, dur: 2 });
      phone.sync();
    });
    expect([rowNames(t), field.isConnected, field.value]).toEqual([["Road", "Survey", "Access", "Shell"], true, "Coat"]);
  });
});

describe("another plan", () => {
  it("does not take over a draft", async () => {
    const first = await testSession(SEED);
    const second = await testSession(SEED, { plan: "plan0000002" });
    sessions.push(first.session, second.session);
    const view = render(withSync(shellFor(first).ui));
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    type(fieldOf("outline:S"), "Coat");
    view.rerender(withSync(shellFor(second).ui));
    await settle();
    if (screen.queryByRole("tab", { name: "List", selected: true }) === null) fireEvent.click(screen.getByRole("tab", { name: "List" }));
    expect(fieldOf("outline:S").value).toBe("");
  });
});

describe("Android back", () => {
  const back = async (): Promise<void> => {
    act(() => pressBack());
    await settle();
  };

  it("lets go of the field first, and leaves the app when no field has the focus", async () => {
    resetTauri({});
    setPlatform(ANDROID_TABLET);
    setScreen(1280, 800);
    const t = await testSession(SEED);
    sessions.push(t.session);
    render(withSync(shellFor(t, { device: { deviceId: "robot", name: "Android", platform: "android" } }).ui));
    followSystemBack(async () => undefined);
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    const field = fieldOf("outline:S");
    type(field, "Coat");
    const left = (): number => commandsSince(0).filter((c) => c === "leave_app").length;
    await back();
    expect([document.activeElement === field, fieldOf("outline:S").value, left()]).toEqual([false, "Coat", 0]);
    await back();
    expect(left()).toBe(1);
  });
});

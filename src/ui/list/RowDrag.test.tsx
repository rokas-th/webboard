import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ItemId } from "../../domain/model";
import type { PlanSession } from "../../store/session";
import { deleteClash } from "../../test/fixtures/deleteClash";
import { ANDROID_TABLET, IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { BLANK_FILTER } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { LONG_PRESS_MS } from "../timeline/touch";
import { DEFAULT_LIST_PREFS, listKey, type ListPrefs } from "./prefs";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const WRAP_TOP = 100;
const HEAD = 34;
const ROW = 34;
const WRAP_H = 400;

const SEED: SeedItem[] = [
  { id: "S", name: "Site", kind: "group" },
  { id: "a", name: "Survey", parent: "S", start: "2026-11-10" },
  { id: "b", name: "Road", parent: "S", start: "2026-11-11" },
  { id: "c", name: "Power", parent: "S", start: "2026-11-12" },
  { id: "D", name: "Dome", kind: "group" },
  { id: "d", name: "Shell", parent: "D", start: "2026-11-13" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  const rect = HTMLElement.prototype.getBoundingClientRect;
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("list-wrap") ? new DOMRect(0, WRAP_TOP, 900, WRAP_H) : rect.call(this);
  });
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.tagName === "THEAD" ? HEAD : 0;
  });
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(function (this: Element) {
    return this.classList.contains("list-wrap") ? WRAP_H : 0;
  });
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.resetAllMocks();
  vi.restoreAllMocks();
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

const wait = async (ms: number): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });
};

const store = (over: Partial<ListPrefs>): void => {
  window.localStorage.setItem(listKey(TEST_PLAN), JSON.stringify({ ...DEFAULT_LIST_PREFS, ...over }));
};

const listOf = async (t: TestSession, device?: { deviceId: string; name: string; platform: "ios" | "android" }): Promise<TestSession> => {
  sessions.push(t.session);
  render(withSync(shellFor(t, device === undefined ? {} : { device }).ui));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: "List" }));
  return t;
};

const list = async (seed: readonly SeedItem[] = SEED): Promise<TestSession> => listOf(await testSession(seed));

const PADS = [
  { on: "iPad", platform: IPAD, device: { deviceId: "ipad", name: "iPad", platform: "ios" } },
  { on: "an Android tablet", platform: ANDROID_TABLET, device: { deviceId: "tablet", name: "Android tablet", platform: "android" } },
] as const;

const all = (sel: string): HTMLElement[] => [...document.querySelectorAll<HTMLElement>(sel)];

const one = (sel: string): HTMLElement => {
  const [el] = all(sel);
  if (el === undefined) throw new Error("no " + sel);
  return el;
};

const shown = (): string[] => all("tbody tr[data-lrow], tbody tr[data-group-row]").map((e) => e.dataset.lrow ?? `[${e.dataset.groupRow}]`);
const at = (name: string): number => {
  const i = all("tbody tr").findIndex((e) => [e.dataset.lrow, `[${e.dataset.groupRow}]`, `+${e.dataset.add}`].includes(name));
  if (i < 0) throw new Error(`no row ${name}`);
  return WRAP_TOP + HEAD + i * ROW - one(".list-wrap").scrollTop;
};
const upper = (name: string): number => at(name) + 5;
const lower = (name: string): number => at(name) + ROW - 5;
const grip = (id: ItemId): HTMLElement => one(`tr[data-lrow="${id}"] .row-grip`);

type Kind = "mouse" | "touch";

const fire = (type: "pointerDown" | "pointerMove" | "pointerUp" | "pointerCancel", el: Element | Window, y: number, pointerType: Kind = "mouse", pointerId = 1): void => {
  act(() => {
    fireEvent[type](el, { clientX: 10, clientY: y, button: 0, pointerId, pointerType });
  });
};

const lift = (id: ItemId, y: number): void => {
  fire("pointerDown", grip(id), upper(id));
  fire("pointerMove", window, y);
};

const drop = (id: ItemId, y: number): void => {
  lift(id, y);
  fire("pointerUp", window, y);
};

const lines = (): string[] => all(".row-line").map((e) => e.style.top);
const lineAt = (name: string, side: "above" | "below"): string => `${at(name) - WRAP_TOP + (side === "below" ? ROW : 0) - 1}px`;
const lit = (): (string | undefined)[] => all("tr.grp.lit").map((e) => e.dataset.groupRow);
const marks = (): number[] => [".row-line", ".lit", ".row-lifted", ".row-label", "html.row-dragging"].map((s) => all(s).length);
const toastText = (): (string | null)[] => all(".toasts .toast").map((e) => e.textContent);
const orderIn = (t: TestSession, parent: ItemId | null): ItemId[] => {
  const { items } = t.session.view().plan;
  return [...items.values()]
    .filter((i) => i.place.parent === parent && !i.trashed)
    .sort((x, y) => (x.place.order < y.place.order ? -1 : 1))
    .map((i) => i.id);
};
const button = (name: string): HTMLElement => screen.getByRole("button", { name });

describe("dragging a row by its handle", () => {
  it("starts only from the handle: a press on the row opens the detail, one on the handle does not", async () => {
    await list();
    const row = one('tr[data-lrow="a"]');
    fire("pointerDown", row, upper("a"));
    fire("pointerMove", window, lower("c"));
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, lower("c"));
    fire("pointerDown", grip("b"), upper("b"));
    fire("pointerUp", grip("b"), upper("b"));
    expect(all("tr.selected")).toEqual([]);
    fire("pointerDown", row, upper("a"));
    fire("pointerUp", row, upper("a"));
    expect(all("tr.selected").map((e) => e.dataset.lrow)).toEqual(["a"]);
  });

  it("shows the line where the row lands, dims it and names it by the pointer, then drops it there with a toast", async () => {
    const t = await list();
    lift("a", lower("c"));
    expect([lines(), lit(), all(".row-lifted").map((e) => e.dataset.lrow), one(".row-label").textContent]).toEqual([[lineAt("c", "below")], [], ["a"], "Survey"]);
    fire("pointerMove", window, upper("c"));
    expect(lines()).toEqual([lineAt("c", "above")]);
    fire("pointerMove", window, lower("a"));
    expect(lines()).toEqual([]);
    fire("pointerMove", window, lower("c"));
    fire("pointerUp", window, lower("c"));
    expect([marks(), orderIn(t, "S"), toastText()]).toEqual([[0, 0, 0, 0, 0], ["b", "c", "a"], ["Moved “Survey”."]]);
    expect(document.activeElement).toBe(one('tr[data-lrow="a"]'));
  });

  it("lights the section header, and drops at that group's end", async () => {
    const t = await list();
    lift("a", upper("[outline:D]"));
    expect([lines(), lit()]).toEqual([[], ["outline:D"]]);
    fire("pointerUp", window, upper("[outline:D]"));
    expect([orderIn(t, "D"), toastText()]).toEqual([["d", "a"], ["“Survey” is now in group Dome."]]);
  });

  it("drops on the field at the end of a group after that group's last row", async () => {
    const t = await list([...SEED, { id: "E", name: "Optics", kind: "group" }]);
    lift("a", upper("+outline:D"));
    expect([lines(), lit()]).toEqual([[lineAt("d", "below")], []]);
    fire("pointerUp", window, upper("+outline:D"));
    expect(orderIn(t, "D")).toEqual(["d", "a"]);
    lift("b", lower("+outline:S"));
    expect(lines()).toEqual([lineAt("c", "below")]);
    fire("pointerUp", window, lower("+outline:S"));
    expect(orderIn(t, "S")).toEqual(["c", "b"]);
    const before = t.session.nextUndo();
    drop("b", upper("+outline:E"));
    drop("b", upper("[outline:E]"));
    expect([orderIn(t, "S"), t.session.nextUndo()]).toEqual([["c", "b"], before]);
  });

  it("clears everything on Escape, a cancelled pointer and a hidden window, and moves nothing", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    lift("a", lower("c"));
    act(() => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, lower("c"));
    lift("a", lower("c"));
    fire("pointerCancel", window, lower("c"));
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    lift("a", lower("c"));
    vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => {
      fireEvent(document, new Event("visibilitychange"));
    });
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, lower("c"));
    expect([orderIn(t, "S"), t.session.nextUndo()]).toEqual([["a", "b", "c"], before]);
  });

  it("clears everything when the List goes away during a drag", async () => {
    await list();
    lift("a", lower("c"));
    act(() => {
      fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    });
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
  });

  it("does nothing when released outside the List", async () => {
    const t = await list();
    drop("a", WRAP_TOP + WRAP_H + 60);
    expect([orderIn(t, "S"), marks()]).toEqual([["a", "b", "c"], [0, 0, 0, 0, 0]]);
  });

  it("scrolls near the edge with the line following, and still drops after its own row has left the page", async () => {
    const many = Array.from({ length: 80 }, (_, i): SeedItem => ({ id: `t${i}`, name: `Task ${i}`, start: "2026-11-10" }));
    const t = await list(many);
    const wrap = one(".list-wrap");
    const max = 82 * ROW + HEAD - WRAP_H;
    let top = 0;
    Object.defineProperty(wrap, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        const next = Math.max(0, Math.min(max, v));
        if (next === top) return;
        top = next;
        fireEvent.scroll(wrap);
      },
    });
    const y = WRAP_TOP + WRAP_H - 2;
    lift("t0", y);
    await wait(150);
    expect(top).toBeGreaterThan(0);
    const first = lines()[0];
    await wait(100);
    expect(lines()[0]).not.toBe(first);
    act(() => {
      wrap.scrollTop = max;
    });
    await wait(60);
    expect([top, document.querySelector('[data-lrow="t0"]'), wrap.hasPointerCapture(1)]).toEqual([max, null, true]);
    fire("pointerUp", window, y);
    expect([wrap.hasPointerCapture(1), orderIn(t, null).slice(-2)]).toEqual([false, ["t79", "t0"]]);
    const still = top;
    await wait(60);
    expect(top).toBe(still);
  });

  it("follows a change from another device: a target that goes is aimed again, a dragged row that goes ends the drag", async () => {
    const t = await list();
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    lift("a", lower("c"));
    act(() => {
      phone.session.apply({ t: "trash", items: ["c"] });
      phone.sync();
    });
    expect(shown()).toEqual(["[outline:S]", "a", "b", "[outline:D]", "d"]);
    expect([lines(), lit()]).toEqual([[lineAt("b", "below")], []]);
    act(() => {
      phone.session.apply({ t: "trash", items: ["a"] });
      phone.sync();
    });
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, upper("d"));
    expect(t.session.view().plan.items.get("a")?.place.parent).toBe("S");
  });
});

describe("dragging several rows", () => {
  const pickRows = (...ids: ItemId[]): void =>
    ids.forEach((id, n) => {
      const at = { clientX: 10, clientY: upper(id), button: 0, pointerId: 1, pointerType: "mouse", metaKey: n > 0 };
      fireEvent.pointerDown(one(`tr[data-lrow="${id}"]`), at);
      fireEvent.pointerUp(one(`tr[data-lrow="${id}"]`), at);
    });
  const selected = (): (string | undefined)[] => all("tr.selected").map((e) => e.dataset.lrow);

  it("dims them all, counts them by the pointer, lights the group without a line, and moves them in one step", async () => {
    const t = await list();
    const before = t.session.view().plan;
    pickRows("a", "c");
    lift("a", upper("d"));
    expect([all(".row-lifted").map((e) => e.dataset.lrow), one(".row-label").textContent, lit(), lines()]).toEqual([["a", "c"], "2 tasks", ["outline:D"], []]);
    fire("pointerUp", window, upper("d"));
    expect([orderIn(t, "D"), orderIn(t, "S"), marks(), selected()]).toEqual([["d", "a", "c"], ["b"], [0, 0, 0, 0, 0], ["a", "c"]]);
    expect(toastText()).toEqual([expect.stringMatching(/^2 tasks moved to Dome\./)]);
    act(() => {
      t.session.undo();
    });
    expect(t.session.view().plan).toEqual(before);
  });

  it("do nothing and show no line between the rows of their own section", async () => {
    const t = await list();
    const before = t.session.nextUndo();
    pickRows("a", "b");
    lift("a", lower("c"));
    expect([lines(), lit()]).toEqual([[], []]);
    fire("pointerUp", window, lower("c"));
    expect([orderIn(t, "S"), t.session.nextUndo(), toastText(), selected()]).toEqual([["a", "b", "c"], before, [], ["a", "b"]]);
  });

  it("stay where they are when an unpicked row is dragged", async () => {
    const t = await list();
    pickRows("a", "c");
    lift("b", upper("d"));
    expect([all(".row-lifted").map((e) => e.dataset.lrow), one(".row-label").textContent]).toEqual([["b"], "Road"]);
    fire("pointerUp", window, upper("d"));
    expect([orderIn(t, "S"), selected()]).toEqual([["a", "c"], ["a", "c"]]);
  });

  it("stay picked when Escape ends the drag", async () => {
    const t = await list();
    pickRows("a", "c");
    lift("a", upper("d"));
    act(() => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    fire("pointerUp", window, upper("d"));
    expect([marks(), orderIn(t, "S"), selected()]).toEqual([[0, 0, 0, 0, 0], ["a", "b", "c"], ["a", "c"]]);
  });
});

describe("the toast of a moved row", () => {
  it("undoes that one step from its button, and closes from its close control", async () => {
    const t = await list();
    const before = t.session.view().plan;
    drop("a", upper("d"));
    expect(orderIn(t, "D")).toEqual(["a", "d"]);
    act(() => {
      fireEvent.click(one(".toast-offer .button-small"));
    });
    expect(t.session.view().plan).toEqual(before);
    expect(toastText()).toEqual(["Undid: Moved “Survey” into “Dome”."]);
    drop("a", upper("d"));
    act(() => {
      fireEvent.click(one(".toast-offer .toast-x"));
    });
    expect(all(".toast-offer")).toEqual([]);
    expect(orderIn(t, "D")).toEqual(["a", "d"]);
  });

  it("loses its Undo button once another change has been made, and keeps the text", async () => {
    const t = await list();
    drop("a", upper("d"));
    expect(all(".toast-offer .button-small").map((b) => b.textContent)).toEqual(["Undo"]);
    act(() => {
      t.session.apply({ t: "rename", item: "b", name: "Access road" });
    });
    expect([all(".toast-offer .button-small"), toastText(), all(".toast-offer .toast-x").length]).toEqual([[], ["“Survey” is now in group Dome."], 1]);
  });

  it("keeps the sentence about the plan's steps", async () => {
    store({ group: "step" });
    await list([...SEED, { id: "n", name: "Later on", horizon: "next" }]);
    drop("n", upper("a"));
    expect(toastText()).toEqual(["“Later on” is now in step Now. Cards now keep their steps. Undo goes back to dates."]);
  });
});

describe("a sorted List", () => {
  const TEXT = "The list is sorted by Start, so rows keep that order. To place rows yourself, switch the order to By hand.";

  it("snaps back with the line, and Arrange by hand clears the sort", async () => {
    store({ sort: [{ id: "start", dir: "asc" }] });
    const t = await list();
    lift("a", lower("c"));
    expect([lines(), lit()]).toEqual([[], []]);
    fire("pointerUp", window, lower("c"));
    expect([one(".sorted-note-text").textContent, one(".sorted-note").getAttribute("role"), orderIn(t, "S"), one('tr[data-lrow="a"]').dataset.flash]).toEqual([TEXT, "status", ["a", "b", "c"], "back"]);
    act(() => {
      fireEvent.click(button("Arrange by hand"));
    });
    expect([all(".sorted-note"), JSON.parse(window.localStorage.getItem(listKey(TEST_PLAN)) ?? "null").sort, one(".sort-summary").textContent]).toEqual([[], [], "By hand"]);
    drop("a", lower("c"));
    expect(orderIn(t, "S")).toEqual(["b", "c", "a"]);
  });

  it("closes from its close control, clears on a sort change and names every key", async () => {
    store({
      sort: [
        { id: "start", dir: "asc" },
        { id: "name", dir: "asc" },
      ],
    });
    await list();
    drop("a", lower("c"));
    expect(one(".sorted-note-text").textContent).toBe("The list is sorted by Start, then Name, so rows keep that order. To place rows yourself, switch the order to By hand.");
    act(() => {
      fireEvent.click(one(".sorted-note-x"));
    });
    expect(all(".sorted-note")).toEqual([]);
    drop("a", lower("c"));
    expect(all(".sorted-note")).toHaveLength(1);
    act(() => {
      fireEvent.click(button("By hand"));
    });
    expect(all(".sorted-note")).toEqual([]);
  });

  it("still moves a row to another section, where the sort puts it", async () => {
    store({ sort: [{ id: "start", dir: "asc" }] });
    const t = await list();
    lift("a", upper("d"));
    expect([lines(), lit()]).toEqual([[], ["outline:D"]]);
    fire("pointerUp", window, upper("d"));
    expect([t.session.view().plan.items.get("a")?.place.parent, shown(), all(".sorted-note")]).toEqual(["D", ["[outline:S]", "b", "c", "[outline:D]", "a", "d"], []]);
  });
});

describe("Alt and the arrows", () => {
  const key = (el: Element, k: "ArrowUp" | "ArrowDown"): void => {
    act(() => {
      fireEvent.keyDown(el, { key: k, altKey: true });
    });
  };

  it("move the focused row one place, over a border too, and the row keeps the focus", async () => {
    const t = await list();
    const press = (k: "ArrowUp" | "ArrowDown"): void => key(one('tr[data-lrow="b"]'), k);
    act(() => one('tr[data-lrow="b"]').focus());
    press("ArrowDown");
    expect([orderIn(t, "S"), document.activeElement]).toEqual([["a", "c", "b"], one('tr[data-lrow="b"]')]);
    press("ArrowDown");
    expect([orderIn(t, "D"), document.activeElement]).toEqual([["b", "d"], one('tr[data-lrow="b"]')]);
    press("ArrowUp");
    expect(orderIn(t, "S")).toEqual(["a", "c", "b"]);
  });

  it("are refused with the line while a sort key is set", async () => {
    store({ sort: [{ id: "name", dir: "asc" }] });
    const t = await list();
    key(one('tr[data-lrow="a"]'), "ArrowDown");
    expect([all(".sorted-note")].map((n) => n.length)).toEqual([1]);
    expect(orderIn(t, "S")).toEqual(["a", "b", "c"]);
  });

  it("move the selected row by the List's rule from anywhere in the window", async () => {
    store({ group: "step" });
    const t = await list();
    fire("pointerDown", one('tr[data-lrow="a"]'), upper("a"));
    fire("pointerUp", one('tr[data-lrow="a"]'), upper("a"));
    act(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    key(document.body, "ArrowDown");
    expect(shown()).toEqual(["[step:now]", "b", "a", "c", "d"]);
    expect(orderIn(t, "S")).toEqual(["a", "b", "c"]);
  });

  it("say so when the selected row is not shown", async () => {
    const t = await list(SEED.map((s) => (s.id === "a" ? { ...s, status: "done", progress: 100 } : s)));
    fire("pointerDown", one('tr[data-lrow="a"]'), upper("a"));
    fire("pointerUp", one('tr[data-lrow="a"]'), upper("a"));
    act(() => {
      writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "open" } });
    });
    key(document.body, "ArrowDown");
    expect(toastText()).toEqual(["“Survey” is not shown in this List, so it cannot be moved here."]);
    expect(orderIn(t, "S")).toEqual(["a", "b", "c"]);
  });
});

describe("Size to fit", () => {
  it("measures the names without their handles", async () => {
    await list();
    const styles = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el) => Object.assign(styles(el), { paddingLeft: "24px", paddingRight: "10px" }));
    const measured = vi.fn(function (this: Range): DOMRect {
      const text = this.startContainer.nodeType === Node.TEXT_NODE ? (this.startContainer.textContent ?? "") : null;
      return text === null ? new DOMRect(0, 0, 22, 14) : new DOMRect(24, 0, text.length * 50, 14);
    });
    Object.defineProperty(Range.prototype, "getBoundingClientRect", { configurable: true, value: measured });
    act(() => {
      fireEvent.doubleClick(one('.th-edge[data-col="name"]'));
    });
    Reflect.deleteProperty(Range.prototype, "getBoundingClientRect");
    const saved = JSON.parse(window.localStorage.getItem(listKey(TEST_PLAN)) ?? "null");
    expect(measured).toHaveBeenCalled();
    expect(saved.cols[0]).toEqual({ id: "name", w: "Survey".length * 50 + 34 });
  });
});

describe("rows that cannot be moved", () => {
  it("shows no handle on a read-only plan, ends a drag when it turns read-only, and Alt moves nothing", async () => {
    const t = await list();
    lift("a", lower("c"));
    vi.spyOn(t.session, "readOnly", "get").mockReturnValue(true);
    vi.spyOn(t.session, "readOnlyReason", "get").mockReturnValue("This plan is read-only.");
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    act(() => {
      phone.session.apply({ t: "rename", item: "d", name: "Dome shell" });
      phone.sync();
    });
    expect([all(".row-grip"), marks()]).toEqual([[], [0, 0, 0, 0, 0]]);
    fire("pointerUp", window, lower("c"));
    act(() => {
      fireEvent.keyDown(one('tr[data-lrow="a"]'), { key: "ArrowDown", altKey: true });
    });
    expect(orderIn(t, "S")).toEqual(["a", "b", "c"]);
  });

  it("has no tick box on a ghost row, and the box before the handle on the others", async () => {
    const { t, p } = await deleteClash();
    sessions.push(p.session);
    await listOf(t);
    expect(all(".pick-box").map((e) => [e.closest("tr")?.dataset.lrow, e.nextElementSibling?.classList.contains("row-grip")])).toEqual([["B", true]]);
  });

  it("shows no handle on a ghost row, and Alt on it moves nothing, not even the selected row", async () => {
    const { t, p } = await deleteClash();
    sessions.push(p.session);
    await listOf(t);
    expect([all("tr.ghost-row").map((e) => e.dataset.lrow), all(".row-grip").map((e) => e.closest("tr")?.dataset.lrow)]).toEqual([["A"], ["B"]]);
    const before = t.session.nextUndo();
    act(() => {
      fireEvent.keyDown(one('tr[data-lrow="A"]'), { key: "ArrowDown", altKey: true });
    });
    expect(t.session.nextUndo()).toBe(before);
  });
});

describe.each(PADS)("the List on $on", ({ platform, device }) => {
  const padList = async (): Promise<TestSession> => {
    setPlatform(platform);
    stubVisualViewport();
    return listOf(await testSession(SEED), device);
  };

  it("lifts after a hold and drops where the line is, and blocks page scrolling only while lifted", async () => {
    const t = await padList();
    const scrolls = (): boolean => fireEvent.touchMove(document.body);
    fire("pointerDown", grip("a"), upper("a"), "touch");
    expect([marks(), scrolls()]).toEqual([[0, 0, 0, 0, 0], true]);
    await wait(LONG_PRESS_MS + 30);
    expect([all(".row-lifted").length, scrolls()]).toEqual([1, false]);
    fire("pointerMove", window, lower("c"), "touch");
    expect(lines()).toEqual([lineAt("c", "below")]);
    fire("pointerUp", window, lower("c"), "touch");
    expect([orderIn(t, "S"), marks(), scrolls()]).toEqual([["b", "c", "a"], [0, 0, 0, 0, 0], true]);
  });

  it("does nothing when the finger moves before the hold, and nothing on a still hold", async () => {
    const t = await padList();
    fire("pointerDown", grip("a"), upper("a"), "touch");
    fire("pointerMove", window, lower("c"), "touch");
    await wait(LONG_PRESS_MS + 30);
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, lower("c"), "touch");
    fire("pointerDown", grip("a"), upper("a"), "touch");
    await wait(LONG_PRESS_MS + 30);
    fire("pointerUp", window, upper("a"), "touch");
    expect([orderIn(t, "S"), marks(), all("tr.selected")]).toEqual([["a", "b", "c"], [0, 0, 0, 0, 0], []]);
  });

  it("is cancelled by a second finger, on another handle too", async () => {
    const t = await padList();
    fire("pointerDown", grip("a"), upper("a"), "touch");
    await wait(LONG_PRESS_MS + 30);
    fire("pointerMove", window, lower("c"), "touch");
    fire("pointerDown", grip("b"), upper("b"), "touch", 2);
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    await wait(LONG_PRESS_MS + 30);
    expect(marks()).toEqual([0, 0, 0, 0, 0]);
    fire("pointerUp", window, lower("c"), "touch");
    fire("pointerUp", window, upper("b"), "touch", 2);
    expect(orderIn(t, "S")).toEqual(["a", "b", "c"]);
  });

  it("drags at once with a mouse", async () => {
    const t = await padList();
    drop("a", lower("c"));
    expect(orderIn(t, "S")).toEqual(["b", "c", "a"]);
  });
});

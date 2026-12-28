import { act, cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { projectBoard, stepModeOf, stepsOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { ANDROID_TABLET, IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { BLANK_FILTER } from "../filter/filter";
import { BLANK_RECORD, filterKey } from "../filter/store";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { clearToasts } from "../../design/ui/Toast";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const FIRST_TOP = 100;
const PITCH = 50;
const HEIGHT = 40;

const SEED: SeedItem[] = [
  { name: "a", start: "2026-11-10", dur: 2 },
  { name: "b", start: "2026-11-11", dur: 2 },
  { name: "c", start: "2026-11-12", dur: 2 },
  { name: "n", horizon: "next" },
  { name: "d1", start: "2026-11-02", dur: 1, status: "done", progress: 100 },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    const column = this.closest("[data-col]");
    if (this.dataset.card === undefined || column === null) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(0, FIRST_TOP + PITCH * [...column.querySelectorAll("[data-card]")].indexOf(this), 280, HEIGHT);
  });
});

afterEach(async () => {
  cleanup();
  clearToasts();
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

const shownBoard = async (device?: { deviceId: string; name: string; platform: "ios" | "android" }, seed: readonly SeedItem[] = SEED): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  render(withSync(shellFor(t, device === undefined ? {} : { device }).ui));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: "Board" }));
  return t;
};

const one = (sel: string): HTMLElement => {
  const el = document.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const all = (sel: string, root: ParentNode = document): HTMLElement[] => [...root.querySelectorAll<HTMLElement>(sel)];
const col = (step: string): HTMLElement => one(`[data-col="${step}"]`);
const card = (id: string): HTMLElement => one(`[data-card="${id}"]`);
const cardsIn = (step: string): (string | undefined)[] => all("[data-card]", col(step)).map((c) => c.dataset.card);
const line = (): (string | undefined)[][] => all("[data-insert]").map((e) => [e.dataset.card, e.dataset.insert]);
const above = (id: string): number => card(id).getBoundingClientRect().top + 5;
const below = (id: string): number => card(id).getBoundingClientRect().bottom - 5;

const fire = (type: "dragStart" | "dragOver" | "drop" | "dragEnd", el: HTMLElement, y = 0): void => {
  const event = createEvent[type](el, { dataTransfer: { setData: vi.fn(), effectAllowed: "none" } });
  Object.defineProperty(event, "clientY", { value: y });
  act(() => {
    fireEvent(el, event);
  });
};

const hover = (id: string, step: string, y: number): void => {
  fire("dragStart", card(id));
  fire("dragOver", col(step), y);
};

const dropAt = (id: string, step: string, y: number): void => {
  hover(id, step, y);
  fire("drop", col(step), y);
};

const menuOf = (id: string): void => {
  act(() => {
    fireEvent.contextMenu(card(id), { clientX: 200, clientY: 150 });
  });
};

const moveRows = (id: string): (string | null)[] => {
  menuOf(id);
  const rows = all('.context-menu [role^="menuitem"]').map((e) => e.textContent);
  act(() => {
    fireEvent.keyDown(one(".context-menu"), { key: "Escape" });
  });
  return rows.filter((r) => r === "Move up" || r === "Move down");
};

const row = (title: string): HTMLElement => {
  const el = all('.context-menu [role^="menuitem"]').find((e) => e.textContent === title);
  if (el === undefined) throw new Error("no menu row " + title);
  return el;
};

const choose = (id: string, title: string): void => {
  menuOf(id);
  act(() => {
    fireEvent.click(row(title));
  });
};

describe("dropping a card under a filter", () => {
  it("lands between two visible cards after the hidden one that stands between them", async () => {
    window.localStorage.setItem(filterKey(TEST_PLAN), JSON.stringify({ ...BLANK_RECORD, filter: { ...BLANK_FILTER, values: [{ f: "kind", v: "task" }] } }));
    await shownBoard(undefined, SEED.map((s) => (s.name === "b" ? { ...s, kind: "milestone" } : s)));
    expect(cardsIn("now")).toEqual(["a", "c"]);
    dropAt("n", "now", above("c"));
    expect(cardsIn("now")).toEqual(["a", "n", "c"]);
    act(() => {
      fireEvent.click(one('.filter-bar [data-filter="clear"]'));
    });
    expect(cardsIn("now")).toEqual(["a", "b", "n", "c"]);
  });
});

describe("dropping a card at a place", () => {
  it("shows the line where the card lands, in its own column and in another, and clears it", async () => {
    await shownBoard();
    hover("a", "now", above("c"));
    expect(line()).toEqual([["c", "before"]]);
    fire("dragOver", col("now"), below("c"));
    expect(line()).toEqual([["c", "after"]]);
    fire("dragOver", col("now"), above("b"));
    expect(line()).toEqual([]);
    fire("dragOver", col("next"), above("n"));
    expect(line()).toEqual([["n", "before"]]);
    act(() => {
      fireEvent.dragLeave(col("next"), { relatedTarget: document.body });
    });
    expect(line()).toEqual([]);
    fire("dragOver", col("next"), above("n"));
    fire("dragEnd", card("a"));
    expect(line()).toEqual([]);
  });

  it("reorders its own column in a by-dates plan with one undo, and leaves the plan by dates", async () => {
    const t = await shownBoard();
    const apply = vi.spyOn(t.session, "apply");
    dropAt("c", "now", above("a"));
    expect(apply.mock.calls).toEqual([[{ t: "placeCard", item: "c", step: "now", before: "a" }]]);
    expect(cardsIn("now")).toEqual(["c", "a", "b"]);
    expect(stepModeOf(t.session.view().plan)).toBe("dates");
    expect(line()).toEqual([]);
    act(() => {
      t.session.undo();
    });
    expect(cardsIn("now")).toEqual(["a", "b", "c"]);
  });

  it("drops into another column between two cards, and at its end from the empty area", async () => {
    const t = await shownBoard();
    dropAt("n", "now", above("b"));
    expect(cardsIn("now")).toEqual(["a", "n", "b", "c"]);
    expect(stepModeOf(t.session.view().plan)).toBe("steps");
    dropAt("a", "now", 900);
    expect(cardsIn("now")).toEqual(["n", "b", "c", "a"]);
  });

  it("writes nothing on its own place and no rank into an empty column", async () => {
    const t = await shownBoard();
    const apply = vi.spyOn(t.session, "apply");
    dropAt("b", "now", above("b"));
    dropAt("b", "now", above("c"));
    dropAt("c", "now", 900);
    expect(apply).not.toHaveBeenCalled();
    hover("a", "later", 300);
    expect([line(), col("later").classList.contains("over")]).toEqual([[], true]);
    fire("drop", col("later"), 300);
    expect(apply.mock.calls).toEqual([[{ t: "toStep", items: ["a"], step: "later" }]]);
  });

  it("takes the shown cards as neighbours while a search hides some, and leaves the hidden ones where they stand", async () => {
    const dated = ["mirror one", "dome", "mirror two", "mirror three"].map((name, k): SeedItem => ({ id: `s${k}`, name, start: "2026-11-10", dur: 1 }));
    const t = await shownBoard(undefined, dated);
    act(() => {
      fireEvent.keyDown(document.body, { key: "f", metaKey: true });
    });
    await settle();
    act(() => {
      fireEvent.change(screen.getByRole("searchbox", { name: "Search this plan" }), { target: { value: "mirror" } });
    });
    await settle();
    expect(cardsIn("now")).toEqual(["s0", "s2", "s3"]);
    dropAt("s3", "now", above("s2"));
    expect(cardsIn("now")).toEqual(["s0", "s3", "s2"]);
    const { plan, derived } = t.session.view();
    expect(projectBoard(plan, derived).columns[0].items.map((i) => i.id)).toEqual(["s0", "s1", "s3", "s2"]);
  });

  it.each([
    ["an iPad", IPAD, { deviceId: "ipad", name: "iPad", platform: "ios" }],
    ["an Android tablet", ANDROID_TABLET, { deviceId: "tablet", name: "Android tablet", platform: "android" }],
  ] as const)("holds and drags a card on %s to a place, with the line", async (_, platform, device) => {
    resetTauri({});
    setPlatform(platform);
    const unstub = stubVisualViewport();
    try {
      await shownBoard(device);
      const touch = (type: "pointerDown" | "pointerMove" | "pointerUp", y: number): void => {
        act(() => {
          fireEvent[type](card("c"), { pointerType: "touch", pointerId: 7, clientX: 50, clientY: y });
        });
      };
      const y = above("a");
      touch("pointerDown", 220);
      await wait(520);
      Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => col("now") });
      touch("pointerMove", y);
      expect(line()).toEqual([["a", "before"]]);
      touch("pointerUp", y);
      expect([cardsIn("now"), line()]).toEqual([["c", "a", "b"], []]);
    } finally {
      Reflect.deleteProperty(document, "elementFromPoint");
      unstub();
    }
  });
});

describe("Move up and Move down", () => {
  it("offers only the rows that apply and moves the card by one", async () => {
    const t = await shownBoard();
    expect(["a", "b", "c", "n"].map(moveRows)).toEqual([["Move down"], ["Move up", "Move down"], ["Move up"], []]);
    choose("a", "Move down");
    expect(cardsIn("now")).toEqual(["b", "a", "c"]);
    choose("a", "Move down");
    expect(cardsIn("now")).toEqual(["b", "c", "a"]);
    choose("c", "Move up");
    expect(cardsIn("now")).toEqual(["c", "b", "a"]);
    expect(stepModeOf(t.session.view().plan)).toBe("dates");
  });

  it("offers none in No step, which takes no drop either", async () => {
    const t = await shownBoard();
    act(() => {
      t.session.apply({ t: "step", op: "add", name: "QA", colour: "amber", after: "later" });
    });
    const qa = stepsOf(t.session.view().plan).find((s) => s.name === "QA");
    if (qa === undefined) throw new Error("no step QA");
    const phone = await t.peer("iphone");
    sessions.push(phone.session);
    act(() => {
      phone.session.apply({ t: "toStep", items: ["a", "b"], step: qa.id });
      t.session.apply({ t: "step", op: "delete", step: qa.id, to: null });
      phone.sync();
    });
    expect(cardsIn("no-step")).toEqual(["a", "b"]);
    expect(moveRows("a")).toEqual([]);
    const apply = vi.spyOn(t.session, "apply");
    dropAt("c", "no-step", above("b"));
    expect([line(), apply.mock.calls]).toEqual([[], []]);
  });

  it("says so when the card left the column while the menu was open", async () => {
    const t = await shownBoard();
    menuOf("b");
    const up = row("Move up");
    act(() => {
      t.session.apply({ t: "toStep", items: ["b"], step: "later" });
    });
    const apply = vi.spyOn(t.session, "apply");
    act(() => {
      fireEvent.click(up);
    });
    expect(apply).not.toHaveBeenCalled();
    expect(all(".toasts .toast").map((e) => e.textContent)).toContain(STALE_CONFIRM);
  });
});

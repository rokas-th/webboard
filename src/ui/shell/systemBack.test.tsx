import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import { stepsOf } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { ANDROID_PHONE, ANDROID_TABLET, LINUX, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { commandsSince, pressBack, resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { addLabel, colourTitle, draftLabel, limitTitle, moreLabel, renameLabel } from "../board/text";
import { followSystemBack } from "../common/systemBack";
import { PLACE_KEY, useUi, type UiState } from "../state";
import { LONG_PRESS_MS } from "../timeline/touch";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const PICKED = "Tracking: review results";
const sessions: PlanSession[] = [];

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const ui = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const last = results[results.length - 1];
  if (last === undefined || last.type !== "return") throw new Error("useUi has not returned");
  return last.value[0];
};

const start = async (view: "list" | "board" | "timeline"): Promise<TestSession> => {
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view, zoom: "W" }));
  render(withSync(shellFor(t, { device: { deviceId: "robot", name: "Android", platform: "android" } }).ui));
  followSystemBack(async () => undefined);
  await settle();
  return t;
};

const back = async (): Promise<void> => {
  act(() => pressBack());
  await settle();
};

const left = (): number => commandsSince(0).filter((c) => c === "leave_app").length;

const button = (name: string, root: HTMLElement = document.body): HTMLElement => within(root).getByRole("button", { name });

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no ${sel}`);
  return el;
};

const dialogs = (): (string | null)[] => screen.queryAllByRole("dialog").map((d) => d.getAttribute("aria-label"));

const faults = (): (string | null)[] => [...document.querySelectorAll(".toast.bad")].map((t) => t.textContent);

const type = (field: HTMLElement, value: string): void => {
  act(() => field.focus());
  fireEvent.change(field, { target: { value } });
};

const row = (): HTMLElement => {
  const el = screen.getAllByText(PICKED).find((e) => e.closest(".phone-list, table.list") !== null);
  if (el === undefined) throw new Error("no row for the picked item");
  return el;
};

const pick = async (): Promise<void> => {
  const at = { button: 0, pointerType: "mouse", clientX: 40, clientY: 40 };
  const el = row().closest("tr") ?? row();
  fireEvent.pointerDown(el, at);
  fireEvent.pointerUp(el, at);
  await settle();
};

const wait = async (ms: number): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, ms));
  });
};

const touch = (kind: "pointerDown" | "pointerMove" | "pointerUp", el: Element | Window, x: number, y: number): void => {
  act(() => {
    fireEvent[kind](el, { pointerType: "touch", pointerId: 7, isPrimary: true, button: 0, clientX: x, clientY: y });
  });
};

const phone = (): void => {
  setPlatform(ANDROID_PHONE);
  setScreen(412, 915);
};

const tablet = (w = 1280, h = 800): void => {
  setPlatform(ANDROID_TABLET);
  setScreen(w, h);
};

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  phone();
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  delete document.documentElement.dataset.idiom;
});

const openSettings = async (page: string): Promise<void> => {
  fireEvent.click(button("Plans"));
  fireEvent.click(button("Settings…", screen.getByRole("dialog", { name: "Plans" })));
  await settle();
  fireEvent.click(button(page));
  await settle();
};

const openStep = async (id: string): Promise<void> => {
  fireEvent.click(one(`li[data-step="${id}"] .ios-row-main`));
  await settle();
};

const settingsTitle = (): string | null => one(".sheet-title", screen.getByRole("dialog", { name: "Settings" })).textContent;

describe("Back on a phone", () => {
  it("walks out of a popover, a step, its list, Settings and the plan, one press at a time", async () => {
    const t = await start("list");
    const step = stepsOf(t.session.view().plan)[0];
    const entries = window.history.length;
    await openSettings("Workflow");
    await openStep(step.id);
    fireEvent.click(button(colourTitle(step.name)));
    expect([settingsTitle(), document.querySelector(".popover") !== null]).toEqual([step.name, true]);
    await back();
    expect([settingsTitle(), document.querySelector(".popover")]).toEqual([step.name, null]);
    await back();
    expect(settingsTitle()).toBe("Workflow");
    await back();
    expect([settingsTitle(), left()]).toEqual(["Settings", 0]);
    await back();
    expect([dialogs(), ui().settings, left()]).toEqual([[], null, 0]);
    await back();
    expect([left(), window.history.length]).toEqual([1, entries]);
  });

  it("does the same for presses that come at once", async () => {
    await start("list");
    await openSettings("Workflow");
    act(() => {
      pressBack();
      pressBack();
    });
    await settle();
    expect([dialogs(), left()]).toEqual([[], 0]);
  });

  it("ends Edit on a list page before it goes back to Settings", async () => {
    await start("list");
    await openSettings("Workflow");
    fireEvent.click(button("Edit"));
    expect(screen.queryByRole("button", { name: "Done" })).not.toBeNull();
    await back();
    expect([settingsTitle(), screen.queryByRole("button", { name: "Done" })]).toEqual(["Workflow", null]);
    await back();
    expect(settingsTitle()).toBe("Settings");
  });

  it.each(["Workflow", "People"])("gives up a row of %s being dragged by its handle, and stays in Edit", async (page) => {
    const t = await start("list");
    for (const [name, initials] of [["Mira Okafor", "MO"], ["Dario Lindqvist", "DL"]]) {
      const known = t.session.view().people.people;
      act(() => {
        t.session.apply({ t: "person", op: "add", name, initials, colour: "sky", after: known.length === 0 ? null : known[known.length - 1].id });
      });
    }
    const apply = vi.spyOn(t.session, "apply");
    await openSettings(page);
    fireEvent.click(button("Edit"));
    const target = one(".ios-list li:nth-child(2)");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(target);
    touch("pointerDown", one(".ios-list li:nth-child(1) .ios-grip"), 300, 100);
    touch("pointerMove", document.body, 300, 200);
    expect(document.querySelectorAll(".ios-row.dragging")).toHaveLength(1);
    await back();
    touch("pointerUp", document.body, 300, 200);
    expect([document.querySelectorAll(".ios-row.dragging").length, screen.queryByRole("button", { name: "Done" }) !== null, apply.mock.calls.length]).toEqual([0, true, 0]);
  });

  it("keeps the name of a new person, drops an empty one, and stays on People", async () => {
    const t = await start("list");
    await openSettings("People");
    fireEvent.click(button("Add person"));
    await back();
    expect([settingsTitle(), screen.queryByRole("textbox", { name: "Name of the new person" }), t.session.view().people.people]).toEqual(["People", null, []]);
    fireEvent.click(button("Add person"));
    type(screen.getByRole("textbox", { name: "Name of the new person" }), "Mira Okafor");
    await back();
    expect([settingsTitle(), screen.queryByRole("textbox", { name: "Name of the new person" }), t.session.view().people.people.map((p) => p.name)]).toEqual(["People", null, ["Mira Okafor"]]);
  });

  it("commits a step name typed on its page before it goes back to the list", async () => {
    const t = await start("list");
    const step = stepsOf(t.session.view().plan)[0];
    await openSettings("Workflow");
    await openStep(step.id);
    type(screen.getByRole("textbox", { name: `Name of ${step.name}` }), "Soon");
    await back();
    expect([settingsTitle(), stepsOf(t.session.view().plan)[0].name]).toEqual(["Workflow", "Soon"]);
  });

  describe("in the item sheet", () => {
    const sheet = (): HTMLElement => screen.getByRole("dialog", { name: PICKED });
    const item = (t: TestSession) => {
      const found = t.session.view().plan.items.get("t3");
      if (found === undefined) throw new Error("no t3");
      return { name: found.name, start: found.schedule?.start, dur: found.schedule?.dur };
    };
    const was = { name: PICKED, start: "2026-11-09", dur: 4 };
    const fields: readonly (readonly [string, () => HTMLElement, string, object])[] = [
      ["text", () => within(sheet()).getByRole("textbox", { name: "Name" }), "Tracking: sign off", { name: "Tracking: sign off" }],
      ["number", () => within(sheet()).getByRole("spinbutton", { name: "Duration" }), "6", { dur: 6 }],
      ["date", () => within(sheet()).getByLabelText("Start"), "2026-11-10", { start: "2026-11-10" }],
    ];

    it.each(fields)("commits the %s field being typed in, once, and closes", async (_kind, field, value, change) => {
      const t = await start("list");
      const apply = vi.spyOn(t.session, "apply");
      fireEvent.click(row());
      type(field(), value);
      expect(item(t)).toEqual(was);
      await back();
      expect([item(t), apply.mock.calls.length, dialogs(), faults(), left()]).toEqual([{ ...was, ...change }, 1, [], [], 0]);
    });

    it.each(fields)("stays open when the %s field cannot be committed, and shows the error", async (_kind, field, value) => {
      const t = await start("list");
      fireEvent.click(row());
      type(field(), value);
      vi.spyOn(t.session, "apply").mockImplementation(() => {
        throw new Error("The plan cannot take this change.");
      });
      const quiet = (e: ErrorEvent): void => e.preventDefault();
      window.addEventListener("error", quiet);
      try {
        await back();
      } finally {
        window.removeEventListener("error", quiet);
      }
      expect([item(t), dialogs(), faults().map((x) => x?.includes("The plan cannot take this change.")), left()]).toEqual([was, [PICKED], [true], 0]);
    });

    it.each([
      ["text", fields[0][1], ""],
      ["number", fields[1][1], "0"],
      ["date", fields[2][1], "1800-01-01"],
    ] as const)("treats a %s the plan refuses just as the Close button does", async (_kind, field, value) => {
      const outcomes = [];
      for (const close of [() => pressBack(), () => fireEvent.click(button("Close", sheet()))]) {
        const t = await start("list");
        fireEvent.click(row());
        type(field(), value);
        act(close);
        await settle();
        outcomes.push([item(t), dialogs(), faults()]);
        cleanup();
        clearToasts();
        resetTauri({});
      }
      expect(outcomes[0]).toEqual(outcomes[1]);
      expect(outcomes[0][0]).toEqual(was);
    });
  });

  it("puts a held card back on the Board, and the finger that lets go moves nothing", async () => {
    const t = await start("board");
    const apply = vi.spyOn(t.session, "apply");
    const card = one(".card[data-card]");
    touch("pointerDown", card, 50, 50);
    await wait(LONG_PRESS_MS + 20);
    expect(document.querySelectorAll(".card.lifted")).toHaveLength(1);
    await back();
    expect([document.querySelectorAll(".card.lifted").length, left()]).toEqual([0, 0]);
    touch("pointerUp", window, 50, 50);
    await settle();
    expect([apply.mock.calls.length, document.querySelector(".context-menu"), ui().selected]).toEqual([0, null, null]);
    await back();
    expect(left()).toBe(1);
  });
});

describe("Back in the phone's select mode", () => {
  const menu = (): Element | null => document.querySelector('[role="menu"]');

  it("closes a menu of the bar, then clears the selection with select mode, then leaves", async () => {
    await start("list");
    const bar = (): HTMLElement | null => screen.queryByRole("toolbar", { name: "Selected tasks" });
    fireEvent.click(button("Select"));
    screen
      .getAllByRole("checkbox")
      .slice(0, 2)
      .forEach((row) => fireEvent.click(row));
    fireEvent.click(button("Move dates"));
    expect([menu() !== null, bar() !== null]).toEqual([true, true]);
    await back();
    expect([menu(), bar() !== null, left()]).toEqual([null, true, 0]);
    await back();
    expect([bar(), ui().picked.size, ui().selecting, left()]).toEqual([null, 0, false, 0]);
    await back();
    expect(left()).toBe(1);
  });

  it("ends select mode with nothing ticked", async () => {
    await start("list");
    fireEvent.click(button("Select"));
    await back();
    expect([button("Select").getAttribute("aria-pressed"), left()]).toEqual(["false", 0]);
  });
});

describe("Back on a tablet", () => {
  beforeEach(() => tablet());

  const inspector = (): Element | null => document.querySelector('.slot-panel#inspector [data-detail-item="t3"]');
  const menu = (): Element | null => document.querySelector('[role="menu"]');
  const popover = (): string | null => document.querySelector(".popover")?.getAttribute("aria-label") ?? null;

  it("commits the field in the inspector column, lets the item go, and leaves only then", async () => {
    const t = await start("list");
    await pick();
    expect(inspector()).not.toBeNull();
    type(within(one(".slot-panel#inspector")).getByRole("textbox", { name: "Name" }), "Tracking: sign off");
    await back();
    expect([t.session.view().plan.items.get("t3")?.name, inspector(), ui().selected, left()]).toEqual(["Tracking: sign off", null, null, 0]);
    await back();
    expect(left()).toBe(1);
  });

  it("keeps a name being typed in the inspector when the tablet is turned, in both directions", async () => {
    const t = await start("list");
    const name = (): string | undefined => t.session.view().plan.items.get("t3")?.name;
    const field = (): HTMLElement => within(one('[data-detail-item="t3"]')).getByRole("textbox", { name: "Name" });
    const apply = vi.spyOn(t.session, "apply");
    await pick();
    type(field(), "Tracking: sign off");
    act(() => setScreen(800, 1280));
    await settle();
    expect([name(), apply.mock.calls.length]).toEqual(["Tracking: sign off", 1]);
    fireEvent.click(button("Inspector"));
    await settle();
    type(field(), "Tracking: signed");
    act(() => setScreen(1280, 800));
    await settle();
    expect([name(), apply.mock.calls.length, document.activeElement === button("Inspector")]).toEqual(["Tracking: signed", 2, true]);
  });

  it("closes the large item dialog before the item's column", async () => {
    await start("list");
    await pick();
    fireEvent.click(button("Open as modal"));
    await settle();
    expect(ui().dialog).toEqual({ t: "item" });
    await back();
    expect([ui().dialog, inspector() !== null]).toEqual([null, true]);
    await back();
    expect([inspector(), left()]).toEqual([null, 0]);
  });

  it("goes from History back to the plan's summary in the inspector", async () => {
    await start("list");
    fireEvent.click(within(one(".slot-panel#inspector")).getByRole("button", { name: /History/ }));
    expect(one("[data-summary-page]").dataset.summaryPage).toBe("history");
    await back();
    expect([one("[data-summary-page]").dataset.summaryPage, left()]).toEqual(["summary", 0]);
  });

  it("closes the plan list drawer and leaves with the next press, even while the drawer still slides away", async () => {
    tablet(800, 1280);
    await start("list");
    const drawer = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Plans" });
    fireEvent.click(button("Plan list"));
    expect(drawer()).not.toBeNull();
    act(() => pressBack());
    expect([one(".plan-overlay-layer").hasAttribute("inert"), left()]).toEqual([true, 0]);
    await back();
    expect(left()).toBe(1);
  });

  it("commits the field in the inspector drawer before the drawer closes, and keeps the drawer when it cannot", async () => {
    tablet(800, 1280);
    const t = await start("list");
    await pick();
    const drawer = (): HTMLElement => one(".inspector-overlay");
    const name = (): HTMLElement => within(drawer()).getByRole("textbox", { name: "Name" });
    const refuse = vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new Error("The plan cannot take this change.");
    });
    type(name(), "Tracking: sign off");
    const quiet = (e: ErrorEvent): void => e.preventDefault();
    window.addEventListener("error", quiet);
    try {
      await back();
    } finally {
      window.removeEventListener("error", quiet);
    }
    expect([one(".inspector-overlay-layer").hasAttribute("inert"), ui().selected, faults().length]).toEqual([false, "t3", 1]);
    refuse.mockRestore();
    type(name(), "Tracking: signed");
    await back();
    expect([one(".inspector-overlay-layer").hasAttribute("inert"), ui().selected, t.session.view().plan.items.get("t3")?.name, left()]).toEqual([true, null, "Tracking: signed", 0]);
  });

  it("closes the plan menu, the new item menu and the list's own menus and popovers", async () => {
    await start("list");
    const open: readonly (readonly [string, () => void])[] = [
      ["Plan menu", () => fireEvent.click(button("Plan menu"))],
      ["New item", () => fireEvent.click(button("+ New"))],
      ["Sort", () => fireEvent.click(one('[data-list="group"]'))],
      ["Columns", () => fireEvent.click(button("Columns"))],
    ];
    for (const [name, show] of open) {
      show();
      await settle();
      expect([name, menu() !== null || popover() !== null]).toEqual([name, true]);
      await back();
      expect([name, menu(), popover(), left()]).toEqual([name, null, null, 0]);
    }
  });

  it("commits the plan name being typed, and only then leaves", async () => {
    const t = await start("list");
    type(screen.getByRole("textbox", { name: "Plan name" }), "MESA 1.1");
    await back();
    expect([t.session.view().plan.name, left()]).toEqual(["MESA 1.1", 0]);
    await back();
    expect(left()).toBe(1);
  });

  describe("on the Board", () => {
    const first = (t: TestSession) => stepsOf(t.session.view().plan)[0];
    const choose = async (step: string, row: string): Promise<void> => {
      fireEvent.click(button(moreLabel(step)));
      await settle();
      fireEvent.click(one(`.context-menu [data-row="${row}"]`));
      await settle();
    };

    it("closes a step's menu and its Limit popover", async () => {
      const t = await start("board");
      const { name } = first(t);
      fireEvent.click(button(moreLabel(name)));
      expect(menu()).not.toBeNull();
      await back();
      expect(menu()).toBeNull();
      await choose(name, "limit");
      expect(popover()).toBe(limitTitle(name));
      await back();
      expect([popover(), first(t).limit, left()]).toEqual([null, null, 0]);
    });

    it("commits a step's new name, and cancels the rename when the plan refused the name", async () => {
      const t = await start("board");
      const { name } = first(t);
      const field = (): HTMLElement | null => screen.queryByRole("textbox", { name: renameLabel(name) });
      const typed = async (value: string): Promise<void> => {
        await choose(name, "rename");
        const el = field();
        if (el === null) throw new Error("no rename field");
        type(el, value);
      };
      await typed("");
      await back();
      expect([field() !== null, first(t).name, faults().length]).toEqual([true, name, 1]);
      await back();
      expect([field(), first(t).name, faults().length, left()]).toEqual([null, name, 1, 0]);
      await typed("Soon");
      await back();
      expect([field(), first(t).name, left()]).toEqual([null, "Soon", 0]);
    });

    it("adds the card being typed, and drops an empty one", async () => {
      const t = await start("board");
      const { name } = first(t);
      const field = (): HTMLElement | null => screen.queryByRole("textbox", { name: draftLabel(name) });
      const names = (): string[] => [...t.session.view().plan.items.values()].map((i) => i.name);
      const count = names().length;
      fireEvent.click(button(addLabel(name)));
      expect(field()).not.toBeNull();
      await back();
      expect([field(), names().length]).toEqual([null, count]);
      fireEvent.click(button(addLabel(name)));
      const el = field();
      if (el === null) throw new Error("no new card");
      type(el, "Order the chairs");
      await back();
      expect([field(), names().length, names().includes("Order the chairs"), left()]).toEqual([null, count + 1, true, 0]);
    });

    it("puts a held card and a held step back", async () => {
      const t = await start("board");
      const apply = vi.spyOn(t.session, "apply");
      for (const el of [one(".card[data-card]"), one(".col[data-col] .col-head")]) {
        touch("pointerDown", el, 50, 50);
        await wait(LONG_PRESS_MS + 20);
        expect(document.querySelectorAll(".lifted")).toHaveLength(1);
        await back();
        touch("pointerUp", window, 50, 50);
        await settle();
        expect([document.querySelectorAll(".lifted").length, menu(), apply.mock.calls.length, left()]).toEqual([0, null, 0, 0]);
      }
    });
  });

  it("closes a menu of the selection bar, then clears the selection, then leaves", async () => {
    await start("list");
    const bar = (): HTMLElement | null => screen.queryByRole("toolbar", { name: "Selected tasks" });
    const boxes = screen.getAllByRole("checkbox", { name: /^Select “/ });
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(button("Move dates"));
    expect([menu() !== null, bar() !== null]).toEqual([true, true]);
    await back();
    expect([menu(), bar() !== null, left()]).toEqual([null, true, 0]);
    await back();
    expect([bar(), ui().picked.size, ui().selected, left()]).toEqual([null, 0, null, 0]);
    await back();
    expect(left()).toBe(1);
  });

  it("ends select mode with nothing ticked", async () => {
    await start("list");
    fireEvent.click(button("Select"));
    await back();
    expect([button("Select").getAttribute("aria-pressed"), left()]).toEqual(["false", 0]);
  });

  it("puts a held column header and a held row of the list back", async () => {
    const t = await start("list");
    const apply = vi.spyOn(t.session, "apply");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(null);
    const head = one('th[data-col="start"]');
    touch("pointerDown", head, 300, 20);
    await wait(LONG_PRESS_MS + 20);
    expect(document.querySelectorAll("th.lifted")).toHaveLength(1);
    await back();
    touch("pointerUp", window, 300, 20);
    expect([document.querySelectorAll("th.lifted").length, menu(), left()]).toEqual([0, null, 0]);
    touch("pointerDown", one(".row-grip"), 20, 100);
    await wait(LONG_PRESS_MS + 20);
    expect(document.querySelectorAll(".row-label")).toHaveLength(1);
    await back();
    touch("pointerUp", window, 20, 100);
    await settle();
    expect([document.querySelectorAll(".row-label").length, apply.mock.calls.length, left()]).toEqual([0, 0, 0]);
  });

  it("gives up a column being resized, and a column being dragged in its popover, which stays open", async () => {
    await start("list");
    const width = (): string | null => one('.th-edge[data-col="name"]').getAttribute("aria-valuenow");
    const was = width();
    touch("pointerDown", one('.th-edge[data-col="name"]'), 200, 20);
    touch("pointerMove", one('.th-edge[data-col="name"]'), 260, 20);
    expect(width()).not.toBe(was);
    await back();
    touch("pointerUp", one('.th-edge[data-col="name"]'), 260, 20);
    expect([width(), left()]).toEqual([was, 0]);
    fireEvent.click(button("Columns"));
    const handle = (): HTMLElement => one(".cols-handle:not(:disabled)");
    const order = (): (string | undefined)[] => [...document.querySelectorAll<HTMLElement>(".cols-row")].map((r) => r.dataset.col);
    const before = order();
    touch("pointerDown", handle(), 20, 100);
    touch("pointerMove", handle(), 20, 300);
    expect(document.querySelectorAll(".cols-row.dragging")).toHaveLength(1);
    await back();
    touch("pointerUp", handle(), 20, 300);
    expect([document.querySelectorAll(".cols-row.dragging").length, order(), popover()]).toEqual([0, before, "Columns"]);
    await back();
    expect([popover(), left()]).toEqual([null, 0]);
  });

  it("puts a held bar of the timeline back, and the finger that lets go changes no dates", async () => {
    const t = await start("timeline");
    const apply = vi.spyOn(t.session, "apply");
    const bar = one('[data-bar="t3"]');
    const y = parseFloat(bar.style.top) + 9;
    const x = parseFloat(bar.style.left) + parseFloat(bar.style.width) / 2;
    touch("pointerDown", bar, x, y);
    await wait(LONG_PRESS_MS + 20);
    touch("pointerMove", bar, x + 80, y);
    expect([bar.classList.contains("dragging"), document.querySelector(".drop-ghost") !== null]).toEqual([true, true]);
    await back();
    expect([bar.classList.contains("dragging"), document.querySelector(".drop-ghost")]).toEqual([false, null]);
    touch("pointerMove", bar, x + 120, y);
    touch("pointerUp", bar, x + 120, y);
    expect([document.querySelector(".drop-ghost"), apply.mock.calls.length, left()]).toEqual([null, 0, 0]);
  });

  it("closes a popover in Settings, then Settings, then lets the item go", async () => {
    const t = await start("list");
    await pick();
    fireEvent.click(button("Settings"));
    await settle();
    fireEvent.click(one('.settings-nav-item[data-section="workflow"]'));
    fireEvent.click(button(colourTitle(stepsOf(t.session.view().plan)[0].name)));
    expect(popover()).not.toBeNull();
    await back();
    expect([popover(), ui().settings, ui().selected]).toEqual([null, "workflow", "t3"]);
    await back();
    expect([ui().settings, ui().selected]).toEqual([null, "t3"]);
    await back();
    expect([ui().selected, left()]).toEqual([null, 0]);
    await back();
    expect(left()).toBe(1);
  });
});

it("one Escape on the desktop still closes one layer: a popover in Settings, then Settings, then the selection", async () => {
  setPlatform(LINUX);
  setScreen(1440, 900);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "list", zoom: "W" }));
  render(withSync(shellFor(t, { device: { deviceId: "pc", name: "PC", platform: "linux" } }).ui));
  await settle();
  const escape = async (): Promise<void> => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await settle();
  };
  const now = (): unknown[] => [document.querySelector(".popover") !== null, ui().settings, ui().selected];
  await pick();
  fireEvent.click(button("Settings"));
  await settle();
  fireEvent.click(one('.settings-nav-item[data-section="workflow"]'));
  fireEvent.click(button(colourTitle(stepsOf(t.session.view().plan)[0].name)));
  await settle();
  expect(now()).toEqual([true, "workflow", "t3"]);
  await escape();
  expect(now()).toEqual([false, "workflow", "t3"]);
  await escape();
  expect(now()).toEqual([false, null, "t3"]);
  await escape();
  expect(now()).toEqual([false, null, null]);
});

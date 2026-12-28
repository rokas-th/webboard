import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Built } from "../../actions/intents";
import { fixedClock } from "../../services/clock";
import { Registry } from "../../store/registry";
import type { UpdateState, Updates } from "../../store/updates";
import { READ_ONLY, NEWER_PLAN, type PlanSession } from "../../store/session";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { IPAD, setPlatform } from "../../test/platform";
import { seededStore, shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { useUi } from "../state";
import { Shell } from "./Shell";
import { UpdatesContext } from "./UpdateLine";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const sessions: PlanSession[] = [];
const registries: Registry[] = [];

beforeEach(() => {
  window.localStorage.clear();
  setScreen(820, 1180);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const made = async (): Promise<TestSession> => {
  const t = await testSession([...MESA_SEED, { id: "T", name: "T" }]);
  sessions.push(t.session);
  return t;
};

const lastUi = () => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const toolbar = (): HTMLElement => {
  const bar = document.querySelector("header.toolbar");
  if (!(bar instanceof HTMLElement)) throw new Error("no toolbar");
  return bar;
};

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const plans = (): HTMLElement | null => screen.queryByRole("navigation", { name: "Plans" });

const shown = async (t: TestSession): Promise<void> => {
  render(withSync(shellFor(t).ui));
  await settle();
};

const summaryRow = (sheet: HTMLElement, page: "history" | "trash"): void => {
  const row = sheet.querySelector(`button.summary-row[data-summary-row="${page}"]`);
  if (!(row instanceof HTMLButtonElement)) throw new Error(`no ${page} row in the plan sheet`);
  fireEvent.click(row);
};

const summaryBack = (sheet: HTMLElement): boolean => fireEvent.click(within(sheet).getByRole("button", { name: "‹ Plan" }));

const WRITES = ["Save baseline", "Remove", "Restore", "Change calendar…", "Revert this action", "Bring this action back"];

const noWritesOnAnyPage = (): void => {
  const pages = (["history", "summary", "trash"] as const).map((page) => {
    if (page === "summary") summaryBack(planSheet());
    if (page === "trash") summaryRow(planSheet(), "trash");
    const sheet = planSheet();
    expect(sheet.querySelector("input")).toBeNull();
    WRITES.forEach((n) => expect([page, n, within(sheet).queryByRole("button", { name: n })]).toEqual([page, n, null]));
    return sheet.querySelector("[data-summary-page]")?.getAttribute("data-summary-page");
  });
  expect(pages).toEqual(["history", "summary", "trash"]);
};

const planSheet = (): HTMLElement => {
  const all = screen.getAllByRole("dialog");
  expect(all.map((d) => d.getAttribute("aria-label"))).toEqual(["Plan"]);
  return all[0];
};

describe('compact shell, data-form="compact"', () => {
  it("keeps the sidebar and the panel out of the layout", async () => {
    const t = await made();
    await shown(t);
    expect(document.documentElement.dataset.form).toBe("compact");
    expect(plans()).toBeNull();
    expect(document.querySelector('[data-slot="panel"]')).toBeNull();
    expect(document.querySelectorAll(".tl-scroll")).toHaveLength(1);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    const sheet = screen.getByRole("dialog", { name: "Plans" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(within(sheet).getByRole("navigation", { name: "Plans" })).toBeTruthy();
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(plans()).toBeNull();
  });

  it("closes the Plans sheet on Escape at the window, through the sheet's own close", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    expect(screen.getByRole("dialog", { name: "Plans" })).toBeTruthy();
    act(() => {
      document.body.focus();
    });
    act(() => {
      fireEvent.keyDown(document.body, { key: "Escape" });
    });
    expect([screen.queryByRole("dialog"), plans()]).toEqual([null, null]);
  });

  it("closes the Plans sheet from its ✕", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    const sheet = screen.getByRole("dialog", { name: "Plans" });
    const head = sheet.querySelector(".sheet-head");
    if (!(head instanceof HTMLElement)) throw new Error("no sheet head");
    fireEvent.click(within(head).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens the selected item in a modal sheet, and Esc returns focus to the opener", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("tab", { name: "List" }));
    const row = document.querySelector('[data-lrow="t3"]');
    if (!(row instanceof HTMLElement)) throw new Error("no t3 row");
    row.focus();
    fireEvent.pointerDown(row, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(row, { button: 0, pointerId: 1 });
    const sheet = screen.getByRole("dialog", { name: "Tracking: review results" });
    expect(sheet.getAttribute("aria-modal")).toBe("true");
    expect(sheet.querySelector(".panel .kind")?.textContent).toBe("TASK");
    expect(sheet.contains(document.activeElement)).toBe(true);
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(lastUi()[0].selected).toBeNull();
    expect(document.activeElement).toBe(row);
  });

  it("Duplicate in the item sheet keeps focus in the sheet, and the shortcuts behind it stay off", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("tab", { name: "List" }));
    const row = document.querySelector('[data-lrow="t3"]');
    if (!(row instanceof HTMLElement)) throw new Error("no t3 row");
    row.focus();
    fireEvent.pointerDown(row, { button: 0, pointerId: 1 });
    fireEvent.pointerUp(row, { button: 0, pointerId: 1 });
    const count = t.session.view().plan.items.size;
    const duplicate = within(screen.getByRole("dialog")).getByRole("button", { name: "Duplicate" });
    duplicate.focus();
    fireEvent.click(duplicate);
    await settle();
    const copy = lastUi()[0].selected;
    if (copy === null || copy === "t3") throw new Error("the copy is not selected");
    expect(t.session.view().plan.items.size).toBe(count + 1);
    const sheet = screen.getByRole("dialog");
    expect(sheet.contains(document.activeElement)).toBe(true);
    const before = t.session.view().plan.items.get(copy);
    [{ key: "ArrowLeft" }, { key: "Backspace" }, { key: "n" }].forEach((k) =>
      act(() => {
        fireEvent.keyDown(document.activeElement ?? document.body, k);
      }),
    );
    act(() => {
      fireEvent.keyDown(document.body, { key: "ArrowLeft" });
    });
    await settle();
    expect(t.session.view().plan.items.get(copy)).toEqual(before);
    expect(t.session.view().plan.items.size).toBe(count + 1);
    expect(lastUi()[0].selected).toBe(copy);
  });

  it("New task from + New names the new item in its sheet; Esc leaves the name, a second Esc closes the sheet and returns focus to + New", async () => {
    const t = await made();
    await shown(t);
    const add = within(toolbar()).getByRole("button", { name: "+ New" });
    add.focus();
    fireEvent.click(add);
    fireEvent.click(within(toolbar()).getByRole("menuitem", { name: "New task" }));
    await settle();
    const sheet = screen.getByRole("dialog");
    const input = sheet.querySelector(".title-input");
    if (!(input instanceof HTMLInputElement)) throw new Error("no title input in the sheet");
    expect(document.activeElement).toBe(input);
    expect(input.value.length).toBeGreaterThan(0);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, input.value.length]);
    fireEvent.keyDown(input, { key: "Escape" });
    expect([screen.queryByRole("dialog"), document.activeElement]).toEqual([sheet, sheet]);
    fireEvent.keyDown(sheet, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(add);
  });

  it("drops an open sheet when the window leaves compact", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    expect(planSheet()).toBeTruthy();
    act(() => setScreen(1440, 900));
    expect(document.documentElement.dataset.form).toBe("full");
    act(() => setScreen(820, 1180));
    expect(document.documentElement.dataset.form).toBe("compact");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("switches the form factor live", async () => {
    const t = await made();
    setScreen(1440, 900);
    await shown(t);
    expect(document.documentElement.dataset.form).toBe("full");
    expect(plans()).not.toBeNull();
    act(() => setScreen(820, 1180));
    expect(document.documentElement.dataset.form).toBe("compact");
    expect(plans()).toBeNull();
    expect(within(toolbar()).getByRole("button", { name: "Plans" })).toBeTruthy();
    act(() => setScreen(390, 844));
    await settle();
    expect(document.documentElement.dataset.form).toBe("phone");
    expect(document.querySelector(".app.phone")).not.toBeNull();
    expect(document.querySelector("header.toolbar")).toBeNull();
    act(() => setScreen(1440, 900));
    await settle();
    expect(document.documentElement.dataset.form).toBe("full");
    expect(document.querySelector(".app.phone")).toBeNull();
    expect(plans()).not.toBeNull();
    expect(within(toolbar()).queryByRole("button", { name: "Plans" })).toBeNull();
  });

  it("opens the palette from the toolbar's ⌘K with its input focused", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "⌘K" }));
    expect(lastUi()[0].dialog).toEqual({ t: "palette" });
    const palette = screen.getByRole("dialog");
    expect(document.activeElement instanceof HTMLInputElement && palette.contains(document.activeElement)).toBe(true);
  });

  it("plan sheet", async () => {
    const t = await made();
    t.session.apply({ t: "trash", items: ["T"] });
    t.session.apply({ t: "baseline", op: "save", name: "Before" });
    const moved = t.session.apply({ t: "move", items: ["t3"], days: 1 });
    const apply = vi.spyOn(t.session, "apply");
    const revert = vi.spyOn(t.session, "revert");
    await shown(t);
    expect(within(toolbar()).getByRole("button", { name: "Plan" })).toBeTruthy();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    const sheet = planSheet();
    expect(within(sheet).getAllByRole("heading").map((h) => h.textContent)).toEqual(expect.arrayContaining(["Plan"]));
    expect(within(sheet).queryByRole("heading", { name: "Baselines" })).toBeNull();
    expect(Array.from(sheet.querySelectorAll(".summary-row-label")).map((l) => l.textContent)).toEqual(["Working time", "Baselines", "History", "Trash"]);
    expect(within(sheet).queryByRole("button", { name: "Change calendar…" })).toBeNull();
    summaryRow(sheet, "history");

    const entry = sheet.querySelector(`.history li[data-action="${moved.action.id}"]`);
    if (!(entry instanceof HTMLElement)) throw new Error("no history entry for the move");
    fireEvent.click(within(entry).getByRole("button", { name: "Revert this action" }));
    const dialog = screen.getByRole("dialog", { name: "Revert this action" });
    fireEvent.click(within(dialog).getByRole("button", { name: "Apply" }));
    expect(revert.mock.calls).toEqual([[moved.action.id]]);
    const reverted = revert.mock.results[0];
    if (reverted === undefined || reverted.type !== "return") throw new Error("revert did not return");
    const revertBuilt: Built = reverted.value;
    expect(toastTexts()).toEqual([revertBuilt.toast]);
    clearToasts();

    expect(planSheet().querySelector("[data-summary-page]")?.getAttribute("data-summary-page")).toBe("summary");
    summaryRow(planSheet(), "trash");
    fireEvent.click(within(planSheet()).getByRole("button", { name: "Restore" }));
    expect(apply.mock.calls).toEqual([[{ t: "restore", items: ["T"] }]]);
    const restoreBuilt = apply.mock.results[0];
    if (restoreBuilt === undefined || restoreBuilt.type !== "return") throw new Error("restore did not return");
    expect(toastTexts()).toEqual([restoreBuilt.value.toast]);
    clearToasts();

    expect(planSheet().querySelector("[data-summary-page]")?.getAttribute("data-summary-page")).toBe("summary");
    const id = [...t.session.view().plan.baselines.keys()][0];
    const baselinesRow = planSheet().querySelector('button.summary-row[data-summary-row="baselines"]');
    if (!(baselinesRow instanceof HTMLButtonElement)) throw new Error("no Baselines row in the plan sheet");
    expect(baselinesRow.querySelector(".summary-row-count")?.textContent).toBe("1");
    fireEvent.click(baselinesRow);
    expect([lastUi()[0].settings, screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))]).toEqual(["baselines", ["Baselines"]]);
    const settings = screen.getByRole("dialog", { name: "Baselines" });
    const name = within(settings).getByRole("textbox", { name: "Baseline name" });
    fireEvent.change(name, { target: { value: "Kickoff" } });
    fireEvent.keyDown(name, { key: "Enter" });
    expect(apply.mock.calls[1]).toEqual([{ t: "baseline", op: "rename", id, name: "Kickoff" }]);
    expect(apply).toHaveBeenCalledTimes(2);
    const renameBuilt = apply.mock.results[1];
    if (renameBuilt === undefined || renameBuilt.type !== "return") throw new Error("rename did not return");
    expect(toastTexts()).toEqual([renameBuilt.value.toast]);

    fireEvent.keyDown(settings, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    act(() => lastUi()[1]({ selected: "t3" }));
    expect(screen.getByRole("dialog", { name: "Tracking: review results" })).toBeTruthy();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    const workingRow = planSheet().querySelector('button.summary-row[data-summary-row="working-time"]');
    if (!(workingRow instanceof HTMLButtonElement)) throw new Error("no Working time row in the plan sheet");
    fireEvent.click(workingRow);
    expect([lastUi()[0].settings, screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))]).toEqual(["working-time", ["Working time"]]);
  });

  it("plan sheet read-only", async () => {
    const t = await made();
    t.session.apply({ t: "trash", items: ["T"] });
    t.session.apply({ t: "baseline", op: "save", name: "Before" });
    t.session.apply({ t: "move", items: ["t3"], days: 1 });
    const apply = vi.spyOn(t.session, "apply");
    const revert = vi.spyOn(t.session, "revert");
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    summaryRow(planSheet(), "history");
    expect(within(planSheet()).getAllByRole("button", { name: "Revert this action" }).length).toBeGreaterThan(0);
    act(() => t.session.setReadOnly(READ_ONLY));
    const sheet = planSheet();
    expect(sheet.querySelector("input")).toBeNull();
    expect(within(sheet).queryByLabelText("Plan name")).toBeNull();
    const heading = document.querySelector(".plan-head h1");
    if (!(heading instanceof HTMLElement)) throw new Error("no plan heading");
    expect([heading.querySelector("input"), within(heading).getByLabelText("Plan name").textContent]).toEqual([null, "Plan"]);
    noWritesOnAnyPage();
    summaryBack(planSheet());
    const baselinesRow = planSheet().querySelector('button.summary-row[data-summary-row="baselines"]');
    if (!(baselinesRow instanceof HTMLButtonElement)) throw new Error("no Baselines row in the plan sheet");
    expect(baselinesRow.disabled).toBe(false);
    fireEvent.click(baselinesRow);
    expect(within(screen.getByRole("dialog", { name: "Baselines" })).getByRole("button", { name: "Show" })).toBeTruthy();
    expect([apply.mock.calls.length, revert.mock.calls.length]).toEqual([0, 0]);
  });

  it("read-only on a newer plan", async () => {
    const t = await made();
    t.session.apply({ t: "trash", items: ["T"] });
    t.session.apply({ t: "baseline", op: "save", name: "Before" });
    t.session.apply({ t: "move", items: ["t3"], days: 1 });
    const apply = vi.spyOn(t.session, "apply");
    const revert = vi.spyOn(t.session, "revert");
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    summaryRow(planSheet(), "history");
    expect(within(planSheet()).getAllByRole("button", { name: "Revert this action" }).length).toBeGreaterThan(0);
    act(() => {
      t.doc.ydoc.getMap("actions").set("x1", ["iphone", "s1", 0, [], 42, []]);
    });
    expect(t.session.readOnlyReason).toBe(NEWER_PLAN);
    expect(document.querySelector(".plan-head .forward-lock")?.textContent).toBe(NEWER_PLAN);
    const sheet = planSheet();
    expect(sheet.querySelector("input")).toBeNull();
    noWritesOnAnyPage();
    expect(within(toolbar()).getByRole("button", { name: "+ New" }).hasAttribute("disabled")).toBe(true);
    fireEvent.keyDown(sheet, { key: "Escape" });
    act(() => lastUi()[1]({ selected: "t3" }));
    const item = screen.getByRole("dialog", { name: "Tracking: review results" });
    expect(item.querySelectorAll("input, select")).toHaveLength(0);
    expect(within(item).queryByRole("button", { name: "Delete" })).toBeNull();
    expect([apply.mock.calls.length, revert.mock.calls.length]).toEqual([0, 0]);
  });

  it("compact empty state", async () => {
    const s = await seededStore(["Alpha", "Beta"], { trash: [0, 1] });
    const registry = await Registry.open({ clock: fixedClock("2026-11-09") });
    registries.push(registry);
    const restorePlan = vi.spyOn(registry, "restorePlan");
    render(withSync(<Shell registry={registry} clock={fixedClock("2026-11-09")} />));
    await settle();
    const main = document.querySelector("main.main");
    if (!(main instanceof HTMLElement)) throw new Error("no main");
    ["New plan", "Show an example plan", "Import plan…", "Join with a code", "Set up sync"].forEach((n) => expect(within(main).getByRole("button", { name: n })).toBeTruthy());
    expect(within(toolbar()).getByRole("button", { name: "Local only" })).toBeTruthy();
    expect(within(toolbar()).getByRole("button", { name: "Plans" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Plan" })).toBeNull();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    const nav = plans();
    if (nav === null) throw new Error("no Plans navigation");
    const trash = within(nav).getByRole("region", { name: "Trash" });
    expect(within(trash).getByText("Alpha")).toBeTruthy();
    expect(within(trash).getByText("Beta")).toBeTruthy();
    const beta = within(trash).getByText("Beta").closest("li");
    if (beta === null) throw new Error("no Beta entry");
    fireEvent.click(within(beta).getByRole("button", { name: "Restore" }));
    expect(restorePlan.mock.calls).toEqual([[s.ids[1]]]);
    expect(toastTexts()).toEqual(["Restored “Beta” from the Trash."]);
    await settle();
    const after = plans();
    if (after === null) throw new Error("the Plans sheet closed after Restore");
    expect(after.querySelector('[aria-current="page"]')?.textContent).toBe("Beta");
    expect(within(toolbar()).getByRole("button", { name: "Plan" })).toBeTruthy();
  });

  it("Plans → New plan closes the sheet and focuses the new plan's name in the heading", async () => {
    await seededStore(["Alpha"]);
    const registry = await Registry.open({ clock: fixedClock("2026-11-09") });
    registries.push(registry);
    render(withSync(<Shell registry={registry} clock={fixedClock("2026-11-09")} />));
    await settle();
    const opener = within(toolbar()).getByRole("button", { name: "Plans" });
    fireEvent.click(opener);
    const nav = plans();
    if (nav === null) throw new Error("no Plans navigation");
    const box = nav.querySelector(".sidebar-new");
    if (!(box instanceof HTMLElement)) throw new Error("no sidebar New plan");
    fireEvent.click(within(box).getByRole("button", { name: "New plan…" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "New plan" })).getByRole("button", { name: "Empty plan" }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    const name = document.querySelector('.plan-head h1 input[aria-label="Plan name"]');
    if (!(name instanceof HTMLInputElement)) throw new Error("no Plan name field in the heading");
    expect([name.value, document.activeElement === name, name.selectionStart, name.selectionEnd]).toEqual(["New plan", true, 0, "New plan".length]);
  });

  it("Plans → a plan closes the sheet and shows that plan", async () => {
    await seededStore(["Alpha", "Beta"]);
    const registry = await Registry.open({ clock: fixedClock("2026-11-09") });
    registries.push(registry);
    render(withSync(<Shell registry={registry} clock={fixedClock("2026-11-09")} />));
    await settle();
    const before = document.querySelector(".plan-head h1 input");
    if (!(before instanceof HTMLInputElement)) throw new Error("no plan open");
    const other = before.value === "Alpha" ? "Beta" : "Alpha";
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    const nav = plans();
    if (nav === null) throw new Error("no Plans navigation");
    fireEvent.click(within(nav).getByRole("button", { name: other }));
    await settle();
    expect(screen.queryByRole("dialog")).toBeNull();
    const after = document.querySelector(".plan-head h1 input");
    if (!(after instanceof HTMLInputElement)) throw new Error("no plan open");
    expect(after.value).toBe(other);
  });

  it("shows the update line in the Plans sheet only with an update store", async () => {
    const t = await made();
    const state: UpdateState = { k: "current", at: 0 };
    const updates: Updates = {
      state: () => state,
      subscribe: () => () => undefined,
      start: () => undefined,
      stop: () => undefined,
      check: () => Promise.reject(new Error("compact stub: check not used")),
      install: () => Promise.reject(new Error("compact stub: install not used")),
    };
    render(<UpdatesContext.Provider value={updates}>{withSync(shellFor(t).ui)}</UpdatesContext.Provider>);
    await settle();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    expect(screen.getByRole("dialog", { name: "Plans" }).querySelector(".update-line")).not.toBeNull();
    cleanup();
    render(<UpdatesContext.Provider value={null}>{withSync(shellFor(t).ui)}</UpdatesContext.Provider>);
    await settle();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plans" }));
    expect(screen.getByRole("dialog", { name: "Plans" }).querySelector(".update-line")).toBeNull();
    expect(document.querySelector(".update-line")).toBeNull();
  });
});

describe("Settings on a compact window", () => {
  const dialogs = (): (string | null)[] => screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"));

  it("opens Settings as the modal over the Plan sheet, closing the Plan sheet, and Close discards a draft", async () => {
    const t = await made();
    await shown(t);
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Plan" }));
    expect(within(planSheet()).queryByRole("button", { name: "Theme…" })).toBeNull();
    act(() => lastUi()[1]({ settings: "theme" }));
    expect(dialogs()).toEqual(["Theme"]);
    const modal = screen.getByRole("dialog", { name: "Theme" });
    expect([modal.getAttribute("aria-modal"), modal.hasAttribute("data-settings-modal")]).toEqual(["true", true]);
    expect(document.querySelector('[data-slot="panel"]')).toBeNull();
    const field = within(modal).getByRole("textbox", { name: "Accent hex" });
    fireEvent.change(field, { target: { value: "#335577" } });
    fireEvent.blur(field);
    fireEvent.click(within(modal).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(lastUi()[0].settings).toBeNull();
    expect(toastTexts()).toContain("Unsaved colours discarded.");
  });

  it("opens Settings at General as the modal from the toolbar's gear", async () => {
    const t = await made();
    await shown(t);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Settings" }));
    expect(lastUi()[0].settings).toBe("general");
    expect(dialogs()).toEqual(["General"]);
    expect(document.querySelector('[data-slot="panel"]')).toBeNull();
  });

  it("shows the Updates row in General only with an update store, holding the same update line", async () => {
    const t = await made();
    const state: UpdateState = { k: "current", at: 0 };
    const updates: Updates = {
      state: () => state,
      subscribe: () => () => undefined,
      start: () => undefined,
      stop: () => undefined,
      check: () => Promise.reject(new Error("compact stub: check not used")),
      install: () => Promise.reject(new Error("compact stub: install not used")),
    };
    render(<UpdatesContext.Provider value={updates}>{withSync(shellFor(t).ui)}</UpdatesContext.Provider>);
    await settle();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Settings" }));
    const modal = screen.getByRole("dialog", { name: "General" });
    expect(modal.querySelector('[data-settings-row="general.updates"] .update-line .update-status')?.textContent).toMatch(/^Up to date · checked /);
    cleanup();
    render(<UpdatesContext.Provider value={null}>{withSync(shellFor(t).ui)}</UpdatesContext.Provider>);
    await settle();
    fireEvent.click(within(toolbar()).getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("dialog", { name: "General" }).querySelector('[data-settings-row="general.updates"]')).toBeNull();
  });

  it("shows the sync panes inside Settings' Sync section, never a second dialog", async () => {
    const t = await made();
    await shown(t);
    act(() => lastUi()[1]({ settings: "sync" }));
    const modal = screen.getByRole("dialog", { name: "Sync" });
    act(() => {
      fireEvent.click(within(modal).getByRole("tab", { name: "Join with a code" }));
    });
    expect([lastUi()[0].settings, lastUi()[0].syncPane, lastUi()[0].dialog]).toEqual(["sync", "join", null]);
    expect(dialogs()).toEqual(["Sync"]);
    expect(modal.matches("[data-settings-modal]")).toBe(true);
    expect(within(modal).getByRole("tabpanel", { name: "Join with a code" }).getAttribute("data-settings-row")).toBe("sync.join");
  });

  it("shows Settings in place of a selected item's sheet and returns to it on Escape", async () => {
    const t = await made();
    await shown(t);
    act(() => lastUi()[1]({ selected: "t3" }));
    expect(dialogs()).toEqual(["Tracking: review results"]);
    act(() => lastUi()[1]({ settings: "theme" }));
    expect(dialogs()).toEqual(["Theme"]);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Theme" }), { key: "Escape" });
    expect(lastUi()[0].settings).toBeNull();
    expect(dialogs()).toEqual(["Tracking: review results"]);
  });

  it("is the Settings sheet on an iPad window below 700 pt", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 650 });
    window.dispatchEvent(new Event("resize"));
    const t = await made();
    render(withSync(shellFor(t, { device: { deviceId: "ipad", name: "iPad", platform: "ios" } }).ui));
    await settle();
    act(() => lastUi()[1]({ settings: "sync", settingsRoot: true }));
    const sheet = screen.getByRole("dialog", { name: "Settings" });
    expect([sheet.classList.contains("sheet"), sheet.hasAttribute("data-settings-modal")]).toEqual([true, false]);
    expect([...sheet.querySelectorAll<HTMLElement>("div.settings-root button.settings-root-row")].map((s) => s.dataset["section"])).toEqual(["general", "theme", "sync", "files", "overview", "people", "workflow", "working-time", "defaults", "baselines", "danger"]);
    act(() => lastUi()[1]({ settingsRoot: false }));
    expect([sheet.querySelector(".sheet-head .sheet-title")?.textContent, [...sheet.querySelectorAll<HTMLElement>("section.settings-page:not([hidden])")].map((s) => s.dataset["section"])]).toEqual(["Sync", ["sync"]]);
  });
});


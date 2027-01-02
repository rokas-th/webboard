import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { newItemIntent } from "../../actions/newItem";
import type { PlanId } from "../../domain/model";
import { clearToasts } from "../../design/ui/Toast";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import type { Template } from "../../store/templates";
import { CH_ZH } from "../../test/fixtures/calendars";
import { ANDROID_TABLET, IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { testSession, type SeedItem } from "../../test/session";
import { setScreen } from "../../test/setup";
import { seededStore, shellFor } from "../../test/shell";
import { emitFromRust, tauri } from "../../test/tauriMock";
import { namesOnDisk, savedTemplate, templatesOnDisk, type TemplateDisk } from "../../test/templates";
import { withSync } from "../../test/withSync";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const TODAY = "2026-11-09";

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Grind the blank", parent: "g", start: "2026-11-02", dur: 5, status: "done", progress: 100, note: "Check the grit." },
  { id: "b", name: "Polish the mirror", parent: "g", start: "2026-11-09", dur: 3, deps: [{ from: "a", type: "FS", lag: 0 }] },
];
const BARE: readonly SeedItem[] = [{ id: "a", name: "Pour the pier", start: "2026-11-02", dur: 2 }];

const registries: Registry[] = [];
const sessions: PlanSession[] = [];
const unstub = { run: (): void => undefined };

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  unstub.run();
  unstub.run = () => undefined;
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

const later = (id: string, name: string, seed: readonly SeedItem[] = SEED): Promise<Template> => savedTemplate(id, name, seed);

interface Opened {
  registry: Registry;
  ids: PlanId[];
  disk: TemplateDisk;
}

async function opened(templates: readonly unknown[] = [], o: { plans?: readonly string[]; platform?: Platform; file?: unknown } = {}): Promise<Opened> {
  const platform = o.platform ?? MAC;
  const names = o.plans ?? ["Alpha"];
  const { ids } = await seededStore(names);
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
  const disk = templatesOnDisk(templates);
  if (o.file !== undefined) disk.file = o.file;
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  const s = await registry.session(ids[0]);
  s.apply(newItemIntent(s.view(), TODAY, "task", "Pour the pier", { parent: null, after: null }));
  const [item] = s.view().plan.items.keys();
  s.note(item).insert(0, "Ask for dry weather.");
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  await settle();
  return { registry, ids, disk };
}

const nav = (): HTMLElement => screen.getByRole("navigation", { name: "Plans" });
const section = (): HTMLElement | null => within(nav()).queryByRole("region", { name: "Templates" });
const shownSection = (): HTMLElement => {
  const s = section();
  if (s === null) throw new Error("no Templates section");
  return s;
};
const rows = (): (string | null)[] => Array.from(shownSection().querySelectorAll(".entry-open")).map((b) => b.textContent);
const row = (name: string): HTMLElement => within(shownSection()).getByRole("button", { name });
const more = (name: string): HTMLElement => within(shownSection()).getByRole("button", { name: `Template menu for ${name}` });
const currentName = (): string | null | undefined => nav().querySelector('[aria-current="page"]')?.textContent;
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);
const undo = async (): Promise<void> => {
  const box = document.querySelector<HTMLElement>(".toasts");
  if (box === null) throw new Error("no toasts");
  fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
  await settle();
};
const dialog = (name: string): HTMLElement => screen.getByRole("dialog", { name });
const press = async (d: HTMLElement, name: string): Promise<void> => {
  fireEvent.click(within(d).getByRole("button", { name }));
  await settle();
};
const nameField = (d: HTMLElement): HTMLInputElement => within(d).getByLabelText<HTMLInputElement>("Name");
const typeName = (d: HTMLElement, value: string): void => {
  fireEvent.change(nameField(d), { target: { value } });
};
const planMenu = (): HTMLElement => {
  fireEvent.click(screen.getByRole("button", { name: "Plan menu" }));
  return screen.getByRole("menu", { name: "Plan" });
};
const SAVE = "Save as template";
const askSave = (): void => {
  fireEvent.click(within(planMenu()).getByRole("menuitem", { name: "Save as template…" }));
};
const choose = (name: string, item: string): void => {
  more(name).focus();
  fireEvent.click(more(name));
  fireEvent.click(screen.getByRole("menuitem", { name: item }));
};

describe("Save as template…", () => {
  it("follows Duplicate plan… in the plan menu", async () => {
    await opened();
    expect(within(planMenu()).getAllByRole("menuitem").slice(0, 3).map((b) => b.textContent)).toEqual(["Duplicate plan…", "Save as template…", "Export plan…"]);
  });

  it("shares one disabled line with Duplicate plan… in an empty plan", async () => {
    const t = await testSession([]);
    sessions.push(t.session);
    render(withSync(shellFor(t).ui));
    await settle();
    expect(within(planMenu()).getAllByRole("menuitem").slice(0, 2).map((b) => [b.textContent, b.hasAttribute("disabled")])).toEqual([
      ["This plan is empty", true],
      ["Export plan…", false],
    ]);
  });

  it("shows the approved field, words and buttons, with one close control and the name ready to type over", async () => {
    await opened();
    askSave();
    const d = dialog(SAVE);
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(within(d).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(nameField(d).value).toBe("Alpha template");
    expect(document.activeElement).toBe(nameField(d));
    expect([nameField(d).selectionStart, nameField(d).selectionEnd]).toEqual([0, "Alpha template".length]);
    expect(
      within(d).getByText(
        "A template keeps groups, tasks, lengths, order, links and notes. It leaves out people, progress and real dates; you pick a start date when you use it. It is kept on this device and is not in “Back up…”.",
      ),
    ).toBeTruthy();
    expect(Array.from(d.querySelectorAll(".modal-actions button")).map((b) => b.textContent)).toEqual(["Cancel", "Save"]);
  });

  it("writes the template with its notes, lists it, and Undo takes it out again", async () => {
    const { registry, disk } = await opened();
    expect(section()).toBeNull();
    askSave();
    typeName(dialog(SAVE), "  Pier run ");
    await press(dialog(SAVE), "Save");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect([namesOnDisk(disk), rows(), toasts()]).toEqual([["Pier run"], ["Pier run"], ["Template “Pier run” saved."]]);
    expect(JSON.stringify(disk.file)).toContain("Ask for dry weather.");
    expect(registry.plans().map((l) => l.name)).toEqual(["Alpha"]);
    await undo();
    expect([namesOnDisk(disk), section()]).toEqual([[], null]);
  });

  it("keeps the dialog and the name when the name is empty or the file cannot be written", async () => {
    const { disk } = await opened();
    askSave();
    typeName(dialog(SAVE), " ");
    await press(dialog(SAVE), "Save");
    expect(within(dialog(SAVE)).getByRole("alert").textContent).toBe(refusal.emptyName);
    disk.refuse = { code: "io", message: "The disk is full." };
    typeName(dialog(SAVE), "Pier run");
    expect(within(dialog(SAVE)).queryByRole("alert")).toBeNull();
    await press(dialog(SAVE), "Save");
    expect([within(dialog(SAVE)).getByRole("alert").textContent, nameField(dialog(SAVE)).value, section()]).toEqual(["The disk is full.", "Pier run", null]);
    disk.refuse = null;
    await press(dialog(SAVE), "Save");
    expect([screen.queryByRole("dialog"), rows()]).toEqual([null, ["Pier run"]]);
  });

  it("says why the templates could not be read instead of opening, and writes nothing", async () => {
    await opened([], { file: { v: 1, templates: "none" } });
    askSave();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toasts()).toEqual(["Templates could not be read: templates.json does not hold WebBoard templates: templates is not a list."]);
    expect(tauri.calls.some((c) => c.cmd === "templates_write")).toBe(false);
  });

  it("refuses a plan it cannot read whole before the dialog opens", async () => {
    const t = await testSession(BARE, { raw: { bad00000001: "nonsense" } });
    sessions.push(t.session);
    render(withSync(shellFor(t).ui));
    await settle();
    askSave();
    expect([screen.queryByRole("dialog"), toasts()]).toEqual([null, [refusal.copyUnreadable]]);
  });

  it("closes with a word when its plan is no longer open", async () => {
    const { registry, ids, disk } = await opened([], { plans: ["Alpha", "Beta"] });
    askSave();
    await act(async () => {
      registry.trashPlan(ids[0]);
    });
    await settle();
    expect([screen.queryByRole("dialog"), namesOnDisk(disk)]).toEqual([null, []]);
    expect(toasts()).toContain("“Alpha” is no longer open, so no template was saved.");
  });

  it("is in the palette with a plan open, beside one line for each template", async () => {
    await opened([await later("t1", "Mirror run"), await later("t2", "Dome run")]);
    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    const lines = screen.getAllByRole("option").map((o) => o.querySelector(".palette-label")?.textContent);
    expect(lines).toEqual(expect.arrayContaining(["Save as template…", "New plan from “Mirror run”…", "New plan from “Dome run”…"]));
    fireEvent.mouseDown(screen.getByRole("option", { name: /New plan from “Dome run”…/ }));
    expect(nameField(dialog("New plan from “Dome run”")).value).toBe("Dome run");
  });
});

describe("the Templates in the plan list", () => {
  it("stand after the plans, oldest first, and are left out while there are none", async () => {
    await opened([await later("t1", "Mirror run"), await later("t2", "Dome run")]);
    expect(rows()).toEqual(["Mirror run", "Dome run"]);
    expect(shownSection().querySelector(".group-title")?.textContent).toBe("Templates");
    expect(row("Mirror run").getAttribute("title")).toBe("New plan from this template");
    const list = nav().querySelector(".entries");
    if (list === null) throw new Error("no plans");
    expect(list.compareDocumentPosition(shownSection()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("start a plan with the template's name, a start a week ahead and only the notes to choose", async () => {
    await opened([await later("t1", "Mirror run")]);
    fireEvent.click(row("Mirror run"));
    const d = dialog("New plan from “Mirror run”");
    expect(within(d).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(nameField(d).value).toBe("Mirror run");
    expect(within(d).getByLabelText<HTMLInputElement>("Starts on").value).toBe("2026-11-16");
    expect(within(d).getByText("The new plan runs from 16 Nov 2026 to 25 Nov 2026. Task lengths in working days stay the same.")).toBeTruthy();
    expect(within(d).getAllByRole<HTMLInputElement>("checkbox").map((c) => [c.closest("label")?.textContent, c.checked])).toEqual([["Notes", true]]);
    expect(within(d).queryByText(/History, baselines/)).toBeNull();
    expect(Array.from(d.querySelectorAll(".modal-actions button")).map((b) => b.textContent)).toEqual(["Cancel", "Create"]);
  });

  it("create the plan with its notes, open it, and Undo goes back to the plan before", async () => {
    const { registry } = await opened([await later("t1", "Mirror run")], { plans: ["Alpha", "Beta"] });
    fireEvent.click(row("Mirror run"));
    typeName(dialog("New plan from “Mirror run”"), "MESA 1.0");
    await press(dialog("New plan from “Mirror run”"), "Create");
    expect([screen.queryByRole("dialog"), currentName(), toasts()]).toEqual([null, "MESA 1.0", ["Plan “MESA 1.0” created from the template."]]);
    const made = registry.plans().find((l) => l.name === "MESA 1.0");
    if (made === undefined) throw new Error("no new plan");
    const s = await registry.session(made.id);
    const items = [...s.view().plan.items.values()].sort((a, b) => a.name.localeCompare(b.name));
    expect(s.history().map((h) => h.label)).toEqual(["Created from the template “Mirror run”"]);
    expect(items.map((i) => [i.name, i.schedule?.start, i.schedule?.status, s.note(i.id).toString()])).toEqual([
      ["Grind the blank", "2026-11-16", "todo", "Check the grit."],
      ["Polish the mirror", "2026-11-23", "todo", ""],
      ["Site works", undefined, undefined, ""],
    ]);
    await undo();
    expect([currentName(), registry.plans().find((l) => l.id === made.id)?.trashed, rows()]).toEqual(["Alpha", true, ["Mirror run"]]);
  });

  it("leave the notes out when they are unticked, and offer no choice when there are none", async () => {
    const { registry } = await opened([await later("t1", "Mirror run"), await later("t2", "Pier run", BARE)]);
    fireEvent.click(row("Mirror run"));
    fireEvent.click(within(dialog("New plan from “Mirror run”")).getByRole("checkbox", { name: "Notes" }));
    await press(dialog("New plan from “Mirror run”"), "Create");
    const made = registry.plans().find((l) => l.name === "Mirror run");
    if (made === undefined) throw new Error("no new plan");
    const s = await registry.session(made.id);
    expect([...s.view().plan.items.keys()].map((id) => s.note(id).toString())).toEqual(["", "", ""]);
    fireEvent.click(row("Pier run"));
    expect(within(dialog("New plan from “Pier run”")).queryByRole("group", { name: "Take along" })).toBeNull();
  });

  it("have no start to choose without a date in the template", async () => {
    const { registry } = await opened([await later("t1", "Ideas", [{ id: "u", name: "Solar telescope" }])]);
    fireEvent.click(row("Ideas"));
    const d = dialog("New plan from “Ideas”");
    expect(within(d).queryByLabelText("Starts on")).toBeNull();
    expect(within(d).getByText("This template has no dates, so there is no start to choose.")).toBeTruthy();
    await press(d, "Create");
    expect(registry.plans().map((l) => l.name)).toContain("Ideas");
  });

  it("take the region of the template and load its holidays for the new dates", async () => {
    const { registry } = await opened([await savedTemplate("t1", "Mirror run", SEED, { calendar: CH_ZH })]);
    tauri.calls.length = 0;
    fireEvent.click(row("Mirror run"));
    await settle();
    expect(tauri.calls.filter((c) => c.cmd === "holidays_year")).not.toEqual([]);
    await press(dialog("New plan from “Mirror run”"), "Create");
    const made = registry.plans().find((l) => l.name === "Mirror run");
    if (made === undefined) throw new Error("no new plan");
    const { calendar } = (await registry.session(made.id)).view().plan;
    expect([calendar.region, [...calendar.holidays.keys()].includes(2026)]).toEqual([CH_ZH.region, true]);
  });

  it("say what is wrong with a template that cannot be read, before a dialog opens", async () => {
    await opened([{ ...(await later("t1", "Mirror run")), writes: "none" }]);
    fireEvent.click(row("Mirror run"));
    expect([screen.queryByRole("dialog"), toasts()]).toEqual([null, ["“Mirror run” cannot be read: its content is not a list"]]);
  });

  it("close the dialog with a word when its template is deleted meanwhile", async () => {
    const { registry } = await opened([await later("t1", "Mirror run")]);
    fireEvent.click(row("Mirror run"));
    await act(async () => {
      await registry.templates.remove("t1");
    });
    expect([screen.queryByRole("dialog"), toasts(), registry.plans()]).toEqual([null, ["The template was deleted, so no plan was created."], [expect.objectContaining({ name: "Alpha" })]]);
  });
});

describe("the menu of a template", () => {
  it("names the template and offers Rename… and Delete template, with a close control", async () => {
    await opened([await later("t1", "Mirror run")]);
    fireEvent.click(more("Mirror run"));
    expect(document.querySelector(".context-menu-heading")?.textContent).toBe("Mirror run");
    expect(document.querySelectorAll(".context-menu .menu-close")).toHaveLength(1);
    expect(screen.getAllByRole("menuitem").map((b) => b.textContent)).toEqual(["Rename…", "Delete template"]);
  });

  it("renames in a dialog, also to a name another template has, and gives the focus back", async () => {
    const { disk } = await opened([await later("t1", "Mirror run"), await later("t2", "Dome run")]);
    choose("Mirror run", "Rename…");
    const d = dialog("Rename template");
    expect(within(d).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect([nameField(d).value, document.activeElement === nameField(d)]).toEqual(["Mirror run", true]);
    expect(Array.from(d.querySelectorAll(".modal-actions button")).map((b) => b.textContent)).toEqual(["Cancel", "Rename"]);
    typeName(d, " ");
    await press(d, "Rename");
    expect(within(d).getByRole("alert").textContent).toBe(refusal.emptyName);
    typeName(d, "Dome run");
    await press(d, "Rename");
    expect([screen.queryByRole("dialog"), namesOnDisk(disk), rows()]).toEqual([null, ["Dome run", "Dome run"], ["Dome run", "Dome run"]]);
    expect(document.activeElement).toBe(within(shownSection()).getAllByRole("button", { name: "Template menu for Dome run" })[0]);
  });

  it("deletes at once, and Undo puts the template back in its place", async () => {
    const { registry, disk } = await opened([await later("t1", "Mirror run"), await later("t2", "Dome run"), await later("t3", "Night run")]);
    choose("Dome run", "Delete template");
    await settle();
    expect([rows(), toasts()]).toEqual([["Mirror run", "Night run"], ["Template “Dome run” deleted. No plan was changed."]]);
    await undo();
    expect([rows(), namesOnDisk(disk), registry.plans().map((l) => l.name)]).toEqual([["Mirror run", "Dome run", "Night run"], ["Mirror run", "Dome run", "Night run"], ["Alpha"]]);
  });

  it("keeps Undo of a deleted and of a saved template when another plan opens", async () => {
    const { disk } = await opened([await later("t1", "Mirror run"), await later("t2", "Dome run")], { plans: ["Alpha", "Beta"] });
    const openPlan = async (name: string): Promise<void> => {
      fireEvent.click(within(nav()).getByRole("button", { name }));
      await settle();
      expect(currentName()).toBe(name);
    };
    choose("Mirror run", "Delete template");
    await settle();
    await openPlan("Beta");
    expect([namesOnDisk(disk), toasts()]).toEqual([["Dome run"], ["Template “Mirror run” deleted. No plan was changed."]]);
    await undo();
    expect(namesOnDisk(disk)).toEqual(["Mirror run", "Dome run"]);
    await openPlan("Alpha");
    askSave();
    await press(dialog(SAVE), "Save");
    expect(namesOnDisk(disk)).toEqual(["Mirror run", "Dome run", "Alpha template"]);
    await openPlan("Beta");
    await undo();
    expect(namesOnDisk(disk)).toEqual(["Mirror run", "Dome run"]);
  });

  it("hands the focus to the next template, then to the one before, then to the new plan button", async () => {
    await opened([await later("t1", "Mirror run"), await later("t2", "Dome run"), await later("t3", "Night run")]);
    choose("Dome run", "Delete template");
    await settle();
    expect(document.activeElement).toBe(row("Night run"));
    choose("Night run", "Delete template");
    await settle();
    expect(document.activeElement).toBe(row("Mirror run"));
    choose("Mirror run", "Delete template");
    await settle();
    expect([section(), document.activeElement?.classList.contains("new-plan")]).toEqual([null, true]);
  });

  it("says why nothing was deleted when the file cannot be written", async () => {
    const { disk } = await opened([await later("t1", "Mirror run")]);
    disk.refuse = { code: "io", message: "The disk is full." };
    choose("Mirror run", "Delete template");
    await settle();
    expect([rows(), toasts()]).toEqual([["Mirror run"], ["The disk is full."]]);
  });

  it("is the system's own menu on an iPad", async () => {
    unstub.run = stubVisualViewport();
    await opened([await later("t1", "Mirror run")], { platform: IPAD });
    fireEvent.click(more("Mirror run"));
    await settle();
    const [shown] = tauri.calls.filter((c) => c.cmd === "menu_show");
    expect(shown.args).toMatchObject({ menu: { sections: [{ title: null, rows: [{ id: "rename", title: "Rename…" }, { id: "delete", title: "Delete template" }] }] } });
    expect(document.querySelector(".context-menu")).toBeNull();
  });
});

describe("New plan…", () => {
  const newPlan = (): HTMLElement => within(nav()).getByRole("button", { name: "New plan…" });
  const pop = (): HTMLElement => screen.getByRole("dialog", { name: "New plan" });
  const popRows = (): (string | null)[] => Array.from(pop().querySelectorAll("li button")).map((b) => b.textContent);
  const popRow = (name: string): HTMLElement => within(pop()).getByRole("button", { name });
  const openPop = (): void => {
    newPlan().focus();
    fireEvent.click(newPlan());
  };
  const key = (k: string, o: { shiftKey?: boolean } = {}): void => {
    fireEvent.keyDown(document.activeElement ?? document.body, { key: k, ...o });
  };

  it("opens a popover with an empty plan, each template and the open plan, and creates nothing by itself", async () => {
    const { registry } = await opened([await later("t1", "Mirror run"), await later("t2", "Dome run")]);
    const createPlan = vi.spyOn(registry, "createPlan");
    expect([newPlan().getAttribute("aria-haspopup"), newPlan().getAttribute("aria-expanded")]).toEqual(["dialog", "false"]);
    openPop();
    expect(popRows()).toEqual(["Empty plan", "From template: Mirror run", "From template: Dome run", "From this plan: Alpha"]);
    expect([within(pop()).getAllByRole("button", { name: "Close" }).length, newPlan().getAttribute("aria-expanded"), pop().hasAttribute("data-keys-off")]).toEqual([1, "true", true]);
    expect(within(pop()).getByRole("heading", { name: "New plan" })).toBeTruthy();
    fireEvent.click(within(pop()).getByRole("button", { name: "Close" }));
    expect([screen.queryByRole("dialog"), document.activeElement === newPlan(), createPlan.mock.calls]).toEqual([null, true, []]);
  });

  it("reads the same without templates, and leaves the open plan out while it has no item", async () => {
    await opened([], { plans: ["Alpha", "Beta"] });
    openPop();
    expect(popRows()).toEqual(["Empty plan", "From this plan: Alpha"]);
    key("Escape");
    fireEvent.click(within(nav()).getByRole("button", { name: "Beta" }));
    await settle();
    openPop();
    expect(popRows()).toEqual(["Empty plan"]);
  });

  it("creates and opens an empty plan with its name ready to type over", async () => {
    const { registry } = await opened([await later("t1", "Mirror run")]);
    const createPlan = vi.spyOn(registry, "createPlan");
    openPop();
    fireEvent.click(popRow("Empty plan"));
    expect(screen.queryByRole("dialog")).toBeNull();
    await settle();
    expect([createPlan.mock.calls, currentName(), document.activeElement?.getAttribute("aria-label")]).toEqual([[["New plan"]], "New plan", "Plan name"]);
  });

  it("opens the dialog of a template and of the open plan, and gives the focus back to the button", async () => {
    await opened([await later("t1", "Mirror run")]);
    openPop();
    fireEvent.click(popRow("From template: Mirror run"));
    expect(screen.getAllByRole("dialog")).toEqual([dialog("New plan from “Mirror run”")]);
    await press(dialog("New plan from “Mirror run”"), "Cancel");
    expect(document.activeElement).toBe(newPlan());
    openPop();
    fireEvent.click(popRow("From this plan: Alpha"));
    expect([screen.getAllByRole("dialog").length, nameField(dialog("Duplicate plan")).value]).toEqual([1, "Alpha copy"]);
    await press(dialog("Duplicate plan"), "Cancel");
    expect(document.activeElement).toBe(newPlan());
  });

  it("is worked with the keys: arrows between the rows, Tab to the ✕ and Escape back to the button", async () => {
    await opened([await later("t1", "Mirror run")]);
    openPop();
    expect(document.activeElement).toBe(popRow("Empty plan"));
    key("ArrowDown");
    expect(document.activeElement).toBe(popRow("From template: Mirror run"));
    key("End");
    expect(document.activeElement).toBe(popRow("From this plan: Alpha"));
    key("Tab");
    expect(document.activeElement).toBe(within(pop()).getByRole("button", { name: "Close" }));
    key("Tab");
    expect(document.activeElement).toBe(popRow("Empty plan"));
    key("Tab", { shiftKey: true });
    expect(document.activeElement).toBe(within(pop()).getByRole("button", { name: "Close" }));
    key("Escape");
    expect([screen.queryByRole("dialog"), document.activeElement === newPlan()]).toEqual([null, true]);
  });

  it("closes alone on Escape over the plan drawer, and takes the drawer with it once a row is picked", async () => {
    setScreen(834, 1194);
    await opened([await later("t1", "Mirror run")], { platform: ANDROID_TABLET });
    const toolbar = document.querySelector<HTMLElement>("header.toolbar");
    if (toolbar === null) throw new Error("no toolbar");
    const button = within(toolbar).getByRole("button", { name: "Plan list" });
    fireEvent.click(button);
    await settle();
    openPop();
    key("Escape");
    expect([screen.queryByRole("dialog", { name: "New plan" }), button.getAttribute("aria-expanded"), document.activeElement === newPlan()]).toEqual([null, "true", true]);
    openPop();
    fireEvent.click(popRow("From this plan: Alpha"));
    await settle();
    expect([button.getAttribute("aria-expanded"), nameField(dialog("Duplicate plan")).value]).toEqual(["false", "Alpha copy"]);
    await press(dialog("Duplicate plan"), "Cancel");
    expect(document.activeElement).toBe(button);
  });

  it("stands in the layer of the Plans sheet of a narrow window, over the sheet, and closes alone", async () => {
    setScreen(760, 900);
    await opened([await later("t1", "Mirror run")]);
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    await settle();
    openPop();
    const layer = dialog("Plans").closest(".overlay");
    if (layer === null) throw new Error("the Plans sheet has no overlay");
    const pop = dialog("New plan");
    expect([layer.contains(pop), dialog("Plans").contains(pop)]).toEqual([true, false]);
    fireEvent.click(within(pop).getByRole("button", { name: "Close" }));
    expect(screen.getAllByRole("dialog")).toEqual([dialog("Plans")]);
  });

  it("closes the Plans sheet of a narrow window once a row is picked", async () => {
    setScreen(760, 900);
    await opened([await later("t1", "Mirror run")]);
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    await settle();
    openPop();
    fireEvent.click(popRow("From template: Mirror run"));
    await settle();
    expect(screen.getAllByRole("dialog")).toEqual([dialog("New plan from “Mirror run”")]);
  });

  it("is the system's own menu on an iPad, with the same rows", async () => {
    unstub.run = stubVisualViewport();
    await opened([await later("t1", "Mirror run")], { platform: IPAD });
    expect(newPlan().getAttribute("aria-haspopup")).toBe("menu");
    fireEvent.click(newPlan());
    await settle();
    const [asked] = tauri.calls.filter((c) => c.cmd === "menu_show");
    expect(asked.args).toMatchObject({ menu: { sections: [{ title: null, rows: [{ title: "Empty plan" }, { title: "From template: Mirror run" }, { title: "From this plan: Alpha" }] }] } });
    expect(screen.queryByRole("dialog", { name: "New plan" })).toBeNull();
    const { token, sections } = (asked.args as { menu: { token: string; sections: { rows: { id: string }[] }[] } }).menu;
    act(() => {
      emitFromRust("menu-ended", { token });
      emitFromRust("menu-chosen", { token, id: sections[0].rows[1].id });
    });
    expect(nameField(dialog("New plan from “Mirror run”")).value).toBe("Mirror run");
  });

  it("stays New plan in the empty state, which creates at once", async () => {
    const template = await later("t1", "Mirror run");
    await seededStore([]);
    tauri.answers.device_info = () => ({ deviceId: "mac", platform: MAC.os });
    templatesOnDisk([template]);
    const registry = await Registry.open({ clock: fixedClock(TODAY) });
    registries.push(registry);
    render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
    await settle();
    const state = document.querySelector<HTMLElement>(".empty-state");
    if (state === null) throw new Error("no empty state");
    expect([state.firstElementChild?.querySelector("h2")?.textContent, state.firstElementChild?.querySelector("p")?.textContent]).toEqual([
      "No plan yet",
      "A plan holds your tasks, groups and milestones. You see it as a Timeline, a Board or a List.",
    ]);
    openPop();
    expect(popRows()).toEqual(["Empty plan", "From template: Mirror run"]);
    key("Escape");
    fireEvent.click(within(state).getByRole("button", { name: "New plan" }));
    await settle();
    expect(currentName()).toBe("New plan");
  });
});

describe("templates that cannot be read", () => {
  const BROKEN = { v: 1, templates: "none" };
  const REASON = "Templates could not be read: templates.json does not hold WebBoard templates: templates is not a list.";

  it("say so in the list, with Try again and Start a new list, which keeps the old file", async () => {
    const { disk } = await opened([], { file: BROKEN });
    const s = shownSection();
    expect([s.querySelector(".group-title")?.textContent, within(s).getByText(REASON).tagName, within(s).getByText("The old file is kept.").tagName]).toEqual(["Templates", "P", "P"]);
    expect(within(s).getAllByRole("button").map((b) => b.textContent)).toEqual(["Try again", "Start a new list"]);
    within(s).getByRole("button", { name: "Start a new list" }).focus();
    await press(s, "Start a new list");
    expect([section(), disk.aside, document.activeElement?.classList.contains("new-plan")]).toEqual([null, [BROKEN], true]);
  });

  it("are listed once Try again can read them", async () => {
    const list = [await later("t1", "Mirror run")];
    const { disk } = await opened([], { file: BROKEN });
    disk.file = { v: 1, templates: list };
    const again = within(shownSection()).getByRole("button", { name: "Try again" });
    again.focus();
    fireEvent.click(again);
    await settle();
    expect([rows(), document.activeElement === row("Mirror run")]).toEqual([["Mirror run"], true]);
  });

  it("offer no new list for a file from a newer WebBoard", async () => {
    await opened([], { file: { v: 2 } });
    const s = shownSection();
    expect(within(s).getByText("These templates were saved by a newer WebBoard. Update to use them.")).toBeTruthy();
    expect(within(s).getAllByRole("button").map((b) => b.textContent)).toEqual(["Try again"]);
  });
});

it("closes the plan drawer before the dialog of a template opens, and gives the focus back to its button", async () => {
  setScreen(834, 1194);
  await opened([await later("t1", "Mirror run")], { platform: IPAD });
  const button = within(document.querySelector<HTMLElement>("header.toolbar") ?? document.body).getByRole("button", { name: "Plan list" });
  fireEvent.click(button);
  await settle();
  const drawer = screen.getByRole("dialog", { name: "Plans" });
  row("Mirror run").focus();
  fireEvent.click(row("Mirror run"));
  await settle();
  expect([drawer.closest("[inert]") !== null || !drawer.isConnected, nameField(dialog("New plan from “Mirror run”")).value]).toEqual([true, "Mirror run"]);
  await press(dialog("New plan from “Mirror run”"), "Cancel");
  expect(document.activeElement).toBe(button);
});

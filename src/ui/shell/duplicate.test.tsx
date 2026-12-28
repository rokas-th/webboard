import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import type { PlanId } from "../../domain/model";
import { newItemIntent } from "../../actions/newItem";
import { clearToasts } from "../../design/ui/Toast";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import type { Platform } from "../../platform";
import { ANDROID_TABLET, IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { testSession } from "../../test/session";
import { seededStore, shellFor } from "../../test/shell";
import { emitFromRust, tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const TODAY = "2026-11-09";

const registries: Registry[] = [];
const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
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

const addTask = (s: PlanSession, name: string): void => {
  s.apply(newItemIntent(s.view(), TODAY, "task", name, { parent: null, after: null }));
};

async function opened(names: readonly string[], filled: readonly string[] = names, platform: Platform = MAC): Promise<{ registry: Registry; ids: PlanId[] }> {
  const { ids } = await seededStore(names);
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  await Promise.all(filled.map(async (n) => addTask(await registry.session(ids[names.indexOf(n)]), "Pour the pier")));
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  await settle();
  return { registry, ids };
}

const plans = (): HTMLElement => screen.getByRole("navigation", { name: "Plans" });
const currentName = (): string | null | undefined => plans().querySelector('[aria-current="page"]')?.textContent;
const toggle = (): HTMLElement => screen.getByRole("button", { name: "Plan menu" });
const menu = (): HTMLElement => screen.getByRole("menu", { name: "Plan" });
const copyDialog = (): HTMLElement => screen.getByRole("dialog", { name: "Duplicate plan" });
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);
const undo = (): HTMLElement | null => {
  const box = document.querySelector<HTMLElement>(".toasts");
  if (box === null) throw new Error("no toasts");
  return within(box).queryByRole("button", { name: "Undo" });
};
const undoNow = async (): Promise<void> => {
  const button = undo();
  if (button === null) throw new Error("the toast has no Undo");
  fireEvent.click(button);
  await settle();
};

const openCopy = (): void => {
  fireEvent.click(toggle());
  fireEvent.click(within(menu()).getByRole("menuitem", { name: "Duplicate plan…" }));
};
const create = async (): Promise<void> => {
  fireEvent.click(within(copyDialog()).getByRole("button", { name: "Duplicate" }));
  await settle();
};
const named = (r: Registry, name: string) => {
  const l = r.plans().find((x) => x.name === name);
  if (l === undefined) throw new Error(`no plan ${name}`);
  return l;
};

describe("Duplicate plan… in the plan menu", () => {
  it("comes first and takes the focus on opening", async () => {
    await opened(["Alpha"]);
    fireEvent.click(toggle());
    const rows = within(menu()).getAllByRole("menuitem");
    expect(rows.slice(0, 2).map((b) => b.textContent)).toEqual(["Duplicate plan…", "Save as template…"]);
    expect(document.activeElement).toBe(rows[0]);
  });

  it("is one disabled row in a plan without items, which the focus and the arrow keys pass over", async () => {
    await opened(["Alpha"], []);
    fireEvent.click(toggle());
    const rows = within(menu()).getAllByRole("menuitem");
    expect(rows.slice(0, 2).map((b) => [b.textContent, b.hasAttribute("disabled")])).toEqual([
      ["This plan is empty", true],
      ["Export plan…", false],
    ]);
    expect(document.activeElement).toBe(rows[1]);
    fireEvent.keyDown(rows[1], { key: "ArrowUp" });
    expect(document.activeElement).toBe(rows[rows.length - 1]);
    fireEvent.keyDown(rows[rows.length - 1], { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows[1]);
  });

  it("creates and opens the copy, and offers Undo while it is open", async () => {
    const { registry, ids } = await opened(["Alpha", "Beta"]);
    openCopy();
    expect(screen.queryByRole("menu")).toBeNull();
    await create();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(currentName()).toBe("Alpha copy");
    const copy = await registry.session(named(registry, "Alpha copy").id);
    expect([...copy.view().plan.items.values()].map((i) => i.name)).toEqual(["Pour the pier"]);
    expect(copy.history().map((h) => h.label)).toEqual(["Copied from “Alpha”"]);
    expect([toasts(), undo() !== null]).toEqual([["Plan “Alpha copy” created."], true]);
    expect(registry.plans().map((l) => l.id)).toEqual(expect.arrayContaining(ids));
  });

  it("puts the focus on the name of the copy, as New plan does", async () => {
    await opened(["Alpha", "Beta"]);
    openCopy();
    await create();
    const name = document.querySelector('.plan-head input[aria-label="Plan name"]');
    if (!(name instanceof HTMLInputElement)) throw new Error("no Plan name field in the heading");
    expect(name.value).toBe("Alpha copy");
    expect(document.activeElement).toBe(name);
    expect([name.selectionStart, name.selectionEnd]).toEqual([0, "Alpha copy".length]);
  });

  it("goes back to the plan before on Undo and keeps the copy in the Trash", async () => {
    const { registry } = await opened(["Alpha", "Beta", "Gamma"]);
    fireEvent.click(within(plans()).getByText("Beta"));
    await settle();
    openCopy();
    await create();
    expect(currentName()).toBe("Beta copy");
    await undoNow();
    expect(currentName()).toBe("Beta");
    expect(named(registry, "Beta copy").trashed).toBe(true);
    expect(toasts()).toEqual(["Moved “Beta copy” to the Trash. Restore it from the Trash."]);
  });

  it("stays on the copy when the Undo is refused", async () => {
    const { registry } = await opened(["Alpha"]);
    openCopy();
    await create();
    vi.spyOn(registry, "trashPlan").mockImplementation(() => {
      throw new AppError("store.io", "The disk is full.");
    });
    await undoNow();
    expect([currentName(), toasts()]).toEqual(["Alpha copy", ["The disk is full."]]);
  });

  it("opens no trashed plan on Undo", async () => {
    const { registry, ids } = await opened(["Alpha", "Beta"]);
    openCopy();
    await create();
    act(() => registry.trashPlan(ids[0]));
    await undoNow();
    expect(currentName()).toBe("Beta");
  });

  it("loses the Undo once another plan is opened", async () => {
    await opened(["Alpha", "Beta"]);
    openCopy();
    await create();
    fireEvent.click(within(plans()).getByText("Beta"));
    await settle();
    expect(undo()).toBeNull();
  });

  it("announces nothing for a copy that could not be opened", async () => {
    const { registry } = await opened(["Alpha"]);
    openCopy();
    const real = registry.session.bind(registry);
    const failed = new AppError("store.io", "Could not read the plan: disk error.");
    const createReal = registry.createPlanFrom.bind(registry);
    vi.spyOn(registry, "createPlanFrom").mockImplementation(async (r) => {
      await createReal(r);
      vi.spyOn(registry, "session").mockImplementation((id) => (id === r.planId ? Promise.reject(failed) : real(id)));
      vi.spyOn(registry, "failures").mockReturnValue(new Map([[r.planId, failed]]));
      return r.planId;
    });
    await create();
    expect(toasts()).toEqual([]);
  });

  it("keeps the plan's keys quiet under the dialog and gives the focus back to the menu button", async () => {
    const { registry, ids } = await opened(["Alpha"]);
    openCopy();
    const before = (await registry.session(ids[0])).view().plan;
    fireEvent.keyDown(copyDialog(), { key: "n" });
    fireEvent.keyDown(copyDialog(), { key: "2" });
    expect((await registry.session(ids[0])).view().plan).toBe(before);
    expect(document.querySelector('[data-slot="timeline"]')).not.toBeNull();
    fireEvent.keyDown(copyDialog(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(document.activeElement).toBe(toggle());
  });

  it("refuses a plan it cannot read whole before any dialog opens", async () => {
    const t = await testSession([{ id: "a", name: "Pour the pier", start: "2026-11-10" }], { raw: { bad00000001: "nonsense" } });
    sessions.push(t.session);
    render(withSync(shellFor(t).ui));
    await settle();
    openCopy();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toasts()).toEqual([refusal.copyUnreadable]);
  });

  it("opens the same dialog from the palette", async () => {
    await opened(["Alpha"]);
    fireEvent.keyDown(document.body, { key: "k", metaKey: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Command" }), { target: { value: "Duplicate plan" } });
    fireEvent.keyDown(screen.getByRole("combobox", { name: "Command" }), { key: "Enter" });
    await settle();
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Duplicate plan"]);
  });

  it("opens from the menu of an Android tablet", async () => {
    await opened(["Alpha"], ["Alpha"], ANDROID_TABLET);
    openCopy();
    expect(document.activeElement).toBe(copyDialog());
  });

  it("opens from the native menu of an iPad", async () => {
    const unstub = stubVisualViewport();
    try {
      await opened(["Alpha"], ["Alpha"], IPAD);
      fireEvent.click(toggle());
      await settle();
      const asked = tauri.calls.filter((c) => c.cmd === "menu_show").map((c) => (c.args as { menu: { token: string } }).menu.token);
      act(() => {
        emitFromRust("menu-ended", { token: asked[0] });
        emitFromRust("menu-chosen", { token: asked[0], id: "duplicate" });
      });
      expect(copyDialog()).toBeTruthy();
    } finally {
      unstub();
    }
  });
});

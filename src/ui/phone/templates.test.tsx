import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newItemIntent } from "../../actions/newItem";
import { clearToasts } from "../../design/ui/Toast";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { resetTabBar } from "../../services/tabBar";
import { Registry } from "../../store/registry";
import { startOnList } from "../../test/phone";
import { ANDROID_PHONE, IPHONE, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import type { SeedItem } from "../../test/session";
import { setScreen } from "../../test/setup";
import { seededStore } from "../../test/shell";
import { tauri } from "../../test/tauriMock";
import { namesOnDisk, savedTemplate, templatesOnDisk, type TemplateDisk } from "../../test/templates";
import { withSync } from "../../test/withSync";
import { Shell } from "../shell/Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const TODAY = "2026-11-09";
const SEED: readonly SeedItem[] = [{ id: "a", name: "Grind the blank", start: "2026-11-02", dur: 5, note: "Check the grit." }];

const registries: Registry[] = [];
let unstub = (): void => undefined;

beforeEach(() => {
  window.localStorage.clear();
  startOnList();
  setScreen(390, 844);
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  clearToasts();
  resetTabBar();
  vi.resetAllMocks();
  vi.restoreAllMocks();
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

async function opened(platform: Platform, names: readonly string[]): Promise<{ registry: Registry; disk: TemplateDisk }> {
  const list = await Promise.all(names.map((n, i) => savedTemplate(`t${i}`, n, SEED)));
  const { ids } = await seededStore(["Alpha"]);
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
  const disk = templatesOnDisk(list);
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  const s = await registry.session(ids[0]);
  s.apply(newItemIntent(s.view(), TODAY, "task", "Pour the pier", { parent: null, after: null }));
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  await settle();
  return { registry, disk };
}

const plansButton = (): HTMLElement => screen.getByRole("button", { name: "Plans" });
const plansSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Plans" });
const openPlans = (): void => {
  plansButton().focus();
  fireEvent.click(plansButton());
};
const section = (): HTMLElement | null => within(plansSheet()).queryByRole("region", { name: "Templates" });
const shownName = (): string | null | undefined => document.querySelector(".phone-plan-name")?.textContent;
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);
const pressIn = async (d: HTMLElement, name: string): Promise<void> => {
  fireEvent.click(within(d).getByRole("button", { name }));
  await settle();
};

describe.each([
  ["a narrow window on a computer", MAC],
  ["an iPhone", IPHONE],
  ["an Android phone", ANDROID_PHONE],
])("templates on %s", (_name, platform) => {
  it("are saved from the Plan sheet in one sheet with one close control, and listed in Plans", async () => {
    const { disk } = await opened(platform, []);
    openPlans();
    expect(section()).toBeNull();
    fireEvent.click(within(plansSheet()).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    await pressIn(screen.getByRole("dialog", { name: "Plan" }), "Save as template…");
    const sheet = screen.getByRole("dialog", { name: "Save as template" });
    expect(screen.getAllByRole("dialog")).toEqual([sheet]);
    expect([sheet.classList.contains("sheet"), within(sheet).getAllByRole("button", { name: "Close" }).length]).toEqual([true, 1]);
    await pressIn(sheet, "Save");
    expect([screen.queryAllByRole("dialog"), namesOnDisk(disk), toasts()]).toEqual([[], ["Alpha template"], ["Template “Alpha template” saved."]]);
    openPlans();
    expect(section()?.querySelector(".entry-name")?.textContent).toBe("Alpha template");
  });

  it("start a plan from the Plans sheet, which closes first", async () => {
    const { registry } = await opened(platform, ["Mirror run"]);
    openPlans();
    await pressIn(plansSheet(), "Mirror run");
    const sheet = screen.getByRole("dialog", { name: "New plan from “Mirror run”" });
    expect([screen.getAllByRole("dialog"), sheet.classList.contains("sheet")]).toEqual([[sheet], true]);
    await pressIn(sheet, "Cancel");
    expect(document.activeElement).toBe(plansButton());
    openPlans();
    await pressIn(plansSheet(), "Mirror run");
    await pressIn(screen.getByRole("dialog", { name: "New plan from “Mirror run”" }), "Create");
    expect([shownName(), toasts(), registry.plans().length]).toEqual(["Mirror run", ["Plan “Mirror run” created from the template."], 2]);
  });
});

it("renames a template in a sheet over the Plans sheet, and Escape closes only the upper one", async () => {
  const { disk } = await opened(MAC, ["Mirror run"]);
  openPlans();
  const rename = (): HTMLElement => {
    fireEvent.click(within(plansSheet()).getByRole("button", { name: "Template menu for Mirror run" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    return screen.getByRole("dialog", { name: "Rename template" });
  };
  const first = rename();
  expect(first.classList.contains("sheet")).toBe(true);
  fireEvent.keyDown(within(first).getByLabelText("Name"), { key: "Escape" });
  expect(screen.getAllByRole("dialog")).toEqual([plansSheet()]);
  const again = rename();
  fireEvent.change(within(again).getByLabelText("Name"), { target: { value: "Dome run" } });
  await pressIn(again, "Rename");
  expect([screen.getAllByRole("dialog"), namesOnDisk(disk)]).toEqual([[plansSheet()], ["Dome run"]]);
});

it("hands the focus in the Plans sheet to New plan after the last template is deleted", async () => {
  await opened(MAC, ["Mirror run"]);
  openPlans();
  const more = within(plansSheet()).getByRole("button", { name: "Template menu for Mirror run" });
  more.focus();
  fireEvent.click(more);
  fireEvent.click(screen.getByRole("menuitem", { name: "Delete template" }));
  await settle();
  expect([section(), document.activeElement]).toEqual([null, within(plansSheet()).getByRole("button", { name: "New plan" })]);
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { newItemIntent } from "../../actions/newItem";
import type { PlanId } from "../../domain/model";
import { clearToasts } from "../../design/ui/Toast";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { resetTabBar } from "../../services/tabBar";
import { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { ANDROID_PHONE, IPHONE, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { startOnList } from "../../test/phone";
import { testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { seededStore, shellFor } from "../../test/shell";
import { tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { Shell } from "../shell/Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const TODAY = "2026-11-09";

const registries: Registry[] = [];
const sessions: PlanSession[] = [];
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

async function opened(names: readonly string[], platform: Platform, filled = true): Promise<{ registry: Registry; ids: PlanId[] }> {
  const { ids } = await seededStore(names);
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  if (filled) {
    const s = await registry.session(ids[0]);
    s.apply(newItemIntent(s.view(), TODAY, "task", "Pour the pier", { parent: null, after: null }));
  }
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  await settle();
  return { registry, ids };
}

const more = (): HTMLElement => screen.getByRole("button", { name: "Plan" });
const planSheet = (): HTMLElement => screen.getByRole("dialog", { name: "Plan" });
const copySheet = (): HTMLElement => screen.getByRole("dialog", { name: "Duplicate plan" });
const shownName = (): string | null | undefined => document.querySelector(".phone-plan-name")?.textContent;
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);
const openCopy = (): void => {
  more().focus();
  fireEvent.click(more());
  fireEvent.click(within(planSheet()).getByRole("button", { name: "Duplicate plan…" }));
};

describe.each([
  ["a narrow window on a computer", MAC],
  ["an iPhone", IPHONE],
  ["an Android phone", ANDROID_PHONE],
])("Duplicate plan… on %s", (_name, platform) => {
  it("stands before Export plan… in the Plan sheet", async () => {
    await opened(["Alpha"], platform);
    fireEvent.click(more());
    const file = within(planSheet()).getByRole("button", { name: "Export plan…" }).parentElement;
    expect(Array.from(file?.querySelectorAll("button") ?? []).map((b) => b.textContent)).toEqual(["Duplicate plan…", "Save as template…", "Export plan…", "Import plan…"]);
  });

  it("is left out of a plan without items", async () => {
    await opened(["Alpha"], platform, false);
    fireEvent.click(more());
    expect(within(planSheet()).queryByRole("button", { name: /Duplicate plan…|Save as template…/ })).toBeNull();
    expect(within(planSheet()).getByRole("button", { name: "Export plan…" })).toBeTruthy();
  });

  it("closes the Plan sheet and opens one sheet with one close control", async () => {
    await opened(["Alpha"], platform);
    openCopy();
    expect(screen.getAllByRole("dialog")).toEqual([copySheet()]);
    expect(copySheet().classList.contains("sheet")).toBe(true);
    expect(copySheet().querySelector(".sheet-title")?.textContent).toBe("Duplicate plan");
    fireEvent.click(within(copySheet()).getByRole("button", { name: "Close" }));
    expect(screen.queryAllByRole("dialog")).toEqual([]);
    expect(document.activeElement).toBe(more());
  });

  it("creates and opens the copy, and Undo goes back to the plan before", async () => {
    const { registry } = await opened(["Alpha", "Beta"], platform);
    openCopy();
    fireEvent.click(within(copySheet()).getByRole("button", { name: "Duplicate" }));
    await settle();
    expect(screen.queryAllByRole("dialog")).toEqual([]);
    expect([shownName(), toasts()]).toEqual(["Alpha copy", ["Plan “Alpha copy” created."]]);
    const box = document.querySelector<HTMLElement>(".toasts");
    if (box === null) throw new Error("no toasts");
    fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
    await settle();
    expect(shownName()).toBe("Alpha");
    expect(registry.plans().find((l) => l.name === "Alpha copy")?.trashed).toBe(true);
  });
});

it("refuses a plan it cannot read whole before the sheet opens", async () => {
  const t = await testSession([{ id: "a", name: "Pour the pier", start: "2026-11-10" }], { raw: { bad00000001: "nonsense" } });
  sessions.push(t.session);
  render(withSync(shellFor(t).ui));
  await settle();
  openCopy();
  expect(screen.queryAllByRole("dialog")).toEqual([]);
  expect(toasts()).toEqual([refusal.copyUnreadable]);
});

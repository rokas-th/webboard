import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { newItemIntent } from "../actions/newItem";
import { clearToasts } from "../design/ui/Toast";
import type { ItemId } from "../domain/model";
import { childrenOf as projected } from "../plan/project";
import type { PlanSession } from "../store/session";
import { readListPrefs, writeListPrefs, type ListPrefs } from "../ui/list/prefs";
import { Shell } from "../ui/shell/Shell";
import { PLACE_KEY, useUi, type UiState, type ViewKind } from "../ui/state";
import { phoneRegistry } from "./phone";
import { ANDROID_PHONE, MAC, setPlatform, stubVisualViewport } from "./platform";
import { fs, TEST_PLAN, testSession, type SeedItem, type TestSession } from "./session";
import { setScreen } from "./setup";
import { shellFor } from "./shell";
import { resetTauri, tauri } from "./tauriMock";
import { withSync } from "./withSync";

export const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Pour footings", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "b", name: "Raise walls", parent: "g", start: "2026-11-12", dur: 2 },
  { id: "m", name: "Dome set", kind: "milestone", parent: "g", start: "2026-11-16", dur: 0, deps: [fs("b")] },
  { id: "c", name: "Order glass", start: "2026-11-16", dur: 1 },
];

const sessions: PlanSession[] = [];
const registries: { close(): Promise<void> }[] = [];
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
let unstub = (): void => undefined;

export const eachRowTest = (): void => {
  beforeEach(() => {
    window.localStorage.clear();
    resetTauri({});
    unstub = stubVisualViewport();
    Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 700 });
  });

  afterEach(async () => {
    vi.useRealTimers();
    unstub();
    cleanup();
    clearToasts();
    vi.resetAllMocks();
    vi.restoreAllMocks();
    vi.mocked(useUi).mockClear();
    if (clientHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
    else Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
    await Promise.all(registries.splice(0).map((r) => r.close()));
    await Promise.all(sessions.splice(0).map((s) => s.close()));
    window.localStorage.clear();
  });
};

export const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

export const planned = async (view: ViewKind, seed: readonly SeedItem[]): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view, zoom: "W" }));
  return t;
};

export const wide = async (view: ViewKind, seed: readonly SeedItem[] = SEED): Promise<TestSession> => {
  setPlatform(MAC);
  const t = await planned(view, seed);
  render(withSync(shellFor(t).ui));
  await settle();
  return t;
};

export const phone = async (view: ViewKind): Promise<TestSession> => {
  setPlatform(ANDROID_PHONE);
  act(() => setScreen(412, 915));
  const t = await planned(view, SEED);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: "android" });
  const registry = await phoneRegistry(t);
  registries.push(registry);
  render(withSync(<Shell registry={registry} clock={t.clock} />));
  await settle();
  return t;
};

export const uiNow = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value[0];
};

export const one = (sel: string): HTMLElement => {
  const el = document.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error(`no ${sel}`);
  return el;
};

export const ROW: Readonly<Record<"list" | "timeline", (id: ItemId) => HTMLElement>> = {
  list: (id) => one(`tr[data-lrow="${id}"]`),
  timeline: (id) => one(`.tl-row[data-row="${id}"]`),
};

export const prow = (id: ItemId): HTMLElement => one(`li[data-lrow="${id}"] .prow`);

export const ask = (el: HTMLElement): boolean => fireEvent.contextMenu(el, { clientX: 200, clientY: 150 });

export const rows = (): (string | null)[] => [...document.querySelectorAll(".context-menu-row")].map((r) => r.textContent);

export const choose = (name: string): void => {
  const found = [...document.querySelectorAll<HTMLElement>(".context-menu-row")].find((r) => r.textContent === name);
  if (found === undefined) throw new Error(`no row ${name} among ${rows().join(", ")}`);
  fireEvent.click(found, { detail: 0 });
};

export const arrange = (patch: Partial<ListPrefs>): void => act(() => writeListPrefs(window.localStorage, TEST_PLAN, { ...readListPrefs(window.localStorage, TEST_PLAN), ...patch }));

export const childrenOf = (t: TestSession, parent: ItemId | null): ItemId[] =>
  projected(t.session.view().plan, parent)
    .filter((i) => !i.trashed)
    .map((i) => i.id);

export const undo = (): void => void fireEvent.click(within(one(".toast-offer")).getByRole("button", { name: "Undo" }));

export const finger = (el: Element, kind: "down" | "move" | "up", x = 60, y = 60, pointerId = 1): void => {
  const init = { clientX: x, clientY: y, button: 0, pointerId, pointerType: "touch", isPrimary: pointerId === 1 };
  act(() => {
    if (kind === "down") fireEvent.pointerDown(el, init);
    else if (kind === "move") fireEvent.pointerMove(el, init);
    else fireEvent.pointerUp(el, init);
  });
};

export const hold = (ms = 500): void => act(() => void vi.advanceTimersByTime(ms));

export const made = (t: TestSession, kind: "task" | "group"): ItemId => {
  const before = new Set(t.session.view().plan.items.keys());
  act(() => {
    const now = t.session.view();
    t.session.apply(newItemIntent(now, now.today, kind, "Fresh", { parent: null, after: null }));
  });
  const id = [...t.session.view().plan.items.keys()].find((x) => !before.has(x));
  if (id === undefined) throw new Error("nothing was made");
  return id;
};

export const toasts = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((e) => e.textContent);

export const undoInPlan = (t: TestSession): void => {
  act(() => {
    t.session.undo();
    clearToasts();
  });
};

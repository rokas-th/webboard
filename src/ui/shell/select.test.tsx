import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { ItemId } from "../../domain/model";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { seedPanesClosed } from "../../test/panes";
import { setPlatform, IPAD } from "../../test/platform";
import { testSession, type SeedItem, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import type { PaneKey } from "../../design/ui/panes";
import { PLACE_KEY, useUi, type UiState } from "../state";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Pour footings", parent: "g", start: "2026-11-10", dur: 2 },
  { id: "b", name: "Raise walls", parent: "g", start: "2026-11-12", dur: 2 },
  { id: "c", name: "Order glass", start: "2026-11-16", dur: 1 },
  { id: "u", name: "Plan opening", horizon: "next" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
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

const shown = async (o: { seed?: readonly SeedItem[]; closed?: readonly PaneKey[]; view?: string; ipad?: boolean } = {}): Promise<TestSession> => {
  const t = await testSession(o.seed ?? SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: o.view ?? "list", zoom: "W" }));
  if (o.closed !== undefined) seedPanesClosed(o.closed);
  render(withSync(shellFor(t, o.ipad === true ? { device: { deviceId: "mac", name: "iPad", platform: "ios" } } : undefined).ui));
  await settle();
  return t;
};

const uiValue = (): [UiState, (patch: Partial<UiState>) => void] => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const uiNow = (): UiState => uiValue()[0];

const setUiNow = (patch: Partial<UiState>): void => act(() => uiValue()[1](patch));

const pick = (...ids: ItemId[]): void => setUiNow({ picked: new Set(ids), pickAnchor: ids[ids.length - 1] ?? null });

const picked = (): ItemId[] => [...uiNow().picked].sort();

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const panelTitle = (): string | null | undefined => document.querySelector("#inspector .panel h2")?.textContent;

const otherDevice = async (t: TestSession, items: readonly ItemId[]): Promise<void> => {
  const p = await t.peer("iphone");
  sessions.push(p.session);
  act(() => {
    p.session.apply({ t: "trash", items });
    p.sync();
  });
};

describe("a selection of several tasks", () => {
  it("shows the plan in the inspector", async () => {
    await shown();
    setUiNow({ selected: "a" });
    expect(panelTitle()).not.toBe("Plan");
    pick("a", "b");
    expect([uiNow().selected, panelTitle()]).toEqual([null, "Plan"]);
  });

  it("loses what a search hides, keeps the rest, and gets nothing back when the search is cleared", async () => {
    await shown();
    pick("a", "b", "c");
    setUiNow({ query: "site works" });
    expect(picked()).toEqual(["a", "b"]);
    setUiNow({ query: "" });
    expect(picked()).toEqual(["a", "b"]);
  });

  it("opens no closed inspector when a search leaves one", async () => {
    await shown({ closed: ["inspector"] });
    pick("a", "b");
    setUiNow({ query: "footings" });
    expect([picked(), uiNow().selected]).toEqual([[], "a"]);
    expect(document.querySelector("#inspector")).toBeNull();
  });

  it("stays when the inspector drawer closes", async () => {
    setPlatform(IPAD);
    setScreen(834, 1194);
    await shown({ ipad: true });
    pick("a", "b");
    const toggle = screen.getByRole("button", { name: "Inspector" });
    fireEvent.click(toggle);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Inspector" })).getByRole("button", { name: "Close" }));
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(picked()).toEqual(["a", "b"]);
  });

  it("ends, with select mode, in a view that cannot pick yet and when the plan turns read-only", async () => {
    const t = await shown();
    pick("a", "b");
    setUiNow({ selecting: true });
    setUiNow({ view: "timeline" });
    expect([picked(), uiNow().selecting]).toEqual([[], false]);
    setUiNow({ view: "list" });
    pick("a", "b");
    setUiNow({ selecting: true });
    act(() => t.session.setReadOnly(READ_ONLY));
    expect([picked(), uiNow().selecting]).toEqual([[], false]);
  });

  it("steps on from the last picked row", async () => {
    await shown();
    pick("a", "b");
    fireEvent.keyDown(document.body, { key: "j", code: "KeyJ" });
    expect([picked(), uiNow().selected]).toEqual([[], "c"]);
  });
});

describe("picked tasks another device trashed", () => {
  it("leave the set with one toast", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    await otherDevice(t, ["a", "c"]);
    expect(picked()).toEqual(["b", "u"]);
    expect(toastTexts()).toEqual(["2 selected tasks were moved to the Trash on another device. Restore them from the Trash."]);
  });

  it("name the one group that took them", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    await otherDevice(t, ["g"]);
    expect(picked()).toEqual(["c", "u"]);
    expect(toastTexts()).toEqual(["“Site works” was moved to the Trash on iPhone. Restore it from the Trash."]);
  });

  it("say nothing when this device trashed them", async () => {
    const t = await shown();
    pick("a", "b", "c", "u");
    act(() => {
      t.session.apply({ t: "trash", items: ["a", "b"] });
    });
    expect(picked()).toEqual(["c", "u"]);
    expect(toastTexts()).toEqual([]);
  });
});

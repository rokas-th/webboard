import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanId } from "../../domain/model";
import type { Platform } from "../../platform";
import { AppError } from "../../services/ipc";
import type { PlanListing, Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { seedPanesClosed } from "../../test/panes";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, IPHONE, LINUX, MAC, WINDOWS, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { PLACE_KEY } from "../state";
import type { PaneKey } from "../../design/ui/panes";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];
const PICKED = "Tracking: review results";

const DEVICES: Readonly<Record<Platform["os"], Partial<Registry>>> = {
  macos: {},
  linux: { device: { deviceId: "pc", name: "PC", platform: "linux" } },
  windows: { device: { deviceId: "pc", name: "PC", platform: "windows" } },
  ios: { device: { deviceId: "ipad", name: "iPad", platform: "ios" } },
  android: { device: { deviceId: "tablet", name: "Android tablet", platform: "android" } },
};

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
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

interface Start {
  platform?: Platform;
  size?: readonly [number, number];
  closed?: readonly PaneKey[];
  place?: object;
  over?: (t: TestSession) => Partial<Registry>;
}

const shown = async (o: Start = {}): Promise<TestSession> => {
  const platform = o.platform ?? MAC;
  const size = o.size ?? [1440, 900];
  setPlatform(platform);
  setScreen(size[0], size[1]);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "timeline", zoom: "W", ...o.place }));
  seedPanesClosed(o.closed ?? ["outline"]);
  render(withSync(shellFor(t, { ...DEVICES[platform.os], ...(o.over === undefined ? {} : o.over(t)) }).ui));
  await settle();
  return t;
};

const bar = (): HTMLElement => {
  const el = document.querySelector("header.toolbar");
  if (!(el instanceof HTMLElement)) throw new Error("no toolbar");
  return el;
};

const host = (side: "list" | "inspector"): HTMLElement | null => document.querySelector<HTMLElement>(`[data-pane-edge-host="${side}"]`);

const hostOf = (side: "list" | "inspector"): HTMLElement => {
  const el = host(side);
  if (el === null) throw new Error(`no ${side} edge host`);
  return el;
};

const edge = (side: "list" | "inspector"): HTMLElement => screen.getByRole("button", { name: side === "list" ? "Plan list" : "Inspector" });

const chevron = (button: HTMLElement): string | null => button.querySelector("svg path")?.getAttribute("d") ?? null;

const LEFT = "M6.75 1.5 3.25 5l3.5 3.5";
const RIGHT = "M3.25 1.5 6.75 5l-3.5 3.5";

const press = (target: Element, key: string, o: { meta?: boolean; ctrl?: boolean } = {}): void => {
  fireEvent.keyDown(target, { key, metaKey: o.meta ?? false, ctrlKey: o.ctrl ?? false });
};

const startKids = (): string[] => {
  const start = bar().querySelector(".toolbar-start");
  if (start === null) throw new Error("no .toolbar-start");
  return Array.from(start.children).map((el) =>
    el.classList.contains("brand") ? "brand" : el.classList.contains("sync-chip") ? "sync" : (el.getAttribute("aria-label") ?? el.textContent ?? ""),
  );
};

describe("the pane edge buttons on macOS and Linux", () => {
  it.each([
    ["the Mac", MAC],
    ["Linux", LINUX],
    ["Windows", WINDOWS],
  ] as const)("leave no pane toggle in the toolbar on %s", async (_name, platform) => {
    await shown({ platform });
    expect(within(bar()).queryByRole("button", { name: "Plan list" })).toBeNull();
    expect(within(bar()).queryByRole("button", { name: "Inspector" })).toBeNull();
    expect(document.querySelectorAll(".pane-edge")).toHaveLength(2);
  });

  it.each([
    ["the Mac", MAC, "⌘B", "⌥⌘I"],
    ["Linux", LINUX, "Ctrl B", "Ctrl Alt I"],
    ["Windows", WINDOWS, "Ctrl B", "Ctrl Alt I"],
  ] as const)("give each side one named, expanded, controlling and titled button on %s", async (_name, platform, listKey, inspectorKey) => {
    await shown({ platform });
    const list = edge("list");
    const inspector = edge("inspector");
    expect([list.className, list.dataset.paneEdge, list.getAttribute("aria-expanded"), list.getAttribute("aria-controls"), list.title]).toEqual([
      "pane-edge",
      "list",
      "true",
      "plan-list",
      `Hide the plan list (${listKey})`,
    ]);
    expect([inspector.className, inspector.dataset.paneEdge, inspector.getAttribute("aria-expanded"), inspector.getAttribute("aria-controls"), inspector.title]).toEqual([
      "pane-edge",
      "inspector",
      "true",
      "inspector",
      `Hide the inspector (${inspectorKey})`,
    ]);
    expect([hostOf("list").dataset.state, hostOf("inspector").dataset.state]).toEqual(["column", "column"]);
    expect([hostOf("list").contains(list), hostOf("inspector").contains(inspector)]).toEqual([true, true]);
    expect([chevron(list), chevron(inspector)]).toEqual([LEFT, RIGHT]);
    const svg = list.querySelector("svg");
    expect([svg?.getAttribute("aria-hidden"), svg?.getAttribute("viewBox"), svg?.getAttribute("stroke"), svg?.getAttribute("stroke-width"), svg?.getAttribute("stroke-linecap"), svg?.getAttribute("stroke-linejoin")]).toEqual([
      "true",
      "0 0 10 10",
      "currentColor",
      "1.6",
      "round",
      "round",
    ]);
    [hostOf("list"), hostOf("inspector")].forEach((h) => {
      expect([h.getAttribute("role"), h.getAttribute("tabindex"), h.children.length]).toEqual([null, null, 1]);
    });
  });

  it("keeps focus on the same button while it toggles its pane by keyboard, between column and rail", async () => {
    await shown();
    const list = edge("list");
    list.focus();
    press(list, "b", { meta: true });
    expect([hostOf("list").dataset.state, edge("list"), document.activeElement, edge("list").getAttribute("aria-expanded")]).toEqual(["rail", list, list, "false"]);
    expect(chevron(list)).toBe(RIGHT);
    press(list, "b", { meta: true });
    expect([hostOf("list").dataset.state, edge("list"), document.activeElement]).toEqual(["column", list, list]);
    const inspector = edge("inspector");
    inspector.focus();
    fireEvent.click(inspector);
    expect([hostOf("inspector").dataset.state, edge("inspector"), document.activeElement, chevron(inspector)]).toEqual(["rail", inspector, inspector, LEFT]);
  });

  it("leaves a rail and a tab for a closed pane; a press on the rail opens it, and the rail takes no focus", async () => {
    await shown({ closed: ["outline", "list", "inspector"] });
    expect(screen.queryByRole("navigation", { name: "Plans" })).toBeNull();
    expect(document.querySelector(".slot-panel#inspector")).toBeNull();
    const body = document.querySelector(".app-body");
    expect(body?.firstElementChild).toBe(hostOf("list"));
    expect(body?.lastElementChild).toBe(hostOf("inspector"));
    expect([hostOf("list").dataset.state, hostOf("inspector").dataset.state]).toEqual(["rail", "rail"]);
    expect([edge("list").getAttribute("aria-expanded"), edge("inspector").getAttribute("aria-expanded")]).toEqual(["false", "false"]);
    expect([chevron(edge("list")), chevron(edge("inspector"))]).toEqual([RIGHT, LEFT]);
    expect([hostOf("list").tabIndex, hostOf("inspector").tabIndex]).toEqual([-1, -1]);
    fireEvent.click(hostOf("list"));
    expect(screen.getByRole("navigation", { name: "Plans" })).toBeTruthy();
    expect(hostOf("list").dataset.state).toBe("column");
    fireEvent.click(hostOf("inspector"));
    expect(document.querySelector(".slot-panel#inspector")).not.toBeNull();
    expect(hostOf("inspector").dataset.state).toBe("column");
  });

  it("reveals a column button when a mouse nears its line, and not for touch", async () => {
    await shown({ closed: ["outline", "inspector"] });
    const body = document.querySelector(".app-body");
    if (body === null) throw new Error("no .app-body");
    const divider = document.querySelector('[data-pane-divider="list"]');
    if (divider === null) throw new Error("no list divider");
    vi.spyOn(divider, "getBoundingClientRect").mockReturnValue(new DOMRect(284, 0, 1, 800));
    vi.spyOn(edge("list"), "getBoundingClientRect").mockReturnValue(new DOMRect(274, 378, 22, 44));
    const move = (x: number, pointerType: string): void => {
      fireEvent.pointerMove(body, { clientX: x, clientY: 100, pointerType });
    };
    move(292, "touch");
    expect(hostOf("list").hasAttribute("data-near")).toBe(false);
    move(292, "mouse");
    expect([hostOf("list").dataset.near, hostOf("inspector").dataset.near]).toEqual(["true", undefined]);
    move(600, "mouse");
    expect(hostOf("list").hasAttribute("data-near")).toBe(false);
  });

  it("does not toggle a column when its host is pressed off the button", async () => {
    await shown();
    fireEvent.click(hostOf("list"));
    expect([hostOf("list").dataset.state, edge("list").getAttribute("aria-expanded")]).toEqual(["column", "true"]);
  });

  it("leaves a rail for a list waiting as a drawer at 1180 with the outline open, and its button opens the drawer", async () => {
    await shown({ size: [1180, 820], closed: [] });
    expect(screen.queryByRole("navigation", { name: "Plans" })).toBeNull();
    expect(hostOf("list").dataset.state).toBe("rail");
    const list = edge("list");
    expect(list.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(list);
    const plans = screen.getByRole("dialog", { name: "Plans" });
    expect(plans.classList.contains("plan-overlay")).toBe(true);
    expect([edge("list"), edge("list").getAttribute("aria-expanded")]).toEqual([list, "true"]);
  });

  it("takes focus back from the list drawer on Escape and on its ✕", async () => {
    await shown({ size: [1180, 820], closed: [] });
    const list = edge("list");
    fireEvent.click(list);
    press(screen.getByRole("dialog", { name: "Plans" }), "Escape");
    expect(document.activeElement).toBe(list);
    fireEvent.click(list);
    const close = within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Close" });
    act(() => close.focus());
    fireEvent.click(close);
    expect(document.activeElement).toBe(list);
  });

  it("opens the drawer from a press on the rail, lifts the rail above it, sets the drawer past the rail, and keeps the tab in the drawer's Tab cycle", async () => {
    await shown({ size: [1180, 820], closed: [] });
    const list = edge("list");
    expect(hostOf("list").hasAttribute("data-drawer")).toBe(false);
    fireEvent.click(hostOf("list"));
    const plans = screen.getByRole("dialog", { name: "Plans" });
    expect([hostOf("list").dataset.drawer, plans.style.getPropertyValue("--drawer-inset"), list.getAttribute("aria-expanded")]).toEqual(["open", "9px", "true"]);
    const close = within(plans).getByRole("button", { name: "Close" });
    act(() => close.focus());
    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(list);
    act(() => close.focus());
    press(plans, "Escape");
    expect([document.activeElement, hostOf("list").hasAttribute("data-drawer"), list.getAttribute("aria-expanded")]).toEqual([list, false, "false"]);
  });

  it("shows the column button that takes focus back from a drawer that leaves because the window widened, until it loses focus", async () => {
    await shown({ size: [1180, 820], closed: [] });
    const list = edge("list");
    fireEvent.click(list);
    const close = within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Close" });
    act(() => close.focus());
    act(() => setScreen(1440, 900));
    await settle();
    expect([screen.queryByRole("dialog", { name: "Plans" }), hostOf("list").dataset.state, document.activeElement, list.dataset.focusReturn]).toEqual([null, "column", list, "true"]);
    act(() => list.blur());
    expect(list.hasAttribute("data-focus-return")).toBe(false);
  });

  it("takes focus back from the inspector column's ✕", async () => {
    await shown();
    fireEvent.click(screen.getAllByText(PICKED)[0]);
    const inspector = edge("inspector");
    const close = document.querySelector<HTMLElement>("#inspector .inspector-close");
    if (close === null) throw new Error("no inspector ✕");
    fireEvent.click(close);
    expect([document.querySelector(".slot-panel#inspector"), hostOf("inspector").dataset.state, document.activeElement]).toEqual([null, "rail", inspector]);
  });

  it("shows no inspector button or rail without an open plan", async () => {
    await shown({ place: { plan: null }, over: () => ({ plans: () => [] }) });
    expect(document.querySelector(".empty-state")).not.toBeNull();
    expect(host("inspector")).toBeNull();
    expect(screen.queryByRole("button", { name: "Inspector" })).toBeNull();
    expect(hostOf("list").dataset.state).toBe("column");
  });

  it("shows no inspector button or rail under the item modal", async () => {
    await shown();
    fireEvent.click(screen.getAllByText(PICKED)[0]);
    press(document.body, " ");
    expect(document.querySelector("[data-item-modal]")).not.toBeNull();
    expect(host("inspector")).toBeNull();
    expect(hostOf("list").dataset.state).toBe("column");
  });

  it("carries the plan list's attention mark on the list button", async () => {
    const other: PlanId = "zz000000001";
    const failing = (t: TestSession): Partial<Registry> => {
      const plans: PlanListing[] = [
        { id: t.session.view().plan.id, name: "MESA", trashed: false, loaded: true, space: null, example: false },
        { id: other, name: "Other", trashed: false, loaded: false, space: null, example: false },
      ];
      return { plans: () => plans, failures: () => new Map([[other, new AppError("store.corrupt", "Other could not be read")]]) };
    };
    await shown({ closed: ["outline", "list"], over: failing });
    expect([edge("list").getAttribute("data-attention"), edge("list").title]).toEqual(["true", "Show the plan list (⌘B) · needs attention"]);
    expect(edge("inspector").hasAttribute("data-attention")).toBe(false);
  });
});

describe("the forms without edge buttons", () => {
  it("keeps the iPad's toolbar toggles, shows no edges, and leads with the brand", async () => {
    await shown({ platform: IPAD, size: [1194, 834] });
    expect(within(bar()).getByRole("button", { name: "Plan list" }).className).toBe("icon-button sidebar-toggle");
    expect(within(bar()).getByRole("button", { name: "Inspector" }).className).toBe("icon-button inspector-toggle");
    expect(document.querySelectorAll(".pane-edge, .pane-edge-host")).toHaveLength(0);
    expect(startKids()).toEqual(["brand", "Plan list", "sync"]);
  });

  it("keeps Plans after the brand in the sheet form, with no edges", async () => {
    await shown({ size: [820, 760] });
    expect(startKids()).toEqual(["brand", "Plans", "sync"]);
    expect(document.querySelectorAll(".pane-edge, .pane-edge-host")).toHaveLength(0);
  });

  it("shows no edges on an Android tablet or phone", async () => {
    await shown({ platform: ANDROID_TABLET, size: [1280, 800] });
    expect(within(bar()).getByRole("button", { name: "Plan list" }).className).toBe("icon-button sidebar-toggle");
    expect(document.querySelectorAll(".pane-edge, .pane-edge-host")).toHaveLength(0);
    cleanup();
    await shown({ platform: ANDROID_PHONE, size: [412, 915] });
    expect(document.querySelectorAll(".pane-edge, .pane-edge-host")).toHaveLength(0);
  });

  it("shows no edges on the phone", async () => {
    await shown({ platform: IPHONE, size: [390, 844], over: () => ({ device: { deviceId: "phone", name: "iPhone", platform: "ios" } }) });
    expect(document.querySelectorAll(".pane-edge, .pane-edge-host")).toHaveLength(0);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../../design/ui/Toast";
import type { PlanSession } from "../../store/session";
import { ANDROID_PHONE, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { PLACE_KEY, useUi, type UiState } from "../state";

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

const folded = async (): Promise<void> => {
  act(() => setScreen(412, 915));
  await settle();
};

const unfolded = async (): Promise<void> => {
  act(() => setScreen(1812, 2176));
  await settle();
};

const ui = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const last = results[results.length - 1];
  if (last === undefined || last.type !== "return") throw new Error("useUi has not returned");
  return last.value[0];
};

const shell = (): string => {
  const wide = document.querySelector("header.toolbar") !== null;
  const phone = document.querySelector(".phone-head") !== null;
  if (wide === phone) throw new Error(wide ? "both shells are in the page" : "no shell is in the page");
  return `${wide ? "wide" : "phone"} ${String(document.documentElement.dataset.idiom)}`;
};

const start = async (place: object = {}): Promise<TestSession> => {
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "list", zoom: "W", ...place }));
  render(withSync(shellFor(t, { device: { deviceId: "fold", name: "Android phone", platform: "android" } }).ui));
  await settle();
  return t;
};

const row = (): HTMLElement => {
  const el = screen.getAllByText(PICKED).find((e) => e.closest(".phone-list, table.list") !== null);
  if (el === undefined) throw new Error("no row for the picked item");
  return el;
};

const sheet = (): HTMLElement => screen.getByRole("dialog", { name: PICKED });
const inspector = (): Element | null => document.querySelector('.slot-panel#inspector [data-detail-item="t3"]');

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  setPlatform(ANDROID_PHONE);
  setScreen(412, 915);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  delete document.documentElement.dataset.idiom;
});

describe("a foldable that opens and closes with a plan open", () => {
  it("changes the shell and the stamped idiom, and keeps the plan, the view, the zoom, the folded groups and the search", async () => {
    const t = await start({ view: "timeline", zoom: "M", collapsed: ["g2"] });
    expect(shell()).toBe("phone phone");
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "review" } });
    const kept = { plan: t.session.view().plan.id, view: "list", zoom: "M", collapsed: new Set(["g2"]), query: "review" };
    expect(ui()).toMatchObject(kept);
    await unfolded();
    expect(shell()).toBe("wide pad");
    expect(ui()).toMatchObject(kept);
    expect(screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "Search" }).className).toBe("icon-button has-query");
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    await folded();
    expect(shell()).toBe("phone phone");
    expect(ui()).toMatchObject({ ...kept, view: "board" });
    expect(screen.getByRole("tab", { name: "Board" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll(".toast.bad")).toHaveLength(0);
  });

  it.each([
    ["clears the search on the Timeline, which has no search field on a phone", "timeline", ""],
    ["keeps the search on the List", "list", "review"],
  ] as const)("%s, when it closes", async (_what, view, query) => {
    await start({ view });
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "review" } });
    expect(ui().query).toBe("review");
    await folded();
    expect([shell(), ui().view, ui().query]).toEqual(["phone phone", view, query]);
  });

  it("shows the open item in the inspector, and in the sheet again", async () => {
    await start();
    fireEvent.click(row());
    expect(sheet().classList.contains("sheet")).toBe(true);
    await unfolded();
    expect([ui().selected, inspector() !== null, screen.queryByRole("dialog")]).toEqual(["t3", true, null]);
    await folded();
    expect([ui().selected, sheet().classList.contains("sheet")]).toEqual(["t3", true]);
  });

  it("opens the inspector for the item even where the inspector was closed", async () => {
    await start();
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Inspector" }));
    expect(document.querySelector(".slot-panel#inspector")).toBeNull();
    await folded();
    fireEvent.click(row());
    await unfolded();
    expect(inspector()).not.toBeNull();
  });

  it("closes the large item dialog, which a phone does not have, and shows its item in the sheet", async () => {
    await start();
    fireEvent.click(row());
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Open as modal" }));
    expect(ui().dialog).toEqual({ t: "item" });
    await folded();
    expect([ui().dialog, ui().selected, sheet().classList.contains("sheet")]).toEqual([null, "t3", true]);
    await unfolded();
    expect([ui().dialog, inspector() !== null]).toEqual([null, true]);
  });

  it("closes the palette, which a phone does not have, and does not bring it back", async () => {
    await start();
    await unfolded();
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect([ui().dialog, screen.getByRole("dialog").className]).toEqual([{ t: "palette" }, "palette"]);
    await folded();
    expect([ui().dialog, screen.queryByRole("dialog")]).toEqual([null, null]);
    await unfolded();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("text typed into a field when the foldable changes", () => {
  const nameField = (root: HTMLElement): HTMLElement => within(root).getByRole("textbox", { name: "Name" });
  const type = (field: HTMLElement, value: string): void => {
    act(() => field.focus());
    fireEvent.change(field, { target: { value } });
  };
  const nameOf = (t: TestSession): string | undefined => t.session.view().plan.items.get("t3")?.name;

  it("is committed once, in both directions", async () => {
    const t = await start();
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(row());
    type(nameField(sheet()), "Tracking: sign off");
    await unfolded();
    expect([nameOf(t), apply.mock.calls.length]).toEqual(["Tracking: sign off", 1]);
    const slot = document.querySelector<HTMLElement>(".slot-panel#inspector");
    if (slot === null) throw new Error("no inspector");
    type(nameField(slot), "Tracking: signed");
    await folded();
    expect([nameOf(t), apply.mock.calls.length, screen.getByRole("dialog", { name: "Tracking: signed" }).className]).toEqual(["Tracking: signed", 2, "sheet"]);
  });
});

describe("Settings when the foldable changes", () => {
  const settings = async (): Promise<void> => {
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Settings…" }));
    await settle();
  };
  const dialogs = (): string[] => screen.getAllByRole("dialog").map((d) => d.className);

  it("stays open on the same section, as a sheet on the phone and a dialog on the wide screen", async () => {
    await start();
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    await settle();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["sheet"]]);
    await unfolded();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["modal modal-settings"]]);
    await folded();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["sheet"]]);
  });

  it("keeps unapplied working time, and still asks about it on closing", async () => {
    await start();
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Working time" }));
    await settle();
    const sat = (): HTMLElement => screen.getByRole("button", { name: "Sat" });
    const was = sat().getAttribute("aria-pressed");
    fireEvent.click(sat());
    const now = sat().getAttribute("aria-pressed");
    expect(now).not.toBe(was);
    await unfolded();
    expect(sat().getAttribute("aria-pressed")).toBe(now);
    await folded();
    expect(sat().getAttribute("aria-pressed")).toBe(now);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(screen.getByRole("button", { name: "Keep editing" })).toBeTruthy();
  });
});

describe("the on-screen keyboard", () => {
  const height = (h: number): void => {
    act(() => {
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: h });
      window.dispatchEvent(new Event("resize"));
    });
  };

  it("changes neither the shell nor the focused field when it makes the window shorter", async () => {
    await start();
    fireEvent.click(row());
    const field = within(sheet()).getByRole("textbox", { name: "Name" });
    act(() => field.focus());
    height(500);
    expect([shell(), document.activeElement === field, field.isConnected]).toEqual(["phone phone", true, true]);
    height(915);
    expect([shell(), document.activeElement === field]).toEqual(["phone phone", true]);
  });
});

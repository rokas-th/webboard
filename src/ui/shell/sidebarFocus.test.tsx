import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { Registry } from "../../store/registry";
import { fakeFactory } from "../../test/fakeProvider";
import { seedPanesClosed } from "../../test/panes";
import { IPAD, setPlatform } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { seededStore } from "../../test/shell";
import { NOW, seedSpace, syncWorld, TODAY } from "../../test/syncWorld";
import { tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const registries: Registry[] = [];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
  setScreen(1440, 900);
});

const deep = async (): Promise<void> => {
  await act(async () => {
    for (let i = 0; i < 12; i += 1) await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const mounted = async (names: readonly string[], trash: readonly number[] = []): Promise<Registry> => {
  await seededStore(names, { trash });
  const clock = fixedClock("2026-11-09");
  const r = await Registry.open({ clock });
  registries.push(r);
  render(withSync(<Shell registry={r} clock={clock} />));
  await deep();
  return r;
};

const nav = (): HTMLElement => screen.getByRole("navigation", { name: "Plans" });

const plansList = (): HTMLElement => {
  const list = nav().querySelector(":scope > ul.entries");
  if (!(list instanceof HTMLElement)) throw new Error("no Plans list");
  return list;
};

const trashList = (): HTMLElement => within(nav()).getByRole("region", { name: "Trash" });

const rowIn = (list: HTMLElement, name: string): HTMLElement => {
  const row = within(list).getByText(name).closest("li");
  if (!(row instanceof HTMLElement)) throw new Error("no row " + name);
  return row;
};

const control = (list: HTMLElement, name: string, label: string): HTMLElement => within(rowIn(list, name)).getByRole("button", { name: label });

const registryIdOf = (r: Registry, name: string): string => {
  const listing = r.plans().find((l) => l.name === name);
  if (listing === undefined) throw new Error("no plan " + name);
  return listing.id;
};

const pressWithFocus = async (b: HTMLElement): Promise<void> => {
  act(() => {
    b.focus();
    fireEvent.click(b);
  });
  await deep();
};

describe("a plan row that leaves its list hands the focus on", () => {
  it("Move to Trash hands the focus to Move to Trash of the row that took its place", async () => {
    await mounted(["Alpha", "Beta", "Gamma"]);
    await pressWithFocus(control(plansList(), "Alpha", "Move to Trash"));
    expect([within(trashList()).queryByText("Alpha") !== null, document.activeElement === control(plansList(), "Beta", "Move to Trash")]).toEqual([true, true]);
  });

  it("Move to Trash on the last row hands the focus to the previous row", async () => {
    await mounted(["Alpha", "Beta", "Gamma"]);
    await pressWithFocus(control(plansList(), "Gamma", "Move to Trash"));
    expect(document.activeElement).toBe(control(plansList(), "Beta", "Move to Trash"));
  });

  it("Move to Trash on the only row hands the focus to New plan…", async () => {
    await mounted(["Alpha"]);
    await pressWithFocus(control(plansList(), "Alpha", "Move to Trash"));
    expect(document.activeElement).toBe(within(nav()).getByRole("button", { name: "New plan…" }));
  });

  it("Restore hands the focus to Restore of the row that took its place in the Trash", async () => {
    await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    await pressWithFocus(control(trashList(), "Alpha", "Restore"));
    expect([rowIn(plansList(), "Alpha") instanceof HTMLElement, document.activeElement === control(trashList(), "Beta", "Restore")]).toEqual([true, true]);
  });

  it("Restore of the only plan in the Trash hands the focus to the nearest control before the Trash", async () => {
    await mounted(["Alpha", "Beta"], [0]);
    const before = within(nav()).getByRole("button", { name: "Open a shared plan…" });
    await pressWithFocus(control(trashList(), "Alpha", "Restore"));
    expect([within(nav()).queryByRole("region", { name: "Trash" }), document.activeElement === before]).toEqual([null, true]);
  });

  it("Delete forever hands the focus on when its confirmation closes after the purge", async () => {
    await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    await pressWithFocus(control(trashList(), "Alpha", "Delete forever"));
    const d = screen.getByRole("dialog", { name: "Delete “Alpha” forever?" });
    await pressWithFocus(within(d).getByRole("button", { name: "Delete forever" }));
    expect([screen.queryByRole("dialog"), within(trashList()).queryByText("Alpha"), document.activeElement === control(trashList(), "Beta", "Delete forever")]).toEqual([null, null, true]);
  });

  it("leaves the focus where the person moved it before the row left", async () => {
    const r = await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    await pressWithFocus(control(trashList(), "Alpha", "Delete forever"));
    const d = screen.getByRole("dialog", { name: "Delete “Alpha” forever?" });
    await pressWithFocus(within(d).getByRole("button", { name: "Cancel" }));
    const elsewhere = within(nav()).getByRole("button", { name: "New plan…" });
    act(() => elsewhere.focus());
    const alpha = registryIdOf(r, "Alpha");
    await act(async () => r.purgePlan(alpha));
    await deep();
    expect([within(trashList()).queryByText("Alpha"), document.activeElement === elsewhere]).toEqual([null, true]);
  });

  it("leaves the focus alone when the pressed control did not have it", async () => {
    await mounted(["Alpha", "Beta"]);
    act(() => {
      fireEvent.click(control(plansList(), "Alpha", "Move to Trash"));
    });
    await deep();
    expect([within(trashList()).queryByText("Alpha") !== null, document.activeElement === document.body]).toEqual([true, true]);
  });
});

const blurred = (): void => {
  act(() => {
    const here = document.activeElement;
    if (here instanceof HTMLElement) here.blur();
  });
};

describe("a step that leaves the row where it was hands nothing on later", () => {
  it("a Move to Trash that failed does not move the focus when the plan is trashed on another device later", async () => {
    const r = await mounted(["Alpha", "Beta", "Gamma"]);
    vi.spyOn(r, "trashPlan").mockImplementationOnce(() => {
      throw new AppError("store.io", "The disk is full.");
    });
    await pressWithFocus(control(plansList(), "Alpha", "Move to Trash"));
    blurred();
    const alpha = registryIdOf(r, "Alpha");
    await act(async () => r.trashPlan(alpha));
    await deep();
    expect([within(trashList()).queryByText("Alpha") !== null, document.activeElement === document.body]).toEqual([true, true]);
  });

  it("a Restore that failed does not move the focus when the plan is restored on another device later", async () => {
    const r = await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    vi.spyOn(r, "restorePlan").mockImplementationOnce(() => {
      throw new AppError("store.io", "The disk is full.");
    });
    await pressWithFocus(control(trashList(), "Alpha", "Restore"));
    blurred();
    const alpha = registryIdOf(r, "Alpha");
    await act(async () => r.restorePlan(alpha));
    await deep();
    expect([rowIn(plansList(), "Alpha") instanceof HTMLElement, document.activeElement === document.body]).toEqual([true, true]);
  });

  it("a cancelled Delete forever does not move the focus when the plan is purged on another device later", async () => {
    const r = await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    await pressWithFocus(control(trashList(), "Alpha", "Delete forever"));
    const d = screen.getByRole("dialog", { name: "Delete “Alpha” forever?" });
    await pressWithFocus(within(d).getByRole("button", { name: "Cancel" }));
    blurred();
    const alpha = registryIdOf(r, "Alpha");
    await act(async () => r.purgePlan(alpha));
    await deep();
    expect([within(trashList()).queryByText("Alpha"), document.activeElement === document.body]).toEqual([null, true]);
  });
});

describe("Delete forever through the native alert on the iPad", () => {
  it("hands the focus to Delete forever of the row that took its place once the alert has closed", async () => {
    setScreen(1366, 1024);
    await seededStore(["Alpha", "Beta", "Gamma"], { trash: [0, 1] });
    seedPanesClosed(["outline"]);
    setPlatform(IPAD);
    tauri.answers.alert_ask = () => "confirm";
    tauri.answers.device_info = () => ({ deviceId: "ipad", platform: "ios" });
    const clock = fixedClock("2026-11-09");
    const r = await Registry.open({ clock });
    registries.push(r);
    render(withSync(<Shell registry={r} clock={clock} />));
    await deep();
    await pressWithFocus(control(trashList(), "Alpha", "Delete forever"));
    expect([tauri.calls.filter((c) => c.cmd === "alert_ask").length, within(trashList()).queryByText("Alpha"), document.activeElement === control(trashList(), "Beta", "Delete forever")]).toEqual([1, null, true]);
  });
});

describe("a neighbour row whose control is locked", () => {
  const spaceMounted = async (): Promise<Registry> => {
    const w = syncWorld({ names: { P: "Launch", L: "Alpha", M: "Mango" } });
    seedSpace(w, { local: true });
    const clock = fixedClock(TODAY, NOW);
    const r = await Registry.open({ clock });
    registries.push(r);
    vi.spyOn(r, "spaceReadOnly").mockReturnValue(true);
    tauri.answers.sync_status = () => w.status();
    render(withSync(<Shell registry={r} clock={clock} />, { factory: fakeFactory() }));
    await deep();
    return r;
  };

  it("is passed over for the nearest row whose same control takes the focus", async () => {
    await spaceMounted();
    const rows = within(plansList()).getAllByRole("listitem");
    const names = rows.map((li) => li.querySelector(".entry-name")?.textContent);
    const locked = names.indexOf("Launch");
    const pressed = rows[locked - 1];
    const previous = rows[locked - 2];
    if (locked !== rows.length - 1 || pressed === undefined || previous === undefined) throw new Error(`Launch is not the last row after two others: ${names.join(", ")}`);
    const trashOf = (row: HTMLElement): HTMLElement => within(row).getByRole("button", { name: "Move to Trash" });
    await pressWithFocus(trashOf(pressed));
    expect([pressed.isConnected, document.activeElement === trashOf(previous)]).toEqual([false, true]);
  });
});

describe("a control the row hides until the row holds the focus", () => {
  const hiddenUnlessRowFocused = (): void => {
    const real = HTMLElement.prototype.focus;
    vi.spyOn(HTMLElement.prototype, "focus").mockImplementation(function (this: HTMLElement, options?: FocusOptions) {
      if (this.matches(".sidebar .entry:not(.active):not(:focus-within) .entry-more, .sidebar .entry:not(.active):not(:focus-within) .entry-more *")) return;
      real.call(this, options);
    });
  };

  it("still takes the focus that Delete forever hands on", async () => {
    await mounted(["Alpha", "Beta", "Gamma"], [0, 1]);
    hiddenUnlessRowFocused();
    const restore = control(trashList(), "Alpha", "Restore");
    const purge = control(trashList(), "Alpha", "Delete forever");
    act(() => {
      restore.focus();
      purge.focus();
      fireEvent.click(purge);
    });
    await deep();
    const d = screen.getByRole("dialog", { name: "Delete “Alpha” forever?" });
    await pressWithFocus(within(d).getByRole("button", { name: "Delete forever" }));
    expect([within(trashList()).queryByText("Alpha"), document.activeElement === control(trashList(), "Beta", "Delete forever")]).toEqual([null, true]);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { StrictMode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App, { REBUILD_LIST_LINE, RESET_SETTINGS_LINE, foreignFolderLine } from "./App";
import { AppError } from "./services/ipc";
import { check as checkUpdate, restart, type FoundUpdate } from "./services/updates";
import { createUpdates, type InstallProgress } from "./store/updates";
import { SyncManager } from "./sync/manager";
import { Registry } from "./store/registry";
import { seededStore } from "./test/shell";
import { themed } from "./test/theme";
import { backListenerCount, closeListenerCount, commandsSince, emitFromRust, hold, pressBack, requestWindowClose, resetTauri, tauri, windowState } from "./test/tauriMock";
import { Dialog } from "./ui/common/Dialog";
import { clearToasts, Toasts } from "./design/ui/Toast";
import { SHORTCUTS_ASKED } from "./ui/palette/Shortcuts";
import { PLACE_KEY } from "./ui/state";
import { ANDROID_PHONE, IPAD, IPHONE, LINUX, MAC, MAC_DEV_COPY, MAC_STORE, MICROSOFT_STORE, SNAP, WINDOWS, setPlatform } from "./test/platform";
import { setScreen } from "./test/setup";

vi.mock("@tauri-apps/api/core", () => import("./test/tauriMock"));
vi.mock("@tauri-apps/api/window", () => import("./test/tauriMock"));
vi.mock("./services/updates", () => ({
  check: vi.fn(async () => null),
  restart: vi.fn(async () => undefined),
}));
vi.mock("./store/updates", async (importOriginal) => {
  const real = await importOriginal<typeof import("./store/updates")>();
  return { ...real, createUpdates: vi.fn(real.createUpdates) };
});

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  vi.mocked(createUpdates).mockClear();
  vi.mocked(checkUpdate).mockReset().mockResolvedValue(null);
  vi.mocked(restart).mockReset().mockResolvedValue(undefined);
});

const opened: Promise<Registry>[] = [];

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(opened.splice(0).map(async (p) => (await p).close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

function spyOpen() {
  const real = Registry.open.bind(Registry);
  return vi.spyOn(Registry, "open").mockImplementation((o) => {
    const p = real(o);
    opened.push(p);
    return p;
  });
}

const toolbar = (): Element | null => document.querySelector("header.toolbar");

const logged = () => vi.spyOn(console, "error").mockImplementation(() => undefined);

it("the toolbar is the window's drag region and carries the wordmark", async () => {
  await seededStore(["Alpha"]);
  spyOpen();
  render(themed(<App />));
  await settle();
  expect(document.querySelector("header.toolbar[data-tauri-drag-region] .wordmark")?.textContent).toBe("WebBoard");
});

describe("start failure", () => {
  it("shows the shortcuts the Mac's Help menu asks for while nothing is open yet, and keeps them as the plan opens", async () => {
    const s = await seededStore(["Alpha"]);
    resetTauri({ ...s.answers });
    setPlatform(MAC);
    spyOpen();
    const reading = hold("settings_read");
    render(themed(<App />));
    await settle();
    const list = (): number => screen.queryAllByRole("dialog", { name: "Shortcuts" }).length;
    act(() => emitFromRust(SHORTCUTS_ASKED, null));
    expect([list(), document.querySelector(".toolbar")]).toEqual([1, null]);
    await act(async () => reading.resolve({ v: 1, lastRegion: null, names: {}, exampleOffered: true }));
    await settle();
    expect([list(), document.querySelector(".toolbar") !== null]).toEqual([1, true]);
    fireEvent.keyDown(screen.getByRole("dialog", { name: "Shortcuts" }), { key: "Escape" });
    expect(list()).toBe(0);
  });

  it("shows the shortcuts the Mac's Help menu asks for beside a failed start", async () => {
    setPlatform(MAC);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    spyOpen().mockRejectedValueOnce(new AppError("device.io", "Could not read the device id: permission denied."));
    render(themed(<App />));
    await settle();
    expect(document.querySelector(".start-failed")).not.toBeNull();
    act(() => emitFromRust(SHORTCUTS_ASKED, null));
    expect(screen.queryAllByRole("dialog", { name: "Shortcuts" })).toHaveLength(1);
  });

  it("device.io offers Try again only", async () => {
    await seededStore(["Alpha"]);
    const failure = new AppError("device.io", "Could not read the device id: permission denied.");
    const log = logged();
    const open = spyOpen().mockRejectedValueOnce(failure);
    render(themed(<App />));
    await settle();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(screen.getByText("Could not read the device id: permission denied.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Reset settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rebuild the plan list" })).toBeNull();
    expect(toolbar()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(toolbar()).not.toBeNull();
  });

  it("settings.corrupt offers Reset settings", async () => {
    await seededStore(["Alpha"]);
    const reset = vi.fn(() => null);
    tauri.answers.settings_reset = reset;
    const failure = new AppError("settings.corrupt", "settings.json is not valid JSON: line 1.");
    const log = logged();
    const open = spyOpen().mockRejectedValueOnce(failure);
    render(themed(<App />));
    await settle();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(screen.getByText("settings.json is not valid JSON: line 1.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText(RESET_SETTINGS_LINE)).toBeTruthy();
    expect(RESET_SETTINGS_LINE).toBe("Plan names and the last region are rebuilt; the old file is kept.");
    expect(screen.queryByRole("button", { name: "Rebuild the plan list" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Reset settings" }));
    await settle();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(2);
    expect(reset.mock.invocationCallOrder[0]).toBeGreaterThan(open.mock.invocationCallOrder[0]);
    expect(reset.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[1]);
    expect(toolbar()).not.toBeNull();
  });

  it("shows a failed Reset settings in place of the old message", async () => {
    await seededStore(["Alpha"]);
    tauri.answers.settings_reset = () => {
      throw { code: "settings.io", message: "Could not rename settings.json: permission denied." };
    };
    const failure = new AppError("settings.corrupt", "settings.json is not valid JSON: line 1.");
    const log = logged();
    const open = spyOpen().mockRejectedValueOnce(failure);
    render(themed(<App />));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Reset settings" }));
    await settle();
    expect(screen.getByText("Could not rename settings.json: permission denied.")).toBeTruthy();
    expect(screen.queryByText("settings.json is not valid JSON: line 1.")).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Reset settings" })).toBeTruthy();
    expect(log.mock.calls).toEqual([[failure]]);
  });

  const broken = (code: string, message: string) => () => {
    throw { code, message };
  };

  it("a damaged device.json is named and set aside only on a click", async () => {
    await seededStore(["Alpha"]);
    const message = "device.json is not valid: expected value at line 1 column 1";
    const reset = vi.fn(() => null);
    tauri.answers.device_reset = reset;
    logged();
    const open = spyOpen().mockRejectedValueOnce(new AppError("device.corrupt", message));
    render(themed(<App />));
    await settle();
    expect(screen.getByText(message).className).toBe("start-bad");
    expect(
      screen.getByText(
        "This device gets a new identity: its earlier changes count as those of another device, and a space it joins later lists it as a new device. Plans, the device's name and running sync stay; the damaged file is kept.",
      ).className,
    ).toBe("start-note");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Try again", "Give this device a new identity"]);
    expect(reset).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Give this device a new identity" }));
    await settle();
    expect(reset).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(2);
    expect(toolbar()).not.toBeNull();
  });

  it("a damaged shares.json is named before anything opens and set aside only on a click", async () => {
    setPlatform(MAC);
    await seededStore(["Alpha"]);
    const message = "shares.json is not valid: expected value at line 1 column 1";
    tauri.answers.share_list = broken("share.corrupt", message);
    const aside = vi.fn(() => {
      tauri.answers.share_list = () => [];
      return null;
    });
    tauri.answers.share_set_aside = aside;
    const log = logged();
    const open = spyOpen();
    render(themed(<App />));
    await settle();
    expect(log.mock.calls).toEqual([[new AppError("share.corrupt", message)]]);
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByText(message).className).toBe("start-bad");
    expect(
      screen.getByText(
        "Access to plans that others share with you is lost: their copies stay here, read-only, until you enter a new invitation. Plans you share stay shared. The damaged file is kept.",
      ).className,
    ).toBe("start-note");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual(["Try again", "Start a new list of shared plans"]);
    expect(aside).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Start a new list of shared plans" }));
    await settle();
    expect(aside).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledTimes(1);
    expect(toolbar()).not.toBeNull();
  });

  it("a list of shared plans that cannot be read for another reason keeps no plan closed", async () => {
    setPlatform(MAC);
    await seededStore(["Alpha"]);
    tauri.answers.share_list = broken("share.io", "Could not read the shared plans: permission denied");
    const log = logged();
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(toolbar()).not.toBeNull();
    expect(log.mock.calls).toEqual([[new AppError("share.io", "Could not read the shared plans: permission denied")]]);
  });

  it("a device that cannot share does not ask for the list of shared plans at its start", async () => {
    await seededStore(["Alpha"]);
    setPlatform(IPHONE);
    logged();
    spyOpen().mockRejectedValueOnce(new AppError("device.io", "Could not read device.json: gone"));
    render(themed(<App />));
    await settle();
    expect(tauri.calls.filter((c) => c.cmd === "share_list")).toEqual([]);
  });

  it("store.corrupt offers Rebuild the plan list", async () => {
    await seededStore(["Alpha"]);
    const setAside = vi.fn(tauri.answers.store_set_aside);
    tauri.answers.store_set_aside = setAside;
    const failure = new AppError("store.corrupt", "The plan list is damaged at record 3.");
    const log = logged();
    const open = spyOpen().mockRejectedValueOnce(failure);
    render(themed(<App />));
    await settle();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(screen.getByText("The plan list is damaged at record 3.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.getByText(REBUILD_LIST_LINE)).toBeTruthy();
    expect(REBUILD_LIST_LINE).toBe("Plans on this device are listed again; trashed plans come back; the old list is kept.");
    expect(screen.queryByRole("button", { name: "Reset settings" })).toBeNull();
    const from = tauri.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "Rebuild the plan list" }));
    await settle();
    expect(tauri.calls.slice(from).filter((c) => c.cmd === "store_set_aside").map((c) => c.args)).toEqual([{ doc: "local" }]);
    expect(open).toHaveBeenCalledTimes(2);
    expect(setAside).toHaveBeenCalledTimes(1);
    expect(setAside.mock.invocationCallOrder[0]).toBeGreaterThan(open.mock.invocationCallOrder[0]);
    expect(setAside.mock.invocationCallOrder[0]).toBeLessThan(open.mock.invocationCallOrder[1]);
    expect(toolbar()).not.toBeNull();
  });

  it("store.foreign names the stray folder and offers no rebuild", async () => {
    await seededStore(["Alpha"]);
    const failure = new AppError("store.foreign", "/data/plans/Old backup");
    const log = logged();
    const open = spyOpen().mockRejectedValueOnce(failure);
    render(themed(<App />));
    await settle();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(screen.getByText(foreignFolderLine("/data/plans/Old backup"))).toBeTruthy();
    expect(foreignFolderLine("/data/plans/Old backup")).toBe(
      "A folder in WebBoard's data that WebBoard did not make: /data/plans/Old backup. Move it away and start again.",
    );
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Rebuild the plan list" })).toBeNull();
    expect(screen.queryByText(REBUILD_LIST_LINE)).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset settings" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(toolbar()).not.toBeNull();
  });
});

describe("the example plan at the first start", () => {
  const current = (): string | null => screen.getByRole("navigation", { name: "Plans" }).querySelector('[aria-current="page"]')?.textContent ?? null;

  it("opens the example plan on a device with no plans and no flag", async () => {
    const s = await seededStore([]);
    s.state.settings = null;
    spyOpen();
    render(themed(<App />));
    await settle();
    await settle();
    expect(current()).toBe("Example: Website relaunch");
    expect(document.querySelector(".tl-canvas")).not.toBeNull();
    expect(s.state.settings).toMatchObject({ exampleOffered: true });
  });

  it("shows a failed flag write as the start failure, and Try again opens the example made before it and records the flag only", async () => {
    const s = await seededStore([]);
    s.state.settings = null;
    const write = tauri.answers.settings_write;
    if (write === undefined) throw new Error("no settings_write answer");
    tauri.answers.settings_write = () => {
      throw { code: "settings.io", message: "Could not save settings.json: disk full" };
    };
    const log = logged();
    const real = Registry.open.bind(Registry);
    vi.spyOn(Registry, "open").mockImplementation(async (o) => {
      const r = await real(o);
      opened.push(Promise.resolve(r));
      return r;
    });
    render(themed(<App />));
    await settle();
    expect(screen.getByText("Could not save settings.json: disk full").className).toBe("start-bad");
    expect(log).toHaveBeenCalledTimes(1);
    tauri.answers.settings_write = write;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    await settle();
    expect(current()).toBe("Example: Website relaunch");
    expect(within(screen.getByRole("navigation", { name: "Plans" })).getAllByText("Example: Website relaunch")).toHaveLength(1);
    expect(s.state.settings).toMatchObject({ exampleOffered: true });
  });
});

it("lists plans before loading them and warms after the first render", async () => {
  const s = await seededStore(["Alpha", "Beta"]);
  expect(s.state.settings).toEqual({ v: 1, lastRegion: null, names: { [s.ids[0]]: "Alpha", [s.ids[1]]: "Beta" }, exampleOffered: true });
  const seen: { sidebar: boolean }[] = [];
  const session = vi.spyOn(Registry.prototype, "session");
  const warm = vi.spyOn(Registry.prototype, "warm").mockImplementation(async () => {
    seen.push({ sidebar: document.querySelector(".sidebar") !== null });
  });
  spyOpen();
  render(themed(<App />));
  await settle();
  const nav = screen.getByRole("navigation", { name: "Plans" });
  expect(within(nav).getByText("Alpha")).toBeTruthy();
  expect(within(nav).getByText("Beta")).toBeTruthy();
  expect(session.mock.calls).toEqual([[s.ids[0]]]);
  expect(warm).toHaveBeenCalledTimes(1);
  expect(seen).toEqual([{ sidebar: true }]);
});

it("toasts a warm rejection", async () => {
  await seededStore(["Alpha"]);
  const failure = new Error("warm broke");
  const log = logged();
  vi.spyOn(Registry.prototype, "warm").mockRejectedValue(failure);
  spyOpen();
  render(themed(<App />));
  await settle();
  expect(Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => [e.textContent, e.className])).toEqual([["warm broke", "toast bad"]]);
  expect(log.mock.calls).toEqual([[failure]]);
});

describe("closing the window", () => {
  const closeFailed = (message: string): string => `WebBoard could not save everything before closing: ${message} Close the window again to quit.`;

  const requestClose = async (): Promise<void> => {
    await act(async () => {
      await requestWindowClose();
    });
  };

  it("closes the registry, then destroys the window", async () => {
    await seededStore(["Alpha"]);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(closeListenerCount()).toBe(1);
    const order: string[] = [];
    const real = Registry.prototype.close;
    const close = vi.spyOn(Registry.prototype, "close").mockImplementation(async function (this: Registry) {
      await real.call(this);
      order.push(`closed with ${windowState.destroyed} destroyed`);
    });
    await requestClose();
    expect(close).toHaveBeenCalledTimes(1);
    expect(order).toEqual(["closed with 0 destroyed"]);
    expect(windowState.destroyed).toBe(1);
  });

  it("shows the failure screen when the registry fails to close, and lets the next close through", async () => {
    await seededStore(["Alpha"]);
    const failure = new AppError("store.io", "Could not save “Alpha”: disk full.");
    const log = logged();
    spyOpen();
    render(
      themed(
        <>
          <App />
          <Toasts />
        </>,
      ),
    );
    await settle();
    const close = vi.spyOn(Registry.prototype, "close").mockRejectedValueOnce(failure);
    await requestClose();
    expect(windowState.destroyed).toBe(0);
    expect(screen.getByText(closeFailed("Could not save “Alpha”: disk full.")).className).toBe("start-bad");
    expect(toolbar()).toBeNull();
    expect(screen.queryByRole("button", { name: "Reset settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rebuild the plan list" })).toBeNull();
    expect(Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => [e.textContent, e.className])).toEqual([["Could not save “Alpha”: disk full.", "toast bad"]]);
    expect(log.mock.calls).toEqual([[failure]]);
    await requestClose();
    expect(windowState.destroyed).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("shows the failure screen when the window cannot be destroyed, and lets the next close through", async () => {
    await seededStore(["Alpha"]);
    const failure = new Error("window not found");
    const log = logged();
    spyOpen();
    render(themed(<App />));
    await settle();
    windowState.destroyFailure = failure;
    await requestClose();
    expect(screen.getByText(closeFailed("window not found")).className).toBe("start-bad");
    expect(toolbar()).toBeNull();
    expect(log.mock.calls).toEqual([[failure]]);
    windowState.destroyFailure = null;
    await requestClose();
    expect(windowState.destroyed).toBe(1);
  });

  it("guards the registry Try again opens after a failed close", async () => {
    await seededStore(["Alpha"]);
    logged();
    const open = spyOpen();
    render(themed(<App />));
    await settle();
    const close = vi.spyOn(Registry.prototype, "close").mockRejectedValueOnce(new Error("disk full"));
    await requestClose();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(open).toHaveBeenCalledTimes(2);
    expect(toolbar()).not.toBeNull();
    await requestClose();
    expect(close).toHaveBeenCalledTimes(2);
    expect(windowState.destroyed).toBe(1);
  });

  it("stops listening when the app unmounts", async () => {
    await seededStore(["Alpha"]);
    spyOpen();
    const { unmount } = render(themed(<App />));
    await settle();
    expect(closeListenerCount()).toBe(1);
    unmount();
    expect(closeListenerCount()).toBe(0);
  });
});

describe("Back on Android", () => {
  const left = (): number => commandsSince(0).filter((c) => c === "leave_app").length;

  const back = async (): Promise<void> => {
    act(() => pressBack());
    await settle();
  };

  const seeded = async (): Promise<void> => {
    const s = await seededStore(["Alpha"]);
    resetTauri({ ...s.answers, device_info: () => ({ deviceId: "robot", platform: "android" }) });
    setPlatform(ANDROID_PHONE);
    setScreen(412, 915);
    spyOpen();
  };

  const badToasts = (): (string | null)[] => [...document.querySelectorAll(".toast.bad")].map((t) => t.textContent);

  it("has one listener, also where React runs effects twice", async () => {
    await seeded();
    render(
      <StrictMode>
        {themed(<App />)}
      </StrictMode>,
    );
    await settle();
    expect(backListenerCount()).toBe(1);
  });

  it.each([MAC, LINUX, WINDOWS, IPHONE, IPAD])("has no listener on %o", async (platform) => {
    const s = await seededStore(["Alpha"]);
    resetTauri({ ...s.answers, device_info: () => ({ deviceId: "d", platform: platform.os }) });
    setPlatform(platform);
    if (platform === IPHONE) setScreen(390, 844);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(backListenerCount()).toBe(0);
  });

  it("leaves while the app is still opening, and the app opens all the same", async () => {
    await seeded();
    const reading = hold("settings_read");
    render(themed(<App />));
    await back();
    expect([left(), document.querySelector(".phone-head")]).toEqual([1, null]);
    await act(async () => reading.resolve({ v: 1, lastRegion: null, names: {}, exampleOffered: true }));
    await settle();
    expect([left(), document.querySelector(".phone-head") !== null]).toEqual([1, true]);
  });

  it("leaves from the screen of a failed start", async () => {
    await seeded();
    logged();
    spyOpen().mockRejectedValueOnce(new AppError("device.io", "Could not read the device id: permission denied."));
    render(themed(<App />));
    await settle();
    expect(document.querySelector(".start-failed")).not.toBeNull();
    await back();
    expect(left()).toBe(1);
  });

  it("closes the sheet with the name being typed, and waits until that name is written before it leaves", async () => {
    await seeded();
    render(themed(<App />));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    await settle();
    const name = within(screen.getByRole("dialog", { name: "Plan" })).getByRole("textbox", { name: "Plan name" });
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "Beta" } });
    const append = tauri.answers.store_append;
    let write = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      write = resolve;
    });
    tauri.answers.store_append = async (args, options) => {
      await held;
      return append(args, options);
    };
    await back();
    expect([screen.queryByRole("dialog"), document.querySelector(".phone-head")?.textContent?.includes("Beta"), left()]).toEqual([null, true, 0]);
    await back();
    await back();
    expect(left()).toBe(0);
    write();
    await settle();
    expect([left(), badToasts()]).toEqual([1, []]);
  });

  it("says so when a change could not be written, and leaves on the next press", async () => {
    await seeded();
    logged();
    render(themed(<App />));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Plan" }));
    await settle();
    const name = within(screen.getByRole("dialog", { name: "Plan" })).getByRole("textbox", { name: "Plan name" });
    act(() => name.focus());
    fireEvent.change(name, { target: { value: "Beta" } });
    const append = tauri.answers.store_append;
    tauri.answers.store_append = () => {
      throw { code: "store.io", message: "The disk is full." };
    };
    await back();
    await back();
    expect([left(), badToasts().includes("WebBoard could not save everything: The disk is full. Press Back again to leave.")]).toEqual([0, true]);
    await back();
    expect(left()).toBe(1);
    tauri.answers.store_append = append;
  });
});

it("restores the view from webboard.place after a remount", async () => {
  await seededStore(["Alpha"]);
  spyOpen();
  const first = render(themed(<App />));
  await settle();
  fireEvent.click(screen.getByRole("tab", { name: "List" }));
  expect(JSON.parse(window.localStorage.getItem(PLACE_KEY) ?? "null")).toMatchObject({ view: "list" });
  first.unmount();
  const [p] = opened.splice(0);
  await (await p).close();
  render(themed(<App />));
  await settle();
  expect(screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected")).toBe("true");
  expect(document.querySelector('[data-slot="list"]')).not.toBeNull();
});

describe("updates", () => {
  const requestClose = async (): Promise<void> => {
    await act(async () => {
      await requestWindowClose();
    });
  };

  const offer = (order: string[], install?: (onProgress: (p: InstallProgress) => void) => Promise<void>): FoundUpdate => ({
    version: "0.2.0",
    install:
      install ??
      (async (onProgress) => {
        order.push("install");
        onProgress({ t: "downloading", downloaded: 0, total: 10 });
        onProgress({ t: "installing" });
      }),
    download: async (onProgress) => {
      order.push("download");
      onProgress({ t: "installing" });
    },
    startInstaller: async () => {
      order.push("startInstaller");
    },
  });

  it("checks once when the shell opens on the desktop and shows the line at the bottom of the sidebar", async () => {
    await seededStore(["Alpha"]);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    const line = document.querySelector("nav.sidebar")?.lastElementChild;
    expect(line?.className).toBe("update-line");
    expect(line?.querySelector(".update-status")?.textContent).toMatch(/^Up to date · checked \d\d:\d\d$/);
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    await settle();
    expect(document.querySelector(".palette")?.textContent).toContain("Check for updates");
  });

  it("neither checks nor shows the line on a phone", async () => {
    const seeded = await seededStore(["Alpha"]);
    resetTauri({ ...seeded.answers, device_info: () => ({ deviceId: "mac", platform: "ios" }) });
    setPlatform(IPHONE);
    setScreen(390, 844);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect([document.documentElement.dataset.form, toolbar()]).toEqual(["phone", null]);
    expect(checkUpdate).not.toHaveBeenCalled();
    expect(document.querySelector(".update-line")).toBeNull();
  });

  it("neither checks nor shows the line or the commands on an iPad", async () => {
    const seeded = await seededStore(["Alpha"]);
    resetTauri({ ...seeded.answers, device_info: () => ({ deviceId: "mac", platform: "ios" }) });
    setPlatform(IPAD);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(toolbar()).not.toBeNull();
    expect(checkUpdate).not.toHaveBeenCalled();
    expect(document.querySelector(".update-line")).toBeNull();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    await settle();
    const palette = document.querySelector(".palette");
    expect(palette).not.toBeNull();
    expect(palette?.textContent).toContain("About WebBoard");
    expect(palette?.textContent).not.toContain("Check for updates");
  });

  const openSettings = async (): Promise<HTMLElement> => {
    fireEvent.keyDown(window, { key: ",", code: "Comma", metaKey: true });
    await settle();
    return screen.getByRole("dialog", { name: "General" });
  };

  it("a Mac build that updates itself makes one update store, checks, and shows the line, the command and the Updates row", async () => {
    await seededStore(["Alpha"]);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(createUpdates).toHaveBeenCalledTimes(1);
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    expect(document.querySelectorAll(".update-line")).toHaveLength(1);
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    await settle();
    expect(document.querySelector(".palette")?.textContent).toContain("Check for updates");
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await settle();
    const general = await openSettings();
    expect(general.querySelector('[data-settings-row="general.updates"] .update-line')).not.toBeNull();
  });

  it("a Mac build a store updates makes no update store, never checks, and has no update line, command or Updates row", async () => {
    setPlatform(MAC_STORE);
    await seededStore(["Alpha"]);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(toolbar()).not.toBeNull();
    expect(createUpdates).not.toHaveBeenCalled();
    expect(checkUpdate).not.toHaveBeenCalled();
    expect(document.querySelector(".update-line")).toBeNull();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    await settle();
    const palette = document.querySelector(".palette");
    expect(palette?.textContent).toContain("About WebBoard");
    expect(palette?.textContent).not.toContain("Check for updates");
    expect(palette?.textContent).not.toContain("Install update and restart");
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await settle();
    const general = await openSettings();
    expect(general.querySelector('[data-settings-row="general.device"]')).not.toBeNull();
    expect(general.querySelector('[data-settings-row="general.updates"]')).toBeNull();
    expect(document.querySelector(".update-line")).toBeNull();
    expect(checkUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ["the snap", SNAP, "linux", "Updates come from the Snap Store."],
    ["the Microsoft Store build", MICROSOFT_STORE, "windows", "Updates come from the Microsoft Store."],
  ] as const)("%s makes no update store, never checks, offers no update command, and names its store in Settings", async (_, platform, os, line) => {
    await seededStore(["Alpha"]);
    setPlatform(platform);
    tauri.answers.device_info = () => ({ deviceId: "pc", platform: os });
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(toolbar()).not.toBeNull();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    await settle();
    const palette = document.querySelector(".palette");
    expect(palette?.textContent).toContain("About WebBoard");
    expect(palette?.textContent).not.toContain("Check for updates");
    expect(palette?.textContent).not.toContain("Install update and restart");
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await settle();
    fireEvent.keyDown(window, { key: ",", code: "Comma", ctrlKey: true });
    await settle();
    const row = screen.getByRole("dialog", { name: "General" }).querySelector('[data-settings-row="general.updates"]');
    expect(row?.querySelector(".settings-control")?.textContent).toBe(line);
    expect(row?.querySelector("button")).toBeNull();
    expect(document.querySelector(".update-line")).toBeNull();
    expect(createUpdates).not.toHaveBeenCalled();
    expect(checkUpdate).not.toHaveBeenCalled();
  });

  it("a development copy makes no update store, never checks, offers no update command, and says in Settings that it does not update itself", async () => {
    setPlatform(MAC_DEV_COPY);
    await seededStore(["Alpha"]);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(toolbar()).not.toBeNull();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", metaKey: true });
    await settle();
    const palette = document.querySelector(".palette");
    expect(palette?.textContent).toContain("About WebBoard");
    expect(palette?.textContent).not.toContain("Check for updates");
    expect(palette?.textContent).not.toContain("Install update and restart");
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await settle();
    const row = (await openSettings()).querySelector('[data-settings-row="general.updates"]');
    expect(row?.querySelector(".settings-control")?.textContent).toBe("This is a development copy. It does not update itself.");
    expect(row?.querySelector("button")).toBeNull();
    expect(document.querySelector(".update-line")).toBeNull();
    expect(createUpdates).not.toHaveBeenCalled();
    expect(checkUpdate).not.toHaveBeenCalled();
  });

  const onWindows = async (): Promise<void> => {
    await seededStore(["Alpha"]);
    setPlatform(WINDOWS);
    tauri.answers.device_info = () => ({ deviceId: "pc", platform: "windows" });
  };

  it("a Windows build checks, and says plainly when no update is published for it", async () => {
    await onWindows();
    vi.mocked(checkUpdate).mockResolvedValue("unpublished");
    const log = logged();
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(createUpdates).toHaveBeenCalledTimes(1);
    expect(checkUpdate).toHaveBeenCalledTimes(1);
    expect(document.querySelector("nav.sidebar .update-status")?.textContent).toBe("No update is published for this platform yet");
    expect(log).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: "k", code: "KeyK", ctrlKey: true });
    await settle();
    expect(document.querySelector(".palette")?.textContent).toContain("Check for updates");
    fireEvent.keyDown(window, { key: "Escape", code: "Escape" });
    await settle();
    fireEvent.keyDown(window, { key: ",", code: "Comma", ctrlKey: true });
    await settle();
    const row = screen.getByRole("dialog", { name: "General" }).querySelector('[data-settings-row="general.updates"]');
    expect(row?.querySelector(".update-status")?.textContent).toBe("No update is published for this platform yet");
  });

  it("on Windows, where the installer ends the app, everything is saved and closed before it starts", async () => {
    await onWindows();
    const order: string[] = [];
    vi.mocked(checkUpdate).mockResolvedValue(offer(order));
    const real = Registry.prototype.close;
    vi.spyOn(Registry.prototype, "close").mockImplementation(async function (this: Registry) {
      await real.call(this);
      order.push("registry.closed");
    });
    spyOpen();
    render(themed(<App />));
    await settle();
    order.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    expect(order).toEqual(["download", "registry.closed", "startInstaller"]);
    expect(restart).not.toHaveBeenCalled();
  });

  it("on Windows an installer that does not start shows its screen after the close", async () => {
    await onWindows();
    const failure = new Error("Access is denied.");
    vi.mocked(checkUpdate).mockResolvedValue({ ...offer([]), startInstaller: () => Promise.reject(failure) });
    const log = logged();
    spyOpen();
    render(themed(<App />));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    expect(screen.getByText("Everything is saved, but WebBoard could not start the installer of 0.2.0: Access is denied. Quit WebBoard and start it again.").className).toBe("start-bad");
    expect(log.mock.calls).toEqual([[failure]]);
    await requestClose();
    expect(windowState.destroyed).toBe(1);
  });

  it("Install and restart installs, then stops sync and closes the registry, then restarts", async () => {
    await seededStore(["Alpha"]);
    const order: string[] = [];
    vi.mocked(checkUpdate).mockResolvedValue(offer(order));
    vi.mocked(restart).mockImplementationOnce(async () => {
      order.push("restart");
    });
    vi.spyOn(SyncManager.prototype, "stop").mockImplementation(() => {
      order.push("stopSync");
    });
    const real = Registry.prototype.close;
    vi.spyOn(Registry.prototype, "close").mockImplementation(async function (this: Registry) {
      order.push("registry.close");
      await real.call(this);
    });
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(screen.getByText("WebBoard 0.2.0 is available")).toBeTruthy();
    order.length = 0;
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    expect(order).toEqual(["install", "stopSync", "registry.close", "restart"]);
  });

  it("a failed install closes nothing and shows the failure on the line", async () => {
    await seededStore(["Alpha"]);
    vi.mocked(checkUpdate).mockResolvedValue(offer([], async () => Promise.reject("signature verification failed")));
    const log = logged();
    const close = vi.spyOn(Registry.prototype, "close");
    spyOpen();
    render(themed(<App />));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    expect(screen.getByText("Could not install 0.2.0: signature verification failed")).toBeTruthy();
    expect(log.mock.calls).toEqual([["signature verification failed"]]);
    expect(close).not.toHaveBeenCalled();
    expect(restart).not.toHaveBeenCalled();
    expect(toolbar()).not.toBeNull();
  });

  it("a failed close after the install shows the installed-but-not-saved screen, never restarts, and lets the next close through", async () => {
    await seededStore(["Alpha"]);
    vi.mocked(checkUpdate).mockResolvedValue(offer([]));
    const failure = new AppError("store.io", "Could not save “Alpha”: disk full.");
    const log = logged();
    spyOpen();
    render(themed(<App />));
    await settle();
    const close = vi.spyOn(Registry.prototype, "close").mockRejectedValueOnce(failure);
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    const line = "WebBoard 0.2.0 is installed, but WebBoard could not save everything before restarting: Could not save “Alpha”: disk full. Close the window again to quit, then start WebBoard.";
    expect(screen.getByText(line).className).toBe("start-bad");
    expect(toolbar()).toBeNull();
    expect(restart).not.toHaveBeenCalled();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(log.mock.calls[0]?.[0]).toBe(failure);
    await requestClose();
    expect(windowState.destroyed).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("a failed restart after the install and the close shows the restart failure screen, and the next close quits", async () => {
    await seededStore(["Alpha"]);
    const failure = new Error("could not relaunch");
    const log = logged();
    vi.mocked(checkUpdate).mockResolvedValue(offer([]));
    vi.mocked(restart).mockRejectedValueOnce(failure);
    const close = vi.spyOn(Registry.prototype, "close");
    spyOpen();
    render(
      themed(
        <>
          <App />
          <Toasts />
        </>,
      ),
    );
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Install and restart" }));
    await settle();
    const line = "WebBoard 0.2.0 is installed and everything is saved, but WebBoard could not restart: could not relaunch Quit WebBoard and start it again.";
    expect(screen.getByText(line).className).toBe("start-bad");
    expect(toolbar()).toBeNull();
    expect(Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast"))).toEqual([]);
    expect(log.mock.calls).toEqual([[failure]]);
    expect(log.mock.calls[0]?.[0]).toBe(failure);
    expect(close).toHaveBeenCalledTimes(1);
    await requestClose();
    expect(windowState.destroyed).toBe(1);
    expect(close).toHaveBeenCalledTimes(1);
  });

  it("a failed check logs the original error", async () => {
    await seededStore(["Alpha"]);
    const failure = new Error("error sending request");
    const log = logged();
    vi.mocked(checkUpdate).mockRejectedValueOnce(failure);
    spyOpen();
    render(themed(<App />));
    await settle();
    expect(screen.getByText("Could not check for updates: error sending request")).toBeTruthy();
    expect(log.mock.calls).toEqual([[failure]]);
    expect(log.mock.calls[0]?.[0]).toBe(failure);
  });
});

describe("Dialog", () => {
  function Host(p: { onClose(): void }) {
    const [n, setN] = useState(0);
    return (
      <Dialog label="Test dialog" onClose={p.onClose}>
        <button type="button" onClick={() => setN(n + 1)}>
          First
        </button>
        <button type="button">Last</button>
      </Dialog>
    );
  }

  it("traps Tab and closes on Escape", () => {
    const onClose = vi.fn();
    render(<Host onClose={onClose} />);
    const dialog = screen.getByRole("dialog", { name: "Test dialog" });
    const first = screen.getByRole("button", { name: "First" });
    const last = screen.getByRole("button", { name: "Last" });
    const close = within(dialog).getByRole("button", { name: "Close" });
    expect(document.activeElement).toBe(first);
    last.focus();
    fireEvent.keyDown(dialog, { key: "Tab" });
    expect(document.activeElement).toBe(close);
    fireEvent.keyDown(dialog, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(dialog, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

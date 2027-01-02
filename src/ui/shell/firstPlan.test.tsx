import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { Registry } from "../../store/registry";
import { IPHONE, MAC, setPlatform } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { seededStore } from "../../test/shell";
import { ixAct, own, seedIndex } from "../../test/syncWorld";
import { tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const open: Registry[] = [];

beforeEach(() => window.localStorage.clear());

afterEach(async () => {
  cleanup();
  vi.restoreAllMocks();
  await Promise.all(open.splice(0).map((r) => r.close()));
  window.localStorage.clear();
});

const LAYOUTS: readonly (readonly [string, Platform, number, number])[] = [
  ["window", MAC, 1440, 900],
  ["phone", IPHONE, 390, 844],
];

describe.each(LAYOUTS)("what an empty plan list says in the %s", (_, platform, width, height) => {
  const says = async (o: { damaged?: boolean; over?: (r: Registry) => void } = {}): Promise<unknown[]> => {
    setPlatform(MAC);
    const s = await seededStore([]);
    setPlatform(platform);
    tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
    act(() => setScreen(width, height));
    if (o.damaged === true) seedIndex(s.mem, "local", [ixAct("c1", [], [own("ip:P", { gone: false })], "mac")]);
    const registry = await Registry.open({ clock: fixedClock("2026-11-09") });
    open.push(registry);
    o.over?.(registry);
    render(withSync(<Shell registry={registry} clock={fixedClock("2026-11-09")} />));
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 0));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
    return [document.querySelector(".empty-state") !== null, registry.plans().length, registry.indexUnreadable().length, screen.queryByText("No plan yet") !== null];
  };

  it("that there is no plan yet, when the list was read and is empty", async () => {
    expect(await says()).toEqual([true, 0, 0, true]);
  });

  it("nothing of the kind when an entry of the list cannot be read", async () => {
    expect(await says({ damaged: true })).toEqual([true, 0, 1, false]);
  });

  it("nothing of the kind when the list failed, or earlier plans wait", async () => {
    expect(await says({ over: (r) => vi.spyOn(r, "indexError").mockReturnValue(new AppError("store.io", "Disk full.")) })).toEqual([true, 0, 0, false]);
    cleanup();
    expect(await says({ over: (r) => vi.spyOn(r, "earlierPlans").mockReturnValue({ count: 2 }) })).toEqual([true, 0, 0, false]);
  });
});

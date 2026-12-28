import { act, cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { MESA_SEED, testSession, type TestSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { PLACE_KEY } from "../state";
import { ROOMY_MIN } from "./planListMode";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];
let unstub = (): void => undefined;

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  setScreen(1440, 900);
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const VARIANTS: readonly [string, "mac" | "ipad", number, Partial<Registry>, string][] = [
  ["the desk's worded buttons", "mac", 1440, {}, "Undo"],
  ["the iPad's glyph buttons", "ipad", ROOMY_MIN - 1, { device: { deviceId: "ipad", name: "iPad", platform: "ios" } }, "↶"],
];

describe.each(VARIANTS)("Undo and Redo in %s", (_name, platform, width, over, undoText) => {
  const mount = async (): Promise<TestSession> => {
    setPlatform(platform === "mac" ? MAC : IPAD);
    setScreen(width, 1194);
    const t = await testSession(MESA_SEED);
    sessions.push(t.session);
    window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "timeline", zoom: "W" }));
    render(withSync(shellFor(t, over).ui));
    await settle();
    return t;
  };
  const bar = (): HTMLElement => {
    const el = document.querySelector("header.toolbar");
    if (!(el instanceof HTMLElement)) throw new Error("no toolbar");
    return el;
  };
  const undo = (): HTMLElement => within(bar()).getByRole("button", { name: "Undo" });
  const redo = (): HTMLElement => within(bar()).getByRole("button", { name: "Redo" });
  const press = (b: HTMLElement): void => {
    act(() => {
      b.focus();
      fireEvent.click(b);
    });
  };
  const moved = (t: TestSession, times: number): void => {
    act(() => {
      Array.from({ length: times }).forEach(() => t.session.apply({ t: "move", items: ["t3"], days: 1 }));
    });
  };

  it("renders the variant under test", async () => {
    await mount();
    expect(undo().textContent).toBe(undoText);
  });

  it("hands the focus from Undo to Redo when the last undo step is taken, and back when the last redo step is", async () => {
    const t = await mount();
    moved(t, 1);
    press(undo());
    expect([document.activeElement === redo(), redo().matches(":disabled"), undo().matches(":disabled")]).toEqual([true, false, true]);
    press(redo());
    expect([document.activeElement === undo(), undo().matches(":disabled"), redo().matches(":disabled")]).toEqual([true, false, true]);
  });

  it("keeps the focus on Undo while steps are left", async () => {
    const t = await mount();
    moved(t, 2);
    press(undo());
    expect([document.activeElement === undo(), undo().matches(":disabled")]).toEqual([true, false]);
  });

  it("leaves the focus alone when the pressed button did not have it", async () => {
    const t = await mount();
    moved(t, 1);
    act(() => {
      fireEvent.click(undo());
    });
    expect([document.activeElement === document.body, undo().matches(":disabled")]).toEqual([true, true]);
  });
});

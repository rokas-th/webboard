import { act, cleanup, render, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PlanSession } from "../../store/session";
import { MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { MESA_SEED, testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];
let unstub = (): void => undefined;

beforeEach(() => {
  resetTauri({});
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  setScreen(1440, 900);
});

it("draws Undo and Redo as signs on the desk, because the German words are too long for the toolbar, and names them in full", async () => {
  setPlatform(MAC);
  setScreen(1440, 900);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  render(withSync(shellFor(t).ui));
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
  });
  const bar = document.querySelector("header.toolbar");
  if (!(bar instanceof HTMLElement)) throw new Error("no toolbar");
  expect(["Rückgängig", "Wiederholen"].map((name) => within(bar).getByRole("button", { name })).map((b) => [b.textContent, b.title])).toEqual([
    ["↶", "Rückgängig"],
    ["↷", "Wiederholen"],
  ]);
});

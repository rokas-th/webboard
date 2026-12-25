import { act, cleanup, render } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { PlanSession } from "../../store/session";
import { IPAD, setPlatform, stubVisualViewport } from "../../test/platform";
import { MESA_SEED, testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { inspectorTitle, planListTitle } from "./paneText";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];
let unstub = (): void => undefined;

afterEach(async () => {
  unstub();
  cleanup();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  setScreen(1440, 900);
});

it("titles the plan list and the inspector in German, with the keys of a German keyboard", () => {
  expect([planListTitle(true, true, false), planListTitle(false, false, false), planListTitle(false, true, true), inspectorTitle(true, true), inspectorTitle(false, false)]).toEqual([
    "Planliste ausblenden (⌘B)",
    "Planliste einblenden (Strg B)",
    "Planliste einblenden (⌘B) · braucht Aufmerksamkeit",
    "Inspektor ausblenden (⌥⌘I)",
    "Inspektor einblenden (Strg Alt I)",
  ]);
});

it("shows them on the two pane buttons of the toolbar", async () => {
  resetTauri({});
  unstub = stubVisualViewport();
  setPlatform(IPAD);
  setScreen(1194, 834);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  render(withSync(shellFor(t, { device: { deviceId: "ipad", name: "iPad", platform: "ios" } }).ui));
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
  const titles = [".sidebar-toggle", ".inspector-toggle"].map((at) => document.querySelector(`header.toolbar ${at}`)?.getAttribute("title"));
  expect(titles).toEqual([expect.stringMatching(/^Planliste (ein|aus)blenden \(⌘B\)$/), expect.stringMatching(/^Inspektor (ein|aus)blenden \(⌥⌘I\)$/)]);
});

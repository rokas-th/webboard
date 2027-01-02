import { afterEach, expect, it, vi } from "vitest";
import type { ThemeApi } from "../../design/theme/ThemeContext";
import type { PlanSession } from "../../store/session";
import { testSession } from "../../test/session";
import { testRegistry } from "../../test/shell";
import { uiState } from "../../test/ui";
import { runWith } from "../run";
import { commands, type CommandCtx } from "./commands";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const nothing = (): void => undefined;

const trashKeys = async (command: boolean, picked: readonly string[]): Promise<string | undefined> => {
  const t = await testSession([
    { id: "a", name: "Spiegel polieren" },
    { id: "b", name: "Kuppel prüfen" },
  ]);
  sessions.push(t.session);
  const r = runWith(t.session, nothing);
  const ctx: CommandCtx = {
    session: t.session,
    registry: testRegistry(t),
    ui: { ...uiState(), plan: t.session.view().plan.id, selected: "a" },
    setUi: nothing,
    run: r.run,
    undo: r.undo,
    redo: r.redo,
    readOnly: false,
    command,
    listMode: "sheet",
    list: { open: false, toggle: nothing },
    inspector: null,
    outline: null,
    clock: t.clock,
    select: nothing,
    newPlan: nothing,
    newExample: nothing,
    copyPlan: nothing,
    saveTemplate: nothing,
    useTemplate: nothing,
    reveal: nothing,
    print: nothing,
    shortcuts: nothing,
    updates: null,
    theme: { useCyberdeck: nothing, preview: nothing } as unknown as ThemeApi,
    detail: null,
    me: null,
    week: 1,
    pick: picked.length === 0 ? null : { state: { picked: new Set(picked), pickAnchor: null, selecting: false, selected: null }, pickable: picked, api: null, press: () => false, only: () => undefined, all: nothing, toggleMode: nothing, clear: nothing, extend: nothing },
  };
  return commands(ctx).find((c) => c.id === "trash")?.keys;
};

it("names the delete key as a German Mac does, and as a German PC does elsewhere", async () => {
  expect([await trashKeys(true, []), await trashKeys(false, [])]).toEqual(["Löschtaste", "Entf"]);
  expect([await trashKeys(true, ["a", "b"]), await trashKeys(false, ["a", "b"])]).toEqual(["Löschtaste", "Entf"]);
});

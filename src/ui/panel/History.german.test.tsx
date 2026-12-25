import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanSession } from "../../store/session";
import { fs, testSession, type TestSession } from "../../test/session";
import { testRegistry } from "../../test/shell";
import { uiState } from "../../test/ui";
import { withSync } from "../../test/withSync";
import { OpenChoice } from "../run";
import { UiContext } from "../state";
import { History, RevertDialog } from "./History";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (): Promise<TestSession> => {
  const t = await testSession([
    { id: "a", name: "Lens order", start: "2026-11-16", horizon: "later" },
    { id: "b", name: "Mirror test", start: "2026-11-19", horizon: "next", deps: [fs("a")] },
  ]);
  sessions.push(t.session);
  return t;
};

const labels = (): string[] => [...document.querySelectorAll(".history .hist-text")].map((e) => (e.textContent ?? "").split(" · ").slice(2).join(" · "));

describe("History in German", () => {
  it("reads the recorded labels, also inside an undo, while the plan keeps them in English", async () => {
    const t = await made();
    const { session } = t;
    const toasts = [session.apply({ t: "rename", item: "a", name: "Lens" }).toast, session.apply({ t: "move", items: ["a"], days: 2 }).toast, session.undo()?.toast, session.redo()?.toast];
    expect(toasts).toEqual([
      "«Lens order» in «Lens» umbenannt.",
      "«Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben.",
      "Rückgängig gemacht: «Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben.",
      "Wiederholt: «Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben.",
    ]);
    render(
      withSync(
        <OpenChoice.Provider value={vi.fn()}>
          <UiContext.Provider value={{ ui: uiState({}), setUi: vi.fn() }}>
            <History session={session} readOnly={false} />
          </UiContext.Provider>
        </OpenChoice.Provider>,
        { registry: testRegistry(t) },
      ),
    );
    expect(labels()).toEqual([
      "Wiederholt: «Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben",
      "Rückgängig gemacht: «Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben",
      "«Lens» um 2 Arbeitstage nach hinten verschoben; 1 abhängiger Eintrag verschoben",
      "«Lens order» in «Lens» umbenannt",
      "Plan «Plan» erstellt",
    ]);
    expect(session.history().map((e) => e.label)).toEqual([
      "Redid: Moved “Lens” later by 2 working days; 1 dependent item moved",
      "Undid: Moved “Lens” later by 2 working days; 1 dependent item moved",
      "Moved “Lens” later by 2 working days; 1 dependent item moved",
      "Renamed “Lens order” to “Lens”",
      "Created the plan “Plan”",
    ]);
  });

  it("asks before a revert with the same words", async () => {
    const { session } = await made();
    const { action } = session.apply({ t: "rename", item: "a", name: "Lens" });
    render(
      <OpenChoice.Provider value={vi.fn()}>
        <RevertDialog session={session} id={action.id} onClose={vi.fn()} />
      </OpenChoice.Provider>,
    );
    expect(document.querySelector(".revert-text p")?.textContent).toBe("«Lens order» in «Lens» umbenannt");
  });
});

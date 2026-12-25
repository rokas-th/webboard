import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PlanId } from "../../domain/model";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { AppError } from "../../services/ipc";
import type { PlanSession } from "../../store/session";
import { testSession } from "../../test/session";
import { testRegistry, type TestRegistry } from "../../test/shell";
import { useMadeToast, type Made } from "./madeToast";
import type { PlanMain } from "./selection";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const MADE: Made = { id: "new", before: "old", text: "Plan “Alpha copy” created." };

const held: { session: PlanSession | null; registry: TestRegistry | null } = { session: null, registry: null };

beforeEach(async () => {
  const t = await testSession([{ id: "a", name: "Pour the pier" }]);
  held.session = t.session;
  held.registry = testRegistry(t);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  await held.session?.close();
});

const openPlan = (id: PlanId): PlanMain => {
  if (held.session === null) throw new Error("no session");
  return { k: "open", id, session: held.session };
};

function hook(main: PlanMain, selected: PlanId | null) {
  render(<Toasts />);
  const registry = held.registry;
  if (registry === null) throw new Error("no registry");
  const selection = (m: PlanMain) => ({ main: m, open: vi.fn(), trashOwn: vi.fn(async () => true) });
  const h = renderHook((p: { main: PlanMain; selected: PlanId | null }) => useMadeToast(registry, selection(p.main), p.selected), { initialProps: { main, selected } });
  return { announce: () => act(() => h.result.current(MADE)), show: (m: PlanMain, s: PlanId | null) => h.rerender({ main: m, selected: s }) };
}

const toasts = (): (string | null)[] => screen.queryAllByRole("status").map((e) => e.textContent);

describe("useMadeToast", () => {
  it("speaks at once when the new plan is already open", () => {
    const h = hook(openPlan("new"), "new");
    h.announce();
    expect(toasts()).toEqual([MADE.text]);
  });

  it("waits while the plan before is still shown and the new one opens, then speaks once", () => {
    const h = hook(openPlan("old"), "new");
    h.announce();
    expect(toasts()).toEqual([]);
    h.show({ k: "opening", id: "new" }, "new");
    expect(toasts()).toEqual([]);
    h.show(openPlan("new"), "new");
    expect(toasts()).toEqual([MADE.text]);
    h.show({ k: "opening", id: "new" }, "new");
    h.show(openPlan("new"), "new");
    expect(toasts()).toEqual([MADE.text]);
  });

  it("says nothing later when another plan was opened first", () => {
    const h = hook(openPlan("old"), "new");
    h.announce();
    h.show(openPlan("other"), "other");
    h.show(openPlan("new"), "new");
    expect(toasts()).toEqual([]);
  });

  it("says nothing later when the new plan failed to open", () => {
    const h = hook(openPlan("old"), "new");
    h.announce();
    h.show({ k: "failed", id: "new", error: new AppError("store.io", "Disk error."), recorded: true }, "new");
    h.show(openPlan("new"), "new");
    expect(toasts()).toEqual([]);
  });
});

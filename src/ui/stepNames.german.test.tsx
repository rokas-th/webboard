import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts } from "../design/ui/Toast";
import { LOG_STYLE } from "../domain/dates";
import { stepsOf } from "../domain/steps";
import type { PlanSession } from "../store/session";
import { testSession, type TestSession } from "../test/session";
import { shellFor } from "../test/shell";
import { withSync } from "../test/withSync";
import { newStepName, renameLabel } from "./board/text";
import { columnById, rowContext } from "./list/columns";
import { listCsv } from "./list/csv";
import { listModel } from "./list/model";
import { ALL_SHOWN } from "./filter/filter";
import { DEFAULT_LIST_PREFS, type ListPrefs } from "./list/prefs";
import { planMatcher } from "./search/match";
import { OpenChoice } from "./run";
import { StepPage } from "./settings/StepPage";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../test/tauriMock"));

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (): Promise<TestSession> => {
  const t = await testSession([
    { id: "a", name: "Lens order", horizon: "later" },
    { id: "b", name: "Mirror test", horizon: "next" },
  ]);
  sessions.push(t.session);
  return t;
};

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const texts = (sel: string): (string | null)[] => [...document.querySelectorAll(sel)].map((e) => e.textContent);

const storedNames = (t: TestSession): string[] => stepsOf(t.session.view().plan).map((s) => s.name);

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

describe("the steps of a plan nobody edited, in German", () => {
  it("head the Board and its Move to menu, and a rename field left as it was writes nothing", async () => {
    const t = await made();
    render(withSync(shellFor(t).ui));
    await settle();
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    expect(texts(".col-head h2")).toEqual(["JETZT", "ALS NÄCHSTES", "SPÄTER"]);
    act(() => {
      fireEvent.contextMenu(one('[data-card="a"]'), { clientX: 40, clientY: 40 });
    });
    expect([...screen.getByRole("group", { name: "Verschieben nach" }).querySelectorAll('[role^="menuitem"]')].map((e) => e.textContent)).toEqual(["Jetzt", "Als Nächstes", "Später", "Erledigt"]);
    act(() => {
      fireEvent.keyDown(one(".context-menu"), { key: "Escape" });
    });
    const apply = vi.spyOn(t.session, "apply");
    act(() => {
      fireEvent.click(one('[data-col="next"] .col-more'));
    });
    act(() => {
      fireEvent.click(screen.getByRole("menuitem", { name: "Umbenennen" }));
    });
    const field = screen.getByRole("textbox", { name: renameLabel("Als Nächstes") });
    expect(field).toHaveProperty("value", "Als Nächstes");
    act(() => {
      fireEvent.keyDown(field, { key: "Enter" });
    });
    expect([apply.mock.calls, document.querySelector(".col-rename"), storedNames(t)]).toEqual([[], null, ["Now", "Next", "Later", "Done"]]);
  });

  it("are named on the page of a step, where the shown word is no change", async () => {
    const t = await made();
    render(
      <OpenChoice.Provider value={vi.fn()}>
        <StepPage session={t.session} readOnly={false} step="later" select={false} />
      </OpenChoice.Provider>,
    );
    const field = screen.getByRole("textbox", { name: renameLabel("Später") });
    expect(field).toHaveProperty("value", "Später");
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: " Später " } });
    fireEvent.blur(field);
    expect(apply.mock.calls).toEqual([]);
  });

  it("are named in the List, its groups, its CSV and the search", async () => {
    const t = await made();
    const ctx = rowContext(t.session.view(), () => "", null, LOG_STYLE);
    const prefs: ListPrefs = { ...DEFAULT_LIST_PREFS, cols: [{ id: "name", w: 180 }, { id: "step", w: 140 }], group: "none" };
    expect(columnById("step").value(ctx, "b")).toBe("Als Nächstes");
    expect(listCsv(ctx, prefs, null).text.split("\r\n").slice(1)).toEqual(["Lens order,Später", "Mirror test,Als Nächstes", ""]);
    expect(listModel(ctx, { ...prefs, group: "step" }, { ...ALL_SHOWN, filter: null }).sections.map((s) => s.title)).toEqual(["Als Nächstes", "Später"]);
    const matches = planMatcher(t.session.view(), () => "", "später");
    expect(["a", "b"].filter((id) => matches !== null && matches(id))).toEqual(["a"]);
  });

  it("leave a new step the first free German name", () => {
    expect([newStepName(["Now", "Jetzt"]), newStepName(["neuer schritt", "Neuer Schritt 2"])]).toEqual(["Neuer Schritt", "Neuer Schritt 3"]);
  });
});

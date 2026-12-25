import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ChangeSet } from "../../actions/update";
import type { PlanSession } from "../../store/session";
import { MESA_SEED, testSession } from "../../test/session";
import { MATCHES, NO_MATCH, STALE, UPDATE_TITLE, UpdatePreview, closeUpdate, showUpdate, shownUpdate, type UpdateAnswer } from "./UpdatePreview";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const EMPTY: ChangeSet = { fileName: "Survey plan.gantt", noMatch: false, added: [], changed: [], notInFile: [], people: [], notUpdated: [], writes: [], notes: [], replaced: [] };

const SET: ChangeSet = {
  ...EMPTY,
  added: [{ id: "a1", name: "Inspect", back: false, note: null }],
  changed: [
    { id: "c1", name: "Survey", fields: [{ field: "name", plan: "Survey", file: "Site survey" }] },
    { id: "c2", name: "Paint", fields: [{ field: "start", plan: "2026-09-14", file: "2026-09-16" }, { field: "duration", plan: "2 days", file: "3 days" }] },
  ],
  notInFile: [{ id: "n1", name: "Handover" }, { id: "n2", name: "App task" }],
  people: ["Ole Berg"],
  notUpdated: ["baselines", "defaults"],
};

const sessions: PlanSession[] = [];

const opening = async (): Promise<PlanSession> => {
  const { session } = await testSession(MESA_SEED);
  sessions.push(session);
  return session;
};

let session: PlanSession;

beforeEach(async () => {
  session = await opening();
});

afterEach(async () => {
  cleanup();
  if (shownUpdate() !== null) closeUpdate("close");
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const textOf = (root: HTMLElement): string[] => [...root.querySelectorAll("p, li")].map((e) => e.textContent ?? "");
const buttonsOf = (root: HTMLElement): string[] => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");

const opened = (set: ChangeSet, stale = false, frame?: "sheet"): { dialog: HTMLElement; answer: Promise<UpdateAnswer> } => {
  const view = render(<UpdatePreview session={session} frame={frame} />);
  let answer: Promise<UpdateAnswer> = Promise.resolve("close");
  act(() => {
    answer = showUpdate(session, { set, stale });
  });
  return { dialog: view.getByRole("dialog"), answer };
};

describe("UpdatePreview", () => {
  it("renders nothing until a preview is shown", () => {
    const { queryByRole } = render(<UpdatePreview session={session} />);
    expect(queryByRole("dialog")).toBeNull();
  });

  it("shows the counts, then each row as field: plan value → file value, and answers apply", async () => {
    const { dialog, answer } = opened(SET);
    expect(dialog.getAttribute("aria-label")).toBe(UPDATE_TITLE);
    expect(textOf(dialog)).toEqual([
      "From Survey plan.gantt",
      "1 added, 2 changed, 2 not in the file (left alone)",
      "People added: Ole Berg",
      "Added: Inspect",
      "Survey — name: Survey → Site survey",
      "Paint — start: 2026-09-14 → 2026-09-16",
      "Paint — duration: 2 days → 3 days",
      "Not in the file, left alone: Handover, App task",
      "Not updated: baselines, defaults",
    ]);
    expect(buttonsOf(dialog)).toEqual(["Close", "Cancel", "Apply"]);
    await act(async () => {
      fireEvent.click([...dialog.querySelectorAll("button")].filter((b) => b.textContent === "Apply")[0]);
      expect(await answer).toBe("apply");
    });
    expect(shownUpdate()).toBeNull();
  });

  it("answers close from the close control and from Cancel", async () => {
    const first = opened(SET);
    await act(async () => {
      fireEvent.click(first.dialog.querySelector('button[aria-label="Close"]') ?? document.body);
      expect(await first.answer).toBe("close");
    });
    cleanup();
    const second = opened(SET);
    await act(async () => {
      fireEvent.click([...second.dialog.querySelectorAll("button")].filter((b) => b.textContent === "Cancel")[0]);
      expect(await second.answer).toBe("close");
    });
  });

  it("says the plan already matches the file and offers only Close when nothing would change", () => {
    const { dialog } = opened(EMPTY);
    expect(textOf(dialog)).toEqual(["From Survey plan.gantt", MATCHES]);
    expect(buttonsOf(dialog)).toEqual(["Close", "Close"]);
  });

  it("says in one line that nothing matches and offers only Close", () => {
    const { dialog } = opened({ ...EMPTY, noMatch: true, notInFile: SET.notInFile });
    expect(textOf(dialog)).toEqual(["From Survey plan.gantt", NO_MATCH]);
    expect(buttonsOf(dialog)).toEqual(["Close", "Close"]);
  });

  it("warns above the buttons that Undo keeps replaced notes, only when a note is replaced", () => {
    const withNote: ChangeSet = {
      ...SET,
      changed: [...SET.changed, { id: "c3", name: "Build", fields: [{ field: "note", plan: "empty", file: "Frame first" }] }],
      replaced: [{ item: "c3", plan: "", file: "Frame first" }],
    };
    const { dialog } = opened(withNote);
    const warning = [...dialog.querySelectorAll("p.update-warn")];
    expect(warning.map((p) => p.textContent)).toEqual(["Undo brings back everything except replaced notes."]);
    expect(warning[0].nextElementSibling?.classList.contains("modal-actions")).toBe(true);
    expect(textOf(dialog).slice(-1)[0]).toBe("Undo brings back everything except replaced notes.");
    cleanup();
    closeUpdate("close");
    const plain = opened(SET);
    expect(plain.dialog.querySelectorAll("p.update-warn")).toHaveLength(0);
    expect(textOf(plain.dialog)).not.toContain("Undo brings back everything except replaced notes.");
  });

  it("names an item brought back from the Trash, with a row for the note it replaces and one warning", () => {
    const { dialog } = opened({
      ...EMPTY,
      added: [
        { id: "a1", name: "Survey", back: true, note: { field: "note", plan: "Site access", file: "Gate code at the office" } },
        { id: "a2", name: "Paint", back: true, note: null },
        { id: "a3", name: "Inspect", back: false, note: null },
      ],
      replaced: [{ item: "a1", plan: "Site access", file: "Gate code at the office" }],
    });
    expect([...dialog.querySelectorAll(".update-rows li")].map((li) => li.textContent)).toEqual([
      "Brought back from the Trash: Survey",
      "Survey — note: Site access → Gate code at the office",
      "Brought back from the Trash: Paint",
      "Added: Inspect",
    ]);
    expect(dialog.querySelectorAll("p.update-warn")).toHaveLength(1);
  });

  it("shows the same preview in the phone sheet, whose own Close stands for Cancel", async () => {
    const { dialog, answer } = opened(SET, true, "sheet");
    expect([dialog.className, dialog.getAttribute("aria-label")]).toEqual(["sheet", UPDATE_TITLE]);
    const text = textOf(dialog);
    expect(buttonsOf(dialog)).toEqual(["Close", "Apply"]);
    await act(async () => {
      fireEvent.click(dialog.querySelector('button[aria-label="Close"]') ?? document.body);
      expect(await answer).toBe("close");
    });
    cleanup();
    expect(textOf(opened(SET, true).dialog)).toEqual(text);
  });

  it.each([
    ["another plan", opening],
    ["no plan", async () => null],
  ])("closes for good when %s is open instead of its own", async (_what, next) => {
    const instead = await next();
    const view = render(<UpdatePreview session={session} />);
    let answer: Promise<UpdateAnswer> = Promise.resolve("apply");
    act(() => {
      answer = showUpdate(session, { set: SET, stale: false });
    });
    expect(view.queryByRole("dialog")).not.toBeNull();
    view.rerender(<UpdatePreview session={instead} />);
    expect([view.queryByRole("dialog"), shownUpdate(), await answer]).toEqual([null, null, "close"]);
    view.rerender(<UpdatePreview session={session} />);
    expect(view.queryByRole("dialog")).toBeNull();
  });

  it("closes a preview that arrives after another plan was opened, without showing it", async () => {
    const view = render(<UpdatePreview session={await opening()} />);
    let answer: Promise<UpdateAnswer> = Promise.resolve("apply");
    act(() => {
      answer = showUpdate(session, { set: SET, stale: false });
    });
    expect([view.queryByRole("dialog"), shownUpdate(), await answer]).toEqual([null, null, "close"]);
  });

  it("says when the plan changed since the last preview", () => {
    const { dialog } = opened(SET, true);
    expect(textOf(dialog).slice(0, 2)).toEqual(["From Survey plan.gantt", STALE]);
  });
});

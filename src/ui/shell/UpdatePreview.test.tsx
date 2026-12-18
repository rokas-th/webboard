import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { ChangeSet } from "../../actions/update";
import { MATCHES, NO_MATCH, STALE, UPDATE_TITLE, UpdatePreview, closeUpdate, showUpdate, shownUpdate, type UpdateAnswer } from "./UpdatePreview";

const EMPTY: ChangeSet = { fileName: "Survey plan.gantt", noMatch: false, added: [], changed: [], notInFile: [], people: [], notUpdated: [], writes: [], notes: [] };

const SET: ChangeSet = {
  ...EMPTY,
  added: [{ id: "a1", name: "Inspect" }],
  changed: [
    { id: "c1", name: "Survey", fields: [{ field: "name", plan: "Survey", file: "Site survey" }] },
    { id: "c2", name: "Paint", fields: [{ field: "start", plan: "2026-09-14", file: "2026-09-16" }, { field: "duration", plan: "2 days", file: "3 days" }] },
  ],
  notInFile: [{ id: "n1", name: "Handover" }, { id: "n2", name: "App task" }],
  people: ["Ole Berg"],
  notUpdated: ["baselines", "note of “Survey”"],
};

afterEach(() => {
  cleanup();
  if (shownUpdate() !== null) closeUpdate("close");
});

const textOf = (root: HTMLElement): string[] => [...root.querySelectorAll("p, li")].map((e) => e.textContent ?? "");
const buttonsOf = (root: HTMLElement): string[] => [...root.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent ?? "");

const opened = (set: ChangeSet, stale = false): { dialog: HTMLElement; answer: Promise<UpdateAnswer> } => {
  const view = render(<UpdatePreview />);
  let answer: Promise<UpdateAnswer> = Promise.resolve("close");
  act(() => {
    answer = showUpdate({ set, stale });
  });
  return { dialog: view.getByRole("dialog"), answer };
};

describe("UpdatePreview", () => {
  it("renders nothing until a preview is shown", () => {
    const { queryByRole } = render(<UpdatePreview />);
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
      "Not updated: baselines, note of “Survey”",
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

  it("says when the plan changed since the last preview", () => {
    const { dialog } = opened(SET, true);
    expect(textOf(dialog).slice(0, 2)).toEqual(["From Survey plan.gantt", STALE]);
  });
});

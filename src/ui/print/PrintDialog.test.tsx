import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { usePlanView, type PlanSession } from "../../store/session";
import { givePageHeight } from "../../test/printPage";
import { testSession, type SeedItem } from "../../test/session";
import { deviced } from "../../test/theme";
import { useFiltered } from "../filter/useFiltered";
import { DEFAULT_PRINT, type PrintOptions } from "./options";
import { PrintDialog } from "./PrintDialog";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

beforeEach(givePageHeight);

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const FEW: readonly SeedItem[] = [
  { id: "g1", name: "Kitchen", kind: "group" },
  { id: "a", name: "Fit", parent: "g1", start: "2026-11-10", dur: 3 },
  { id: "u", name: "Later" },
];

const MANY: readonly SeedItem[] = Array.from({ length: 120 }, (_, i) => ({ id: `t${i}`, name: `Task ${i}`, start: "2026-11-10", dur: 1 }));

function Asked(p: { session: PlanSession; collapsed: ReadonlySet<string>; onPrint(o: PrintOptions): void; onClose(): void }) {
  return <PrintDialog start={DEFAULT_PRINT} filtered={useFiltered(usePlanView(p.session))} collapsed={p.collapsed} onPrint={p.onPrint} onClose={p.onClose} />;
}

const opened = async (seed: readonly SeedItem[], collapsed: readonly string[] = []) => {
  const t = await testSession(seed);
  sessions.push(t.session);
  const onPrint = vi.fn<(o: PrintOptions) => void>();
  const onClose = vi.fn<() => void>();
  render(deviced(<Asked session={t.session} collapsed={new Set(collapsed)} onPrint={onPrint} onClose={onClose} />));
  return { onPrint, onClose };
};

const box = (): HTMLElement => screen.getByRole("dialog", { name: "Print plan" });
const press = (role: "button" | "checkbox" | "radio", name: string): void => {
  act(() => {
    fireEvent.click(within(box()).getByRole(role, { name }));
  });
};
const rows = (): (string | null)[] => [...box().querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-prow"));
const heads = (): (string | null)[] => [...box().querySelectorAll("thead th:not(.print-chart)")].map((r) => r.textContent);

describe("the print dialog", () => {
  it("offers the page, the columns and the content, as the last print looked plus people and long names", async () => {
    await opened(FEW);
    const groups = within(box()).getAllByRole("group");
    expect(groups.map((g) => [g.querySelector("legend")?.textContent, ...[...g.querySelectorAll("label")].map((l) => `${l.querySelector("input")?.checked === true ? "x" : "-"} ${l.textContent}`)])).toEqual([
      ["Page", "x Landscape", "- Portrait"],
      ["Columns", "x Assignees", "x Start and end", "x Status", "- Step", "x Waits for"],
      ["Content", "x Timeline bars", "x Show long names in full", "- Leave out what is folded"],
    ]);
  });

  it("shows each choice in the preview at once, on the very sheet that is printed", async () => {
    await opened(FEW, ["g1"]);
    const paper = within(box()).getByRole("img", { name: "Preview of the first page" });
    expect([paper.style.width, rows(), paper.querySelector(".print-one-line")]).toEqual(["297mm", ["g1", "a", "u"], null]);
    press("radio", "Portrait");
    press("checkbox", "Status");
    press("checkbox", "Step");
    press("checkbox", "Show long names in full");
    press("checkbox", "Leave out what is folded");
    expect([paper.style.width, rows(), heads(), paper.querySelector(".print-one-line") !== null]).toEqual(["210mm", ["g1", "u"], ["Item", "Assignees", "Start", "End", "Days", "Step", "Waits for"], true]);
  });

  it("prints with the choices, and Cancel prints nothing", async () => {
    const { onPrint, onClose } = await opened(FEW);
    press("radio", "Portrait");
    press("checkbox", "Timeline bars");
    press("button", "Print…");
    expect([onPrint.mock.calls, onClose.mock.calls.length]).toEqual([[[{ ...DEFAULT_PRINT, orientation: "portrait", chart: false }]], 0]);
    press("button", "Cancel");
    expect([onPrint.mock.calls.length, onClose.mock.calls.length]).toEqual([1, 1]);
  });

  it("draws no more rows than a page can hold, and says that all are printed", async () => {
    await opened(MANY);
    expect(rows()).toHaveLength(33);
    expect(within(box()).getByRole("status").textContent).toBe("The preview shows only the first A4 page. All 120 rows are printed.");
    press("radio", "Portrait");
    expect(rows()).toHaveLength(48);
  });

  it("does not guess when the page has no height", async () => {
    vi.restoreAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(opened(FEW)).rejects.toThrow("PrintDialog: the page of the preview has no height");
  });

  it("says when everything is on the page shown", async () => {
    await opened(FEW);
    expect(within(box()).getByRole("status").textContent).toBe("Everything fits on one A4 page.");
  });
});

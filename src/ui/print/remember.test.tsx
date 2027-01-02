import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clearToasts, COPY_DETAILS, DETAILS_COPIED, Toasts } from "../../design/ui/Toast";
import { DEFAULT_PRINT, type PrintOptions } from "./options";
import { loadPrint, parsePrint, PRINT_KEY, savePrint } from "./remember";

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
  act(clearToasts);
  cleanup();
});

const OTHER: PrintOptions = { orientation: "portrait", person: false, dates: false, status: false, step: true, waits: false, chart: false, wrap: false, folded: true };

const toasts = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((t) => t.textContent);

describe("the remembered print choices", () => {
  it("start as the defaults, and come back as they were saved", () => {
    render(<Toasts />);
    expect(loadPrint(window.localStorage)).toEqual(DEFAULT_PRINT);
    savePrint(window.localStorage, OTHER);
    expect([loadPrint(window.localStorage), toasts()]).toEqual([OTHER, []]);
  });

  it("are refused when a field is missing, unknown or of another kind", () => {
    const record = { v: 1, ...OTHER };
    expect(parsePrint(JSON.stringify(record))).toEqual(OTHER);
    const { wrap, ...short } = record;
    expect(wrap).toBe(false);
    [short, { ...record, extra: true }, { ...record, v: 2 }, { ...record, orientation: "sideways" }, { ...record, chart: "yes" }, [], null].forEach((bad) => expect(parsePrint(JSON.stringify(bad))).toBeNull());
    expect(parsePrint("{")).toBeNull();
  });

  it("say when they could not be read, show what was stored, and are reset", async () => {
    window.localStorage.setItem(PRINT_KEY, "{broken");
    render(<Toasts />);
    act(() => expect(loadPrint(window.localStorage)).toEqual(DEFAULT_PRINT));
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toContain("Saved print choices could not be read; they were reset.");
    const copied = vi.fn(() => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText: copied } });
    fireEvent.click(screen.getByRole("button", { name: COPY_DETAILS }));
    expect(copied.mock.calls).toEqual([["The record was: {broken"]]);
    await screen.findByText(DETAILS_COPIED);
    expect(window.localStorage.getItem(PRINT_KEY)).toBeNull();
  });
});

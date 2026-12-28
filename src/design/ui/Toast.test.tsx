import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, CLOSE_TOAST, COPY_DETAILS, DETAILS_COPIED, DISMISS, TOAST_ACTION_MS, TOAST_MS, toast, Toasts, toastWithAction, withdrawToastActions } from "./Toast";

beforeEach(() => {
  vi.useFakeTimers();
  clearToasts();
});

afterEach(() => {
  cleanup();
  clearToasts();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const texts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);

describe("Toasts", () => {
  it("drops an ok or plain toast after TOAST_MS", () => {
    render(<Toasts />);
    act(() => {
      toast("Saved", "ok");
      toast("Moved");
    });
    expect(screen.getAllByRole("status").map((e) => e.textContent)).toEqual(["Saved", "Moved"]);
    act(() => {
      vi.advanceTimersByTime(TOAST_MS);
    });
    expect(texts()).toEqual([]);
  });

  it("keeps a bad toast as an alert until it is dismissed", () => {
    render(<Toasts />);
    act(() => toast("Import failed: bad file", "bad"));
    act(() => {
      vi.advanceTimersByTime(TOAST_MS * 10);
    });
    const alert = screen.getByRole("alert");
    expect([alert.textContent, alert.className]).toEqual(["Import failed: bad file", "toast bad"]);
    expect(screen.queryAllByRole("status")).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: DISMISS }));
    expect(texts()).toEqual([]);
  });

  it("dismisses only the toast whose button was pressed", () => {
    render(<Toasts />);
    act(() => {
      toast("First", "bad");
      toast("Second", "bad");
    });
    fireEvent.click(screen.getAllByRole("button", { name: DISMISS })[0]);
    expect(texts()).toEqual(["Second"]);
  });

  it("offers Copy details only when the toast carries details, and copies them", async () => {
    const writeText = vi.fn((_: string) => Promise.resolve());
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    render(<Toasts />);
    act(() => {
      toast("Plain failure", "bad");
      toast("Boom", "bad", "Error: Boom\n    at render (Shell.tsx:1:1)");
    });
    const copies = screen.getAllByRole("button", { name: COPY_DETAILS });
    expect(copies.length).toBe(1);
    await act(async () => {
      fireEvent.click(copies[0]);
      await Promise.resolve();
    });
    expect(writeText.mock.calls).toEqual([["Error: Boom\n    at render (Shell.tsx:1:1)"]]);
    expect(texts()).toEqual(["Plain failure", "Boom", DETAILS_COPIED]);
  });

  it("says a refused copy failed, what to do instead, and logs the cause", async () => {
    const refused = new Error("Clipboard refused");
    const writeText = vi.fn((_: string) => Promise.reject(refused));
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Toasts />);
    act(() => toast("Boom", "bad", "stack"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: COPY_DETAILS }));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getAllByRole("alert").map((e) => e.textContent)).toEqual(["Boom", "Could not copy the details: Clipboard refused. Select the text and copy it by hand."]);
    expect(log.mock.calls).toEqual([[refused]]);
  });

  it("says the copy failed when the webview has no clipboard, and logs the cause", async () => {
    vi.stubGlobal("navigator", { ...navigator, clipboard: undefined });
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    render(<Toasts />);
    act(() => toast("Boom", "bad", "stack"));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: COPY_DETAILS }));
      await Promise.resolve();
      await Promise.resolve();
    });
    const shown = screen.getAllByRole("alert").map((e) => e.textContent);
    expect(shown[0]).toBe("Boom");
    expect(shown[1]).toMatch(/^Could not copy the details: .+\. Select the text and copy it by hand\.$/);
    expect(log.mock.calls.length).toBe(1);
    expect(log.mock.calls[0][0]).toBeInstanceOf(TypeError);
  });

  it("offers an action and a close control, runs the action once and drops the toast before it", () => {
    render(<Toasts />);
    const gone = vi.fn();
    const run = vi.fn(() => expect(gone).toHaveBeenCalledTimes(1));
    act(() => {
      toastWithAction("Moved", { label: "Undo", run }, gone);
    });
    expect([screen.getByRole("status").textContent, screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)]).toEqual(["Moved", ["Undo", CLOSE_TOAST]]);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect([texts(), run.mock.calls.length]).toEqual([[], 1]);
    act(() => {
      vi.advanceTimersByTime(TOAST_ACTION_MS);
    });
    expect(gone).toHaveBeenCalledTimes(1);
  });

  it("closes an offer without running it, and lets it go by itself after TOAST_ACTION_MS", () => {
    render(<Toasts />);
    const run = vi.fn();
    const gone = vi.fn();
    act(() => {
      toastWithAction("First", { label: "Undo", run }, gone);
    });
    fireEvent.click(screen.getByRole("button", { name: CLOSE_TOAST }));
    expect([texts(), gone.mock.calls.length]).toEqual([[], 1]);
    act(() => {
      toastWithAction("Second", { label: "Undo", run }, gone);
    });
    act(() => {
      vi.advanceTimersByTime(TOAST_ACTION_MS - 1);
    });
    expect(texts()).toEqual(["Second"]);
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect([texts(), gone.mock.calls.length, run.mock.calls.length]).toEqual([[], 2, 0]);
  });

  it("withdraws the action and keeps the text and the close control", () => {
    render(<Toasts />);
    const box: { withdraw: () => void } = { withdraw: () => undefined };
    act(() => {
      box.withdraw = toastWithAction("First", { label: "Undo", run: vi.fn() }, vi.fn());
      toastWithAction("Second", { label: "Undo", run: vi.fn() }, vi.fn());
    });
    act(() => box.withdraw());
    expect([texts(), screen.getAllByRole("button", { name: "Undo" }).length, screen.getAllByRole("button", { name: CLOSE_TOAST }).length]).toEqual([["First", "Second"], 1, 2]);
    act(() => withdrawToastActions());
    expect([texts(), screen.queryAllByRole("button", { name: "Undo" })]).toEqual([["First", "Second"], []]);
  });

  it("gives a plain toast no button", () => {
    render(<Toasts />);
    act(() => toast("Moved"));
    expect(screen.queryAllByRole("button")).toEqual([]);
  });
});

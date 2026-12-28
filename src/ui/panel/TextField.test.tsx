import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextField } from "./TextField";

afterEach(() => {
  cleanup();
});

const field = (): HTMLInputElement => {
  const el = screen.getByRole("textbox", { name: "Name" });
  if (!(el instanceof HTMLInputElement)) throw new Error("no name input");
  return el;
};

const shown = (value: string, onCommit: (next: string) => boolean) => {
  const r = render(<TextField value={value} label="Name" className="title-input" readOnly={false} onCommit={onCommit} />);
  return (next: string): void => r.rerender(<TextField value={next} label="Name" className="title-input" readOnly={false} onCommit={onCommit} />);
};

describe("TextField when the app goes to the background", () => {
  const turn = (state: DocumentVisibilityState): void => {
    vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
    act(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
  };

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it("saves the name being typed once, keeps the field and saves only new text on leaving", () => {
    const onCommit = vi.fn((_: string) => true);
    const stored = shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Design revisit" } });
    turn("hidden");
    expect(onCommit.mock.calls).toEqual([["Design revisit"]]);
    stored("Design revisit");
    turn("visible");
    turn("hidden");
    expect(document.activeElement).toBe(field());
    fireEvent.blur(field());
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("leaves an emptied name, an untouched one and one without the focus alone", () => {
    const onCommit = vi.fn((_: string) => false);
    shown("Design review", onCommit);
    turn("hidden");
    act(() => field().focus());
    turn("hidden");
    fireEvent.change(field(), { target: { value: "  " } });
    turn("hidden");
    expect(onCommit).not.toHaveBeenCalled();
    expect(field().value).toBe("  ");
  });

  it("keeps a refused name in the field and offers it again on leaving", () => {
    const onCommit = vi.fn((_: string) => false);
    shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Taken" } });
    turn("hidden");
    expect(field().value).toBe("Taken");
    fireEvent.blur(field());
    expect(onCommit.mock.calls).toEqual([["Taken"], ["Taken"]]);
    expect(field().value).toBe("Design review");
  });

  it("does not save a date or a number that is still being typed", () => {
    const onCommit = vi.fn((_: string) => true);
    render(<TextField type="number" value="12" label="Days" className="n" readOnly={false} onCommit={onCommit} />);
    const days = screen.getByRole("spinbutton", { name: "Days" });
    act(() => days.focus());
    fireEvent.change(days, { target: { value: "1" } });
    turn("hidden");
    expect(onCommit).not.toHaveBeenCalled();
  });
});

describe("TextField under a remote change", () => {
  it("keeps the focused draft through a remote change and commits the draft", () => {
    const onCommit = vi.fn((_: string) => true);
    const remote = shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Design revi" } });
    remote("Design sync");
    expect(field().value).toBe("Design revi");
    fireEvent.change(field(), { target: { value: "Design revisit" } });
    fireEvent.blur(field());
    expect(onCommit.mock.calls).toEqual([["Design revisit"]]);
  });

  it("commits the focused draft on Enter after a remote change", () => {
    const onCommit = vi.fn((_: string) => true);
    const remote = shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Mine" } });
    remote("Theirs");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onCommit.mock.calls).toEqual([["Mine"]]);
  });

  it("follows a remote change in a focused field the user has not edited, and writes nothing on blur", () => {
    const onCommit = vi.fn((_: string) => true);
    const remote = shown("Design review", onCommit);
    act(() => field().focus());
    remote("Design sync");
    expect(field().value).toBe("Design sync");
    fireEvent.blur(field());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits once on Enter and leaves the field, then shows the stored value", () => {
    const onCommit = vi.fn((_: string) => true);
    const remote = shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: " Design  sync " } });
    act(() => {
      fireEvent.keyDown(field(), { key: "Enter" });
    });
    expect(onCommit.mock.calls).toEqual([["Design  sync"]]);
    expect(document.activeElement).not.toBe(field());
    remote("Design sync");
    expect(field().value).toBe("Design sync");
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("takes a remote change while the field is not focused", () => {
    const onCommit = vi.fn((_: string) => true);
    const remote = shown("Design review", onCommit);
    fireEvent.change(field(), { target: { value: "Design revi" } });
    remote("Design sync");
    expect(field().value).toBe("Design sync");
  });
});

describe("TextField keys", () => {
  const dateField = (): HTMLInputElement => {
    const el = screen.getByLabelText("Start");
    if (!(el instanceof HTMLInputElement)) throw new Error("no date input");
    return el;
  };

  it("puts the stored text back on Escape, leaves the field and writes nothing", () => {
    const onCommit = vi.fn((_: string) => true);
    shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Design typo" } });
    const esc = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    act(() => {
      field().dispatchEvent(esc);
    });
    expect([field().value, document.activeElement === field(), esc.defaultPrevented]).toEqual(["Design review", false, true]);
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("commits a date on Enter and puts it back on Escape, leaving the field both times", () => {
    const onCommit = vi.fn((_: string) => true);
    render(<TextField type="date" value="2026-11-16" label="Start" className="date-input" readOnly={false} onCommit={onCommit} />);
    act(() => dateField().focus());
    fireEvent.change(dateField(), { target: { value: "2026-11-18" } });
    act(() => {
      fireEvent.keyDown(dateField(), { key: "Enter" });
    });
    expect([onCommit.mock.calls, document.activeElement === dateField()]).toEqual([[["2026-11-18"]], false]);
    act(() => dateField().focus());
    fireEvent.change(dateField(), { target: { value: "2026-12-01" } });
    act(() => {
      fireEvent.keyDown(dateField(), { key: "Escape" });
    });
    expect([dateField().value, document.activeElement === dateField(), onCommit.mock.calls.length]).toEqual(["2026-11-16", false, 1]);
  });

  it("inside a dialog, Escape and Enter hand focus to the dialog so the next Escape can close it", () => {
    const onCommit = vi.fn((_: string) => true);
    render(
      <div role="dialog" aria-modal="true" tabIndex={-1} aria-label="Sheet">
        <TextField value="Design review" label="Name" className="title-input" readOnly={false} onCommit={onCommit} />
      </div>,
    );
    const box = screen.getByRole("dialog");
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Other" } });
    act(() => {
      fireEvent.keyDown(field(), { key: "Escape" });
    });
    expect([field().value, document.activeElement === box]).toEqual(["Design review", true]);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Other" } });
    act(() => {
      fireEvent.keyDown(field(), { key: "Enter" });
    });
    expect([onCommit.mock.calls, document.activeElement === box]).toEqual([[["Other"]], true]);
  });

  it("puts the stored value back when the commit is refused on Enter, and leaves the field", () => {
    const onCommit = vi.fn((_: string) => false);
    shown("Design review", onCommit);
    act(() => field().focus());
    fireEvent.change(field(), { target: { value: "Bad" } });
    act(() => {
      fireEvent.keyDown(field(), { key: "Enter" });
    });
    expect([onCommit.mock.calls, field().value, document.activeElement === field()]).toEqual([[["Bad"]], "Design review", false]);
  });

  it("is a number field with its own bounds", () => {
    const onCommit = vi.fn((_: string) => true);
    render(<TextField type="number" min="1" max="3650" value="3" label="Duration" className="num-input" readOnly={false} onCommit={onCommit} />);
    const el = screen.getByRole("spinbutton", { name: "Duration" });
    if (!(el instanceof HTMLInputElement)) throw new Error("no number input");
    expect([el.min, el.max, el.value]).toEqual(["1", "3650", "3"]);
    act(() => el.focus());
    fireEvent.change(el, { target: { value: "5" } });
    act(() => {
      fireEvent.keyDown(el, { key: "Enter" });
    });
    expect(onCommit.mock.calls).toEqual([["5"]]);
  });
});

describe("TextField keyboard traits", () => {
  const TRAITS = ["enterkeyhint", "autocapitalize", "autocorrect", "spellcheck", "inputmode"];
  const traitsOf = (el: Element): (string | null)[] => TRAITS.map((a) => el.getAttribute(a));

  it("asks a name field for a Done key, sentence capitals, no autocorrect and no spell check", () => {
    shown("Design review", () => true);
    expect(traitsOf(field())).toEqual(["done", "sentences", "off", "false", null]);
  });

  it("gives a number field the number pad only when asked, and no name traits", () => {
    const r = render(<TextField type="number" inputMode="numeric" value="3" label="Duration" className="num-input" readOnly={false} onCommit={() => true} />);
    expect(traitsOf(screen.getByRole("spinbutton", { name: "Duration" }))).toEqual([null, null, null, null, "numeric"]);
    r.unmount();
    render(<TextField type="number" value="0" label="Lag" className="num-input" readOnly={false} onCommit={() => true} />);
    expect(traitsOf(screen.getByRole("spinbutton", { name: "Lag" }))).toEqual([null, null, null, null, null]);
  });

  it("leaves a date field's keyboard alone", () => {
    const { container } = render(<TextField type="date" value="2026-11-10" label="Start" className="date-input" readOnly={false} onCommit={() => true} />);
    const el = container.querySelector("input");
    if (el === null) throw new Error("no date input");
    expect(traitsOf(el)).toEqual([null, null, null, null, null]);
  });
});

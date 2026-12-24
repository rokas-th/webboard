import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Switch } from "./Switch";

afterEach(cleanup);

const button = (): HTMLElement => screen.getByRole("switch", { name: "Sync" });

describe("Switch", () => {
  it("toggles on a press and carries no aria-disabled when nothing is out", () => {
    const onToggle = vi.fn();
    render(<Switch label="Sync" checked={false} onToggle={onToggle} />);
    fireEvent.click(button());
    expect([onToggle.mock.calls.length, button().hasAttribute("aria-disabled"), button().matches(":disabled")]).toEqual([1, false, false]);
  });

  it("keeps the focus, says aria-disabled and ignores presses while a write is out", () => {
    const onToggle = vi.fn();
    const { rerender } = render(<Switch label="Sync" checked={false} onToggle={onToggle} />);
    button().focus();
    rerender(<Switch label="Sync" checked={false} busy onToggle={onToggle} />);
    fireEvent.click(button());
    expect([onToggle.mock.calls.length, button().getAttribute("aria-disabled"), button().matches(":disabled"), document.activeElement === button()]).toEqual([0, "true", false, true]);
    rerender(<Switch label="Sync" checked onToggle={onToggle} />);
    fireEvent.click(button());
    expect([onToggle.mock.calls.length, button().hasAttribute("aria-disabled"), document.activeElement === button()]).toEqual([1, false, true]);
  });

  it("is still disabled outright when the caller says so", () => {
    render(<Switch label="Sync" checked={false} disabled onToggle={vi.fn()} />);
    expect(button().matches(":disabled")).toBe(true);
  });
});

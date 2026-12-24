import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { inFlight } from "./inFlight";

afterEach(cleanup);

describe("inFlight", () => {
  it("leaves a button whose step is not running pressable and unmarked", () => {
    const press = vi.fn();
    render(
      <button type="button" {...inFlight(false, press)}>
        Go
      </button>,
    );
    const b = screen.getByRole("button", { name: "Go" });
    fireEvent.click(b);
    expect([press.mock.calls.length, b.hasAttribute("aria-disabled"), b.matches(":disabled")]).toEqual([1, false, false]);
  });

  it("marks a button whose step is running, ignores its press and keeps its focus", () => {
    const press = vi.fn();
    render(
      <button type="button" {...inFlight(true, press)}>
        Go
      </button>,
    );
    const b = screen.getByRole("button", { name: "Go" });
    b.focus();
    fireEvent.click(b);
    expect([press.mock.calls.length, b.getAttribute("aria-disabled"), b.matches(":disabled"), document.activeElement === b]).toEqual([0, "true", false, true]);
  });
});

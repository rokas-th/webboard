import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { pressStep } from "./stepFocus";

afterEach(cleanup);

function Stepper(p: { opposite: boolean }) {
  const [n, setN] = useState(1);
  const down = useRef<HTMLButtonElement>(null);
  const up = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={down} type="button" disabled={n <= 0} onClick={(e) => pressStep(e.currentTarget, () => setN(n - 1), up, "Stepper")}>
        Down
      </button>
      {p.opposite && (
        <button ref={up} type="button" disabled={n >= 2} onClick={(e) => pressStep(e.currentTarget, () => setN(n + 1), down, "Stepper")}>
          Up
        </button>
      )}
    </>
  );
}

describe("pressStep", () => {
  it("hands the focus to the opposite control when the press disables the focused one", () => {
    render(<Stepper opposite />);
    const down = screen.getByRole("button", { name: "Down" });
    act(() => {
      down.focus();
      fireEvent.click(down);
    });
    expect([down.matches(":disabled"), document.activeElement === screen.getByRole("button", { name: "Up" })]).toEqual([true, true]);
  });

  it("throws when the opposite control it must hand the focus to is not rendered", () => {
    render(<Stepper opposite={false} />);
    const down = screen.getByRole("button", { name: "Down" });
    if (!(down instanceof HTMLButtonElement)) throw new Error("Down is not a button");
    down.focus();
    expect(() => pressStep(down, () => undefined, { current: null }, "Stepper")).not.toThrow();
    down.setAttribute("disabled", "");
    expect(() => pressStep(down, () => undefined, { current: null }, "Stepper")).toThrow("Stepper: no opposite step to keep the focus on");
  });

  it("throws when the opposite control does not take the focus", () => {
    render(<Stepper opposite />);
    const down = screen.getByRole("button", { name: "Down" });
    const up = screen.getByRole("button", { name: "Up" });
    if (!(down instanceof HTMLButtonElement) || !(up instanceof HTMLButtonElement)) throw new Error("Down or Up is not a button");
    down.focus();
    const bothBound = (): void => {
      down.setAttribute("disabled", "");
      up.setAttribute("disabled", "");
    };
    expect(() => pressStep(down, bothBound, { current: up }, "Stepper")).toThrow("Stepper: the opposite step did not take the focus");
  });
});

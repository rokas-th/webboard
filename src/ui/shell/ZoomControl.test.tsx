import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Zoom } from "../state";
import { ZoomControl } from "./ZoomControl";

afterEach(cleanup);

const shown = (zoom: Zoom, fitPpd: number | null, command = true) => {
  const onZoom = vi.fn<(z: Zoom) => void>();
  render(<ZoomControl zoom={zoom} fitPpd={fitPpd} command={command} onZoom={onZoom} />);
  const button = (name: string): HTMLButtonElement => screen.getByRole<HTMLButtonElement>("button", { name });
  return { onZoom, button };
};

const level = (): string | null => {
  const el = document.querySelector("output.zoom-level");
  if (el === null) throw new Error("no .zoom-level");
  return el.textContent;
};

describe("ZoomControl", () => {
  it("is a group of minus, the level, plus and Fit, titled with the Mac keys", () => {
    const { button } = shown("2M", null);
    const group = screen.getByRole("group", { name: "Zoom" });
    expect(group.className).toBe("seg seg-zoom");
    expect([...group.children].map((c) => [c.tagName, c.className, c.textContent])).toEqual([
      ["BUTTON", "zoom-step", "−"],
      ["OUTPUT", "zoom-level", "2 months"],
      ["BUTTON", "zoom-step", "+"],
      ["BUTTON", "zoom-fit", "Fit"],
    ]);
    expect(["Zoom out", "Zoom in", "Fit"].map((n) => button(n).title)).toEqual(["Zoom out (⌘−)", "Zoom in (⌘=)", "Fit the whole plan (⌘0)"]);
    expect(button("Fit").getAttribute("aria-pressed")).toBe("false");
  });

  it("titles the buttons with Ctrl off the Mac", () => {
    const { button } = shown("W", null, false);
    expect(["Zoom out", "Zoom in", "Fit"].map((n) => button(n).title)).toEqual(["Zoom out (Ctrl −)", "Zoom in (Ctrl =)", "Fit the whole plan (Ctrl 0)"]);
  });

  it("steps one rung each way and turns Fit on", () => {
    const { onZoom, button } = shown("M", null);
    fireEvent.click(button("Zoom in"));
    fireEvent.click(button("Zoom out"));
    fireEvent.click(button("Fit"));
    expect(onZoom.mock.calls).toEqual([["2W"], ["2M"], ["F"]]);
  });

  it("disables a step with no rung left in its direction", () => {
    const top = shown("D", null);
    expect([top.button("Zoom in").disabled, top.button("Zoom out").disabled]).toEqual([true, false]);
    cleanup();
    const bottom = shown("Y", null);
    expect([bottom.button("Zoom in").disabled, bottom.button("Zoom out").disabled]).toEqual([false, true]);
  });

  it("in Fit shows the level Fit, presses Fit, does nothing on a second press, and steps from the measured fit", () => {
    const { onZoom, button } = shown("F", 2.5);
    expect([level(), button("Fit").getAttribute("aria-pressed"), button("Fit").className]).toEqual(["Fit", "true", "zoom-fit active"]);
    expect([button("Zoom in").disabled, button("Zoom out").disabled]).toEqual([false, true]);
    fireEvent.click(button("Fit"));
    fireEvent.click(button("Zoom in"));
    expect(onZoom.mock.calls).toEqual([["Y"]]);
  });

  it("hands the focus to the opposite step when a focused step reaches the end of the ladder", () => {
    const { onZoom, button } = shown("W", null);
    button("Zoom in").focus();
    fireEvent.click(button("Zoom in"));
    expect([onZoom.mock.calls, document.activeElement]).toEqual([[["D"]], button("Zoom out")]);
    cleanup();
    const low = shown("Q", null);
    low.button("Zoom out").focus();
    fireEvent.click(low.button("Zoom out"));
    expect([low.onZoom.mock.calls, document.activeElement]).toEqual([[["Y"]], low.button("Zoom in")]);
    cleanup();
    const mid = shown("M", null);
    mid.button("Zoom in").focus();
    fireEvent.click(mid.button("Zoom in"));
    expect(document.activeElement).toBe(mid.button("Zoom in"));
  });

  it("leaves the focus alone when the step was pressed without it", () => {
    const { button } = shown("W", null);
    fireEvent.click(button("Zoom in"));
    expect(document.activeElement).toBe(document.body);
  });

  it("disables both steps in Fit before the timeline measured it", () => {
    const { onZoom, button } = shown("F", null);
    expect([button("Zoom in").disabled, button("Zoom out").disabled]).toEqual([true, true]);
    fireEvent.click(button("Zoom in"));
    expect(onZoom).not.toHaveBeenCalled();
  });
});

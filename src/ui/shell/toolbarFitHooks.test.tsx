import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSearchField, useToolbarTight } from "./toolbarFit";

interface Bar {
  bar: HTMLElement;
  padding: { left: number };
}

const sized = (el: Element, width: number): void => {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, width, 30));
};

const build = (clientWidth: number, end: "plain" | "glass"): Bar => {
  const bar = document.createElement("header");
  bar.className = "toolbar";
  const start = document.createElement("div");
  start.className = "toolbar-group toolbar-start";
  const brand = document.createElement("span");
  sized(brand, end === "glass" ? 100 : 150);
  start.append(brand);
  const tail = document.createElement("div");
  tail.className = "toolbar-group toolbar-end";
  const last = document.createElement("button");
  if (end === "glass") last.dataset["tb"] = "search";
  sized(last, end === "glass" ? 40 : 150);
  tail.append(last);
  bar.append(start, tail);
  Object.defineProperty(bar, "clientWidth", { configurable: true, value: clientWidth });
  document.body.append(bar);
  const padding = { left: 96 };
  const real = window.getComputedStyle.bind(window);
  vi.spyOn(window, "getComputedStyle").mockImplementation((el: Element) => {
    if (el !== bar && el !== start && el !== tail && el.parentElement !== start && el.parentElement !== tail) return real(el);
    const own = el === bar ? { display: "grid", paddingLeft: `${padding.left}px` } : el === start || el === tail ? { display: "flex", paddingLeft: "0px" } : { display: "block", paddingLeft: "0px" };
    return { ...own, paddingRight: "0px", columnGap: "10px" } as unknown as CSSStyleDeclaration;
  });
  return { bar, padding };
};

const transitionEnd = (target: Element, propertyName: string): void => {
  const e = new Event("transitionend", { bubbles: true });
  Object.defineProperty(e, "propertyName", { value: propertyName });
  act(() => {
    target.dispatchEvent(e);
  });
};

afterEach(() => {
  document.body.replaceChildren();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

describe("the toolbar fit hooks follow the full-screen padding", () => {
  it("useToolbarTight re-checks when the bar's padding-left transition ends", () => {
    const b = build(400, "plain");
    const { result } = renderHook(() => useToolbarTight({ current: b.bar }));
    expect(result.current).toBe(true);
    b.padding.left = 24;
    transitionEnd(b.bar, "padding-left");
    expect(result.current).toBe(false);
    b.padding.left = 96;
    transitionEnd(b.bar, "padding-left");
    expect(result.current).toBe(true);
  });

  it("useToolbarTight ignores the transitions of the controls inside the bar", () => {
    const b = build(400, "plain");
    const { result } = renderHook(() => useToolbarTight({ current: b.bar }));
    b.padding.left = 24;
    const first = b.bar.querySelector("button");
    if (first === null) throw new Error("no button in the bar");
    transitionEnd(first, "background-color");
    transitionEnd(b.bar, "padding-right");
    expect(result.current).toBe(true);
    transitionEnd(b.bar, "padding-left");
    expect(result.current).toBe(false);
  });

  it("useToolbarTight stops listening on unmount", () => {
    const b = build(400, "plain");
    const removed = vi.spyOn(b.bar, "removeEventListener");
    const added = vi.spyOn(b.bar, "addEventListener");
    const { unmount } = renderHook(() => useToolbarTight({ current: b.bar }));
    const handler = added.mock.calls.find((c) => c[0] === "transitionend")?.[1];
    expect(handler).toBeDefined();
    unmount();
    expect(removed.mock.calls.some((c) => c[0] === "transitionend" && c[1] === handler)).toBe(true);
  });

  it("useSearchField re-checks when the bar's padding-left transition ends, and only then", () => {
    const b = build(470, "glass");
    const { result } = renderHook(() => useSearchField({ current: b.bar }, true));
    expect(result.current).toBe(false);
    b.padding.left = 24;
    const glass = b.bar.querySelector('[data-tb="search"]');
    if (glass === null) throw new Error("no search glass in the bar");
    transitionEnd(glass, "color");
    expect(result.current).toBe(false);
    transitionEnd(b.bar, "padding-left");
    expect(result.current).toBe(true);
  });

  it("useSearchField stops listening on unmount", () => {
    const b = build(470, "glass");
    const removed = vi.spyOn(b.bar, "removeEventListener");
    const added = vi.spyOn(b.bar, "addEventListener");
    const { unmount } = renderHook(() => useSearchField({ current: b.bar }, true));
    const handler = added.mock.calls.find((c) => c[0] === "transitionend")?.[1];
    expect(handler).toBeDefined();
    unmount();
    expect(removed.mock.calls.some((c) => c[0] === "transitionend" && c[1] === handler)).toBe(true);
  });
});

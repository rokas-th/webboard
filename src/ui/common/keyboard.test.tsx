import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_PHONE, coverWindow, IPHONE, LINUX, setPlatform, stubVisualViewport } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { useFieldAboveKeyboard, useKeyboardHeight, useRoomAboveKeyboard } from "./keyboard";

const height = (h: number): void => {
  act(() => {
    Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: h });
    window.dispatchEvent(new Event("resize"));
  });
};

const scrolled = (): unknown[] => vi.mocked(Element.prototype.scrollIntoView).mock.contexts;

function Page(): ReactElement {
  useFieldAboveKeyboard();
  return (
    <>
      <textarea aria-label="Notes" />
      <input type="range" aria-label="Progress" />
      <button type="button">Open</button>
    </>
  );
}

afterEach(cleanup);

describe("useFieldAboveKeyboard", () => {
  it("scrolls the focused field into view when Android's keyboard makes the window shorter, and not when it goes away", () => {
    setPlatform(ANDROID_PHONE);
    setScreen(412, 915);
    render(<Page />);
    const notes = screen.getByRole("textbox", { name: "Notes" });
    act(() => notes.focus());
    height(560);
    expect([scrolled(), vi.mocked(Element.prototype.scrollIntoView).mock.calls]).toEqual([[notes], [[{ block: "nearest" }]]]);
    height(915);
    expect(scrolled()).toHaveLength(1);
  });

  it.each(["button", "slider"] as const)("leaves the page alone when a %s has the focus", (role) => {
    setPlatform(ANDROID_PHONE);
    setScreen(412, 915);
    render(<Page />);
    act(() => screen.getByRole(role).focus());
    height(560);
    expect(scrolled()).toEqual([]);
  });

  it.each([IPHONE, LINUX])("does nothing on $os", (platform) => {
    setPlatform(platform);
    render(<Page />);
    act(() => screen.getByRole("textbox", { name: "Notes" }).focus());
    height(300);
    expect(scrolled()).toEqual([]);
  });
});

describe("useRoomAboveKeyboard", () => {
  let unstub = (): void => undefined;

  afterEach(() => {
    unstub();
    unstub = () => undefined;
  });

  const boxed = (top: number, height: number): HTMLElement => {
    const el = document.createElement("div");
    const room = (): number => Math.min(height, Number.parseFloat(el.style.marginBottom || "0"));
    el.getBoundingClientRect = () => new DOMRect(0, top, 390, height - room());
    return el;
  };

  const cover = (keyboard: number, offsetTop = 0): void => act(() => coverWindow(keyboard, offsetTop));

  it("ends the box where iOS lays its keyboard, brings the field back each time that takes room, and lets go", () => {
    setPlatform(IPHONE);
    setScreen(390, 800);
    unstub = stubVisualViewport();
    const el = boxed(100, 650);
    const bring = vi.fn();
    const { rerender } = renderHook((on: boolean) => useRoomAboveKeyboard(on, () => el, bring), { initialProps: true });
    expect([el.style.marginBottom, bring.mock.calls.length]).toEqual(["", 0]);
    cover(300);
    cover(300);
    expect([el.style.marginBottom, bring.mock.calls.length]).toEqual(["250px", 1]);
    cover(300, 100);
    expect([el.style.marginBottom, bring.mock.calls.length]).toEqual(["150px", 1]);
    cover(340);
    expect([el.style.marginBottom, bring.mock.calls.length]).toEqual(["290px", 2]);
    rerender(false);
    expect(el.style.marginBottom).toBe("");
    cover(300);
    expect(el.style.marginBottom).toBe("");
  });

  it("takes no more room than the box has", () => {
    setPlatform(IPHONE);
    setScreen(800, 390);
    unstub = stubVisualViewport();
    const el = boxed(200, 100);
    renderHook(() => useRoomAboveKeyboard(true, () => el, vi.fn()));
    cover(250);
    cover(251);
    cover(252);
    expect(el.style.marginBottom).toBe("100px");
  });

  it.each([ANDROID_PHONE, LINUX])("does nothing on $os", (platform) => {
    setPlatform(platform);
    setScreen(390, 800);
    unstub = stubVisualViewport();
    const el = boxed(100, 650);
    renderHook(() => useRoomAboveKeyboard(true, () => el, vi.fn()));
    cover(300);
    expect(el.style.marginBottom).toBe("");
  });
});

describe("useKeyboardHeight", () => {
  it("follows the window's height on Android", () => {
    setPlatform(ANDROID_PHONE);
    setScreen(412, 915);
    const { result } = renderHook(() => useKeyboardHeight());
    expect(result.current).toBe(915);
    height(560);
    expect(result.current).toBe(560);
  });

  it.each([IPHONE, LINUX])("is null on $os, whatever the window does", (platform) => {
    setPlatform(platform);
    const { result } = renderHook(() => useKeyboardHeight());
    height(300);
    expect(result.current).toBeNull();
  });
});

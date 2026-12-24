import { act, cleanup, render, renderHook, screen } from "@testing-library/react";
import type { ReactElement } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_PHONE, IPHONE, LINUX, setPlatform } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { useFieldAboveKeyboard, useKeyboardHeight } from "./keyboard";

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

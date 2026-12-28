import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Platform } from "../../platform";
import { focusByKeyboard } from "../../test/keyboard";
import { ANDROID_PHONE, ANDROID_TABLET, LINUX, MAC, WINDOWS, setPlatform } from "../../test/platform";
import { NewItemMenu } from "./NewItemMenu";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const at = (left: number): void => {
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(this.getAttribute("aria-haspopup") === "menu" ? left : 0, 0, 75, 44);
  });
};

const opened = (): HTMLElement => {
  render(<NewItemMenu label="+ New" className="button-primary" disabled={false} onPick={() => undefined} />);
  fireEvent.click(screen.getByRole("button", { name: "+ New" }));
  return screen.getByRole("menu");
};

describe("a menu's side", () => {
  it.each<Platform>([MAC, LINUX, WINDOWS])("stays trailing-aligned on %o wherever its button sits", (platform) => {
    setPlatform(platform);
    at(100);
    expect(opened().className).toBe("plan-menu-list");
  });
});

describe("what a menu focuses when it opens", () => {
  const focused = (): string | null => {
    const el = document.activeElement;
    return el === null ? null : (el.getAttribute("aria-label") ?? el.textContent);
  };

  it.each<Platform>([MAC, LINUX, WINDOWS])("is its first row on %o, however it was opened", (platform) => {
    setPlatform(platform);
    opened();
    expect(focused()).toBe("New task");
  });

  it.each<Platform>([ANDROID_PHONE, ANDROID_TABLET])("is the menu itself under a finger on %o, and the arrow keys go to its first and last row", (platform) => {
    setPlatform(platform);
    const menu = opened();
    expect(focused()).toBe("New item");
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(focused()).toBe("New task");
    menu.focus();
    fireEvent.keyDown(menu, { key: "ArrowUp" });
    expect(focused()).toBe("New group");
    fireEvent.keyDown(menu, { key: "Escape" });
    expect([screen.queryByRole("menu"), focused()]).toEqual([null, "+ New"]);
  });

  it("is the first row on Android too when the keyboard opened it", () => {
    setPlatform(ANDROID_TABLET);
    render(<NewItemMenu label="+ New" className="button-primary" disabled={false} onPick={() => undefined} />);
    const toggle = screen.getByRole("button", { name: "+ New" });
    focusByKeyboard(toggle);
    fireEvent.click(toggle);
    expect(focused()).toBe("New task");
  });
});

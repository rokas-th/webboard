import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANDROID_PHONE, setPlatform } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { clampedAt, ContextMenu, nativeSections, type PickSection, type Point } from "./ContextMenu";
import { pointAbove, pointBelowEnd } from "./pickMenu";

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const SECTIONS: readonly PickSection[] = [
  {
    title: null,
    rows: [
      { id: "rename", title: "Rename", checked: false, checkable: false },
      { id: "completes", title: "Completes items", checked: true, checkable: true },
      { id: "hide", title: "Hide on this device", checked: false, checkable: true },
    ],
  },
  { title: "Move to", rows: [{ id: "later", title: "Later", checked: false, checkable: false }] },
];

const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('.context-menu [role^="menuitem"]')];

function shown(at: Point = { x: 40, y: 50 }, sections: readonly PickSection[] = SECTIONS, heading?: string) {
  const chosen = vi.fn<(id: string) => void>();
  const closed = vi.fn<() => void>();
  const anchor = document.createElement("button");
  anchor.textContent = "anchor";
  document.body.append(anchor);
  render(
    <>
      <button type="button">outside</button>
      <ContextMenu label="Now options" heading={heading} at={at} anchor={anchor} sections={sections} onChosen={chosen} onClose={closed} />
    </>,
  );
  return { chosen, closed, anchor };
}

describe("ContextMenu", () => {
  it("renders a fixed menu at the point with titled sections and a checked row, focuses the first row, and has no X", () => {
    shown();
    const menu = screen.getByRole("menu", { name: "Now options" });
    expect(menu.className).toBe("context-menu");
    expect(menu.style.left).toBe("40px");
    expect(menu.style.top).toBe("50px");
    expect(rows().map((r) => [r.getAttribute("role"), r.textContent, r.getAttribute("aria-checked")])).toEqual([
      ["menuitem", "Rename", null],
      ["menuitemcheckbox", "Completes items", "true"],
      ["menuitemcheckbox", "Hide on this device", "false"],
      ["menuitem", "Later", null],
    ]);
    expect(screen.getByRole("group", { name: "Move to" }).querySelector(".context-menu-title")?.textContent).toBe("Move to");
    expect(menu.querySelectorAll('[role="separator"]')).toHaveLength(1);
    expect(document.activeElement).toBe(rows()[0]);
    expect(menu.querySelector(".popover-close, .modal-close")).toBeNull();
  });

  it("moves focus with the arrow keys, Home and End, wrapping at the ends", () => {
    shown();
    const menu = screen.getByRole("menu");
    const press = (key: string): void => {
      fireEvent.keyDown(document.activeElement ?? menu, { key });
    };
    press("ArrowDown");
    expect(document.activeElement).toBe(rows()[1]);
    press("ArrowDown");
    press("ArrowDown");
    press("ArrowDown");
    expect(document.activeElement).toBe(rows()[0]);
    press("ArrowUp");
    expect(document.activeElement).toBe(rows()[3]);
    press("Home");
    expect(document.activeElement).toBe(rows()[0]);
    press("End");
    expect(document.activeElement).toBe(rows()[3]);
  });

  it("closes, then reports the row, on a choice", () => {
    const { chosen, closed } = shown();
    const order: string[] = [];
    closed.mockImplementation(() => order.push("close"));
    chosen.mockImplementation((id) => order.push(id));
    fireEvent.click(screen.getByRole("menuitemcheckbox", { name: "Completes items" }));
    expect(order).toEqual(["close", "completes"]);
  });

  it("closes on Esc without letting it reach the page, and chooses nothing", () => {
    const { chosen, closed } = shown();
    const page = vi.fn();
    document.addEventListener("keydown", page);
    fireEvent.keyDown(rows()[0], { key: "Escape" });
    document.removeEventListener("keydown", page);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(page).not.toHaveBeenCalled();
    expect(chosen).not.toHaveBeenCalled();
  });

  it("closes on a press outside it, and not on a press inside it", () => {
    const { chosen, closed } = shown();
    fireEvent.pointerDown(rows()[1]);
    expect(closed).not.toHaveBeenCalled();
    fireEvent.pointerDown(screen.getByRole("button", { name: "outside" }));
    expect(closed).toHaveBeenCalledTimes(1);
    expect(chosen).not.toHaveBeenCalled();
  });

  it("leaves a press on its opener to the opener, so the opener can toggle it", () => {
    const { closed, anchor } = shown();
    fireEvent.pointerDown(anchor);
    expect(closed).not.toHaveBeenCalled();
  });

  it("closes when the page scrolls or the window resizes, and not when the menu itself scrolls", () => {
    const first = shown();
    fireEvent.scroll(screen.getByRole("menu"));
    expect(first.closed).not.toHaveBeenCalled();
    fireEvent.scroll(screen.getByRole("button", { name: "outside" }));
    expect(first.closed).toHaveBeenCalledTimes(1);
    cleanup();
    const second = shown();
    fireEvent(window, new Event("resize"));
    expect(second.closed).toHaveBeenCalledTimes(1);
  });

  describe("on Android, whose keyboard goes away when the menu takes the focus from a field", () => {
    const topOf = (el: HTMLElement, top: number): void => {
      vi.spyOn(el, "getBoundingClientRect").mockReturnValue(new DOMRect(0, top, 44, 44));
    };
    const top = (): string => screen.getByRole("menu").style.top;

    it("stays open when only the height changes, and follows its opener through that resize and the scroll after it", () => {
      setPlatform(ANDROID_PHONE);
      setScreen(412, 560);
      const { closed, anchor } = shown();
      expect(top()).toBe("50px");
      topOf(anchor, 120);
      act(() => setScreen(412, 915));
      expect([closed.mock.calls.length, top()]).toEqual([0, "170px"]);
      topOf(anchor, 90);
      fireEvent.scroll(screen.getByRole("button", { name: "outside" }));
      expect([closed.mock.calls.length, top()]).toEqual([0, "140px"]);
    });

    it("comes back into a window that gets shorter", () => {
      setPlatform(ANDROID_PHONE);
      setScreen(412, 915);
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 120));
      const { closed } = shown({ x: 40, y: 700 });
      expect(top()).toBe("700px");
      act(() => setScreen(412, 560));
      expect([closed.mock.calls.length, top()]).toEqual([0, `${560 - 120 - 8}px`]);
    });

    it("closes when the width changes, when its opener is gone, and on a scroll without the keyboard", () => {
      setPlatform(ANDROID_PHONE);
      setScreen(412, 915);
      const turned = shown();
      act(() => setScreen(915, 412));
      expect(turned.closed).toHaveBeenCalledTimes(1);
      cleanup();
      const gone = shown();
      gone.anchor.remove();
      act(() => setScreen(915, 300));
      expect(gone.closed).toHaveBeenCalledTimes(1);
      cleanup();
      const scrolled = shown();
      fireEvent.scroll(screen.getByRole("button", { name: "outside" }));
      expect(scrolled.closed).toHaveBeenCalledTimes(1);
    });
  });

  it("throws for a checked row that is not checkable, and strips checkable for the native menu", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    expect(() => shown({ x: 0, y: 0 }, [{ title: null, rows: [{ id: "x", title: "X", checked: true, checkable: false }] }])).toThrow("Now options: the row x is checked but cannot be");
    expect(nativeSections(SECTIONS)[0].rows[1]).toEqual({ id: "completes", title: "Completes items", checked: true });
  });

  it("clamps itself into the window", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 120));
    act(() => {
      window.innerWidth = 1024;
      window.innerHeight = 700;
    });
    shown({ x: 1000, y: 690 });
    const menu = screen.getByRole("menu");
    expect(menu.style.left).toBe("816px");
    expect(menu.style.top).toBe("572px");
  });

  it("ends at a point marked as its end edge, measured at its own width, so a wide menu does not overhang the opener", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 260, 120));
    act(() => {
      window.innerWidth = 1024;
      window.innerHeight = 700;
    });
    shown({ x: 500, y: 50, edge: "end" });
    const menu = screen.getByRole("menu");
    expect([menu.style.left, menu.style.top]).toEqual(["240px", "50px"]);
  });

  it("stands above its point, its bottom edge on it, and no taller than the room there", () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 180));
    shown({ x: 40, y: 500, above: true }, SECTIONS, "Set the step");
    const menu = document.querySelector<HTMLElement>(".context-menu");
    expect([menu?.style.left, menu?.style.top, menu?.style.maxHeight]).toEqual(["40px", "320px", "492px"]);
  });

  it("pointAbove is the opener's left edge, just over the opener", () => {
    const anchor = document.createElement("button");
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 700, 100, 28));
    expect(pointAbove(anchor)).toEqual({ x: 500, y: 696, above: true });
  });

  it("pointAbove takes its height from the bar the opener stands in", () => {
    const [anchor, bar] = [document.createElement("button"), document.createElement("div")];
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(500, 760, 100, 28));
    vi.spyOn(bar, "getBoundingClientRect").mockReturnValue(new DOMRect(400, 700, 400, 100));
    expect(pointAbove(anchor, bar)).toEqual({ x: 500, y: 696, above: true });
  });

  it("pointBelowEnd marks the opener's right edge as the menu's end, below the opener", () => {
    const anchor = document.createElement("button");
    vi.spyOn(anchor, "getBoundingClientRect").mockReturnValue(new DOMRect(420, 100, 180, 28));
    expect(pointBelowEnd(anchor)).toEqual({ x: 600, y: 132, edge: "end" });
  });

  it("an end-edge point that would leave the window is clamped back in", () => {
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 260, 120));
    act(() => {
      window.innerWidth = 1024;
      window.innerHeight = 700;
    });
    shown({ x: 100, y: 50, edge: "end" });
    expect(screen.getByRole("menu").style.left).toBe("8px");
  });

  it("focuses the menu itself under a finger on Android, lets the arrow keys into it, and gives the focus back", () => {
    setPlatform(ANDROID_PHONE);
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    vi.spyOn(opener, "matches").mockReturnValue(false);
    const { closed } = shown();
    const menu = screen.getByRole("menu");
    expect(document.activeElement).toBe(menu);
    fireEvent.keyDown(menu, { key: "ArrowDown" });
    expect(document.activeElement).toBe(rows()[0]);
    fireEvent.keyDown(rows()[0], { key: "Escape" });
    expect(closed).toHaveBeenCalledTimes(1);
    cleanup();
    expect(document.activeElement).toBe(opener);
  });

  it("takes no choice and no focus from the tap that ends the hold which opened it, only from a press that began on a row, and from a click without a pointer", () => {
    const { closed, chosen } = shown();
    const row = rows()[1];
    expect(fireEvent.mouseDown(row, { detail: 1 })).toBe(false);
    fireEvent.mouseUp(row, { detail: 1 });
    fireEvent.click(row, { detail: 1 });
    expect(chosen).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
    fireEvent.pointerDown(row);
    expect(fireEvent.mouseDown(row, { detail: 1 })).toBe(true);
    fireEvent.click(row, { detail: 1 });
    expect(chosen.mock.calls).toEqual([["completes"]]);
    fireEvent.click(rows()[0], { detail: 0 });
    expect(chosen).toHaveBeenCalledTimes(2);
  });

  it("keeps the focus on its row on a press between the rows", () => {
    shown();
    const between = [".context-menu-sep", ".context-menu-title"].map((sel) => {
      const el = document.querySelector(sel);
      if (el === null) throw new Error("no " + sel);
      fireEvent.pointerDown(el);
      return fireEvent.mouseDown(el, { detail: 1 });
    });
    expect(between).toEqual([false, false]);
  });

  it("clampedAt keeps a point that fits and pulls one that does not back by the margin", () => {
    const view = { width: 1024, height: 700 };
    expect(clampedAt({ x: 40, y: 50 }, { width: 200, height: 120 }, view)).toEqual({ x: 40, y: 50 });
    expect(clampedAt({ x: 1000, y: 690 }, { width: 200, height: 120 }, view)).toEqual({ x: 816, y: 572 });
    expect(clampedAt({ x: -20, y: -5 }, { width: 200, height: 120 }, view)).toEqual({ x: 8, y: 8 });
    expect(clampedAt({ x: 500, y: 300 }, { width: 2000, height: 900 }, view)).toEqual({ x: 8, y: 8 });
  });

  it("clampedAt keeps the margin from Android's system bars too", () => {
    setPlatform(ANDROID_PHONE);
    Object.entries({ top: "30px", right: "48px", bottom: "24px", left: "12px" }).forEach(([side, px]) => document.documentElement.style.setProperty(`--safe-${side}`, px));
    const view = { width: 1024, height: 700 };
    expect(clampedAt({ x: 40, y: 50 }, { width: 200, height: 120 }, view)).toEqual({ x: 40, y: 50 });
    expect(clampedAt({ x: 1000, y: 690 }, { width: 200, height: 120 }, view)).toEqual({ x: 768, y: 548 });
    expect(clampedAt({ x: -20, y: -5 }, { width: 200, height: 120 }, view)).toEqual({ x: 20, y: 38 });
  });

  describe("with a heading", () => {
    const HEADING = "Ada’s open work";
    const headed = () => shown({ x: 40, y: 50 }, SECTIONS, HEADING);
    const close = (): HTMLElement => screen.getByRole("button", { name: "Close" });

    it("stands under its title and a close button, which are not rows of the menu", () => {
      headed();
      const menu = screen.getByRole("menu", { name: "Now options" });
      const box = menu.parentElement;
      expect(box?.className).toBe("context-menu headed");
      expect([box?.style.left, box?.style.top]).toEqual(["40px", "50px"]);
      expect(document.querySelector(".context-menu-heading")?.textContent).toBe(HEADING);
      expect([close().className, menu.contains(close()), box?.contains(close())]).toEqual(["menu-close", false, true]);
      expect(document.activeElement).toBe(rows()[0]);
    });

    it("closes with the button and gives the focus back to its opener", () => {
      const opener = document.createElement("button");
      document.body.append(opener);
      opener.focus();
      const { closed, chosen } = headed();
      fireEvent.pointerDown(close());
      fireEvent.click(close(), { detail: 1 });
      expect([closed.mock.calls.length, chosen.mock.calls.length]).toEqual([1, 0]);
      close().focus();
      cleanup();
      expect(document.activeElement).toBe(opener);
    });

    it("keeps every key but Escape and Tab on the close button from the page", () => {
      const { closed } = headed();
      const page = vi.fn<(e: KeyboardEvent) => void>();
      window.addEventListener("keydown", page);
      close().focus();
      ["Delete", "Backspace", "2", "ArrowDown", "Enter"].forEach((key) => fireEvent.keyDown(close(), { key }));
      expect([page.mock.calls.length, closed.mock.calls.length, document.activeElement === close()]).toEqual([0, 0, true]);
      fireEvent.keyDown(close(), { key: "Escape" });
      window.removeEventListener("keydown", page);
      expect([page.mock.calls.length, closed.mock.calls.length]).toEqual([0, 1]);
    });

    it("goes from the rows to the close button and back with Tab, and stays open", () => {
      const { closed } = headed();
      fireEvent.keyDown(rows()[0], { key: "Tab" });
      expect(document.activeElement).toBe(close());
      fireEvent.keyDown(close(), { key: "Tab" });
      expect(document.activeElement).toBe(rows()[0]);
      expect(closed).not.toHaveBeenCalled();
    });

    it("moves through its rows with the arrow keys", () => {
      headed();
      fireEvent.keyDown(rows()[0], { key: "ArrowUp" });
      expect(document.activeElement).toBe(rows()[3]);
    });

    it("does not close from the tap that ends the hold which opened it", () => {
      const { closed } = headed();
      fireEvent.click(close(), { detail: 1 });
      expect(closed).not.toHaveBeenCalled();
      fireEvent.click(close(), { detail: 0 });
      expect(closed).toHaveBeenCalledTimes(1);
    });

    it("keeps the focus in the menu on a press on its title, and turns the plan's keys off while it is open", () => {
      headed();
      const title = document.querySelector(".context-menu-heading");
      if (!(title instanceof HTMLElement) || title.parentElement === null) throw new Error("no title");
      const pressed = (el: Element): boolean => {
        fireEvent.pointerDown(el);
        return fireEvent.mouseDown(el, { detail: 1 });
      };
      expect([title, title.parentElement, close(), rows()[0]].map(pressed)).toEqual([false, false, true, true]);
      expect(screen.getByRole("menu").closest("[data-keys-off]")?.className).toBe("context-menu headed");
    });

    it("focuses the menu itself under a finger on Android, so its keys stay in the menu", () => {
      setPlatform(ANDROID_PHONE);
      const opener = document.createElement("button");
      document.body.append(opener);
      opener.focus();
      vi.spyOn(opener, "matches").mockReturnValue(false);
      headed();
      expect(document.activeElement).toBe(screen.getByRole("menu"));
    });
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LINUX, MAC, setPlatform } from "../../test/platform";
import { shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { MESA_SEED, testSession } from "../../test/session";
import { emitFromRust, failNextListen, listenerCount, resetTauri } from "../../test/tauriMock";
import { clearToasts } from "../../design/ui/Toast";
import { keyToCommand, type KeyInput, type KeyState } from "./keymap";
import { listedIds, SECTIONS, shortcutSections } from "./shortcutList";
import { SHORTCUTS_ASKED, ShortcutsHost } from "./Shortcuts";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const BOTH = [false, true] as const;

const STATES: readonly KeyState[] = BOTH.flatMap((command) =>
  BOTH.flatMap((selected) =>
    BOTH.flatMap((picked) => BOTH.flatMap((dialog) => BOTH.flatMap((typing) => BOTH.map((timeline) => ({ command, selected, picked, dialog, typing, timeline, pickable: true, control: false, listMode: "column" as const }))))),
  ),
);

const NAMED = ["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", "Escape", "Backspace", "Delete", "Tab", "Home", "End", "PageUp", "PageDown", "Insert", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)];

const KEYS: readonly [string, string][] = [
  ...NAMED.map((k): [string, string] => [k, k]),
  ...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)).map((c): [string, string] => [c, /[a-z]/i.test(c) ? `Key${c.toUpperCase()}` : /\d/.test(c) ? `Digit${c}` : c === "," ? "Comma" : c]),
];

const INPUTS: readonly KeyInput[] = KEYS.flatMap(([key, code]) =>
  BOTH.flatMap((metaKey) => BOTH.flatMap((ctrlKey) => BOTH.flatMap((shiftKey) => BOTH.map((altKey) => ({ key, code, metaKey, ctrlKey, shiftKey, altKey }))))),
);

const reachable = (command: boolean): string[] =>
  [...new Set(STATES.filter((s) => s.command === command).flatMap((s) => INPUTS.map((e) => keyToCommand(e, s))))].filter((id): id is string => id !== null).sort();

const keysOf = (command: boolean, o: { listMode?: KeyState["listMode"]; prints?: boolean } = {}): Record<string, string> =>
  Object.fromEntries(
    shortcutSections({ command, listMode: o.listMode ?? "column", prints: o.prints ?? true }).flatMap((s) => s.rows.map((r) => [r.label, r.keys.join(r.range ? " … " : " | ")])),
  );

describe("the list of shortcuts", () => {
  it.each(BOTH)("has a line for every key the app answers to, command %s, and no line without a key", (command) => {
    expect([...listedIds()].sort()).toEqual(reachable(command));
    expect(shortcutSections({ command, listMode: "column", prints: true }).flatMap((s) => s.rows).length).toBe(SECTIONS.flatMap((s) => s.rows).length);
  });

  it("names the keys as the Mac does", () => {
    expect(keysOf(true)).toEqual({
      "Timeline, Board, List": "1 | 2 | 3",
      "Next, previous task": "↓ | ↑ | J | K",
      Today: "T",
      Find: "/ | ⌘F",
      "All commands": "⌘K",
      "Zoom in, out": "⌘+ | ⌘−",
      "Fit the whole plan": "⌘0",
      "Plan list": "⌘B",
      Outline: "⌥⌘L",
      Inspector: "⌥⌘I",
      Open: "Space | ⌘↓",
      "Open the right-click menu": "⇧F10",
      Rename: "Return",
      "Earlier, later by a day": "← | →",
      "Earlier, later by 5 days": "⌥← | ⌥→",
      "Shorter, longer by a day": "⇧← | ⇧→",
      "Shorter, longer by 5 days": "⇧⌥← | ⇧⌥→",
      "Move up, down": "⌥↑ | ⌥↓",
      "Move to step 1 to 9": "⌥⌘1 … ⌥⌘9",
      Duplicate: "⌘D",
      Delete: "Delete",
      "New task": "N",
      "New milestone": "M",
      "Undo, redo": "⌘Z | ⇧⌘Z",
      Print: "⌘P",
      "Select all shown": "⌘A",
      "Select the next, previous task too": "⇧↓ | ⇧↑",
      Settings: "⌘,",
      "Close, clear the selection": "Esc",
      "This list": "?",
    });
  });

  it("names them with Ctrl elsewhere", () => {
    const keys = keysOf(false);
    expect(["Find", "Undo, redo", "Move to step 1 to 9", "Shorter, longer by 5 days", "Open", "Zoom in, out", "Delete", "Open the right-click menu"].map((row) => keys[row])).toEqual([
      "/ | Ctrl F",
      "Ctrl Z | Ctrl Y | Ctrl Shift Z",
      "Ctrl Alt 1 … Ctrl Alt 9",
      "Shift Alt ← | Shift Alt →",
      "Space | Ctrl ↓",
      "Ctrl + | Ctrl −",
      "Delete | Backspace",
      "Shift F10 | Menu key",
    ]);
    expect(JSON.stringify(keys)).not.toMatch(/[⌘⌥⇧]/);
  });

  it.each(BOTH.flatMap((command) => (["column", "overlay", "sheet"] as const).map((mode) => [mode, command] as const)))("leaves out in the %s layout, command %s, exactly the rows that are marked for it", (listMode, command) => {
    const shown = Object.keys(keysOf(command, { listMode }));
    const all = SECTIONS.flatMap((s) => s.rows);
    expect(all.filter((r) => !shown.includes(r.label))).toEqual(all.filter((r) => r.noKeyIn?.includes(listMode) === true));
  });

  it("does not hide a row that has lost its key", () => {
    const lost = SECTIONS[0].rows[0];
    const ids = lost.ids;
    Object.assign(lost, { ids: ["no-such-command"] });
    try {
      expect(() => keysOf(true)).toThrow("Shortcuts: “Timeline, Board, List” has no key in the column layout");
    } finally {
      Object.assign(lost, { ids });
    }
  });

  it("leaves out what has no key in a small window, and Print where WebBoard cannot print", () => {
    const small = keysOf(true, { listMode: "sheet", prints: false });
    expect(["Inspector", "Plan list", "Print", "Outline"].map((row) => small[row])).toEqual([undefined, undefined, undefined, "⌥⌘L"]);
  });
});

describe("where the list opens", () => {
  const open: { close(): Promise<void> }[] = [];

  beforeEach(() => {
    window.localStorage.clear();
    resetTauri({});
  });

  afterEach(async () => {
    cleanup();
    clearToasts();
    await Promise.all(open.splice(0).map((s) => s.close()));
    window.localStorage.clear();
  });

  const settle = async (): Promise<void> => {
    await act(async () => {
      await new Promise<void>((r) => setTimeout(r, 0));
      await new Promise<void>((r) => setTimeout(r, 0));
    });
  };

  const shown = async (before: () => void = () => undefined): Promise<void> => {
    const t = await testSession(MESA_SEED);
    before();
    open.push(t.session);
    render(<ShortcutsHost>{withSync(shellFor(t).ui)}</ShortcutsHost>);
    await settle();
  };

  const list = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Shortcuts" });

  const press = (key: string, target: Element = document.body, o: Partial<KeyboardEventInit> = {}): void => {
    act(() => {
      fireEvent.keyDown(target, { key, ...o });
    });
  };

  it("opens on ? and closes on Escape and ✕", async () => {
    setPlatform(MAC);
    await shown();
    press("?", document.body, { shiftKey: true });
    const box = list();
    if (box === null) throw new Error("no list");
    expect([box.getAttribute("aria-modal"), within(box).getAllByRole("region").map((r) => r.getAttribute("aria-label"))]).toEqual(["true", ["Move around", "Create", "Change a task", "General"]]);
    press("Escape", box);
    expect(list()).toBeNull();
    press("?");
    fireEvent.click(within(screen.getByRole("dialog", { name: "Shortcuts" })).getByRole("button", { name: "Close" }));
    expect(list()).toBeNull();
  });

  it("does not open on a ? typed into a field", async () => {
    setPlatform(MAC);
    await shown();
    const field = document.querySelector("input");
    if (field === null) throw new Error("no field");
    press("?", field);
    expect(list()).toBeNull();
  });

  it("opens from the palette", async () => {
    setPlatform(MAC);
    await shown();
    press("k", document.body, { metaKey: true });
    const input = screen.getByRole("combobox", { name: "Command" });
    act(() => {
      fireEvent.change(input, { target: { value: "Shortcuts" } });
    });
    press("Enter", input);
    expect([list() !== null, screen.queryByRole("dialog", { name: "Command palette" })]).toEqual([true, null]);
  });

  it("opens from the Mac's Help menu, over an open dialog too, and stops listening when it goes", async () => {
    setPlatform(MAC);
    await shown();
    press("k", document.body, { metaKey: true });
    act(() => emitFromRust(SHORTCUTS_ASKED, null));
    expect(list()).not.toBeNull();
    cleanup();
    await settle();
    expect(listenerCount(SHORTCUTS_ASKED)).toBe(0);
  });

  it("says when it cannot hear the menu", async () => {
    setPlatform(MAC);
    await shown(() => failNextListen(SHORTCUTS_ASKED, new Error("no listener")));
    expect([...document.querySelectorAll(".toasts .toast.bad")].map((e) => e.textContent)).toEqual([`listen ${SHORTCUTS_ASKED}: no listener.`]);
  });

  it("asks for no menu where there is none", async () => {
    setPlatform(LINUX);
    await shown();
    expect(listenerCount(SHORTCUTS_ASKED)).toBe(0);
  });
});

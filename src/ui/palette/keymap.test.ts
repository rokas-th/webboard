import { afterEach, describe, expect, it } from "vitest";
import { isControl, isTyping, keyToCommand, type KeyInput, type KeyState } from "./keymap";

const codeOf = (key: string): string => (/^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : /^[0-9]$/.test(key) ? `Digit${key}` : key);

const k = (key: string, o: Partial<KeyInput> = {}): KeyInput => ({ key, code: codeOf(key), metaKey: false, ctrlKey: false, shiftKey: false, altKey: false, ...o });

const MAC: KeyState = { command: true, typing: false, dialog: false, selected: false, picked: false, pickable: true, control: false, listMode: "column", timeline: true };
const PC: KeyState = { ...MAC, command: false };

describe("keys with several items selected", () => {
  const SET: KeyState = { ...MAC, picked: true };
  const all = k("a", { metaKey: true });

  it("selects all shown on ⌘A on the Mac and Ctrl A elsewhere, with or without a set", () => {
    expect([keyToCommand(all, MAC), keyToCommand(all, SET), keyToCommand(k("a", { ctrlKey: true }), PC)]).toEqual(["select-all", "select-all", "select-all"]);
    expect([keyToCommand(k("a", { ctrlKey: true }), MAC), keyToCommand(k("a", { metaKey: true }), PC)]).toEqual([null, null]);
  });

  it("leaves ⌘A to a text field, a dialog, Shift, Alt, and a plan nothing can be picked in", () => {
    expect([keyToCommand(all, { ...MAC, typing: true }), keyToCommand(all, { ...MAC, dialog: true }), keyToCommand(all, { ...MAC, pickable: false })]).toEqual([null, null, null]);
    expect([keyToCommand(k("A", { metaKey: true, shiftKey: true }), MAC), keyToCommand(k("å", { code: "KeyA", metaKey: true, altKey: true }), MAC)]).toEqual([null, null]);
  });

  it("moves, trashes, steps and clears the set", () => {
    expect([k("ArrowLeft"), k("ArrowRight"), k("ArrowLeft", { altKey: true }), k("ArrowRight", { altKey: true })].map((e) => keyToCommand(e, SET))).toEqual(["nudge-1", "nudge+1", "nudge-5", "nudge+5"]);
    expect([k("Delete"), k("Backspace"), k("Escape")].map((e) => keyToCommand(e, SET))).toEqual(["trash", "trash", "deselect"]);
    expect(keyToCommand(k("¡", { code: "Digit3", metaKey: true, altKey: true }), SET)).toBe("to-step-3");
    expect([k("ArrowDown"), k("ArrowUp"), k("j"), k("k")].map((e) => keyToCommand(e, SET))).toEqual(["select-next", "select-prev", "select-next", "select-prev"]);
  });

  it("extends by one with Shift and an arrow, with or without a set", () => {
    const down = k("ArrowDown", { shiftKey: true });
    const up = k("ArrowUp", { shiftKey: true });
    expect([SET, MAC, { ...MAC, selected: true }, PC].map((s) => [keyToCommand(down, s), keyToCommand(up, s)])).toEqual(Array.from({ length: 4 }, () => ["extend-next", "extend-prev"]));
    expect([{ typing: true }, { dialog: true }, { pickable: false }].map((o) => keyToCommand(down, { ...SET, ...o }))).toEqual([null, null, null]);
    expect([{ altKey: true }, { metaKey: true }, { ctrlKey: true }].map((o) => keyToCommand(k("ArrowDown", { shiftKey: true, ...o }), SET))).toEqual([null, null, null]);
  });

  it("does nothing on the keys of a single item", () => {
    const single = [
      k("ArrowLeft", { shiftKey: true }),
      k("ArrowRight", { shiftKey: true, altKey: true }),
      k("ArrowUp", { altKey: true }),
      k("ArrowDown", { altKey: true }),
      k("ArrowDown", { metaKey: true }),
      k("d", { metaKey: true }),
      k(" "),
      k("Enter"),
    ];
    expect(single.map((e) => keyToCommand(e, SET))).toEqual(single.map(() => null));
  });
});

describe("keyToCommand on macOS", () => {
  it("opens the palette on ⌘K even while typing, and not while a dialog is open", () => {
    expect(keyToCommand(k("k", { metaKey: true }), MAC)).toBe("palette");
    expect(keyToCommand(k("K", { metaKey: true }), { ...MAC, typing: true })).toBe("palette");
    expect(keyToCommand(k("k", { metaKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("k", { metaKey: true }), { ...MAC, dialog: true, typing: true })).toBeNull();
    expect(keyToCommand(k("k", { ctrlKey: true }), MAC)).toBeNull();
  });

  it("opens Settings on ⌘, by its code, while typing and under a dialog, not with Shift or Alt", () => {
    const comma = (o: Partial<KeyInput> = {}): KeyInput => ({ ...k(",", { metaKey: true }), code: "Comma", ...o });
    expect(keyToCommand(comma(), MAC)).toBe("settings");
    expect(keyToCommand(comma({ key: "<" }), { ...MAC, typing: true })).toBe("settings");
    expect(keyToCommand(comma(), { ...MAC, dialog: true })).toBe("settings");
    expect([keyToCommand(comma({ shiftKey: true }), MAC), keyToCommand(comma({ altKey: true }), MAC), keyToCommand(comma({ metaKey: false, ctrlKey: true }), MAC)]).toEqual([null, null, null]);
    expect(keyToCommand(comma({ metaKey: false, ctrlKey: true }), PC)).toBe("settings");
    expect(keyToCommand(comma({ code: "Period" }), MAC)).toBeNull();
  });

  it("undoes on ⌘Z and redoes on ⇧⌘Z, not while typing", () => {
    expect(keyToCommand(k("z", { metaKey: true }), MAC)).toBe("undo");
    expect(keyToCommand(k("Z", { metaKey: true, shiftKey: true }), MAC)).toBe("redo");
    expect(keyToCommand(k("z", { metaKey: true }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("z", { metaKey: true, shiftKey: true }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("z", { ctrlKey: true }), MAC)).toBeNull();
  });

  it("does not take Ctrl+Y as redo", () => {
    expect(keyToCommand(k("y", { ctrlKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("y", { metaKey: true }), MAC)).toBeNull();
  });

  it("maps single keys only when neither typing nor in a dialog", () => {
    const sel = { ...MAC, selected: true };
    const cases: [KeyInput, string][] = [
      [k("n"), "new-task"],
      [k("N", { shiftKey: true }), "new-task"],
      [k("1"), "view-timeline"],
      [k("2"), "view-board"],
      [k("3"), "view-list"],
      [k("ArrowRight"), "nudge+1"],
      [k("ArrowLeft"), "nudge-1"],
      [k("ArrowRight", { altKey: true }), "nudge+5"],
      [k("ArrowLeft", { altKey: true }), "nudge-5"],
      [k("ArrowRight", { shiftKey: true }), "resize+1"],
      [k("ArrowLeft", { shiftKey: true }), "resize-1"],
      [k("ArrowRight", { shiftKey: true, altKey: true }), "resize+5"],
      [k("ArrowLeft", { shiftKey: true, altKey: true }), "resize-5"],
      [k("Delete"), "trash"],
      [k("Backspace"), "trash"],
    ];
    expect(cases.map(([e]) => keyToCommand(e, sel))).toEqual(cases.map(([, id]) => id));
    expect(cases.map(([e]) => keyToCommand(e, { ...sel, typing: true }))).toEqual(cases.map(() => null));
    expect(cases.map(([e]) => keyToCommand(e, { ...sel, dialog: true }))).toEqual(cases.map(() => null));
  });

  it("needs a selection for arrows and Delete", () => {
    expect(["ArrowRight", "ArrowLeft", "Delete", "Backspace"].map((key) => keyToCommand(k(key), MAC))).toEqual([null, null, null, null]);
    expect(keyToCommand(k("n"), MAC)).toBe("new-task");
  });

  it("closes a dialog on Esc, else deselects", () => {
    expect(keyToCommand(k("Escape"), { ...MAC, dialog: true })).toBe("close-dialog");
    expect(keyToCommand(k("Escape"), { ...MAC, dialog: true, typing: true })).toBe("close-dialog");
    expect(keyToCommand(k("Escape"), { ...MAC, selected: true })).toBe("deselect");
    expect(keyToCommand(k("Escape"), MAC)).toBe("deselect");
    expect(keyToCommand(k("Escape"), { ...MAC, typing: true })).toBeNull();
  });

  it("moves the selection by ArrowUp and ArrowDown, with or without one, never while typing or in a dialog", () => {
    expect([keyToCommand(k("ArrowDown"), MAC), keyToCommand(k("ArrowUp"), { ...MAC, selected: true })]).toEqual(["select-next", "select-prev"]);
    expect([keyToCommand(k("ArrowDown"), { ...MAC, typing: true }), keyToCommand(k("ArrowUp"), { ...MAC, dialog: true })]).toEqual([null, null]);
    expect(keyToCommand(k("ArrowUp", { altKey: true }), MAC)).toBeNull();
  });

  it("opens the item modal on Space and renames on Return, only with a selection, never on a control, while typing or in a dialog", () => {
    const sel = { ...MAC, selected: true };
    expect([keyToCommand(k(" "), sel), keyToCommand(k("Enter"), sel), keyToCommand(k(" "), { ...PC, selected: true }), keyToCommand(k("Enter"), { ...PC, selected: true })]).toEqual(["detail-modal", "rename", "detail-modal", "rename"]);
    expect([keyToCommand(k(" "), { ...sel, control: true }), keyToCommand(k("Enter"), { ...sel, control: true })]).toEqual([null, null]);
    expect([keyToCommand(k(" "), { ...sel, typing: true }), keyToCommand(k("Enter"), { ...sel, dialog: true })]).toEqual([null, null]);
    expect([keyToCommand(k(" ", { shiftKey: true }), sel), keyToCommand(k("Enter", { altKey: true }), sel), keyToCommand(k(" ", { metaKey: true }), sel)]).toEqual([null, null, null]);
  });

  it("opens the item on ⌘↓ and Ctrl ↓ off macOS, only with a selection, not while typing or in a dialog", () => {
    expect([keyToCommand(k("ArrowDown", { metaKey: true }), { ...MAC, selected: true }), keyToCommand(k("ArrowDown", { ctrlKey: true }), { ...PC, selected: true })]).toEqual(["detail-open", "detail-open"]);
    expect([keyToCommand(k("ArrowDown", { metaKey: true }), MAC), keyToCommand(k("ArrowDown", { ctrlKey: true }), { ...MAC, selected: true }), keyToCommand(k("ArrowDown", { metaKey: true }), { ...MAC, selected: true, typing: true })]).toEqual([null, null, null]);
    expect([keyToCommand(k("ArrowDown", { metaKey: true }), { ...MAC, selected: true, dialog: true }), keyToCommand(k("ArrowDown", { metaKey: true, shiftKey: true }), { ...MAC, selected: true }), keyToCommand(k("ArrowUp", { metaKey: true }), { ...MAC, selected: true })]).toEqual([null, null, null]);
  });

  it("knows the controls Space and Return belong to", () => {
    const made = (html: string): Element => {
      const host = document.createElement("div");
      host.innerHTML = html;
      const el = host.querySelector("[data-t]");
      if (el === null) throw new Error("no target");
      return el;
    };
    const controls = ['<input type="checkbox" data-t>', '<input type="range" data-t>', '<textarea data-t></textarea>', '<button data-t>x</button>', '<a href="#" data-t>x</a>', '<select data-t></select>', '<details><summary data-t>x</summary></details>', '<div role="switch" data-t></div>', '<div role="checkbox" data-t></div>', '<div role="radio" data-t></div>', '<div role="tab" data-t></div>', '<div role="menuitem" data-t></div>', '<div role="slider" data-t></div>', '<button><svg data-t></svg></button>'];
    const others = ['<div tabindex="0" data-t></div>', '<a data-t>x</a>', '<div role="option" data-t></div>', '<div class="detail" tabindex="-1" data-t></div>'];
    expect([controls.map((h) => isControl(made(h))), others.map((h) => isControl(made(h))), isControl(null), isControl(window)]).toEqual([controls.map(() => true), others.map(() => false), false, false]);
  });

  it("steps on J and K like ArrowDown and ArrowUp, never with a modifier, while typing or in a dialog", () => {
    expect([keyToCommand(k("j"), MAC), keyToCommand(k("k"), { ...PC, selected: true }), keyToCommand(k("J"), MAC), keyToCommand(k("K"), MAC)]).toEqual(["select-next", "select-prev", "select-next", "select-prev"]);
    expect([keyToCommand(k("j"), { ...MAC, typing: true }), keyToCommand(k("k"), { ...MAC, dialog: true })]).toEqual([null, null]);
    expect([keyToCommand(k("J", { shiftKey: true }), MAC), keyToCommand(k("j", { altKey: true }), MAC), keyToCommand(k("j", { metaKey: true }), MAC), keyToCommand(k("k", { ctrlKey: true }), MAC)]).toEqual([null, null, null, null]);
  });

  it("moves the selected item up and down among its siblings on Alt+ArrowUp and Alt+ArrowDown, only with a selection", () => {
    const sel = { ...MAC, selected: true };
    expect([keyToCommand(k("ArrowUp", { altKey: true }), sel), keyToCommand(k("ArrowDown", { altKey: true }), { ...PC, selected: true })]).toEqual(["move-up", "move-down"]);
    expect([keyToCommand(k("ArrowUp", { altKey: true }), MAC), keyToCommand(k("ArrowDown", { altKey: true }), MAC)]).toEqual([null, null]);
    expect([keyToCommand(k("ArrowUp", { altKey: true }), { ...sel, typing: true }), keyToCommand(k("ArrowDown", { altKey: true }), { ...sel, dialog: true })]).toEqual([null, null]);
    expect(keyToCommand(k("ArrowUp", { altKey: true, shiftKey: true }), sel)).toBeNull();
  });

  it("adds a milestone on M, never while typing or in a dialog", () => {
    expect([keyToCommand(k("m"), MAC), keyToCommand(k("M", { shiftKey: true }), { ...PC, selected: true })]).toEqual(["new-milestone", "new-milestone"]);
    expect([keyToCommand(k("m"), { ...MAC, typing: true }), keyToCommand(k("m"), { ...MAC, dialog: true }), keyToCommand(k("m", { altKey: true }), MAC)]).toEqual([null, null, null]);
  });

  it("jumps to today on T, never while typing or in a dialog", () => {
    expect([keyToCommand(k("t"), MAC), keyToCommand(k("T"), { ...PC, selected: true })]).toEqual(["today", "today"]);
    expect([keyToCommand(k("t"), { ...MAC, typing: true }), keyToCommand(k("t"), { ...MAC, dialog: true })]).toEqual([null, null]);
    expect([keyToCommand(k("T", { shiftKey: true }), MAC), keyToCommand(k("t", { altKey: true }), MAC)]).toEqual([null, null]);
  });

  it("leaves other keys alone", () => {
    expect(["4", "a", "Tab"].map((key) => keyToCommand(k(key), { ...MAC, selected: true }))).toEqual([null, null, null]);
    expect(["Enter", " "].map((key) => keyToCommand(k(key), MAC))).toEqual([null, null]);
    expect(keyToCommand(k("1", { metaKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("n", { altKey: true }), MAC)).toBeNull();
  });
});

describe("keyToCommand: zoom", () => {
  const NONE = [null, null, null, null, null, null];
  const zoomKeys = (s: KeyState, mod: Partial<KeyInput>): (string | null)[] =>
    [k("=", mod), k("+", { ...mod, shiftKey: true }), k("-", mod), k("0", mod), k("+", { ...mod, code: "Digit1", shiftKey: true }), k("=", { ...mod, shiftKey: true })].map((e) => keyToCommand(e, s));

  it("⌘= ⌘+ ⌘− ⌘0 by the produced character, Shift allowed, only on the timeline, never while typing or in a dialog", () => {
    expect(zoomKeys(MAC, { metaKey: true })).toEqual(["zoom-in", "zoom-in", "zoom-out", "zoom-F", "zoom-in", "zoom-in"]);
    expect(zoomKeys({ ...MAC, timeline: false }, { metaKey: true })).toEqual(NONE);
    expect(zoomKeys({ ...MAC, typing: true }, { metaKey: true })).toEqual(NONE);
    expect(zoomKeys({ ...MAC, dialog: true }, { metaKey: true })).toEqual(NONE);
    expect(zoomKeys(MAC, { ctrlKey: true })).toEqual(NONE);
    expect(zoomKeys(MAC, {})).toEqual(NONE);
    expect(keyToCommand(k("=", { metaKey: true, altKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("9", { metaKey: true }), MAC)).toBeNull();
  });

  it("Ctrl off the Mac", () => {
    expect(zoomKeys(PC, { ctrlKey: true })).toEqual(["zoom-in", "zoom-in", "zoom-out", "zoom-F", "zoom-in", "zoom-in"]);
    expect(zoomKeys(PC, { metaKey: true })).toEqual(NONE);
    expect(zoomKeys({ ...PC, timeline: false }, { ctrlKey: true })).toEqual(NONE);
  });
});

describe("keyToCommand off macOS", () => {
  it("uses Ctrl, and ⌘K does nothing", () => {
    expect(keyToCommand(k("k", { ctrlKey: true }), PC)).toBe("palette");
    expect(keyToCommand(k("k", { metaKey: true }), PC)).toBeNull();
    expect(keyToCommand(k("z", { ctrlKey: true }), PC)).toBe("undo");
    expect(keyToCommand(k("z", { ctrlKey: true, shiftKey: true }), PC)).toBe("redo");
    expect(keyToCommand(k("z", { metaKey: true }), PC)).toBeNull();
  });

  it("redoes on Ctrl+Y, not while typing", () => {
    expect(keyToCommand(k("y", { ctrlKey: true }), PC)).toBe("redo");
    expect(keyToCommand(k("y", { ctrlKey: true }), { ...PC, typing: true })).toBeNull();
    expect(keyToCommand(k("y", { ctrlKey: true, shiftKey: true }), PC)).toBeNull();
  });

  it("maps the single keys the same way", () => {
    expect(keyToCommand(k("ArrowRight", { altKey: true }), { ...PC, selected: true })).toBe("nudge+5");
    expect(keyToCommand(k("2"), PC)).toBe("view-board");
  });
});

describe("keyToCommand in a dialog or a text field", () => {
  it("leaves undo and redo to the dialog: ⌘Z, ⇧⌘Z and Ctrl+Y give null", () => {
    expect(keyToCommand(k("z", { metaKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("z", { metaKey: true, shiftKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("z", { ctrlKey: true }), { ...PC, dialog: true })).toBeNull();
    expect(keyToCommand(k("z", { ctrlKey: true, shiftKey: true }), { ...PC, dialog: true })).toBeNull();
    expect(keyToCommand(k("y", { ctrlKey: true }), { ...PC, dialog: true })).toBeNull();
  });

  it("does nothing on Ctrl K off macOS while a dialog is open", () => {
    expect(keyToCommand(k("k", { ctrlKey: true }), { ...PC, dialog: true })).toBeNull();
    expect(keyToCommand(k("k", { ctrlKey: true }), { ...PC, dialog: true, typing: true })).toBeNull();
    expect(keyToCommand(k("k", { ctrlKey: true }), { ...PC, typing: true })).toBe("palette");
  });

  it("leaves Esc to the text field outside a dialog", () => {
    expect(keyToCommand(k("Escape"), { ...MAC, typing: true, selected: true })).toBeNull();
    expect(keyToCommand(k("Escape"), { ...PC, typing: true, selected: true })).toBeNull();
  });
});

describe("isTyping", () => {
  const made = (html: string): Element => {
    const box = document.createElement("div");
    box.innerHTML = html;
    document.body.append(box);
    const el = box.querySelector("[data-t]");
    if (el === null) throw new Error("no target in " + html);
    return el;
  };

  afterEach(() => {
    document.body.replaceChildren();
  });

  it("counts text fields and editable content as typing", () => {
    const typing = [
      '<input data-t type="text">',
      "<input data-t>",
      '<input data-t type="search">',
      '<input data-t type="email">',
      '<input data-t type="url">',
      '<input data-t type="tel">',
      '<input data-t type="password">',
      '<input data-t type="number">',
      '<input data-t type="date">',
      "<textarea data-t></textarea>",
      "<select data-t></select>",
      '<div data-t contenteditable=""></div>',
      '<div data-t contenteditable="true"></div>',
      '<div data-t contenteditable="plaintext-only"></div>',
      '<div contenteditable=""><p data-t>x</p></div>',
    ];
    expect(typing.filter((h) => ["n", "ArrowRight", "Escape"].some((key) => !isTyping(made(h), key)))).toEqual([]);
  });

  it("leaves the arrow keys to a range or a radio, and nothing else", () => {
    const stepped = ['<input data-t type="range">', '<input data-t type="radio">'];
    expect(stepped.map((h) => ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "n", "2", "Delete", "Escape"].map((key) => isTyping(made(h), key)))).toEqual(
      stepped.map(() => [true, true, true, true, false, false, false, false]),
    );
  });

  it("does not count checkboxes, radios, ranges, buttons or plain elements for N, 1-3 or Delete", () => {
    const not = [
      '<input data-t type="checkbox">',
      '<input data-t type="radio">',
      '<input data-t type="range">',
      "<button data-t>x</button>",
      "<div data-t></div>",
      '<div contenteditable=""><p data-t contenteditable="false">x</p></div>',
    ];
    expect(not.filter((h) => ["n", "2", "Delete"].some((key) => isTyping(made(h), key)))).toEqual([]);
    expect(isTyping(null, "n")).toBe(false);
    expect(isTyping(window, "n")).toBe(false);
  });
});

describe("keyToCommand: duplicate (product-7)", () => {
  const sel: KeyState = { ...MAC, selected: true };
  it("duplicates the selection on ⌘D, never without a selection, while typing, in a dialog or with Shift", () => {
    expect(keyToCommand(k("d", { metaKey: true }), sel)).toBe("duplicate");
    expect(keyToCommand(k("D", { metaKey: true }), sel)).toBe("duplicate");
    expect(keyToCommand(k("d", { metaKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("d", { metaKey: true }), { ...sel, typing: true })).toBeNull();
    expect(keyToCommand(k("d", { metaKey: true }), { ...sel, dialog: true })).toBeNull();
    expect(keyToCommand(k("d", { metaKey: true, shiftKey: true }), sel)).toBeNull();
  });

  it("takes Ctrl+D off macOS and not ⌘D", () => {
    const pc: KeyState = { ...PC, selected: true };
    expect(keyToCommand(k("d", { ctrlKey: true }), pc)).toBe("duplicate");
    expect(keyToCommand(k("d", { metaKey: true }), pc)).toBeNull();
    expect(keyToCommand(k("d", { ctrlKey: true }), sel)).toBeNull();
  });
});

describe("keyToCommand: print (product-8)", () => {
  it("prints on ⌘P, also while typing, never in a dialog or with Shift", () => {
    expect(keyToCommand(k("p", { metaKey: true }), MAC)).toBe("print");
    expect(keyToCommand(k("P", { metaKey: true }), { ...MAC, typing: true })).toBe("print");
    expect(keyToCommand(k("p", { metaKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("p", { metaKey: true, shiftKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("p", { ctrlKey: true }), MAC)).toBeNull();
  });

  it("prints on Ctrl+P off macOS", () => {
    expect(keyToCommand(k("p", { ctrlKey: true }), PC)).toBe("print");
    expect(keyToCommand(k("p", { metaKey: true }), PC)).toBeNull();
  });
});

describe("keyToCommand: the plan list", () => {
  it("toggles the list on ⌘B on the Mac and Ctrl+B elsewhere, with or without a selection", () => {
    expect(keyToCommand(k("b", { metaKey: true }), MAC)).toBe("sidebar");
    expect(keyToCommand(k("B", { metaKey: true }), { ...MAC, selected: true })).toBe("sidebar");
    expect(keyToCommand(k("b", { ctrlKey: true }), PC)).toBe("sidebar");
  });

  it("takes neither the other platform's modifier nor Shift or Alt", () => {
    expect(keyToCommand(k("b", { ctrlKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("b", { metaKey: true }), PC)).toBeNull();
    expect(keyToCommand(k("b", { metaKey: true, shiftKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("b", { metaKey: true, altKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("b"), MAC)).toBeNull();
  });

  it("does nothing while typing or in a dialog", () => {
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("b", { ctrlKey: true }), { ...PC, typing: true })).toBeNull();
    expect(keyToCommand(k("b", { ctrlKey: true }), { ...PC, dialog: true })).toBeNull();
  });

  it("does nothing outside the full form", () => {
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, listMode: "sheet" })).toBeNull();
    expect(keyToCommand(k("b", { ctrlKey: true }), { ...PC, listMode: "sheet" })).toBeNull();
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, listMode: "phone" })).toBeNull();
  });

  it("toggles the iPad overlay as it toggles the column", () => {
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, listMode: "overlay" })).toBe("sidebar");
    expect(keyToCommand(k("b", { metaKey: true }), { ...MAC, listMode: "overlay", dialog: true })).toBeNull();
  });
});

describe("keyToCommand: the inspector and the outline", () => {
  it("toggles the inspector on ⌥⌘I and the outline on ⌥⌘L on the Mac, by the physical key", () => {
    expect(keyToCommand(k("ˆ", { code: "KeyI", metaKey: true, altKey: true }), MAC)).toBe("inspector");
    expect(keyToCommand(k("¬", { code: "KeyL", metaKey: true, altKey: true }), MAC)).toBe("outline");
    expect(keyToCommand(k("i", { metaKey: true, altKey: true }), { ...MAC, selected: true, listMode: "overlay" })).toBe("inspector");
  });

  it("takes Ctrl Alt I and Ctrl Alt L off the Mac, and not the other platform's modifier", () => {
    expect(keyToCommand(k("i", { ctrlKey: true, altKey: true }), PC)).toBe("inspector");
    expect(keyToCommand(k("l", { ctrlKey: true, altKey: true }), PC)).toBe("outline");
    expect(keyToCommand(k("i", { metaKey: true, altKey: true }), PC)).toBeNull();
    expect(keyToCommand(k("i", { ctrlKey: true, altKey: true }), MAC)).toBeNull();
  });

  it("does nothing with Shift, while typing, in a dialog, in the sheet form or for other keys", () => {
    expect(keyToCommand(k("i", { metaKey: true, altKey: true, shiftKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("i", { metaKey: true, altKey: true }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("l", { metaKey: true, altKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("i", { metaKey: true, altKey: true }), { ...MAC, listMode: "sheet" })).toBeNull();
    expect(keyToCommand(k("l", { metaKey: true, altKey: true }), { ...MAC, listMode: "phone" })).toBeNull();
    expect(keyToCommand(k("k", { metaKey: true, altKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("i", { metaKey: true }), MAC)).toBeNull();
  });

  it("keeps ⌥⌘L and Ctrl Alt L for the outline in the sheet form, which offers the outline command there", () => {
    expect(keyToCommand(k("¬", { code: "KeyL", metaKey: true, altKey: true }), { ...MAC, listMode: "sheet" })).toBe("outline");
    expect(keyToCommand(k("l", { ctrlKey: true, altKey: true }), { ...PC, listMode: "sheet" })).toBe("outline");
    expect(keyToCommand(k("l", { ctrlKey: true, altKey: true }), { ...PC, listMode: "sheet", typing: true })).toBeNull();
  });
});

describe("keyToCommand: ⌥⌘1-9 moves the selection to a step", () => {
  const SEL: KeyState = { ...MAC, selected: true };
  const digit = (n: string, o: Partial<KeyInput>): KeyInput => k(n === "1" ? "¡" : "™", { code: `Digit${n}`, ...o });

  it("names the step by the physical digit on the Mac, in every list form", () => {
    expect(keyToCommand(digit("1", { metaKey: true, altKey: true }), SEL)).toBe("to-step-1");
    expect(keyToCommand(digit("2", { metaKey: true, altKey: true }), SEL)).toBe("to-step-2");
    expect(keyToCommand(k("9", { metaKey: true, altKey: true }), { ...SEL, listMode: "phone" })).toBe("to-step-9");
    expect(keyToCommand(k("5", { metaKey: true, altKey: true }), { ...SEL, listMode: "sheet", control: true })).toBe("to-step-5");
  });

  it("guards on Shift, typing, a dialog, no selection, Digit0 and a missing ⌘", () => {
    expect(keyToCommand(digit("1", { metaKey: true, altKey: true, shiftKey: true }), SEL)).toBeNull();
    expect(keyToCommand(digit("1", { metaKey: true, altKey: true }), { ...SEL, typing: true })).toBeNull();
    expect(keyToCommand(digit("1", { metaKey: true, altKey: true }), { ...SEL, dialog: true })).toBeNull();
    expect(keyToCommand(digit("1", { metaKey: true, altKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("0", { metaKey: true, altKey: true }), SEL)).toBeNull();
    expect(keyToCommand(digit("1", { altKey: true }), SEL)).toBeNull();
    expect(keyToCommand(k("1", { metaKey: true }), SEL)).toBeNull();
    expect(keyToCommand(digit("1", { ctrlKey: true, altKey: true }), SEL)).toBeNull();
  });

  it("takes Ctrl+Alt on Linux, and not ⌘", () => {
    const pc: KeyState = { ...PC, selected: true };
    expect(keyToCommand(k("1", { ctrlKey: true, altKey: true }), pc)).toBe("to-step-1");
    expect(keyToCommand(k("3", { ctrlKey: true, altKey: true }), pc)).toBe("to-step-3");
    expect(keyToCommand(k("1", { metaKey: true, altKey: true }), pc)).toBeNull();
    expect(keyToCommand(k("1", { ctrlKey: true, altKey: true, shiftKey: true }), pc)).toBeNull();
    expect(keyToCommand(k("1", { ctrlKey: true, altKey: true }), PC)).toBeNull();
  });

  it("leaves ⌥⌘I and ⌥⌘L to the panes", () => {
    expect(keyToCommand(k("ˆ", { code: "KeyI", metaKey: true, altKey: true }), SEL)).toBe("inspector");
  });
});

describe("keyToCommand: find", () => {
  it("finds on ⌘F on the Mac and Ctrl F elsewhere, also while typing, never in a dialog, with Shift or Alt, or by the other platform's modifier", () => {
    expect(keyToCommand(k("f", { metaKey: true }), MAC)).toBe("find");
    expect(keyToCommand(k("F", { metaKey: true }), { ...MAC, typing: true })).toBe("find");
    expect(keyToCommand(k("f", { ctrlKey: true }), PC)).toBe("find");
    expect(keyToCommand(k("f", { ctrlKey: true }), { ...PC, typing: true })).toBe("find");
    expect(keyToCommand(k("f", { metaKey: true }), { ...MAC, dialog: true })).toBeNull();
    expect(keyToCommand(k("f", { ctrlKey: true }), { ...PC, dialog: true, typing: true })).toBeNull();
    expect(keyToCommand(k("f", { metaKey: true, shiftKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("ƒ", { code: "KeyF", metaKey: true, altKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("f", { ctrlKey: true }), MAC)).toBeNull();
    expect(keyToCommand(k("f", { metaKey: true }), PC)).toBeNull();
  });

  it("finds on / with and without Shift, which types it on a Swiss keyboard, and with or without a selection", () => {
    expect(keyToCommand(k("/", { code: "Slash" }), MAC)).toBe("find");
    expect(keyToCommand(k("/", { code: "Digit7", shiftKey: true }), MAC)).toBe("find");
    expect(keyToCommand(k("/", { code: "Slash" }), { ...PC, selected: true })).toBe("find");
  });

  it("leaves / to a text field and to a dialog", () => {
    expect(keyToCommand(k("/", { code: "Slash" }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("/", { code: "Digit7", shiftKey: true }), { ...MAC, typing: true })).toBeNull();
    expect(keyToCommand(k("/", { code: "Slash" }), { ...MAC, dialog: true })).toBeNull();
  });
});

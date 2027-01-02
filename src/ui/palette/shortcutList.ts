import { T } from "../../text";
import type { PlanListMode } from "../shell/planListMode";
import { keyToCommand, type KeyInput, type KeyState } from "./keymap";

const TEXT = T.palette.shortcuts;

const ROW = TEXT.row;

const KEY = T.common.key;

interface Row {
  label: string;
  ids: readonly string[];
  range?: true;
  noKeyIn?: readonly PlanListMode[];
  menu?: true;
}

interface Section {
  title: string;
  rows: readonly Row[];
}

const stepIds = Array.from({ length: 9 }, (_, i) => `to-step-${i + 1}`);

export const SECTIONS: readonly Section[] = [
  {
    title: TEXT.section.move,
    rows: [
      { label: ROW.views, ids: ["view-timeline", "view-board", "view-list"] },
      { label: ROW.items, ids: ["select-next", "select-prev"] },
      { label: ROW.today, ids: ["today"] },
      { label: ROW.find, ids: ["find"] },
      { label: ROW.commands, ids: ["palette"] },
      { label: ROW.zoom, ids: ["zoom-in", "zoom-out"] },
      { label: ROW.fit, ids: ["zoom-F"] },
      { label: ROW.planList, ids: ["sidebar"], noKeyIn: ["sheet", "phone"] },
      { label: ROW.outline, ids: ["outline"], noKeyIn: ["phone"] },
      { label: ROW.inspector, ids: ["inspector"], noKeyIn: ["sheet", "phone"] },
    ],
  },
  {
    title: TEXT.section.create,
    rows: [
      { label: ROW.task, ids: ["new-task"] },
      { label: ROW.milestone, ids: ["new-milestone"] },
    ],
  },
  {
    title: TEXT.section.change,
    rows: [
      { label: ROW.open, ids: ["detail-modal", "detail-open"] },
      { label: ROW.menu, ids: [], menu: true },
      { label: ROW.rename, ids: ["rename"] },
      { label: ROW.move, ids: ["nudge-1", "nudge+1"] },
      { label: ROW.moveFar, ids: ["nudge-5", "nudge+5"] },
      { label: ROW.resize, ids: ["resize-1", "resize+1"] },
      { label: ROW.resizeFar, ids: ["resize-5", "resize+5"] },
      { label: ROW.order, ids: ["move-up", "move-down"] },
      { label: ROW.step, ids: stepIds, range: true },
      { label: ROW.duplicate, ids: ["duplicate"] },
      { label: ROW.trash, ids: ["trash"] },
    ],
  },
  {
    title: TEXT.section.general,
    rows: [
      { label: ROW.undo, ids: ["undo", "redo"] },
      { label: ROW.print, ids: ["print"] },
      { label: ROW.selectAll, ids: ["select-all"] },
      { label: ROW.extend, ids: ["extend-next", "extend-prev"] },
      { label: ROW.settings, ids: ["settings"] },
      { label: ROW.close, ids: ["close-dialog", "deselect"] },
      { label: ROW.list, ids: ["shortcuts"] },
    ],
  },
];

const ARROWS: Readonly<Record<string, string>> = { ArrowDown: "↓", ArrowUp: "↑", ArrowLeft: "←", ArrowRight: "→" };

const CODES: Readonly<Record<string, string>> = { ",": "Comma" };

const codeOf = (key: string): string => (/^[a-z]$/.test(key) ? `Key${key.toUpperCase()}` : /^\d$/.test(key) ? `Digit${key}` : (CODES[key] ?? key));

const PRINTED = Array.from({ length: 126 - 32 }, (_, i) => String.fromCharCode(33 + i)).filter((c) => !/[A-Z]/.test(c));

const KEYS: readonly string[] = [...Object.keys(ARROWS), " ", "Enter", "Escape", "Delete", "Backspace", ...PRINTED.filter((c) => c !== "=")];

interface Mods {
  shift: boolean;
  alt: boolean;
  mod: boolean;
}

const MODS: readonly Mods[] = [false, true].flatMap((mod) => [false, true].flatMap((alt) => [false, true].map((shift) => ({ shift, alt, mod }))));

interface Press extends Mods {
  key: string;
}

const PRESSES: readonly Press[] = KEYS.flatMap((key) => MODS.map((m) => ({ key, ...m })));

const inputOf = (p: Press, command: boolean): KeyInput => ({ key: p.key, code: codeOf(p.key), metaKey: p.mod && command, ctrlKey: p.mod && !command, shiftKey: p.shift, altKey: p.alt });

const STATES: readonly Pick<KeyState, "dialog" | "selected" | "picked">[] = [
  { dialog: false, selected: true, picked: false },
  { dialog: false, selected: false, picked: true },
  { dialog: true, selected: false, picked: false },
];

const within = (a: Press, b: Press): boolean => a !== b && a.key === b.key && (!a.shift || b.shift) && (!a.alt || b.alt) && (!a.mod || b.mod);

function pressesOf(command: boolean, listMode: PlanListMode): ReadonlyMap<string, readonly Press[]> {
  const found = new Map<string, Press[]>();
  PRESSES.forEach((p) => {
    const ids = new Set(STATES.map((s) => keyToCommand(inputOf(p, command), { ...s, command, listMode, typing: false, pickable: true, control: false, timeline: true })));
    ids.forEach((id) => {
      if (id !== null) found.set(id, [...(found.get(id) ?? []), p]);
    });
  });
  return new Map([...found].map(([id, all]) => [id, all.filter((p) => !all.some((q) => within(q, p)))]));
}

function keyName(key: string, command: boolean): string {
  if (key === " ") return KEY.space;
  if (key === "Enter") return KEY.enter;
  if (key === "Escape") return KEY.escape;
  if (key === "Backspace" || key === "Delete") return command ? KEY.deleteMac : key === "Delete" ? KEY.delete : KEY.backspace;
  if (key === "-") return "−";
  return ARROWS[key] ?? key.toUpperCase();
}

const spelled = (p: Press, command: boolean): string =>
  command
    ? [p.shift ? "⇧" : "", p.alt ? "⌥" : "", p.mod ? "⌘" : "", keyName(p.key, command)].join("")
    : [...(p.mod ? [KEY.ctrl] : []), ...(p.shift ? [KEY.shift] : []), ...(p.alt ? [KEY.alt] : []), keyName(p.key, command)].join(" ");

const menuKeys = (command: boolean): string[] => [spelled({ key: "F10", shift: true, alt: false, mod: false }, command), ...(command ? [] : [KEY.menu])];

export interface ShortcutRow {
  label: string;
  keys: readonly string[];
  range: boolean;
}

export interface ShortcutSection {
  title: string;
  rows: readonly ShortcutRow[];
}

export const listedIds = (): ReadonlySet<string> => new Set(SECTIONS.flatMap((s) => s.rows.flatMap((r) => r.ids)));

export function shortcutSections(o: { command: boolean; listMode: PlanListMode; prints: boolean }): ShortcutSection[] {
  const presses = pressesOf(o.command, o.listMode);
  const keysOf = (row: Row): string[] => {
    if (row.menu === true) return menuKeys(o.command);
    const each = row.ids.map((id) => (presses.get(id) ?? []).map((p) => spelled(p, o.command)));
    if (row.range === true) return each.flatMap((keys, i) => (i === 0 || i === each.length - 1 ? keys : []));
    const most = Math.max(...each.map((keys) => keys.length));
    return [...new Set(Array.from({ length: most }, (_, n) => each.flatMap((keys) => keys.slice(n, n + 1))).flat())];
  };
  const listed = (row: Row): ShortcutRow[] => {
    const keys = keysOf(row);
    if (keys.length > 0) return [{ label: row.label, keys, range: row.range === true }];
    if (row.noKeyIn?.includes(o.listMode) === true) return [];
    throw new Error(`Shortcuts: “${row.label}” has no key in the ${o.listMode} layout`);
  };
  return SECTIONS.map((s) => ({
    title: s.title,
    rows: s.rows.filter((r) => o.prints || !r.ids.includes("print")).flatMap(listed),
  }));
}

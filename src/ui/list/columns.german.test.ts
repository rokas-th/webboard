import { expect, it, vi } from "vitest";
import { COLUMNS } from "./columns";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

it("gives the columns whose German words are longer more room, and leaves the others as they are", () => {
  expect(COLUMNS.map((c) => [c.id, c.title, c.minWidth, c.defaultWidth])).toEqual([
    ["name", "Name", 180, 300],
    ["step", "Schritt", 128, 150],
    ["status", "Status", 130, 136],
    ["assignees", "Zuständig", 110, 170],
    ["start", "Start", 94, 100],
    ["end", "Ende", 94, 100],
    ["days", "Tage", 70, 72],
    ["progress", "Fortschritt", 110, 110],
    ["late", "Verspätet", 96, 100],
    ["deps", "Wartet auf", 120, 180],
    ["blocks", "Blockiert", 120, 180],
    ["group", "Gruppe", 110, 160],
    ["kind", "Art", 106, 112],
    ["note", "Notiz", 140, 240],
  ]);
});

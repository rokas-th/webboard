import { expect, it, vi } from "vitest";
import { freeName } from "../filter/views";
import { NEW_NAME } from "../palette/commands";
import { COPY_TEXT, TEMPLATE_TEXT } from "./copyText";
import { TABLE_TEXT } from "./tableText";
import { zoomKeys } from "./zooms";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

it("gives new things German names", () => {
  expect(NEW_NAME).toEqual({ task: "Neue Aufgabe", milestone: "Neuer Meilenstein", group: "Neue Gruppe" });
  expect([freeName([]), COPY_TEXT.nameOf("MESA 1.0"), TEMPLATE_TEXT.nameOf("MESA 1.0"), TABLE_TEXT.presetName]).toEqual(["Neue Ansicht", "MESA 1.0 Kopie", "MESA 1.0 Vorlage", "Importierte Tabelle"]);
});

it("names the keys as a German keyboard does", () => {
  expect([zoomKeys(false).in, zoomKeys(true).in]).toEqual(["Strg =", "⌘="]);
});

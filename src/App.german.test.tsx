import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import App from "./App";
import { clearToasts } from "./design/ui/Toast";
import { AppError } from "./services/ipc";
import { Registry } from "./store/registry";
import { themed } from "./test/theme";

vi.hoisted(() => window.localStorage.setItem("webboard.language", '{"v":1,"at":"de"}'));

vi.mock("@tauri-apps/api/core", () => import("./test/tauriMock"));

afterEach(() => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
});

const failed = async (e: AppError): Promise<string[]> => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.spyOn(Registry, "open").mockRejectedValueOnce(e);
  render(themed(<App />));
  await act(async () => undefined);
  return [...document.querySelectorAll(".start-failed .start-bad, .start-failed button, .start-failed .start-note")].map((el) => el.textContent ?? "");
};

it("names the damaged plan list beside the button that rebuilds it", async () => {
  const [said, ...rest] = await failed(new AppError("store.corrupt", "local: a record is damaged"));
  expect(said).toContain("Die Planliste auf diesem Gerät ist beschädigt.");
  expect(said).toContain("local: a record is damaged");
  expect(rest).toEqual([
    "Erneut versuchen",
    "Planliste neu aufbauen",
    "Die Pläne auf diesem Gerät werden neu aufgelistet; Pläne im Papierkorb kommen zurück; die alte Liste bleibt erhalten.",
  ]);
  expect(screen.queryByText("Try again")).toBeNull();
});

it("offers to reset damaged settings", async () => {
  expect((await failed(new AppError("settings.corrupt", "settings.json: bad"))).slice(1)).toEqual([
    "Erneut versuchen",
    "Einstellungen zurücksetzen",
    "Plannamen und die letzte Region werden neu aufgebaut; die alte Datei bleibt erhalten.",
  ]);
});

it("names a folder that WebBoard did not make", async () => {
  expect(await failed(new AppError("store.foreign", "/data/plans/Old backup"))).toEqual([
    "Im Datenordner von WebBoard liegt ein Ordner, den WebBoard nicht angelegt hat: /data/plans/Old backup. Verschieben Sie ihn an einen anderen Ort und starten Sie WebBoard neu.",
    "Erneut versuchen",
  ]);
});

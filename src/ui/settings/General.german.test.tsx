import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { MAC, MAC_DEV_COPY, setPlatform } from "../../test/platform";
import { deviced } from "../../test/theme";
import { LANGUAGE_KEY } from "../../text/lang";
import { Dialog } from "../common/Dialog";
import { shownCommands } from "../palette/Palette";
import { General } from "./General";
import { filterSections, shownSections } from "./sections";

const GERMAN = vi.hoisted(() => {
  const chosen = '{"v":1,"at":"de"}';
  window.localStorage.setItem("webboard.language", chosen);
  return chosen;
});

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

beforeEach(() => {
  window.localStorage.setItem(LANGUAGE_KEY, GERMAN);
  setPlatform(MAC);
});

afterEach(() => {
  cleanup();
  clearToasts();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const general = (flush: () => Promise<void>, reload: () => void): HTMLElement => {
  render(
    deviced(
      <>
        <Dialog label="Allgemein" onClose={() => undefined}>
          <General
            session={null}
            device="Mac"
            renameDevice={() => undefined}
            clock={fixedClock("2026-11-09")}
            updates={null}
            draft={null}
            language={{ flush, settingsError: () => null, reload }}
            onPeople={() => undefined}
          />
        </Dialog>
        <Toasts />
      </>,
    ),
  );
  return screen.getByRole("radiogroup", { name: "Sprache" });
};

const words = (seg: HTMLElement): (string | null)[][] =>
  within(seg)
    .getAllByRole("radio")
    .map((r) => [r.textContent, r.getAttribute("aria-checked")]);

describe("the Updates row in German", () => {
  it("says that a development copy does not update itself", () => {
    setPlatform(MAC_DEV_COPY);
    general(
      async () => undefined,
      () => undefined,
    );
    expect(document.querySelector('[data-settings-row="general.updates"] .settings-control')?.textContent).toBe("Dies ist eine Entwicklungskopie. Sie aktualisiert sich nicht selbst.");
  });
});

describe("the Language row in German", () => {
  it("offers the same two choices, and goes back to English", async () => {
    const reload = vi.fn<() => void>();
    const seg = general(async () => undefined, reload);
    expect(words(seg)).toEqual([
      ["English", "false"],
      ["Deutsch", "true"],
    ]);
    fireEvent.click(within(seg).getByRole("radio", { name: "English" }));
    await settle();
    expect([window.localStorage.getItem(LANGUAGE_KEY), reload.mock.calls.length]).toEqual(['{"v":1,"at":"en"}', 1]);
  });

  it("says in German why the language stayed, with the original words of the error", async () => {
    const reload = vi.fn<() => void>();
    const seg = general(async () => Promise.reject(new AppError("store.unknown", "disk full")), reload);
    fireEvent.click(within(seg).getByRole("radio", { name: "English" }));
    await settle();
    const said = document.querySelector(".toasts .toast")?.textContent;
    expect(said).toMatch(/^Die Sprache wurde nicht geändert, weil WebBoard nicht alles speichern konnte: .*[^.]\.$/);
    expect([window.localStorage.getItem(LANGUAGE_KEY), reload.mock.calls.length, words(seg)[1]]).toEqual([GERMAN, 0, ["Deutsch", "true"]]);
  });
});

describe("searching in German", () => {
  it("finds the settings by their English names", () => {
    const list = shownSections(true, true, MAC);
    expect(["language", "date format", "backup"].map((q) => filterSections(list, q).map((m) => m.rows.map((r) => r.label)))).toEqual([[["Sprache"]], [["Datumsformat"]], [["Alle Pläne sichern"]]]);
  });

  it("finds a command by its English name when no German one fits", () => {
    const print = { id: "print", group: "file" as const, label: "Drucken…", also: "Print…", run: () => undefined };
    expect([shownCommands([print], "print"), shownCommands([print], "file"), shownCommands([print], "drucken")]).toEqual([[print], [print], [print]]);
  });
});

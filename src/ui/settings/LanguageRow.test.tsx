import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_STORE } from "../../design/theme/store";
import { ThemeProvider } from "../../design/theme/ThemeContext";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { fixedClock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import type { UpdateState, Updates } from "../../store/updates";
import { IPHONE, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { emitFromRust, resetTauri, tauri } from "../../test/tauriMock";
import { deviced } from "../../test/theme";
import { LANGUAGE_KEY, type Lang } from "../../text/lang";
import { DISCARD, KEEP_EDITING } from "../common/dismiss";
import { changeLanguage, type LanguageWorld } from "../language";
import type { SettingsSection } from "../state";
import type { SettingsFrame } from "./frame";
import { SettingsView, THEME_DRAFT } from "./Settings";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const HINT = "WebBoard reloads to change the language. Undo starts empty. Names in your plans stay as they are. The Theme page and a few buttons are in English.";

interface SentMenu {
  token: string;
  sections: { rows: { id: string; title: string; checked: boolean }[] }[];
}

const steps: string[] = [];

let unstub: () => void = () => {};

let failing: Partial<Record<"flush" | "settings" | "store", Error>> = {};

const world: LanguageWorld = {
  flush: async () => {
    steps.push("flush");
    if (failing.flush !== undefined) throw failing.flush;
  },
  settingsError: () => (failing.settings instanceof AppError ? failing.settings : null),
  reload: () => {
    steps.push(`reload with ${window.localStorage.getItem(LANGUAGE_KEY) ?? "nothing"}`);
  },
};

beforeEach(() => {
  steps.length = 0;
  failing = {};
  setPlatform(MAC);
  resetTauri({});
  unstub = stubVisualViewport();
});

afterEach(() => {
  cleanup();
  unstub();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  window.localStorage.clear();
  setPlatform(MAC);
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const updatesIn = (state: UpdateState): Updates => ({
  state: () => state,
  subscribe: () => () => undefined,
  start: () => undefined,
  stop: () => undefined,
  check: async () => undefined,
  install: async () => undefined,
});

const onClose = vi.fn<() => void>();

const mount = (o: { frame?: SettingsFrame; updates?: Updates; renameDevice?: (name: string) => void } = {}) => {
  onClose.mockClear();
  let section: SettingsSection = "general";
  const ui = () => (
    <ThemeProvider storage={window.localStorage} initial={{ store: DEFAULT_STORE, unreadable: null }}>
      {deviced(
        <SettingsView
          frame={o.frame ?? "modal"}
          section={section}
          root={false}
          onRoot={vi.fn()}
          row={null}
          onRowShown={vi.fn()}
          session={null}
          readOnly={false}
          device="Mac"
          renameDevice={o.renameDevice ?? vi.fn()}
          backup={vi.fn()}
          clock={fixedClock("2026-11-09")}
          hover={false}
          closer={createRef()}
          calendar={createRef()}
          files={{ creating: false, importing: false, newPlan: vi.fn(), newExample: vi.fn(), copyPlan: vi.fn(), importPlan: vi.fn() }}
          onSection={(s) => {
            section = s;
            view.rerender(ui());
          }}
          syncPane={null}
          onClose={onClose}
          onSyncPane={vi.fn()}
          onTrashPlan={vi.fn()}
          sync={{ kind: "off" }}
          syncName={() => null}
          updates={o.updates ?? null}
          syncPanes={null}
          planLocked={false}
          language={world}
        />,
      )}
      <Toasts />
    </ThemeProvider>
  );
  const view = render(ui());
  return {
    show: (s: SettingsSection): void => {
      section = s;
      view.rerender(ui());
    },
  };
};

const seg = (): HTMLElement => screen.getByRole("radiogroup", { name: "Language" });

const radio = (name: string): HTMLElement => within(seg()).getByRole("radio", { name });

const chosen = (): (string | null)[] =>
  within(seg())
    .getAllByRole("radio")
    .filter((r) => r.getAttribute("aria-checked") === "true")
    .map((r) => r.textContent);

const pull = (): HTMLElement => {
  const el = document.querySelector<HTMLElement>('button.settings-pick[data-pick="language"]');
  if (el === null) throw new Error("no Language pull-down");
  return el;
};

const choose = async (name: string): Promise<void> => {
  fireEvent.click(radio(name));
  await settle();
};

const stored = (): string | null => window.localStorage.getItem(LANGUAGE_KEY);

const kept = (at: Lang): string => JSON.stringify({ v: 1, at });

const toasted = (): (string | null)[] => [...document.querySelectorAll(".toasts .toast")].map((e) => e.textContent);

const draftTheme = (view: { show(s: SettingsSection): void }): void => {
  view.show("theme");
  const field = screen.getByRole("textbox", { name: "Background hex" });
  fireEvent.change(field, { target: { value: "#222222" } });
  fireEvent.blur(field);
  view.show("general");
};

describe("the Language row", () => {
  it("is the first General row, with the same two choices in every language", () => {
    mount();
    const rows = [...document.querySelectorAll<HTMLElement>('section[data-section="general"] [data-settings-row]')].map((r) => r.dataset["settingsRow"]);
    expect(rows[0]).toBe("general.language");
    expect(
      within(seg())
        .getAllByRole("radio")
        .map((r) => r.textContent),
    ).toEqual(["English", "Deutsch"]);
    expect([chosen(), document.getElementById(seg().getAttribute("aria-describedby") ?? "")?.textContent]).toEqual([["English"], HINT]);
  });

  it("saves everything, then the choice, then reloads", async () => {
    mount();
    await choose("Deutsch");
    expect([steps, stored(), toasted(), onClose.mock.calls]).toEqual([["flush", `reload with ${kept("de")}`], kept("de"), [], []]);
  });

  it("does nothing when the language in use is chosen again", async () => {
    mount();
    await choose("English");
    expect([steps, stored(), chosen()]).toEqual([[], null, ["English"]]);
  });

  it("shows English for the System choice of WebBoard 1.1.0", () => {
    window.localStorage.setItem(LANGUAGE_KEY, '{"v":1,"at":"system"}');
    mount();
    expect(chosen()).toEqual(["English"]);
  });

  it("commits the field in use before it saves", async () => {
    mount({ renameDevice: (name) => steps.push(`rename to ${name}`) });
    const field = screen.getByRole("textbox", { name: "Device name" });
    act(() => field.focus());
    fireEvent.change(field, { target: { value: "Studio" } });
    await choose("Deutsch");
    expect(steps).toEqual(["rename to Studio", "flush", `reload with ${kept("de")}`]);
  });

  it("stays when the field in use cannot commit", async () => {
    mount({
      renameDevice: () => {
        throw new Error("disk gone");
      },
    });
    const seen: unknown[] = [];
    const onError = (e: ErrorEvent): void => {
      seen.push(e.message);
      e.preventDefault();
    };
    window.addEventListener("error", onError);
    try {
      const field = screen.getByRole("textbox", { name: "Device name" });
      act(() => field.focus());
      fireEvent.change(field, { target: { value: "Studio" } });
      await choose("Deutsch");
    } finally {
      window.removeEventListener("error", onError);
    }
    expect([seen.length > 0, steps, stored(), chosen()]).toEqual([true, [], null, ["English"]]);
  });

  it.each([
    ["a plan", { flush: new AppError("store.io", "The disk is full.") }],
    ["the settings", { settings: new AppError("store.io", "The disk is full.") }],
  ])("keeps the page and the choice when %s could not be saved", async (_what, failure) => {
    failing = failure;
    mount();
    await choose("Deutsch");
    expect([steps, stored(), chosen(), toasted()]).toEqual([["flush"], null, ["English"], ["The language was not changed, because WebBoard could not save everything: The disk is full."]]);
    expect(radio("Deutsch").hasAttribute("disabled")).toBe(false);
    expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
  });

  it("keeps the page and the choice when the new one could not be stored", async () => {
    mount();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("The quota is used up.");
    });
    await choose("Deutsch");
    expect([steps.filter((s) => s.startsWith("reload")), stored(), chosen(), toasted()]).toEqual([
      [],
      null,
      ["English"],
      ["The language was not changed, because WebBoard could not save everything: The quota is used up."],
    ]);
  });

  it("takes one choice at a time", async () => {
    mount();
    fireEvent.click(radio("Deutsch"));
    expect(radio("Deutsch").hasAttribute("disabled")).toBe(true);
    await settle();
    expect(steps.filter((s) => s === "flush")).toEqual(["flush"]);
  });

  it("asks before it drops a theme draft, and keeps everything on Keep editing", async () => {
    const view = mount();
    draftTheme(view);
    await choose("Deutsch");
    const ask = screen.getByRole("alertdialog", { name: THEME_DRAFT.title });
    fireEvent.click(within(ask).getByRole("button", { name: KEEP_EDITING }));
    await settle();
    expect([steps, stored(), chosen(), onClose.mock.calls]).toEqual([[], null, ["English"], []]);
    view.show("theme");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Background hex" }).value).toBe("#222222");
  });

  it("goes on after Discard, and still has the draft when the save fails", async () => {
    const view = mount();
    draftTheme(view);
    failing = { flush: new Error("The disk is full.") };
    await choose("Deutsch");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: DISCARD }));
    await settle();
    expect([steps, stored(), onClose.mock.calls]).toEqual([["flush"], null, []]);
    expect(document.querySelector('[role="dialog"]')?.contains(document.activeElement)).toBe(true);
    view.show("theme");
    expect(screen.getByRole<HTMLInputElement>("textbox", { name: "Background hex" }).value).toBe("#222222");
    view.show("general");
    failing = {};
    await choose("Deutsch");
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: DISCARD }));
    await settle();
    expect(steps).toEqual(["flush", "flush", `reload with ${kept("de")}`]);
  });

  it.each<[UpdateState, boolean]>([
    [{ k: "available", version: "9.9.9" }, false],
    [{ k: "checking" }, false],
    [{ k: "installFailed", version: "9.9.9", message: "offline" }, false],
    [{ k: "downloading", version: "9.9.9", percent: 4 }, true],
    [{ k: "installing", version: "9.9.9" }, true],
    [{ k: "closeFailed", version: "9.9.9", line: "Not saved." }, true],
    [{ k: "restartFailed", version: "9.9.9", line: "Not restarted." }, true],
    [{ k: "installerFailed", version: "9.9.9", line: "Not started." }, true],
  ])("while an update is %j, it is disabled: %s", (state, disabled) => {
    mount({ updates: updatesIn(state) });
    expect(
      within(seg())
        .getAllByRole("radio")
        .map((r) => r.hasAttribute("disabled")),
    ).toEqual([disabled, disabled]);
  });

  it("is a native pull-down in the phone sheet, and asks UIKit about the draft once", async () => {
    setPlatform(IPHONE);
    resetTauri({ alert_ask: () => "confirm" });
    const view = mount({ frame: "sheet" });
    draftTheme(view);
    expect([pull().textContent, pull().getAttribute("aria-label")]).toEqual(["English", "Language: English"]);
    fireEvent.click(pull());
    await settle();
    const sent = tauri.calls.filter((c) => c.cmd === "menu_show").map((c) => (c.args as { menu: SentMenu }).menu);
    expect(sent.flatMap((m) => m.sections.flatMap((s) => s.rows.map((r) => [r.id, r.title, r.checked])))).toEqual([
      ["en", "English", true],
      ["de", "Deutsch", false],
    ]);
    act(() => {
      emitFromRust("menu-ended", { token: sent[0].token });
      emitFromRust("menu-chosen", { token: sent[0].token, id: "de" });
    });
    await settle();
    expect(tauri.calls.filter((c) => c.cmd === "alert_ask").map((c) => c.args)).toEqual([
      { ask: { title: THEME_DRAFT.title, message: THEME_DRAFT.message, confirm: { label: DISCARD, destructive: true }, cancel: KEEP_EDITING } },
    ]);
    expect([steps, stored(), onClose.mock.calls]).toEqual([["flush", `reload with ${kept("de")}`], kept("de"), []]);
  });
});

describe("changeLanguage", () => {
  it("stores nothing and does not reload when a save failed", async () => {
    failing = { settings: new AppError("store.io", "The disk is full.") };
    await expect(changeLanguage(world, window.localStorage, "de")).rejects.toThrow("The disk is full.");
    expect([steps, stored()]).toEqual([["flush"], null]);
  });
});

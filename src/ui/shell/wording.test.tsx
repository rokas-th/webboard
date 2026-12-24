import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { stampPlatform, type Platform } from "../../platform";
import type { PlanSession } from "../../store/session";
import { ANDROID_PHONE, ANDROID_TABLET, IPAD, setPlatform } from "../../test/platform";
import { MESA_SEED, testSession } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { PLACE_KEY } from "../state";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const FOREIGN = /\b(?:Apple|App Store|iCloud|iPhone|iPad|iOS|macOS|Mac|Finder)\b|[⌘⌥⇧]/;

const sessions: PlanSession[] = [];

beforeEach(() => resetTauri({}));

afterEach(async () => {
  cleanup();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  delete document.documentElement.dataset.os;
  delete document.documentElement.dataset.idiom;
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const press = async (el: Element | null | undefined, what: string): Promise<void> => {
  if (el === null || el === undefined) throw new Error(`nothing to press for ${what}`);
  fireEvent.click(el);
  await settle();
};

const texts = (): string[] => [
  ...[...document.querySelectorAll("body *")].flatMap((el) => [...el.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent ?? "")),
  ...[...document.querySelectorAll("body *")].flatMap((el) => ["aria-label", "title", "placeholder", "alt"].map((a) => el.getAttribute(a) ?? "")),
];

const foreign = (): string[] => [...new Set(texts().filter((t) => FOREIGN.test(t)))];

const start = async (platform: Platform, w: number, h: number, view: string): Promise<void> => {
  setPlatform(platform);
  stampPlatform(document.documentElement, platform);
  setScreen(w, h);
  const t = await testSession(MESA_SEED);
  sessions.push(t.session);
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view, zoom: "W" }));
  render(withSync(shellFor(t, { device: { deviceId: "droid", name: "Mine", platform: platform.os === "android" ? "android" : "ios" } }).ui));
  await settle();
};

const VIEWS = ["timeline", "board", "list"];

const WINDOWS: readonly [string, Platform, number, number][] = [
  ["a phone", ANDROID_PHONE, 412, 915],
  ["a tablet on its side", ANDROID_TABLET, 1280, 800],
  ["an upright tablet", ANDROID_TABLET, 800, 1280],
];

async function paletteTexts(platform: Platform): Promise<string[]> {
  await start(platform, 1280, 800, "timeline");
  fireEvent.keyDown(window, { key: "k", ctrlKey: platform.os === "android", metaKey: platform.os !== "android" });
  await settle();
  expect(screen.getByRole("dialog", { name: "Command palette" })).toBeTruthy();
  return foreign();
}

async function tabletSettingsTexts(platform: Platform): Promise<string[]> {
  await start(platform, 1280, 800, "timeline");
  await press(document.querySelector('.toolbar button[aria-label="Settings"]'), "Settings");
  const found: string[] = [];
  const names = [...document.querySelectorAll(".settings-nav-item")].map((b) => b.textContent);
  expect(names).toContain("Theme");
  for (const name of names) {
    await press([...document.querySelectorAll(".settings-nav-item")].find((b) => b.textContent === name), `Settings, ${String(name)}`);
    found.push(...foreign());
  }
  return found;
}

describe("what the app says on Android names no Apple system, device or key", () => {
  it.each(WINDOWS.flatMap(([where, platform, w, h]) => VIEWS.map((view) => [view, where, platform, w, h] as const)))("in the %s on %s", async (view, _where, platform, w, h) => {
    await start(platform, w, h, view);
    expect(foreign()).toEqual([]);
  });

  it("in the command palette", async () => {
    expect(await paletteTexts(ANDROID_TABLET)).toEqual([]);
  });

  it("in Settings on a tablet", async () => {
    expect(await tabletSettingsTexts(ANDROID_TABLET)).toEqual([]);
  });

  it("in Plans and Settings on a phone", async () => {
    await start(ANDROID_PHONE, 412, 915, "list");
    await press(screen.getByRole("button", { name: "Plans" }), "Plans");
    const found = foreign();
    await press(screen.getByRole("button", { name: "Settings…" }), "Settings");
    const sections = [...document.querySelectorAll<HTMLElement>(".settings-root-row")].map((b) => b.dataset.section);
    expect(sections).toContain("theme");
    for (const id of sections) {
      await press(document.querySelector(`.settings-root-row[data-section="${String(id)}"]`), `Settings, ${String(id)}`);
      found.push(...foreign());
      await press(document.querySelector(".sheet-back"), "Back");
    }
    expect(found).toEqual([]);
  });
});

describe("the same search finds the Apple words an iPad does show", () => {
  it("in the command palette", async () => {
    expect((await paletteTexts(IPAD)).length).toBeGreaterThan(0);
  });

  it("in Settings", async () => {
    expect((await tabletSettingsTexts(IPAD)).length).toBeGreaterThan(0);
  });
});

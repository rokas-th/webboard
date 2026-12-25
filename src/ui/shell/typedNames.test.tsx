import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { newItemIntent } from "../../actions/newItem";
import { clearToasts } from "../../design/ui/Toast";
import { fixedClock } from "../../services/clock";
import { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { startOnList } from "../../test/phone";
import { ANDROID_PHONE, MAC, setPlatform } from "../../test/platform";
import type { SeedItem } from "../../test/session";
import { setScreen } from "../../test/setup";
import { seededStore } from "../../test/shell";
import { pressBack, resetTauri, tauri } from "../../test/tauriMock";
import { namesOnDisk, savedTemplate, templatesOnDisk, type TemplateDisk } from "../../test/templates";
import { withSync } from "../../test/withSync";
import { DISCARD, KEEP_EDITING, UNSAVED_TITLE } from "../common/dismiss";
import { followSystemBack } from "../common/systemBack";
import { useUi, type UiState } from "../state";
import { Shell } from "./Shell";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const TODAY = "2026-11-09";
const SEED: readonly SeedItem[] = [{ id: "a", name: "Grind the blank", start: "2026-11-02", dur: 5 }];

const registries: Registry[] = [];

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  startOnList();
  setScreen(412, 915);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.mocked(useUi).mockClear();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
  delete document.documentElement.dataset.idiom;
});

const start = async (platform = ANDROID_PHONE): Promise<{ registry: Registry; disk: TemplateDisk }> => {
  const template = await savedTemplate("t0", "Mirror run", SEED);
  const { ids } = await seededStore(["Alpha"]);
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "robot", platform: platform.os });
  const disk = templatesOnDisk([template]);
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  const s = await registry.session(ids[0]);
  s.apply(newItemIntent(s.view(), TODAY, "task", "Pour the pier", { parent: null, after: null }));
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  followSystemBack(async () => undefined);
  await settle();
  return { registry, disk };
};

const patchUi = async (patch: Partial<UiState>): Promise<void> => {
  const results = vi.mocked(useUi).mock.results;
  const last = results[results.length - 1];
  if (last === undefined || last.type !== "return") throw new Error("useUi has not returned");
  act(() => last.value[1](patch));
  await settle();
};

const press = async (name: string, within_?: string): Promise<void> => {
  const root = within_ === undefined ? document.body : screen.getByRole("dialog", { name: within_ });
  fireEvent.click(within(root).getByRole("button", { name }));
  await settle();
};

const back = async (): Promise<void> => {
  act(() => pressBack());
  await settle();
};

const foldTo = async (w: number, h: number): Promise<void> => {
  act(() => setScreen(w, h));
  await settle();
};

const field = (title: string): HTMLInputElement => within(screen.getByRole("dialog", { name: title })).getByLabelText<HTMLInputElement>("Name");
const shown = (title: string): boolean => screen.queryByRole("dialog", { name: title }) !== null;
const ask = (): string | null => screen.queryByRole("alertdialog")?.textContent ?? null;

const FROM_PLAN_SHEET: readonly (readonly [string, () => Promise<void>])[] = [
  [
    "Duplicate plan",
    async () => {
      await press("Plan");
      await press("Duplicate plan…", "Plan");
    },
  ],
  [
    "Save as template",
    async () => {
      await press("Plan");
      await press("Save as template…", "Plan");
    },
  ],
  ["Save as view", () => patchUi({ dialog: { t: "save-view" } })],
];

const RENAME: readonly [string, () => Promise<void>] = [
  "Rename template",
  async () => {
    await press("Plans");
    await press("Template menu for Mirror run", "Plans");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    await settle();
  },
];

describe.each([...FROM_PLAN_SHEET, RENAME])("a name typed in %s", (title, open) => {
  it("is asked about before Back or ✕ throws it away, and Keep editing keeps it", async () => {
    await start();
    await open();
    fireEvent.change(field(title), { target: { value: "Spare" } });
    await back();
    expect([ask()?.startsWith(UNSAVED_TITLE), field(title).value]).toEqual([true, "Spare"]);
    await press(KEEP_EDITING);
    expect([ask(), field(title).value]).toEqual([null, "Spare"]);
    await press("Close", title);
    await press(DISCARD);
    expect([ask(), shown(title)]).toEqual([null, false]);
  });

  it("is no reason to ask while it reads as it opened", async () => {
    await start();
    await open();
    const was = field(title).value;
    fireEvent.change(field(title), { target: { value: "Spare" } });
    fireEvent.change(field(title), { target: { value: was } });
    await back();
    expect([ask(), shown(title)]).toEqual([null, false]);
  });
});

describe.each([...FROM_PLAN_SHEET, RENAME])("%s when the foldable changes", (title, open) => {
  const frame = (): string => screen.getByRole("dialog", { name: title }).className;

  it("stays open with the typed name in both directions, still asks, and opens afresh the next time", async () => {
    await start();
    await open();
    const was = field(title).value;
    fireEvent.change(field(title), { target: { value: "Spare" } });
    await foldTo(1812, 2176);
    expect([field(title).value, frame().includes("modal")]).toEqual(["Spare", true]);
    await foldTo(412, 915);
    expect([field(title).value, frame()]).toEqual(["Spare", "sheet"]);
    expect([field(title).selectionStart, field(title).selectionEnd]).toEqual([5, 5]);
    await back();
    expect(ask()?.startsWith(UNSAVED_TITLE)).toBe(true);
    await press(DISCARD);
    expect(shown(title)).toBe(false);
    await open();
    expect(field(title).value).toBe(was);
  });
});

it("a template saved after a fold has the typed name", async () => {
  const { disk } = await start();
  await FROM_PLAN_SHEET[1][1]();
  fireEvent.change(field("Save as template"), { target: { value: "Spare" } });
  await foldTo(1812, 2176);
  await press("Save", "Save as template");
  expect([namesOnDisk(disk), shown("Save as template")]).toEqual([["Mirror run", "Spare"], false]);
});

it("a template still being saved over a fold is saved once, and its dialog closes", async () => {
  const { disk } = await start();
  const write = tauri.answers.templates_write;
  let done = (): void => undefined;
  let writes = 0;
  tauri.answers.templates_write = async (args) => {
    writes += 1;
    await new Promise<void>((r) => {
      done = r;
    });
    return write?.(args);
  };
  await FROM_PLAN_SHEET[1][1]();
  fireEvent.change(field("Save as template"), { target: { value: "Spare" } });
  await press("Save", "Save as template");
  await foldTo(1812, 2176);
  await press("Save", "Save as template");
  done();
  await settle();
  expect([namesOnDisk(disk), writes, shown("Save as template"), ask()]).toEqual([["Mirror run", "Spare"], 1, false, null]);
});

it("a plan still being duplicated over a fold is made once", async () => {
  const { registry } = await start();
  const make = registry.createPlanFrom.bind(registry);
  let go = (): void => undefined;
  const spy = vi.spyOn(registry, "createPlanFrom").mockImplementation(async (result) => {
    await new Promise<void>((r) => {
      go = r;
    });
    return make(result);
  });
  await FROM_PLAN_SHEET[0][1]();
  fireEvent.change(field("Duplicate plan"), { target: { value: "Spare" } });
  await press("Duplicate", "Duplicate plan");
  await foldTo(1812, 2176);
  await press("Duplicate", "Duplicate plan");
  go();
  await settle();
  expect([spy.mock.calls.length, registry.plans().map((l) => l.name)]).toEqual([1, ["Alpha", "Spare"]]);
});

it("a plan duplicated after a fold has the typed name and the chosen start", async () => {
  const { registry } = await start();
  await FROM_PLAN_SHEET[0][1]();
  const startField = (): HTMLInputElement => within(screen.getByRole("dialog", { name: "Duplicate plan" })).getByLabelText<HTMLInputElement>(/^Start/);
  fireEvent.change(field("Duplicate plan"), { target: { value: "Spare" } });
  fireEvent.change(startField(), { target: { value: "2027-03-01" } });
  await foldTo(1812, 2176);
  expect(startField().value).toBe("2027-03-01");
  await press("Duplicate", "Duplicate plan");
  expect(registry.plans().map((l) => l.name)).toEqual(["Alpha", "Spare"]);
});

describe("in a wide window whose shape changes", () => {
  const ALPHA = "Pour the pier";
  const active = (): string | null => document.activeElement?.getAttribute("aria-label") ?? document.activeElement?.textContent ?? null;
  const inspectorName = (): HTMLInputElement => {
    const column = document.querySelector<HTMLElement>("#inspector");
    if (column === null) throw new Error("no inspector column");
    return within(column).getByRole<HTMLInputElement>("textbox", { name: "Name" });
  };
  const select = async (): Promise<void> => {
    fireEvent.click(screen.getByText(ALPHA));
    await settle();
  };
  const type = (el: HTMLInputElement, text: string): void => {
    act(() => el.focus());
    fireEvent.change(el, { target: { value: text } });
  };
  const rename = async (): Promise<HTMLInputElement> => {
    act(() => screen.getByRole("button", { name: "Template menu for Mirror run" }).focus());
    await press("Template menu for Mirror run");
    fireEvent.click(screen.getByRole("menuitem", { name: "Rename…" }));
    await settle();
    const el = field("Rename template");
    type(el, "Spare");
    return el;
  };
  const session = (registry: Registry): Promise<PlanSession> => registry.session(registry.plans()[0].id);

  it("keeps the inspector's field and what is typed in it while the inspector stays a column, and saves it when it becomes a drawer", async () => {
    setScreen(1440, 900);
    const { registry } = await start(MAC);
    await select();
    const apply = vi.spyOn(await session(registry), "apply");
    const el = inspectorName();
    type(el, "Pour");
    await foldTo(1436, 900);
    await foldTo(1300, 860);
    expect([document.activeElement === el, el.value, apply.mock.calls.length]).toEqual([true, "Pour", 0]);
    await foldTo(1000, 860);
    expect([el.isConnected, apply.mock.calls.length, screen.getAllByText("Pour").length > 0]).toEqual([false, 1, true]);
  });

  it.each([
    { where: "on a computer", platform: MAC, from: { w: 1200, h: 800 }, to: { w: 1000, h: 800 }, button: "Plans", selected: false },
    { where: "on a computer with a task selected", platform: MAC, from: { w: 1200, h: 800 }, to: { w: 1000, h: 800 }, button: null, selected: true },
    { where: "on a tablet", platform: ANDROID_PHONE, from: { w: 1280, h: 800 }, to: { w: 800, h: 1280 }, button: "Plan list", selected: false },
  ])("keeps the name of a template in its field when the plan list leaves $where, and closing hands the focus on", async ({ platform, from, to, button, selected }) => {
    setScreen(from.w, from.h);
    const { registry } = await start(platform);
    const [item] = (await session(registry)).view().plan.items.keys();
    if (selected) await patchUi({ selected: item });
    const el = await rename();
    await foldTo(to.w, to.h);
    expect([document.activeElement === el, el.value]).toEqual([true, "Spare"]);
    await press("Cancel", "Rename template");
    expect(shown("Rename template")).toBe(false);
    if (button === null) expect(screen.getByRole("dialog", { name: ALPHA }).contains(document.activeElement)).toBe(true);
    else expect(active()).toBe(button);
  });

  it("closes the template dialog before it lets go of the item behind it, also after two turns", async () => {
    setScreen(1280, 800);
    await start();
    await select();
    await press("Plan menu");
    fireEvent.click(screen.getByRole("menuitem", { name: "Save as template…" }));
    await settle();
    await foldTo(800, 1280);
    await foldTo(1280, 800);
    await back();
    expect([shown("Save as template"), inspectorName().value]).toEqual([false, ALPHA]);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Preview } from "../../actions/intents";
import type { UpdateFile } from "../../actions/update";
import { clearToasts } from "../../design/ui/Toast";
import type { Calendar } from "../../domain/calendar";
import type { Item, ItemId, PlanId } from "../../domain/model";
import { derivedId } from "../../log/derived";
import { pickUpdateFile } from "../../store/file";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { CH_ZH } from "../../test/fixtures/calendars";
import { ANDROID_PHONE, setPlatform } from "../../test/platform";
import { MESA_SEED, TEST_PLAN, testSession, type SeedItem, type TestSession, type TestSessionOpts } from "../../test/session";
import { setScreen } from "../../test/setup";
import { shellFor } from "../../test/shell";
import { resetTauri, tauri, type Answer } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { CHOICE_TITLE } from "../choices/pick";
import { PLACE_KEY, useUi, type UiState } from "../state";
import { closeUpdate, shownUpdate, UPDATE_TITLE } from "./UpdatePreview";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});
vi.mock("../../store/file", async (importOriginal) => ({ ...(await importOriginal<typeof import("../../store/file")>()), pickUpdateFile: vi.fn() }));

const PICKED = "Tracking: review results";
const sessions: PlanSession[] = [];

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const folded = async (): Promise<void> => {
  act(() => setScreen(412, 915));
  await settle();
};

const unfolded = async (): Promise<void> => {
  act(() => setScreen(1812, 2176));
  await settle();
};

const narrow = async (): Promise<void> => {
  act(() => setScreen(840, 916));
  await settle();
};

const ui = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const last = results[results.length - 1];
  if (last === undefined || last.type !== "return") throw new Error("useUi has not returned");
  return last.value[0];
};

const shell = (): string => {
  const wide = document.querySelector("header.toolbar") !== null;
  const phone = document.querySelector(".phone-head") !== null;
  if (wide === phone) throw new Error(wide ? "both shells are in the page" : "no shell is in the page");
  return `${wide ? "wide" : "phone"} ${String(document.documentElement.dataset.idiom)}`;
};

const made = async (opts?: TestSessionOpts, seed: readonly SeedItem[] = MESA_SEED): Promise<TestSession> => {
  const t = await testSession(seed, opts);
  sessions.push(t.session);
  return t;
};

const show = async (t: TestSession, place: object = {}, over: Partial<Registry> = {}): Promise<void> => {
  window.localStorage.setItem(PLACE_KEY, JSON.stringify({ plan: t.session.view().plan.id, view: "list", zoom: "W", ...place }));
  render(withSync(shellFor(t, { device: { deviceId: "fold", name: "Android phone", platform: "android" }, ...over }).ui));
  await settle();
};

const start = async (place: object = {}): Promise<TestSession> => {
  const t = await made();
  await show(t, place);
  return t;
};

const OTHER_PLAN = "plan0000002";
const OPEN_NAME = "MESA 1.0";
const OTHER_NAME = "MESA 2.0";

const bothPlans = (t: TestSession, other: TestSession): Partial<Registry> => ({
  plans: () => [
    { id: t.session.view().plan.id, name: OPEN_NAME, trashed: false, loaded: true, space: null, example: false },
    { id: other.session.view().plan.id, name: OTHER_NAME, trashed: false, loaded: true, space: null, example: false },
  ],
  session: (id: PlanId) => {
    const found = [t, other].find((x) => x.session.view().plan.id === id);
    return found === undefined ? Promise.reject(new Error(`no plan ${id}`)) : Promise.resolve(found.session);
  },
});

const openPlan = async (name: string): Promise<void> => {
  fireEvent.click(screen.getByRole("button", { name: "Plans" }));
  fireEvent.click(within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name }));
  await settle();
};

const row = (): HTMLElement => {
  const el = screen.getAllByText(PICKED).find((e) => e.closest(".phone-list, table.list") !== null);
  if (el === undefined) throw new Error("no row for the picked item");
  return el;
};

const pending: Answer = () => new Promise(() => undefined);

const offline: Answer = () => {
  throw { code: "holidays.offline", message: "No network connection." };
};

const heldYears = (): { answer: Answer; arrive(): Promise<void> } => {
  const held: (() => void)[] = [];
  return {
    answer: (args) => {
      if (args === undefined || !("year" in args)) throw new Error("holidays_year was asked without a year");
      const days = [{ date: `${String(args.year)}-11-30`, name: "St Andrew's Day", kind: "public", scope: null, sourceId: "st-andrew" }];
      return new Promise((resolve) => held.push(() => resolve({ days, fetchedAt: "2026-11-09T08:00:00Z", fromCache: false, coverage: null })));
    },
    arrive: async () => {
      held.splice(0).forEach((f) => f());
      await settle();
    },
  };
};

const regionAnswers = (years: Answer): Record<string, Answer> => ({
  holidays_year: years,
  holidays_countries: () => [{ code: "GB", name: "United Kingdom", src: "govuk" }],
  holidays_subdivisions: () => [],
});

const pickScotland = async (): Promise<void> => {
  fireEvent.change(screen.getByRole("combobox", { name: "Holiday source" }), { target: { value: "govuk" } });
  await settle();
  fireEvent.change(screen.getByRole("combobox", { name: "Division" }), { target: { value: "scotland" } });
  await settle();
};

const LOADING = ["2026 · loading…", "2027 · loading…"];
const missingYears = (): (string | null)[] => [...document.querySelectorAll(".day-missing")].map((e) => e.textContent);
const holidaysOf = (t: TestSession): string[] => [...t.session.view().plan.calendar.holidays].map(([y, h]) => `${y} ${h.region} ${h.days.map((d) => d.name).join()}`);
const SCOTTISH = ["2026 govuk:scotland St Andrew's Day", "2027 govuk:scotland St Andrew's Day"];

const sheet = (): HTMLElement => screen.getByRole("dialog", { name: PICKED });
const inspector = (): Element | null => document.querySelector('.slot-panel#inspector [data-detail-item="t3"]');

beforeEach(() => {
  window.localStorage.clear();
  resetTauri({});
  setPlatform(ANDROID_PHONE);
  setScreen(412, 915);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  if (shownUpdate() !== null) closeUpdate("close");
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
  delete document.documentElement.dataset.idiom;
});

describe("a foldable that opens and closes with a plan open", () => {
  it("changes the shell and the stamped idiom, and keeps the plan, the view, the zoom, the folded groups and the search", async () => {
    const t = await start({ view: "timeline", zoom: "M", collapsed: ["g2"] });
    expect(shell()).toBe("phone phone");
    fireEvent.click(screen.getByRole("tab", { name: "List" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "review" } });
    const kept = { plan: t.session.view().plan.id, view: "list", zoom: "M", collapsed: new Set(["g2"]), query: "review" };
    expect(ui()).toMatchObject(kept);
    await unfolded();
    expect(shell()).toBe("wide pad");
    expect(ui()).toMatchObject(kept);
    expect(screen.getByRole("tab", { name: "List" }).getAttribute("aria-selected")).toBe("true");
    expect(screen.getByRole("button", { name: "Search" }).className).toBe("icon-button has-query");
    fireEvent.click(screen.getByRole("tab", { name: "Board" }));
    await folded();
    expect(shell()).toBe("phone phone");
    expect(ui()).toMatchObject({ ...kept, view: "board" });
    expect(screen.getByRole("tab", { name: "Board" }).getAttribute("aria-selected")).toBe("true");
    expect(document.querySelectorAll(".toast.bad")).toHaveLength(0);
  });

  it.each([
    ["clears the search on the Timeline, which has no search field on a phone", "timeline", ""],
    ["keeps the search on the List", "list", "review"],
  ] as const)("%s, when it closes", async (_what, view, query) => {
    await start({ view });
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Search" }));
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "review" } });
    expect(ui().query).toBe("review");
    await folded();
    expect([shell(), ui().view, ui().query]).toEqual(["phone phone", view, query]);
  });

  it("shows the open item in the inspector, and in the sheet again", async () => {
    await start();
    fireEvent.click(row());
    expect(sheet().classList.contains("sheet")).toBe(true);
    await unfolded();
    expect([ui().selected, inspector() !== null, screen.queryByRole("dialog")]).toEqual(["t3", true, null]);
    await folded();
    expect([ui().selected, sheet().classList.contains("sheet")]).toEqual(["t3", true]);
  });

  it("opens the inspector for the item even where the inspector was closed", async () => {
    await start();
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Inspector" }));
    expect(document.querySelector(".slot-panel#inspector")).toBeNull();
    await folded();
    fireEvent.click(row());
    await unfolded();
    expect(inspector()).not.toBeNull();
  });

  it("closes the large item dialog, which a phone does not have, and shows its item in the sheet", async () => {
    await start();
    fireEvent.click(row());
    await unfolded();
    fireEvent.click(screen.getByRole("button", { name: "Open as modal" }));
    expect(ui().dialog).toEqual({ t: "item" });
    await folded();
    expect([ui().dialog, ui().selected, sheet().classList.contains("sheet")]).toEqual([null, "t3", true]);
    await unfolded();
    expect([ui().dialog, inspector() !== null]).toEqual([null, true]);
  });

  it("closes the palette, which a phone does not have, and does not bring it back", async () => {
    await start();
    await unfolded();
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    expect([ui().dialog, screen.getByRole("dialog").className]).toEqual([{ t: "palette" }, "palette"]);
    await folded();
    expect([ui().dialog, screen.queryByRole("dialog")]).toEqual([null, null]);
    await unfolded();
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("text typed into a field when the foldable changes", () => {
  const nameField = (root: HTMLElement): HTMLElement => within(root).getByRole("textbox", { name: "Name" });
  const type = (field: HTMLElement, value: string): void => {
    act(() => field.focus());
    fireEvent.change(field, { target: { value } });
  };
  const nameOf = (t: TestSession): string | undefined => t.session.view().plan.items.get("t3")?.name;

  it("is committed once, in both directions", async () => {
    const t = await start();
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(row());
    type(nameField(sheet()), "Tracking: sign off");
    await unfolded();
    expect([nameOf(t), apply.mock.calls.length]).toEqual(["Tracking: sign off", 1]);
    const slot = document.querySelector<HTMLElement>(".slot-panel#inspector");
    if (slot === null) throw new Error("no inspector");
    type(nameField(slot), "Tracking: signed");
    await folded();
    expect([nameOf(t), apply.mock.calls.length, screen.getByRole("dialog", { name: "Tracking: signed" }).className]).toEqual(["Tracking: signed", 2, "sheet"]);
  });
});

describe("Settings when the foldable changes", () => {
  const settings = async (): Promise<void> => {
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Settings…" }));
    await settle();
  };
  const dialogs = (): string[] => screen.getAllByRole("dialog").map((d) => d.className);

  it("stays open on the same section, as a sheet on the phone and a dialog on the wide screen", async () => {
    await start();
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Theme" }));
    await settle();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["sheet"]]);
    await unfolded();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["modal modal-settings"]]);
    await folded();
    expect([ui().settings, dialogs()]).toEqual(["theme", ["sheet"]]);
  });

  it("keeps unapplied working time, and still asks about it on closing", async () => {
    await start();
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Working time" }));
    await settle();
    const sat = (): HTMLElement => screen.getByRole("button", { name: "Sat" });
    const was = sat().getAttribute("aria-pressed");
    fireEvent.click(sat());
    const now = sat().getAttribute("aria-pressed");
    expect(now).not.toBe(was);
    await unfolded();
    expect(sat().getAttribute("aria-pressed")).toBe(now);
    await folded();
    expect(sat().getAttribute("aria-pressed")).toBe(now);
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await settle();
    expect(screen.getByRole("button", { name: "Keep editing" })).toBeTruthy();
  });

  it("still loads the holidays of a region picked in working time", async () => {
    const years = heldYears();
    const t = await made({ calendar: { ...CH_ZH }, answers: regionAnswers(years.answer) });
    await show(t, {}, { setLastRegion: () => Promise.resolve() });
    await settings();
    fireEvent.click(screen.getByRole("button", { name: "Working time" }));
    await settle();
    await pickScotland();
    expect(missingYears()).toEqual(LOADING);
    await unfolded();
    expect(missingYears()).toEqual(LOADING);
    await years.arrive();
    expect(missingYears()).toEqual([]);
    fireEvent.click(screen.getByRole("button", { name: "Review changes…" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Review changes" })).getByRole("button", { name: "Apply" }));
    await settle();
    expect(holidaysOf(t)).toEqual(SCOTTISH);
  });
});

describe("Update from file when the foldable changes", () => {
  const WAS = "Site survey";
  const FROM_FILE = "Site survey and soil test";
  const imported = (plan: PlanId): ItemId => derivedId(plan, "survey");
  const madeFrom = (plan: PlanId): Promise<TestSession> => made({ plan }, [...MESA_SEED, { id: imported(plan), name: WAS, start: "2026-11-09", dur: 2 }]);

  const itemIn = (t: TestSession): Item => {
    const plan = t.session.view().plan;
    const item = plan.items.get(imported(plan.id));
    if (item === undefined) throw new Error("the imported item is gone");
    return item;
  };
  const fileFor = (t: TestSession): UpdateFile => ({
    fileName: "MESA 1.0.webboard",
    plan: { ...t.session.view().plan, items: new Map([["survey", { ...itemIn(t), id: "survey", name: FROM_FILE }]]) },
    notes: new Map(),
  });
  const preview = (): HTMLElement => screen.getByRole("dialog", { name: UPDATE_TITLE });
  const noPreview = (): boolean => screen.queryByRole("dialog", { name: UPDATE_TITLE }) === null;
  const previewed = async (t: TestSession): Promise<void> => {
    await unfolded();
    vi.mocked(pickUpdateFile).mockResolvedValueOnce(fileFor(t));
    fireEvent.click(screen.getByRole("button", { name: "Plan menu" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Update from file…" }));
    await settle();
    expect(within(preview()).getByText(`${WAS} — name: ${WAS} → ${FROM_FILE}`)).toBeTruthy();
  };

  it("keeps the preview, as a sheet on the phone and a dialog on the wide screen, and applies it to the open plan", async () => {
    const t = await madeFrom(TEST_PLAN);
    await show(t);
    await previewed(t);
    await folded();
    expect([preview().className, within(preview()).getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent)]).toEqual(["sheet", ["Close", "Apply"]]);
    await unfolded();
    expect(preview().className).toBe("modal modal-wide");
    await folded();
    fireEvent.click(within(preview()).getByRole("button", { name: "Apply" }));
    await settle();
    expect([itemIn(t).name, noPreview()]).toEqual([FROM_FILE, true]);
    await unfolded();
    expect(noPreview()).toBe(true);
  });

  it("keeps the preview above the open item, in the sheet and on a wide screen too narrow for the inspector", async () => {
    const t = await madeFrom(TEST_PLAN);
    await show(t);
    fireEvent.click(row());
    await previewed(t);
    const dialogs = (): (string | null)[] => screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"));
    const focused = (): boolean => preview().contains(document.activeElement);
    await folded();
    expect([dialogs(), focused()]).toEqual([[PICKED, UPDATE_TITLE], true]);
    await narrow();
    expect([shell(), dialogs(), focused(), ui().selected]).toEqual(["wide pad", [UPDATE_TITLE], true, "t3"]);
  });

  it("drops the preview for good when another plan opens, and changes neither plan", async () => {
    const t = await madeFrom(TEST_PLAN);
    const other = await madeFrom(OTHER_PLAN);
    const both = [t, other];
    await show(t, {}, bothPlans(t, other));
    const applied = both.map((x) => vi.spyOn(x.session, "applyUpdate"));
    await previewed(t);
    await folded();
    await openPlan(OTHER_NAME);
    expect([ui().plan, noPreview(), shownUpdate()]).toEqual([OTHER_PLAN, true, null]);
    await unfolded();
    expect(noPreview()).toBe(true);
    await folded();
    await openPlan(OPEN_NAME);
    expect([ui().plan, noPreview()]).toEqual([TEST_PLAN, true]);
    expect([...both.map((x) => itemIn(x).name), ...applied.map((a) => a.mock.calls.length)]).toEqual([WAS, WAS, 0, 0]);
  });
});

describe("a review of public holidays when the foldable changes", () => {
  const NO_CHANGE: Preview = { itemsChanged: 0, endsChanged: 0, movedLater: 0, stopped: [], conflictsAfter: 0, kept: [] };
  const calendar = (): HTMLElement => screen.getByRole("dialog", { name: /^Calendar/ });
  const noCalendar = (): boolean => screen.queryByRole("dialog", { name: /^Calendar/ }) === null;
  const monday = (): HTMLElement => within(calendar()).getByRole("button", { name: "Mon" });

  const reviewing = async (over: (t: TestSession) => Partial<Registry> = () => ({}), years: Answer = pending): Promise<TestSession> => {
    const t = await made({ calendar: { ...CH_ZH }, answers: regionAnswers(years) });
    const next = t.session.view().plan.calendar;
    const base: Calendar = { ...next, holidays: new Map([...next.holidays].filter(([y]) => y !== 2027)) };
    vi.spyOn(t.holidays, "notices").mockReturnValue([{ k: "ready", year: 2027, count: 1, intent: { t: "calendar", next, base }, preview: NO_CHANGE }]);
    await show(t, {}, over(t));
    fireEvent.click(document.querySelector(".status-strip") ?? document.body);
    fireEvent.click(within(screen.getByRole("dialog", { name: "Status" })).getByRole("button", { name: "Review" }));
    await settle();
    return t;
  };

  it("keeps the unapplied edits in both directions, and still asks about them on closing", async () => {
    const t = await reviewing();
    expect(monday().getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(monday());
    fireEvent.change(within(calendar()).getByRole("textbox", { name: "Day off name" }), { target: { value: "Dome service" } });
    const kept = (): unknown[] => [monday().getAttribute("aria-pressed"), within(calendar()).getByRole<HTMLInputElement>("textbox", { name: "Day off name" }).value];
    expect(kept()).toEqual(["false", "Dome service"]);
    await unfolded();
    expect([calendar().className, ...kept()]).toEqual(["modal modal-wide", "false", "Dome service"]);
    await folded();
    expect([calendar().className, ...kept()]).toEqual(["sheet", "false", "Dome service"]);
    fireEvent.click(within(calendar()).getByRole("button", { name: "Close" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(kept()).toEqual(["false", "Dome service"]);
    fireEvent.click(within(calendar()).getByRole("button", { name: "Apply" }));
    await settle();
    expect([noCalendar(), t.session.view().plan.calendar.workdays]).toEqual([true, [2, 3, 4, 5]]);
    await unfolded();
    expect(noCalendar()).toBe(true);
  });

  it("does not offer an applied review again while its region is still being saved", async () => {
    const t = await reviewing(() => ({ setLastRegion: () => new Promise<void>(() => undefined) }));
    await pickScotland();
    fireEvent.click(within(calendar()).getByRole("button", { name: "Apply" }));
    await settle();
    expect([noCalendar(), t.session.view().plan.calendar.region]).toEqual([false, { src: "govuk", division: "scotland" }]);
    await unfolded();
    expect(noCalendar()).toBe(true);
    await folded();
    expect(noCalendar()).toBe(true);
  });

  it("still loads the holidays of a picked region, and applies the region with them", async () => {
    const years = heldYears();
    const t = await reviewing(() => ({ setLastRegion: () => Promise.resolve() }), years.answer);
    await pickScotland();
    expect(missingYears()).toEqual(LOADING);
    await unfolded();
    expect(missingYears()).toEqual(LOADING);
    await folded();
    await years.arrive();
    expect(missingYears()).toEqual([]);
    fireEvent.click(within(calendar()).getByRole("button", { name: "Apply" }));
    await settle();
    expect([noCalendar(), holidaysOf(t)]).toEqual([true, SCOTTISH]);
  });

  it("keeps the holidays that arrived while it was being drawn again", async () => {
    const years = heldYears();
    await reviewing(undefined, years.answer);
    await pickScotland();
    await act(async () => {
      setScreen(1812, 2176);
      await years.arrive();
    });
    expect([shell(), missingYears()]).toEqual(["wide pad", []]);
  });

  it("keeps why a picked region did not load, with its Try again, and does not ask again", async () => {
    await reviewing(undefined, offline);
    await pickScotland();
    const asked = (): number => tauri.calls.filter((c) => c.cmd === "holidays_year").length;
    const [kept, before] = [missingYears(), asked()];
    expect(kept).toEqual([2026, 2027].map((y) => expect.stringMatching(new RegExp(`^${y} · not loaded.*No network connection\\..*Try again$`))));
    await unfolded();
    expect([missingYears(), asked()]).toEqual([kept, before]);
  });

  it("goes away for good when another plan opens", async () => {
    const other = await made({ plan: OTHER_PLAN });
    const was = other.session.view().plan.calendar;
    const t = await reviewing((x) => bothPlans(x, other));
    fireEvent.click(monday());
    await openPlan(OTHER_NAME);
    expect([ui().plan, noCalendar()]).toEqual([OTHER_PLAN, true]);
    await unfolded();
    expect(noCalendar()).toBe(true);
    await folded();
    await openPlan(OPEN_NAME);
    expect([ui().plan, noCalendar()]).toEqual([TEST_PLAN, true]);
    expect([t.session.view().plan.calendar.workdays, other.session.view().plan.calendar]).toEqual([[1, 2, 3, 4, 5], was]);
  });

  it("covers the open item's sheet, which comes back when the review closes", async () => {
    await reviewing();
    await unfolded();
    act(() => vi.mocked(useUi).mock.results[0]?.value[1]({ selected: "t3" }));
    await settle();
    await folded();
    expect(screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label"))).toEqual(["Calendar"]);
    await narrow();
    expect([shell(), calendar().closest("[inert]"), screen.getAllByRole("dialog").length]).toEqual(["wide pad", null, 1]);
    act(() => setScreen(640, 916));
    await settle();
    expect([shell(), screen.getAllByRole("dialog").length]).toEqual(["wide pad", 1]);
    await folded();
    fireEvent.click(within(calendar()).getByRole("button", { name: "Close" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));
    await settle();
    expect([noCalendar(), sheet().className]).toEqual([true, "sheet"]);
  });
});

describe("an open choice when the foldable changes", () => {
  const PUSH = "Push from predecessors";
  const choice = (): HTMLElement => screen.getByRole("dialog", { name: CHOICE_TITLE });
  const pressed = (role: "checkbox" | "switch"): boolean => within(choice()).getByRole<HTMLInputElement>(role, { name: PUSH }).checked;

  it("keeps the kept side, the options and the picks, in both directions", async () => {
    const t = await made({ clashes: [{ unit: ["n:t3", "n:t4"], mac: ["Mac three", "Mac four"], iphone: ["iPhone three", "iPhone four"] }] });
    await show(t);
    const id = t.session.view().choices[0]?.id;
    if (id === undefined) throw new Error("no open choice");
    act(() => vi.mocked(useUi).mock.results[0]?.value[1]({ dialog: { t: "choice", id } }));
    const picked = (): string[] => within(choice()).getAllByRole<HTMLSelectElement>("combobox").map((s) => s.value);
    const sides = within(choice()).getAllByRole("radio");
    fireEvent.click(sides[1]);
    fireEvent.click(within(choice()).getByRole("switch", { name: PUSH }));
    const [first] = within(choice()).getAllByRole<HTMLSelectElement>("combobox");
    fireEvent.change(first, { target: { value: first.options[1].value } });
    const kept = picked();
    expect([pressed("switch"), kept[0]]).toEqual([false, first.options[1].value]);
    await unfolded();
    expect([choice().className, pressed("checkbox"), picked()]).toEqual(["modal modal-wide", false, kept]);
    await folded();
    expect([choice().className, pressed("switch"), picked()]).toEqual(["sheet", false, kept]);
    expect(within(choice()).getAllByRole("radio").map((r) => r.getAttribute("aria-checked"))).toEqual(["false", "true"]);
  });
});

describe("the on-screen keyboard", () => {
  const height = (h: number): void => {
    act(() => {
      Object.defineProperty(window, "innerHeight", { configurable: true, writable: true, value: h });
      window.dispatchEvent(new Event("resize"));
    });
  };

  it("changes neither the shell nor the focused field when it makes the window shorter", async () => {
    await start();
    fireEvent.click(row());
    const field = within(sheet()).getByRole("textbox", { name: "Name" });
    act(() => field.focus());
    height(500);
    expect([shell(), document.activeElement === field, field.isConnected]).toEqual(["phone phone", true, true]);
    height(915);
    expect([shell(), document.activeElement === field]).toEqual(["phone phone", true]);
  });
});

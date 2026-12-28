import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import { newItemIntent } from "../../actions/newItem";
import { regionKey, type HolidayYear, type RegionRef } from "../../domain/calendar";
import type { PlanId } from "../../domain/model";
import { clearToasts } from "../../design/ui/Toast";
import type { Platform } from "../../platform";
import { fixedClock } from "../../services/clock";
import { resetTabBar } from "../../services/tabBar";
import { Registry } from "../../store/registry";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { CH_ZH_2026, CH_ZH_2027, FETCHED_AT, holidayDay, holidayYear } from "../../test/fixtures/calendars";
import { framed } from "../../test/fixtures/framed";
import { ANDROID_PHONE, IPHONE, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { seededStore } from "../../test/shell";
import { hold, tauri } from "../../test/tauriMock";
import { withSync } from "../../test/withSync";
import { Shell } from "./Shell";
import { closeTable, shownTable } from "./tableDraft";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("@tauri-apps/api/event", () => import("../../test/tauriMock"));

const TODAY = "2026-11-09";

const SAMPLE = [
  "Task;Phase;Begin;Due;Assigned to;Status",
  "Polish the mirror;Telescope;03.05.2027;14.05.2027;Ilse;Open",
  "Coat the mirror;Telescope;17.05.2027;21.05.2027;Ilse;Open",
  "Install the drive;Telescope;24.05.2027;04.06.2027;Noor;In progress",
  "Test the shutter;Dome;31.05.2027;28.05.2027;Noor;Open",
  ";Dome;07.06.2027;08.06.2027;Noor;Open",
  "Weather station;Site;soon;;;Finished",
].join("\n");

const registries: Registry[] = [];
let unstub = (): void => undefined;

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
  unstub = stubVisualViewport();
});

afterEach(async () => {
  unstub();
  cleanup();
  if (shownTable() !== null) closeTable();
  clearToasts();
  resetTabBar();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(registries.splice(0).map((r) => r.close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

interface Opened {
  registry: Registry;
  ids: PlanId[];
  session: PlanSession | null;
}

async function opened(names: readonly string[], o: { platform?: Platform; lastRegion?: RegionRef } = {}): Promise<Opened> {
  const { ids } = await seededStore(names, o.lastRegion === undefined ? {} : { lastRegion: o.lastRegion });
  const platform = o.platform ?? MAC;
  setPlatform(platform);
  tauri.answers.device_info = () => ({ deviceId: "mac", platform: platform.os });
  const registry = await Registry.open({ clock: fixedClock(TODAY) });
  registries.push(registry);
  const session = ids.length === 0 ? null : await registry.session(ids[0]);
  session?.apply(newItemIntent(session.view(), TODAY, "task", "Pour the pier", { parent: null, after: null }));
  render(withSync(<Shell registry={registry} clock={fixedClock(TODAY)} />));
  await settle();
  return { registry, ids, session };
}

const sessionOf = (o: Opened): PlanSession => {
  if (o.session === null) throw new Error("the test opened no plan");
  return o.session;
};

const TITLE = "Import a CSV table";
const dialog = (): HTMLElement => screen.getByRole("dialog", { name: TITLE });
const noDialog = (): boolean => screen.queryByRole("dialog", { name: TITLE }) === null;
const openImport = (): void => {
  const menu = screen.getByRole("button", { name: "Plan menu" });
  menu.focus();
  fireEvent.click(menu);
  fireEvent.click(within(screen.getByRole("menu", { name: "Plan" })).getByRole("menuitem", { name: "Import CSV…" }));
};
const openFromPalette = (): void => {
  fireEvent.keyDown(document.body, { key: "k", metaKey: true });
  const input = within(screen.getByRole("dialog", { name: "Command palette" })).getByRole("combobox", { name: "Command" });
  fireEvent.change(input, { target: { value: "Import CSV" } });
  fireEvent.keyDown(input, { key: "Enter" });
};
const field = (): HTMLTextAreaElement => within(dialog()).getByLabelText<HTMLTextAreaElement>("Table text");
const paste = (text: string): void => {
  fireEvent.change(field(), { target: { value: text } });
};
const choice = (name: string | RegExp): HTMLInputElement => within(dialog()).getByRole<HTMLInputElement>("radio", { name });
const pickNew = (): void => void fireEvent.click(choice("A new plan"));
const pickThis = (): void => void fireEvent.click(choice(/^This plan/));
const select = (name: string): HTMLSelectElement => within(dialog()).getByLabelText<HTMLSelectElement>(name);
const chosen = (name: string): string | undefined => select(name).selectedOptions[0]?.textContent ?? undefined;
const importButton = (): HTMLButtonElement => within(dialog()).getByRole<HTMLButtonElement>("button", { name: /^Import \d/ });
const waits = (b: HTMLButtonElement): boolean => b.disabled || b.getAttribute("aria-disabled") === "true";
const textIn = (selector: string): string | null | undefined => dialog().querySelector(selector)?.textContent;
const summary = (): string | null | undefined => textIn(".table-summary");
const problems = (): (string | null)[] => [...dialog().querySelectorAll(".table-problems li")].map((e) => e.textContent);
const previewRows = (): (string | null)[][] => [...dialog().querySelectorAll(".table-preview tbody tr")].map((r) => [...r.querySelectorAll("td")].map((c) => c.textContent));
const alerts = (): (string | null)[] => within(dialog()).queryAllByRole("alert").map((e) => e.textContent);
const toasts = (): (string | null | undefined)[] => [...document.querySelectorAll(".toasts .toast")].map((e) => e.querySelector("span")?.textContent ?? e.textContent);
const undoNow = async (): Promise<void> => {
  const box = document.querySelector<HTMLElement>(".toasts");
  if (box === null) throw new Error("no toasts");
  fireEvent.click(within(box).getByRole("button", { name: "Undo" }));
  await settle();
};
const itemNames = (s: PlanSession): string[] => [...s.view().plan.items.values()].filter((i) => !i.trashed).map((i) => i.name);
const currentName = (): string | null | undefined => screen.getByRole("navigation", { name: "Plans" }).querySelector('[aria-current="page"]')?.textContent;
const planCalled = (r: Registry, name: string): PlanId => {
  const found = r.plans().find((l) => l.name === name && !l.trashed);
  if (found === undefined) throw new Error(`no plan ${name}`);
  return found.id;
};
const picking = (name: string, bytes: Uint8Array): void => {
  tauri.answers.table_import = () => framed(name, bytes);
};
const chooseFile = async (): Promise<void> => {
  fireEvent.click(within(dialog()).getByRole("button", { name: "Choose a file…" }));
  await settle();
};
const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const addIlse = (session: PlanSession): void => void session.apply({ t: "person", op: "add", name: "Ilse", initials: "I", colour: "cyan", after: null });

describe("Import CSV… with an open plan", () => {
  it("asks where the tasks go, with nothing chosen for the person", async () => {
    await opened(["Alpha"]);
    openImport();
    expect(within(dialog()).getByRole("radiogroup", { name: "Import into" })).toBeTruthy();
    expect([choice("A new plan").checked, choice("This plan, “Alpha”").checked]).toEqual([false, false]);
    expect([importButton().textContent, importButton().disabled]).toEqual(["Import 0 tasks", true]);
    paste(SAMPLE);
    expect([summary(), importButton().textContent, importButton().disabled, previewRows(), problems()]).toEqual(["Choose where the tasks go.", "Import 5 tasks", true, [], []]);
    expect(within(dialog()).queryByLabelText("Plan name")).toBeNull();
  });

  it("guesses the columns and shows them in their selects", async () => {
    await opened(["Alpha"]);
    openImport();
    expect(within(dialog()).queryByLabelText("Task name")).toBeNull();
    paste(SAMPLE);
    expect(["Task name", "Group", "Start", "End", "Days", "Person", "Step"].map(chosen)).toEqual(["Task", "Phase", "Begin", "Due", "(not in the table)", "Assigned to", "Status"]);
    expect([...select("Dates like 03/05/2027 mean").options].map((o) => o.textContent)).toEqual(["day.month.year", "month/day/year"]);
    expect([...select("Task name").options].map((o) => o.textContent)).toEqual(["(not in the table)", "Task", "Phase", "Begin", "Due", "Assigned to", "Status"]);
  });

  it("previews this plan's rows and what to check, writes one action, and Undo takes it back", async () => {
    const session = sessionOf(await opened(["Alpha"]));
    openImport();
    paste(SAMPLE);
    pickThis();
    const rows = previewRows();
    expect(rows.map((r) => [r[0], r[1], r[3], r[4], r[5]])).toEqual([
      ["Polish the mirror", "Telescope", "Ilse", "2027-05-03", "10"],
      ["Coat the mirror", "Telescope", "Ilse", "2027-05-17", "5"],
      ["Install the drive", "Telescope", "Noor", "2027-05-24", "10"],
      ["Test the shutter", "Dome", "Noor", "2027-05-31", "1"],
      ["Weather station", "Site", "—", "—", "1"],
    ]);
    expect(problems()).toEqual(
      expect.arrayContaining([
        'Row 5, "Test the shutter": the end is before the start, so the task gets 1 day.',
        "Row 6 has no task name and is left out.",
        'Row 7, "Weather station": the start "soon" is not a date, so the task has no dates.',
        "New in this plan: Ilse, Noor. They are added as people.",
      ]),
    );
    expect(summary()).toBe("5 of 6 rows can be imported.");
    const before = itemNames(session);
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), toasts(), currentName()]).toEqual([true, ["Imported 5 tasks."], "Alpha"]);
    expect(itemNames(session)).toEqual(expect.arrayContaining(["Telescope", "Dome", "Site", "Polish the mirror", "Weather station"]));
    await undoNow();
    expect([itemNames(session), session.view().people.people.length]).toEqual([before, 0]);
  });

  it("makes a new plan with the typed name, opens it, and Undo goes back", async () => {
    const { registry } = await opened(["Alpha"]);
    openImport();
    paste(SAMPLE);
    pickNew();
    await settle();
    const name = within(dialog()).getByLabelText<HTMLInputElement>("Plan name");
    expect(name.value).toBe("Imported table");
    fireEvent.change(name, { target: { value: "Observatory" } });
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), currentName(), toasts()]).toEqual([true, "Observatory", ["Imported “Observatory” with 5 tasks."]]);
    const made = await registry.session(planCalled(registry, "Observatory"));
    expect(itemNames(made)).toContain("Install the drive");
    await undoNow();
    expect([currentName(), registry.plans().some((l) => l.name === "Observatory" && !l.trashed)]).toEqual(["Alpha", false]);
  });

  it("shows eight rows and counts the others", async () => {
    await opened(["Alpha"]);
    openImport();
    paste(["Task", ...Array.from({ length: 11 }, (_, i) => `Panel ${i + 1}`)].join("\n"));
    pickThis();
    expect([previewRows().length, textIn(".table-more"), importButton().textContent]).toEqual([8, "and 3 more", "Import 11 tasks"]);
    paste("Task\nPanel");
    expect([previewRows().length, textIn(".table-more"), importButton().textContent]).toEqual([1, undefined, "Import 1 task"]);
  });

  it("takes a column from the select that held it, and asks for the task names when none has them", async () => {
    await opened(["Alpha"]);
    openImport();
    paste(SAMPLE);
    pickThis();
    fireEvent.change(select("Group"), { target: { value: "0" } });
    expect([chosen("Group"), chosen("Task name"), summary(), importButton().disabled]).toEqual(["Task", "(not in the table)", "Choose the column with the task names.", true]);
  });

  it("keeps the chosen columns while rows change, and guesses again for other headings", async () => {
    await opened(["Alpha"]);
    openImport();
    paste(SAMPLE);
    fireEvent.change(select("Group"), { target: { value: "" } });
    paste(`${SAMPLE}\nPaint the pier;Site;;;;Open`);
    expect([chosen("Group"), importButton().textContent]).toEqual(["(not in the table)", "Import 6 tasks"]);
    paste("Task;Area\nPaint the pier;Site");
    expect(chosen("Task name")).toBe("Task");
  });

  it("folds the further columns unless one of them was guessed", async () => {
    await opened(["Alpha"]);
    const more = (): HTMLDetailsElement => {
      const el = within(dialog()).getByText("More columns").closest("details");
      if (el === null) throw new Error("no details around More columns");
      return el;
    };
    openImport();
    paste(SAMPLE);
    expect(more().open).toBe(false);
    fireEvent.click(within(dialog()).getByText("More columns"));
    expect(more().open).toBe(true);
    act(() => closeTable());
    openImport();
    paste("Task;Note\nPier;Dry");
    expect([more().open, chosen("Note")]).toEqual([true, "Note"]);
  });

  it("reads the dates in the order the select says", async () => {
    await opened(["Alpha"]);
    openImport();
    paste("Task;Start\nPier;03/05/2027");
    pickThis();
    fireEvent.change(select("Dates like 03/05/2027 mean"), { target: { value: "dmy" } });
    expect(previewRows()[0][4]).toBe("2027-05-03");
    fireEvent.change(select("Dates like 03/05/2027 mean"), { target: { value: "mdy" } });
    expect(previewRows()[0][4]).toBe("2027-03-05");
  });

  it("keeps the chosen order of dates while columns change, and guesses it again for other headings", async () => {
    await opened(["Alpha"]);
    openImport();
    const order = (): string => select("Dates like 03/05/2027 mean").value;
    paste("Task;Start;Crew / Pier\nPier;03/05/2027;Ada");
    pickThis();
    fireEvent.change(select("Dates like 03/05/2027 mean"), { target: { value: "mdy" } });
    fireEvent.change(select("Person"), { target: { value: "2" } });
    expect([order(), previewRows()[0][3], previewRows()[0][4]]).toEqual(["mdy", "Ada", "2027-03-05"]);
    fireEvent.change(select("Person"), { target: { value: "" } });
    expect([order(), previewRows()[0][4]]).toEqual(["mdy", "2027-03-05"]);
    paste("Task;Start\nPier;13/05/2027");
    expect([order(), previewRows()[0][4]]).toEqual(["dmy", "2027-05-13"]);
  });

  it("guesses the order again from another date column while nobody chose one", async () => {
    await opened(["Alpha"]);
    openImport();
    paste("Task;Start;Ready\nPier;13/05/2027;05/14/2027");
    expect(select("Dates like 03/05/2027 mean").value).toBe("dmy");
    fireEvent.change(select("Start"), { target: { value: "2" } });
    expect(select("Dates like 03/05/2027 mean").value).toBe("mdy");
  });

  it("follows a change of the plan that arrives meanwhile", async () => {
    const session = sessionOf(await opened(["Alpha"]));
    openImport();
    paste(SAMPLE);
    pickThis();
    act(() => addIlse(session));
    expect(problems().filter((t) => t?.startsWith("New in this plan") === true && t.includes("Ilse"))).toEqual([]);
    expect(problems().some((t) => t?.includes("Noor") === true)).toBe(true);
  });

  it("writes nothing when the plan changed under the press, says so, and imports on the next one", async () => {
    const session = sessionOf(await opened(["Alpha"]));
    openImport();
    paste(SAMPLE);
    pickThis();
    const button = importButton();
    act(() => {
      addIlse(session);
      button.click();
    });
    expect([alerts(), itemNames(session)]).toEqual([["The plan changed; check the list again."], ["Pour the pier"]]);
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), itemNames(session).includes("Polish the mirror")]).toEqual([true, true]);
  });
});

describe("where the import may go", () => {
  it("offers only a new plan when none is open", async () => {
    await opened([]);
    openFromPalette();
    expect([within(dialog()).queryByRole("radiogroup"), within(dialog()).getByLabelText<HTMLInputElement>("Plan name").value]).toEqual([null, "Imported table"]);
    paste(SAMPLE);
    await settle();
    expect(summary()).toBe("5 of 6 rows can be imported.");
    fireEvent.click(importButton());
    await settle();
    expect(currentName()).toBe("Imported table");
  });

  it("disables a read-only plan, says why, and has the new plan chosen", async () => {
    const session = sessionOf(await opened(["Alpha"]));
    act(() => session.setReadOnly(READ_ONLY));
    openImport();
    expect([choice(/^This plan/).disabled, choice("A new plan").checked, textIn(".table-blocked")]).toEqual([true, true, READ_ONLY]);
  });

  it("lets go of this plan when it can no longer be written, and keeps the text", async () => {
    const session = sessionOf(await opened(["Alpha"]));
    openImport();
    paste(SAMPLE);
    pickThis();
    act(() => session.setReadOnly(READ_ONLY));
    expect([choice(/^This plan/).disabled, choice(/^This plan/).checked, choice("A new plan").checked, summary(), importButton().disabled, field().value]).toEqual([
      true,
      false,
      false,
      "Choose where the tasks go.",
      true,
      SAMPLE,
    ]);
    pickNew();
    await settle();
    expect(waits(importButton())).toBe(false);
  });

  it("names a plan that was closed meanwhile", async () => {
    const { registry, ids } = await opened(["Alpha", "Beta"]);
    openImport();
    paste(SAMPLE);
    await act(async () => void (await registry.trashPlan(ids[0])));
    await settle();
    expect([textIn(".table-blocked"), choice("This plan, “Alpha”").disabled, field().value]).toEqual(["“Alpha” is no longer open.", true, SAMPLE]);
  });

  it("lets go of a chosen plan that closes meanwhile", async () => {
    const { registry, ids } = await opened(["Alpha", "Beta"]);
    openImport();
    paste(SAMPLE);
    pickThis();
    await act(async () => void (await registry.trashPlan(ids[0])));
    await settle();
    expect([textIn(".table-blocked"), choice("A new plan").checked, summary(), field().value]).toEqual(["“Alpha” is no longer open.", false, "Choose where the tasks go.", SAMPLE]);
  });

  it("keeps the dialog and its text when the new plan is refused", async () => {
    const { registry } = await opened(["Alpha"]);
    openImport();
    paste(SAMPLE);
    pickNew();
    await settle();
    fireEvent.change(within(dialog()).getByLabelText("Plan name"), { target: { value: "  " } });
    fireEvent.click(importButton());
    await settle();
    expect([alerts(), field().value, registry.plans().length, waits(importButton())]).toEqual([[refusal.emptyName], SAMPLE, 1, false]);
    fireEvent.change(within(dialog()).getByLabelText("Plan name"), { target: { value: "Dome" } });
    expect(alerts()).toEqual([]);
  });

  it("waits for the holidays of a new plan and says which are missing", async () => {
    await opened(["Alpha"], { lastRegion: { src: "openholidays", country: "CH", subdivision: "CH-ZH" } });
    openImport();
    paste(SAMPLE);
    const held = hold("holidays_year");
    pickNew();
    await settle();
    expect([textIn(".table-calendar"), previewRows(), waits(importButton())]).toEqual(["Loading holidays…", [], true]);
    await act(async () => held.reject({ code: "holidays.http", message: "The holiday service did not answer." }));
    await waitFor(() => expect(previewRows().length).toBe(5));
    expect(textIn(".table-calendar")).toMatch(/^Holidays for .*\d{4} could not be loaded\. The days are counted without them\.$/);
    expect(waits(importButton())).toBe(false);
  });
});

describe("the holidays of this plan", () => {
  const ZH: RegionRef = { src: "openholidays", country: "CH", subdivision: "CH-ZH" };
  const CH_ZH_2028 = holidayYear(regionKey(ZH), 2028, [holidayDay("2028-04-14", "Good Friday", "public"), holidayDay("2028-04-17", "Easter Monday", "public")]);
  const EASTER = "Task;Start;End\nPolish;10.04.2028;21.04.2028";
  const MISSING = "Holidays for 2028 could not be loaded. The days are counted without them.";
  const inZurich = async (years: readonly HolidayYear[]): Promise<PlanSession> => {
    const session = sessionOf(await opened(["Alpha"]));
    const base = session.view().plan.calendar;
    act(() => void session.apply({ t: "calendar", base, next: { ...base, region: ZH, holidays: new Map(years.map((y) => [y.year, y])) } }));
    await settle();
    return session;
  };
  const notes = (): (string | null)[] => [...dialog().querySelectorAll(".table-calendar")].map((e) => e.textContent);
  const answer = { days: CH_ZH_2028.days, fetchedAt: FETCHED_AT, fromCache: false, coverage: [2020, 2030] };
  const lengthOf = (s: PlanSession, name: string): number | undefined => [...s.view().plan.items.values()].find((i) => i.name === name)?.schedule?.dur;

  it("are loaded for a year of the table before the days are counted, and come with the import", async () => {
    const session = await inZurich([CH_ZH_2026, CH_ZH_2027]);
    const held = hold("holidays_year");
    openImport();
    paste(EASTER);
    pickThis();
    expect([notes(), previewRows(), waits(importButton())]).toEqual([["Loading holidays…"], [], true]);
    await act(async () => held.resolve(answer));
    await waitFor(() => expect(previewRows().length).toBe(1));
    expect([notes(), previewRows()[0][5]]).toEqual([[], "8"]);
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), lengthOf(session, "Polish"), [...session.view().plan.calendar.holidays.keys()]]).toEqual([true, 8, [2026, 2027, 2028]]);
  });

  it("are named when a year could not be loaded, and the import stays possible", async () => {
    await inZurich([CH_ZH_2026, CH_ZH_2027]);
    const held = hold("holidays_year");
    openImport();
    paste(EASTER);
    pickThis();
    await act(async () => held.reject({ code: "holidays.http", message: "The holiday service did not answer." }));
    await waitFor(() => expect(previewRows().length).toBe(1));
    expect([notes(), previewRows()[0][5], waits(importButton())]).toEqual([[MISSING], "10", false]);
  });

  it("are named when the plan already lacked the year, which the import does not add", async () => {
    const session = await inZurich([CH_ZH_2026, CH_ZH_2027]);
    const held = hold("holidays_year");
    act(() => void session.apply({ t: "create", kind: "task", name: "Paint the pier", parent: null, after: null, start: "2028-01-10", dur: 2 }));
    await act(async () => held.resolve(answer));
    await settle();
    expect(session.view().derived.missingYears).toEqual([2028]);
    openImport();
    paste(EASTER);
    pickThis();
    expect([notes(), previewRows()[0][5]]).toEqual([["The plan has no holidays for 2028. The days are counted without them."], "10"]);
  });

  it("ask nothing for a plan without a region or a table of years it holds", async () => {
    await inZurich([CH_ZH_2026, CH_ZH_2027]);
    openImport();
    paste(SAMPLE);
    pickThis();
    expect([notes(), previewRows().length]).toEqual([[], 5]);
  });
});

describe("the table of the import dialog", () => {
  it("reads a file into the text field, names it, and takes the plan's name from it", async () => {
    await opened(["Alpha"]);
    openImport();
    picking("Dome works.csv", utf8("\uFEFFTask;Phase\r\nPolish the mirror;Dome\r\n"));
    await chooseFile();
    expect([field().value, textIn(".table-file"), textIn(".table-note")]).toEqual(["Task;Phase\nPolish the mirror;Dome\n", "Dome works.csv", undefined]);
    pickNew();
    await settle();
    expect(within(dialog()).getByLabelText<HTMLInputElement>("Plan name").value).toBe("Dome works");
  });

  it("says that it guessed the encoding", async () => {
    await opened(["Alpha"]);
    openImport();
    picking("Dome.csv", Uint8Array.from([...utf8("Task\nK"), 0xfc, ...utf8("hlung")]));
    await chooseFile();
    expect([field().value, textIn(".table-note")]).toEqual(["Task\nKühlung", "“Dome.csv” is not Unicode text, so it was read as Windows-1252. Check the accented letters."]);
  });

  it("lets go of the file when other rows replace its text, and keeps it through a correction", async () => {
    await opened(["Alpha"]);
    openImport();
    picking("Dome.csv", Uint8Array.from([...utf8("Task;Start\nK"), 0xfc, ...utf8("hlung;03.05.2027\nPier;04.05.2027")]));
    await chooseFile();
    pickNew();
    await settle();
    const shown = (): unknown[] => [textIn(".table-file"), textIn(".table-note") !== undefined, within(dialog()).getByLabelText<HTMLInputElement>("Plan name").value];
    const kept = ["Dome.csv", true, "Dome"];
    expect(shown()).toEqual(kept);
    paste("Task;Start\nKuehlung;03.05.2027\nPier;04.05.2027");
    expect(shown()).toEqual(kept);
    paste("Work;Start\nKuehlung;03.05.2027\nPier;04.05.2027");
    expect(shown()).toEqual(kept);
    paste("Work;Start\nFence;10.05.2027\nGate;11.05.2027");
    expect(shown()).toEqual([undefined, false, "Imported table"]);
    await chooseFile();
    expect(shown()).toEqual(kept);
    paste("Job;Area\nFence;Site");
    expect(shown()).toEqual([undefined, false, "Imported table"]);
  });

  it("names a file that is no text and keeps the text there was", async () => {
    await opened(["Alpha"]);
    openImport();
    paste(SAMPLE);
    picking("Dome.csv", Uint8Array.from([0x50, 0x4b, 3, 4, 0, 1, 2, 65, 66, 67, 68, 69]));
    await chooseFile();
    expect([alerts().length, alerts()[0]?.includes("“Dome.csv”"), field().value]).toEqual([1, true, SAMPLE]);
    paste("Task\nPier");
    expect(alerts()).toEqual([]);
  });

  it("shows why a file could not be read, and nothing after a cancel", async () => {
    await opened(["Alpha"]);
    openImport();
    await chooseFile();
    expect([alerts(), field().value]).toEqual([[], ""]);
    tauri.answers.table_import = () => {
      throw { code: "file.io", message: "Could not read /plans/Dome.csv: it is larger than 2 MB." };
    };
    await chooseFile();
    expect(alerts()).toEqual(["Could not read /plans/Dome.csv: it is larger than 2 MB."]);
  });

  it("says why pasted text cannot be read", async () => {
    await opened(["Alpha"]);
    openImport();
    paste('Task;Phase\n"Pier;Site');
    expect([alerts().length, importButton().disabled]).toEqual([1, true]);
  });

  it("asks before it drops a text, and closes at once without one", async () => {
    await opened(["Alpha"]);
    openImport();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    expect(noDialog()).toBe(true);
    openImport();
    paste(SAMPLE);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    const ask = screen.getByRole("alertdialog", { name: "Discard this import?" });
    expect(within(ask).getByText("Nothing has been imported yet.")).toBeTruthy();
    fireEvent.click(within(ask).getByRole("button", { name: "Keep editing" }));
    expect(field().value).toBe(SAMPLE);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    fireEvent.click(within(screen.getByRole("alertdialog")).getByRole("button", { name: "Discard" }));
    expect(noDialog()).toBe(true);
    openImport();
    expect(field().value).toBe("");
  });

  it("keeps the draft when the window turns into the phone's form and back", async () => {
    await opened(["Alpha"], { platform: ANDROID_PHONE });
    openImport();
    paste(SAMPLE);
    pickThis();
    fireEvent.change(select("Group"), { target: { value: "" } });
    const modal = dialog().className;
    await act(async () => setScreen(390, 844));
    await settle();
    expect([dialog().className === modal, field().value, choice(/^This plan/).checked, chosen("Group")]).toEqual([false, SAMPLE, true, "(not in the table)"]);
    await act(async () => setScreen(1440, 900));
    await settle();
    expect([dialog().className, field().value, choice(/^This plan/).checked]).toEqual([modal, SAMPLE, true]);
  });
});

describe.each([
  ["an iPhone", IPHONE],
  ["an Android phone", ANDROID_PHONE],
])("Import CSV… on %s", (_name, platform) => {
  beforeEach(() => setScreen(390, 844));

  it("opens from the Plans sheet, which closes first, and starts a new plan", async () => {
    const { registry } = await opened(["Alpha"], { platform });
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    const plans = screen.getByRole("dialog", { name: "Plans" });
    const names = within(plans).getAllByRole("button").map((b) => b.textContent);
    expect(names.indexOf("Import CSV…")).toBe(names.indexOf("Import plan…") + 1);
    fireEvent.click(within(plans).getByRole("button", { name: "Import CSV…" }));
    expect([screen.queryByRole("dialog", { name: "Plans" }), choice("This plan, “Alpha”").checked]).toEqual([null, false]);
    paste(SAMPLE);
    pickNew();
    await settle();
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), toasts(), registry.plans().some((l) => l.name === "Imported table")]).toEqual([true, ["Imported “Imported table” with 5 tasks."], true]);
  });

  it("opens from the Plans sheet with no plan open and offers only a new plan", async () => {
    await opened([], { platform });
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Import CSV…" }));
    expect([within(dialog()).queryByRole("radiogroup"), within(dialog()).getByLabelText<HTMLInputElement>("Plan name").value]).toEqual([null, "Imported table"]);
  });

  it("opens as a sheet from Settings and imports into the open plan", async () => {
    const session = sessionOf(await opened(["Alpha"], { platform }));
    fireEvent.click(screen.getByRole("button", { name: "Plans" }));
    fireEvent.click(within(screen.getByRole("dialog", { name: "Plans" })).getByRole("button", { name: "Settings…" }));
    await settle();
    fireEvent.click(screen.getByRole("button", { name: "Import & export" }));
    fireEvent.click(screen.getByRole("button", { name: "Import CSV…" }));
    expect(dialog().className).toContain("sheet");
    paste(SAMPLE);
    pickThis();
    fireEvent.click(importButton());
    await settle();
    expect([noDialog(), toasts(), itemNames(session).includes("Polish the mirror")]).toEqual([true, ["Imported 5 tasks."], true]);
  });
});

import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refused, type Built, type Intent } from "../../actions/intents";
import type { Calendar, Closure, HolidayYear, RegionRef } from "../../domain/calendar";
import type { Registry } from "../../store/registry";
import { fixedClock, type Clock } from "../../services/clock";
import { noticeText, type HolidayNotice } from "../../services/holidays";
import { AppError } from "../../services/ipc";
import { Registry as RealRegistry } from "../../store/registry";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { CH_ZH, CH_ZH_2026, CH_ZH_2027, holidayDay, holidayYear } from "../../test/fixtures/calendars";
import { fs, testSession, type SeedItem, type TestSession, type TestSessionOpts } from "../../test/session";
import { emptyYear, seededStore, testRegistry } from "../../test/shell";
import { tauri, type Answer } from "../../test/tauriMock";
import { clearToasts } from "../../design/ui/Toast";
import { DATE_UNREADABLE } from "../copy";
import { Shell } from "../shell/Shell";
import { DEFAULT_DEVICE, DEVICE_KEY } from "../device";
import { useUi, type UiState } from "../state";
import CONSUMER_HOSTS from "../../../crates/webboard-core/tests/fixtures/holidays/consumer-hosts.json";
import { impactText } from "./impact";
import { consumerHost, divisionOf } from "./RegionPicker";
import { withSync } from "../../test/withSync";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const ZH: RegionRef = { src: "openholidays", country: "CH", subdivision: "CH-ZH" };
const NOT_LOADED = (y: number): string => `${y} · not loaded — dates use weekdays and closures`;
const CLOSE = "Done items keep their dates, and nothing moves earlier on its own.";
const NONE = "Applying changes no dates in this plan.";

const COUNTRIES = [
  { code: "AT", name: "Austria", src: "openholidays" },
  { code: "CH", name: "Switzerland", src: "openholidays" },
  { code: "GB", name: "United Kingdom", src: "govuk" },
  { code: "US", name: "United States (federal)", src: "opm" },
];

const CH_SUBS = [
  { code: "CH-BE", name: "Bern", children: [] },
  { code: "CH-ZH", name: "Zürich", children: [{ code: "CH-ZH-ZH-ZH", name: "Municipality of Zürich", children: [] }] },
];

const pending: Answer = () => new Promise(() => undefined);

const offline: Answer = () => {
  throw { code: "holidays.offline", message: "No network connection." };
};

const argOf = (args: Parameters<Answer>[0], name: string): unknown =>
  args !== undefined && !(args instanceof Uint8Array) && !(args instanceof ArrayBuffer) && !Array.isArray(args) ? args[name] : undefined;

const broken = (field: string, rest: Record<string, unknown>): Record<string, unknown> =>
  Object.defineProperty({ ...rest }, field, {
    enumerable: true,
    get(): never {
      throw new TypeError(`broken ${field}`);
    },
  });

type RejectionListener = (reason: unknown) => void;

declare const process: {
  listeners(event: "unhandledRejection"): RejectionListener[];
  removeAllListeners(event: "unhandledRejection"): void;
  on(event: "unhandledRejection", l: RejectionListener): void;
  once(event: "unhandledRejection", l: RejectionListener): void;
};

const nextUnhandled = (): Promise<unknown> => {
  const saved = process.listeners("unhandledRejection");
  process.removeAllListeners("unhandledRejection");
  return new Promise((resolve) => {
    process.once("unhandledRejection", (reason) => {
      saved.forEach((l) => process.on("unhandledRejection", l));
      resolve(reason);
    });
  });
};

const deferred = <T,>(): { promise: Promise<T>; resolve(v: T): void } => {
  let resolve: (v: T) => void = () => {
    throw new Error("deferred resolved before it was made");
  };
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve: (v) => resolve(v) };
};

const REGION_ANSWERS: Record<string, Answer> = {
  holidays_countries: () => COUNTRIES,
  holidays_subdivisions: (args) => {
    return argOf(args, "country") === "CH" ? CH_SUBS : [];
  },
  holidays_year: emptyYear,
};

const sessions: PlanSession[] = [];
const registries: RealRegistry[] = [];

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(async () => {
  opened = null;
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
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

const lastUi = (): UiState => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value[0];
};

const made = async (seed: readonly SeedItem[], opts: TestSessionOpts = {}): Promise<TestSession> => {
  const t = await testSession(seed, { ...opts, answers: { ...REGION_ANSWERS, ...opts.answers } });
  sessions.push(t.session);
  return t;
};

const shown = async (t: TestSession, over: Partial<Registry> = {}, clock: Clock = t.clock): Promise<Registry> => {
  const registry = testRegistry(t, { setLastRegion: vi.fn(async () => undefined), ...over });
  render(withSync(<Shell registry={registry} clock={clock} />));
  await settle();
  return registry;
};

const panelSlot = (): HTMLElement => {
  const el = document.querySelector('[data-slot="panel"]');
  if (!(el instanceof HTMLElement)) throw new Error("no panel");
  return el;
};

const head = (): HTMLElement => {
  const el = document.querySelector(".plan-head");
  if (!(el instanceof HTMLElement)) throw new Error("no plan head");
  return el;
};

const WORKING_TIME = "Working time";

let opened: "settings" | "notice" | null = null;

const settingsWorkingTime = (): HTMLElement => screen.getByRole("dialog", { name: WORKING_TIME });

const noticeDialog = (): HTMLElement => screen.getByRole("dialog", { name: "Calendar · Plan" });

const dialog = (): HTMLElement => {
  if (opened === "settings") return settingsWorkingTime();
  if (opened === "notice") return noticeDialog();
  throw new Error("the test opened neither Settings › Working time nor a review notice's dialog");
};

const reviewDialog = (): HTMLElement | null => screen.queryByRole("dialog", { name: "Review changes" });

const openDialog = async (): Promise<HTMLElement> => {
  const row = panelSlot().querySelector('button.summary-row[data-summary-row="working-time"]');
  if (!(row instanceof HTMLElement)) throw new Error("no Working time row");
  fireEvent.click(row);
  await settle();
  opened = "settings";
  return dialog();
};

const openNotice = async (): Promise<void> => {
  fireEvent.click(within(head()).getByRole("button", { name: "Review" }));
  await settle();
  opened = "notice";
};

const inDialog = () => within(dialog());

const select = (label: string): HTMLSelectElement => {
  const el = inDialog().getByRole("combobox", { name: label });
  if (!(el instanceof HTMLSelectElement)) throw new Error(`${label} is not a select`);
  return el;
};

const choose = async (label: string, value: string): Promise<void> => {
  fireEvent.change(select(label), { target: { value } });
  await settle();
};

const options = (label: string): string[] => [...select(label).options].map((o) => o.textContent ?? "");

const field = (label: string): HTMLInputElement => {
  const el = inDialog().getByLabelText(label);
  if (!(el instanceof HTMLInputElement)) throw new Error(`${label} is not an input`);
  return el;
};

const type = (label: string, value: string): void => {
  fireEvent.change(field(label), { target: { value } });
};

const applyButton = (): HTMLButtonElement => {
  const b = inDialog().getByRole("button", { name: opened === "settings" ? "Review changes…" : "Apply" });
  if (!(b instanceof HTMLButtonElement)) throw new Error("Apply is not a button");
  return b;
};

const clickReviewApply = async (): Promise<void> => {
  fireEvent.click(applyButton());
  await settle();
  const review = reviewDialog();
  if (review === null) throw new Error("Review changes… opened no Review changes dialog");
  fireEvent.click(within(review).getByRole("button", { name: "Apply" }));
  await settle();
};

const clickApply = async (): Promise<void> => {
  if (opened === "settings") {
    await clickReviewApply();
    return;
  }
  fireEvent.click(applyButton());
  await settle();
  expect(reviewDialog()).toBeNull();
};

const expectFresh = (): void => {
  expect([reviewDialog(), screen.getAllByRole("dialog").map((d) => d.getAttribute("aria-label")), lastUi().settings, applyButton().disabled]).toEqual([
    null,
    [WORKING_TIME],
    "working-time",
    true,
  ]);
};

const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

const toastNodes = (): HTMLElement[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast"));

const impact = (): string | null => dialog().querySelector(".impact")?.textContent ?? null;

const pickZurich = async (): Promise<void> => {
  await choose("Holiday source", "openholidays");
  await choose("Country", "CH");
  await choose("Subdivision", "CH-ZH");
};

const dayRow = (name: string): HTMLElement => {
  const list = inDialog().getByRole("list", { name: "Days off and holidays" });
  const found = [...list.querySelectorAll("li")].find((li) => li.querySelector(".day-name")?.textContent === name);
  if (found === undefined) throw new Error(`no day row ${name}`);
  return found;
};

const missingRow = (y: number): HTMLElement => {
  const el = inDialog().getByText(NOT_LOADED(y)).closest("li");
  if (el === null) throw new Error(`no missing row ${y}`);
  return el;
};

const IMPACT_SEED: readonly SeedItem[] = [
  { id: "A", name: "A", start: "2026-11-16", dur: 3 },
  { id: "B", name: "B", start: "2026-11-19", dur: 2, deps: [fs("A")] },
];

const zhPlan = (o: Partial<Calendar> = {}): Partial<Calendar> => ({ ...CH_ZH, ...o });

const NINE_2027 = holidayYear(
  "oh:CH:CH-ZH",
  2027,
  ["01-01", "01-02", "03-26", "03-29", "05-06", "05-17", "08-01", "12-25", "12-26"].map((d, i) => holidayDay(`2027-${d}`, `Holiday ${i + 1}`, "public")),
);

const LATE_2027: readonly SeedItem[] = [{ id: "N", name: "Next year", start: "2027-12-27", dur: 3 }];

const weekday = (name: string): HTMLElement => within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name });

const loadIcs = async (url: string, name: string): Promise<void> => {
  type("Calendar link", url);
  type("Calendar name", name);
  fireEvent.click(inDialog().getByRole("button", { name: "Load" }));
  await settle();
};

const reviewIntent = (t: TestSession, year: number, y: HolidayYear): Extract<Intent, { t: "calendar" }> & { base: Calendar } => {
  const base = t.session.view().plan.calendar;
  return { t: "calendar", next: { ...base, holidays: new Map([...base.holidays, [year, y]]) }, base };
};

describe("region sources", () => {
  it("offers OpenHolidays countries then nested subdivisions, GOV.UK divisions, OPM and a calendar link", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    expect(dialog().className).toBe("modal modal-settings");
    expect(options("Holiday source")).toEqual(["No holiday region", "OpenHolidays", "GOV.UK", "US federal (OPM)", "Calendar link (ICS)"]);
    expect(dialog().querySelector(".region-now")?.textContent).toBe("No holiday region");
    await choose("Holiday source", "openholidays");
    expect(options("Country")).toEqual(["Choose a country…", "Austria", "Switzerland"]);
    await choose("Country", "CH");
    expect(options("Subdivision")).toEqual(["Choose a region…", "Whole country", "Bern", "Zürich", "  Municipality of Zürich"]);
    expect(tauri.calls.filter((c) => c.cmd === "holidays_year")).toEqual([]);
    await choose("Subdivision", "CH-ZH");
    expect(inDialog().getByText("Region: CH-ZH")).toBeTruthy();
    expect(inDialog().getByText("Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.")).toBeTruthy();
    await choose("Holiday source", "govuk");
    expect(options("Division")).toEqual(["Choose a division…", "England and Wales", "Scotland", "Northern Ireland"]);
    await choose("Division", "scotland");
    expect(inDialog().getByText("Region: Scotland")).toBeTruthy();
    expect(inDialog().queryByText("Holiday data: OpenHolidays API (openholidaysapi.org), ODbL.")).toBeNull();
    expect(inDialog().getByText("UK bank holidays: GOV.UK, Open Government Licence v3.0.")).toBeTruthy();
    await choose("Holiday source", "opm");
    expect(inDialog().getByText("Region: US federal (OPM)")).toBeTruthy();
    expect(inDialog().queryByText("UK bank holidays: GOV.UK, Open Government Licence v3.0.")).toBeNull();
    expect(inDialog().getByText("US federal holidays: opm.gov.")).toBeTruthy();
    await clickApply();
    expect(t.session.view().plan.calendar.region).toEqual({ src: "opm" });
  });

  it("shows an IPC error with its message and Try again", async () => {
    let offline = true;
    const t = await made([], {
      answers: {
        holidays_countries: () => {
          if (offline) throw { code: "holidays.offline", message: "No network connection." };
          return COUNTRIES;
        },
      },
    });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "openholidays");
    expect(inDialog().getByText("No network connection.")).toBeTruthy();
    offline = false;
    fireEvent.click(inDialog().getByRole("button", { name: "Try again" }));
    await settle();
    expect(inDialog().queryByText("No network connection.")).toBeNull();
    expect(options("Country")).toEqual(["Choose a country…", "Austria", "Switzerland"]);
  });

  it("shows a holidays_subdivisions error with its message and Try again", async () => {
    let down = true;
    const t = await made([], {
      answers: {
        holidays_subdivisions: (args) => {
          if (down) throw { code: "holidays.http", message: "openholidaysapi.org answered HTTP 503." };
          return argOf(args, "country") === "CH" ? CH_SUBS : [];
        },
      },
    });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "openholidays");
    await choose("Country", "CH");
    expect(inDialog().getByText("openholidaysapi.org answered HTTP 503.")).toBeTruthy();
    expect(inDialog().queryByRole("combobox", { name: "Subdivision" })).toBeNull();
    down = false;
    fireEvent.click(inDialog().getByRole("button", { name: "Try again" }));
    await settle();
    expect(inDialog().queryByText("openholidaysapi.org answered HTTP 503.")).toBeNull();
    expect(options("Subdivision")).toEqual(["Choose a region…", "Whole country", "Bern", "Zürich", "  Municipality of Zürich"]);
  });

  it("shows a holidays_ics_preview error with its message and Try again", async () => {
    let down = true;
    const t = await made([], {
      answers: {
        holidays_ics_preview: () => {
          if (down) throw { code: "holidays.parse", message: "The calendar at calendar.example.com is not a calendar." };
          return [{ date: "2026-12-24", name: "Office closed" }];
        },
      },
    });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "ics");
    await loadIcs("https://calendar.example.com/team.ics", "Company");
    expect(inDialog().getByText("The calendar at calendar.example.com is not a calendar.")).toBeTruthy();
    expect(inDialog().queryByRole("list", { name: "Calendar events" })).toBeNull();
    expect(dialog().querySelector(".region-now")?.textContent).toBe("No holiday region");
    down = false;
    fireEvent.click(inDialog().getByRole("button", { name: "Try again" }));
    await settle();
    expect(inDialog().queryByText("The calendar at calendar.example.com is not a calendar.")).toBeNull();
    expect(within(inDialog().getByRole("list", { name: "Calendar events" })).getByText("Office closed")).toBeTruthy();
    expect(inDialog().getByText("Region: “Company”")).toBeTruthy();
  });

  it("keeps the answer of the latest calendar link when two loads resolve out of order", async () => {
    const waits = new Map<unknown, (v: unknown) => void>();
    const t = await made([], {
      answers: {
        holidays_ics_preview: (args) =>
          new Promise((r) => {
            waits.set(argOf(args, "url"), r);
          }),
      },
    });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "ics");
    const first = "https://calendar.example.com/first.ics";
    const second = "https://calendar.example.com/second.ics";
    await loadIcs(first, "First");
    await loadIcs(second, "Second");
    const answer = async (url: string, events: unknown): Promise<void> => {
      const r = waits.get(url);
      if (r === undefined) throw new Error(`no pending preview for ${url}`);
      await act(async () => {
        r(events);
      });
      await settle();
    };
    await answer(second, [{ date: "2026-12-24", name: "Second closed" }]);
    await answer(first, [{ date: "2026-12-31", name: "First closed" }]);
    const events = inDialog().getByRole("list", { name: "Calendar events" });
    expect(within(events).getAllByRole("listitem").map((li) => li.textContent)).toEqual(["24 Dec 2026Second closed"]);
    expect(inDialog().getByText("Region: “Second”")).toBeTruthy();
    fireEvent.click(weekday("Fri"));
    await clickApply();
    expect(t.session.view().plan.calendar.region).toEqual({ src: "ics", url: second, name: "Second" });
  });

  it("refuses a calendar link that is not a web address without asking Rust", async () => {
    const t = await made([], { answers: { holidays_ics_preview: () => [{ date: "2026-12-24", name: "Office closed" }] } });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "ics");
    await loadIcs("not a web address", "Company");
    expect(toastTexts()).toEqual(["A calendar link needs a web address and a name."]);
    expect(tauri.calls.filter((c) => c.cmd === "holidays_ics_preview")).toEqual([]);
    expect(dialog()).toBeTruthy();
  });

  it("names consumer calendar hosts by the same fixture the Rust rule is tested on", () => {
    expect(CONSUMER_HOSTS.length).toBeGreaterThanOrEqual(8);
    expect(CONSUMER_HOSTS.map((h) => [h.url, consumerHost(new URL(h.url))])).toEqual(CONSUMER_HOSTS.map((h) => [h.url, h.consumer]));
  });

  it("reads a GOV.UK division, ignores only the empty choice and throws on any other value", () => {
    expect(divisionOf("")).toBeNull();
    expect(divisionOf("scotland")).toBe("scotland");
    expect(() => divisionOf("wales")).toThrow("No GOV.UK division wales");
  });

  it("drops the previous region's years when the region changes (no region)", async () => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "none");
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.region).toBeNull();
    expect([...cal.holidays.values()].filter((y) => y.region === "oh:CH:CH-ZH")).toEqual([]);
  });

  it("drops the previous region's years when the region changes (GOV.UK while offline)", async () => {
    const t = await made([], { calendar: zhPlan() });
    await shown(t);
    await openDialog();
    Object.assign(tauri.answers, { holidays_year: offline });
    await choose("Holiday source", "govuk");
    await choose("Division", "scotland");
    expect(within(missingRow(2027)).getByText("No network connection.")).toBeTruthy();
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.region).toEqual({ src: "govuk", division: "scotland" });
    expect([...cal.holidays.values()].filter((y) => y.region === "oh:CH:CH-ZH")).toEqual([]);
  });

  it("keeps the plan region's years outside the span when the region leaves and comes back", async () => {
    const y2030 = holidayYear("oh:CH:CH-ZH", 2030, [holidayDay("2030-08-01", "National Day", "public")]);
    const byYear = new Map([
      [2026, CH_ZH_2026],
      [2027, CH_ZH_2027],
      [2030, y2030],
    ]);
    const sameDays: Answer = (args) => {
      const y = byYear.get(Number(argOf(args, "year")));
      return { days: y === undefined ? [] : y.days, fetchedAt: "2026-11-09T08:00:00Z", fromCache: false, coverage: [2020, 2030] };
    };
    const t = await made([], { calendar: zhPlan({ holidays: byYear }), answers: { holidays_year: sameDays } });
    const registry = await shown(t);
    await openDialog();
    await choose("Holiday source", "govuk");
    await choose("Division", "scotland");
    await pickZurich();
    fireEvent.click(weekday("Fri"));
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.region).toEqual(ZH);
    expect(cal.workdays).toEqual([1, 2, 3, 4]);
    expect([...cal.holidays.keys()].sort()).toEqual([2026, 2027, 2030]);
    expect(cal.holidays.get(2030)?.days).toEqual(y2030.days);
    expect(cal.holidays.get(2026)?.days).toEqual(CH_ZH_2026.days);
    expect(cal.holidays.get(2027)?.days).toEqual(CH_ZH_2027.days);
    expect(registry.setLastRegion).not.toHaveBeenCalled();
  });
});

describe("failures that are not AppErrors", () => {
  it("shows a broken countries answer with Try again and still reports it", async () => {
    const t = await made([], { answers: { holidays_countries: () => [broken("code", { name: "Broken", src: "openholidays" })] } });
    await shown(t);
    await openDialog();
    const rejected = nextUnhandled();
    await choose("Holiday source", "openholidays");
    const reason = await rejected;
    expect(reason).toBeInstanceOf(TypeError);
    expect(inDialog().getByText("broken code")).toBeTruthy();
    expect(inDialog().getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("shows a broken calendar link answer with Try again and still reports it", async () => {
    const t = await made([], { answers: { holidays_ics_preview: () => [broken("date", { name: "Broken" })] } });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "ics");
    const rejected = nextUnhandled();
    await loadIcs("https://calendar.example.com/team.ics", "Company");
    const reason = await rejected;
    expect(reason).toBeInstanceOf(TypeError);
    expect(inDialog().getByText("broken date")).toBeTruthy();
    expect(inDialog().getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("keeps the dialog open with a non-AppError settings failure and Try again, and still reports it", async () => {
    const boom = new Error("settings writer crashed");
    const save = vi.fn().mockRejectedValueOnce(boom).mockResolvedValueOnce(undefined);
    const t = await made([]);
    await shown(t, { setLastRegion: save });
    await openDialog();
    await choose("Holiday source", "opm");
    const rejected = nextUnhandled();
    await clickApply();
    expect(await rejected).toBe(boom);
    expect(inDialog().getByText("settings writer crashed")).toBeTruthy();
    fireEvent.click(inDialog().getByRole("button", { name: "Try again" }));
    await settle();
    expect(save.mock.calls).toEqual([[{ src: "opm" }], [{ src: "opm" }]]);
    expectFresh();
  });

  it("lists the requested years as failed when draftYears rejects, with Try again, and still reports it", async () => {
    const boom = new Error("draft years crashed");
    const t = await made(LATE_2027);
    const draftYears = vi
      .spyOn(t.holidays, "draftYears")
      .mockRejectedValueOnce(boom)
      .mockResolvedValueOnce(new Map<number, HolidayYear | AppError>([[2027, NINE_2027]]));
    await shown(t, {}, fixedClock("2026-11-09", new Date(2026, 10, 9, 14, 5).getTime()));
    await openDialog();
    const rejected = nextUnhandled();
    await pickZurich();
    expect(await rejected).toBe(boom);
    [2026, 2027].forEach((y) => {
      expect(within(missingRow(y)).getByText("draft years crashed")).toBeTruthy();
      expect(within(missingRow(y)).getByText("Tried 14:05")).toBeTruthy();
    });
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Try again" }));
    await settle();
    expect(draftYears.mock.calls).toEqual([
      [ZH, [2026, 2027]],
      [ZH, [2027]],
    ]);
    expect(dayRow("Holiday 9")).toBeTruthy();
    expect(within(missingRow(2026)).getByText("draft years crashed")).toBeTruthy();
  });
});

describe("draft years in flight", () => {
  it("shows a loading line while a picked region's years are pending, then the days", async () => {
    const t = await made(LATE_2027);
    const answer = deferred<ReadonlyMap<number, HolidayYear | AppError>>();
    vi.spyOn(t.holidays, "draftYears").mockReturnValue(answer.promise);
    await shown(t);
    await openDialog();
    await pickZurich();
    expect(inDialog().getByText("2026 · loading…")).toBeTruthy();
    expect(inDialog().getByText("2027 · loading…")).toBeTruthy();
    expect(inDialog().queryByText(NOT_LOADED(2027))).toBeNull();
    await act(async () => {
      answer.resolve(new Map<number, HolidayYear | AppError>([[2026, CH_ZH_2026], [2027, NINE_2027]]));
    });
    await settle();
    expect(inDialog().queryByText("2026 · loading…")).toBeNull();
    expect(inDialog().queryByText("2027 · loading…")).toBeNull();
    NINE_2027.days.forEach((d) => expect(dayRow(d.name)).toBeTruthy());
  });

  it("keeps a draftYears answer that lands in the same batch as a weekday change", async () => {
    const t = await made(LATE_2027);
    const answer = deferred<ReadonlyMap<number, HolidayYear | AppError>>();
    vi.spyOn(t.holidays, "draftYears").mockReturnValue(answer.promise);
    await shown(t);
    await openDialog();
    await pickZurich();
    await act(async () => {
      answer.resolve(new Map<number, HolidayYear | AppError>([[2026, CH_ZH_2026], [2027, NINE_2027]]));
      await Promise.resolve();
      await Promise.resolve();
      fireEvent.click(weekday("Fri"));
    });
    await settle();
    expect(weekday("Fri").getAttribute("aria-pressed")).toBe("false");
    NINE_2027.days.forEach((d) => expect(dayRow(d.name)).toBeTruthy());
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.workdays).toEqual([1, 2, 3, 4]);
    expect(cal.holidays.get(2027)?.days).toEqual(NINE_2027.days);
  });

  it.each([
    ["https://calendar.example.com/team.ics", true],
    ["https://calendar.google.com/calendar/ical/x/public/basic.ics", false],
    ["https://p12-caldav.icloud.com/holidays.ics", false],
  ])("loads a calendar link %s with its events ticked: %s, and ticks write tuning", async (url, ticked) => {
    const t = await made([], {
      answers: {
        holidays_ics_preview: () => [
          { date: "2026-12-24", name: "Office closed" },
          { date: "2026-12-31", name: "Year end" },
        ],
      },
    });
    await shown(t);
    await openDialog();
    await choose("Holiday source", "ics");
    type("Calendar link", url);
    type("Calendar name", "Company");
    fireEvent.click(inDialog().getByRole("button", { name: "Load" }));
    await settle();
    expect(tauri.calls.filter((c) => c.cmd === "holidays_ics_preview").map((c) => c.args)).toEqual([{ url }]);
    const events = inDialog().getByRole("list", { name: "Calendar events" });
    const boxes = within(events).getAllByRole("checkbox");
    expect(boxes.map((b) => (b instanceof HTMLInputElement ? b.checked : null))).toEqual([ticked, ticked]);
    expect(inDialog().getByText("Region: “Company”")).toBeTruthy();
    fireEvent.click(boxes[0]);
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.region).toEqual({ src: "ics", url, name: "Company" });
    expect(cal.tuning.get("2026-12-24")).toEqual(ticked ? { kind: "work" } : { kind: "off" });
    expect(cal.tuning.has("2026-12-31")).toBe(false);
  });
});

describe("weekdays, days off and closures", () => {
  it("toggles Mon … Sun and refuses to remove the last working day", async () => {
    const t = await made([], { calendar: { workdays: [1] } });
    await shown(t);
    await openDialog();
    const group = inDialog().getByRole("group", { name: "Working days" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    fireEvent.click(within(group).getByRole("button", { name: "Mon" }));
    expect(toastNodes().map((n) => [n.textContent, n.className])).toEqual([["A calendar needs at least one working day.", "toast bad"]]);
    expect(within(group).getByRole("button", { name: "Mon" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(group).getByRole("button", { name: "Wed" }));
    expect(within(group).getByRole("button", { name: "Wed" }).getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(within(group).getByRole("button", { name: "Mon" }));
    await clickApply();
    expect(t.session.view().plan.calendar.workdays).toEqual([3]);
  });

  it("a Sunday week starts the working days on Sunday", async () => {
    window.localStorage.setItem(DEVICE_KEY, JSON.stringify({ ...DEFAULT_DEVICE, week: 7 }));
    const t = await made([]);
    await shown(t);
    await openDialog();
    const group = inDialog().getByRole("group", { name: "Working days" });
    expect(within(group).getAllByRole("button").map((b) => b.textContent)).toEqual(["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]);
  });

  it("bounds the day-off dates to the plan window", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    expect([field("First day").min, field("First day").max]).toEqual(["1900-01-01", "2199-12-31"]);
    expect(field("Last day").min).toBe("1900-01-01");
    expect(field("Last day").max).toBe("2199-12-31");
    type("First day", "2199-12-01");
    expect(field("Last day").max).toBe("2199-12-31");
    type("First day", "2026-11-17");
    expect(field("Last day").max).toBe("2027-11-17");
  });

  it("adds one date as an added day off and a range as a closure that × removes", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    type("Day off name", "Away");
    type("First day", "2026-11-17");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    await settle();
    expect(within(dayRow("Away")).getByText("Added by you")).toBeTruthy();
    expect(within(dayRow("Away")).getByRole("button", { name: "Remove" })).toBeTruthy();
    type("Day off name", "Offsite");
    type("First day", "2026-11-18");
    type("Last day", "2026-11-19");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    await settle();
    expect(inDialog().getByText("2026-11-18 – 2026-11-19")).toBeTruthy();
    fireEvent.click(inDialog().getByRole("button", { name: "Remove Offsite" }));
    expect(inDialog().queryByText("2026-11-18 – 2026-11-19")).toBeNull();
    type("Day off name", "Offsite");
    type("First day", "2026-11-18");
    type("Last day", "2026-11-19");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    await clickApply();
    const cal = t.session.view().plan.calendar;
    expect(cal.tuning.get("2026-11-17")).toEqual({ kind: "add", name: "Away" });
    expect([...cal.closures.values()].map((c) => [c.from, c.to, c.name])).toEqual([["2026-11-18", "2026-11-19", "Offsite"]]);
  });

  it("refuses a day off without a name or first day, and a range that ends first", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    type("First day", "2026-11-17");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    type("Day off name", "Away");
    type("First day", "");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    type("First day", "2026-11-17");
    type("Last day", "2026-11-16");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    expect(toastTexts()).toEqual(["A day off needs a name and a first day.", "A day off needs a name and a first day.", "The last day is before the first day."]);
    expect(applyButton().disabled).toBe(true);
  });

  it("says so when the browser cannot read a typed first or last day, and adds nothing", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    type("Day off name", "Away");
    type("First day", "2026-11-17");
    Object.defineProperty(field("Last day"), "validity", { configurable: true, value: { badInput: true } });
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    Object.defineProperty(field("Last day"), "validity", { configurable: true, value: { badInput: false } });
    type("First day", "");
    Object.defineProperty(field("First day"), "validity", { configurable: true, value: { badInput: true } });
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    await settle();
    expect(toastTexts()).toEqual([DATE_UNREADABLE, DATE_UNREADABLE]);
    const list = inDialog().getByRole("list", { name: "Days off and holidays" });
    expect([[...list.querySelectorAll(".day-name")].filter((n) => n.textContent === "Away").length, inDialog().queryByRole("button", { name: "Remove Away" }), applyButton().disabled]).toEqual([0, null, true]);
  });

  it("caps the last day at 366 days from the first, and refuses a longer range typed past the cap", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    expect(field("Last day").max).toBe("2199-12-31");
    type("First day", "2026-12-24");
    expect(field("Last day").max).toBe("2027-12-24");
    type("First day", "2028-01-01");
    expect(field("Last day").max).toBe("2028-12-31");
    type("Day off name", "Freeze");
    type("Last day", "2029-01-01");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    expect(toastTexts()).toEqual(["A closure can last at most 366 days."]);
    expect(applyButton().disabled).toBe(true);
  });
});

describe("day list", () => {
  it("lists every day in the plan's span with its origin and the button that changes it", async () => {
    const t = await made([{ name: "Long", start: "2027-03-22", dur: 10 }], { calendar: zhPlan(), answers: { holidays_year: pending } });
    await shown(t);
    await openDialog();
    expect(inDialog().getByText("Days off and holidays, 9 Nov 2026 – 6 Apr 2027")).toBeTruthy();
    const row = (name: string): string[] => {
      const r = dayRow(name);
      return [r.querySelector(".day-origin")?.textContent ?? "", r.querySelector("button")?.textContent ?? ""];
    };
    expect(row("Christmas Eve")).toEqual(["Half day", "Count as a day off"]);
    expect(row("Christmas Day")).toEqual(["Official · OpenHolidays", "Work this day"]);
    expect(row("Berchtold's Day")).toEqual(["Optional", "Count as a day off"]);
    expect(row("Easter Monday")).toEqual(["Official · OpenHolidays", "Work this day"]);
    fireEvent.click(within(dayRow("Christmas Day")).getByRole("button", { name: "Work this day" }));
    fireEvent.click(within(dayRow("Christmas Eve")).getByRole("button", { name: "Count as a day off" }));
    expect(row("Christmas Day")).toEqual(["Official · OpenHolidays — you work this day", "Count as a day off"]);
    expect(row("Christmas Eve")).toEqual(["Half day, turned on", "Work this day"]);
    fireEvent.click(within(dayRow("Christmas Day")).getByRole("button", { name: "Count as a day off" }));
    await clickApply();
    expect([...t.session.view().plan.calendar.tuning]).toEqual([["2026-12-24", { kind: "off" }]]);
  });

  it("covers a year from today on an empty plan", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    expect(inDialog().getByText("Days off and holidays, 9 Nov 2026 – 9 Nov 2027")).toBeTruthy();
    expect(inDialog().getByText("Nothing listed in this span.")).toBeTruthy();
  });
});

describe("impact and Apply", () => {
  it("previews the draft on the real session and disables Apply while nothing changes", async () => {
    const t = await made(IMPACT_SEED);
    await shown(t);
    await openDialog();
    expect(impact()).toBe(NONE);
    expect(applyButton().disabled).toBe(true);
    type("Day off name", "Offsite");
    type("First day", "2026-11-17");
    type("Last day", "2026-11-18");
    fireEvent.click(inDialog().getByRole("button", { name: "Add a day off" }));
    await settle();
    const closure: Closure = { id: "c-same", from: "2026-11-17", to: "2026-11-18", name: "Offsite" };
    const next: Calendar = { ...t.session.view().plan.calendar, closures: new Map([[closure.id, closure]]) };
    expect(impact()).toBe(impactText(t.session.preview({ t: "calendar", next })));
    expect(impact()).toBe(`Applying changes the end date of 2 items; 1 moves later to keep its dependencies. ${CLOSE}`);
    expect(applyButton().disabled).toBe(false);
    fireEvent.click(inDialog().getByRole("button", { name: "Remove Offsite" }));
    expect(impact()).toBe(NONE);
    expect(applyButton().disabled).toBe(true);
    const group = inDialog().getByRole("group", { name: "Working days" });
    fireEvent.click(within(group).getByRole("button", { name: "Fri" }));
    expect(applyButton().disabled).toBe(false);
    fireEvent.click(within(group).getByRole("button", { name: "Fri" }));
    expect(applyButton().disabled).toBe(true);
    expect(impact()).toBe(NONE);
  });

  it("applies once with the draft and the calendar read at open through Review, toasts the built toast and starts afresh", async () => {
    const t = await made(IMPACT_SEED);
    await shown(t);
    const atOpen = t.session.view().plan.calendar;
    await openDialog();
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    const intent = apply.mock.calls[0][0];
    if (intent.t !== "calendar") throw new Error("not a calendar intent");
    expect(intent.base).toBe(atOpen);
    expect(intent.next.workdays).toEqual([1, 2, 3, 4]);
    const result = apply.mock.results[0];
    if (result.type !== "return") throw new Error("apply threw");
    const built: Built = result.value;
    expect(toastTexts()).toEqual([built.toast]);
    expectFresh();
    expect(lastUi().dialog).toBeNull();
  });

  it("keeps draft and base through another device's change and writes only what the owner changed (refinement 34)", async () => {
    const t = await made(IMPACT_SEED);
    await shown(t);
    const atOpen = t.session.view().plan.calendar;
    await openDialog();
    const p = await t.peer("iphone");
    const yearEnd: Closure = { id: "c1", from: "2026-12-28", to: "2026-12-31", name: "Year-end" };
    const theirs = p.session.view().plan.calendar;
    act(() => {
      p.session.apply({ t: "calendar", next: { ...theirs, closures: new Map([["c1", yearEnd]]) } });
      p.sync();
    });
    await settle();
    expect(t.session.view().plan.calendar.closures.get("c1")).toEqual(yearEnd);
    expect(inDialog().queryByText("Year-end")).toBeNull();
    expect(impact()).toBe(NONE);
    expect(applyButton().disabled).toBe(true);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    await clickApply();
    const intent = apply.mock.calls[0][0];
    if (intent.t !== "calendar") throw new Error("not a calendar intent");
    expect(intent.base).toBe(atOpen);
    expect(intent.next.closures.has("c1")).toBe(false);
    const cal = t.session.view().plan.calendar;
    expect(cal.closures.get("c1")).toEqual(yearEnd);
    expect(cal.workdays).toEqual([1, 2, 3, 4]);
  });
});

describe("last region", () => {
  const realShell = async (): Promise<{ registry: RealRegistry; session: PlanSession }> => {
    const s = await seededStore(["Plan"]);
    Object.assign(tauri.answers, REGION_ANSWERS);
    const clock = fixedClock("2026-11-09");
    const registry = await RealRegistry.open({ clock });
    registries.push(registry);
    render(withSync(<Shell registry={registry} clock={clock} />));
    await settle();
    const session = await registry.session(s.ids[0]);
    return { registry, session };
  };

  it("saves the picked region after the apply, and the next new plan takes it", async () => {
    const { registry, session } = await realShell();
    await openDialog();
    await pickZurich();
    const apply = vi.spyOn(session, "apply");
    const save = vi.spyOn(registry, "setLastRegion");
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(save.mock.calls).toEqual([[ZH]]);
    expect(apply.mock.invocationCallOrder[0]).toBeLessThan(save.mock.invocationCallOrder[0]);
    expectFresh();
    let id = "";
    await act(async () => {
      id = await registry.createPlan("Next");
    });
    expect((await registry.session(id)).view().plan.calendar.region).toEqual(ZH);
  });

  it("keeps the dialog open with the settings error and Try again, which saves again only", async () => {
    const { registry, session } = await realShell();
    await openDialog();
    await pickZurich();
    const apply = vi.spyOn(session, "apply");
    const save = vi.spyOn(registry, "setLastRegion").mockRejectedValueOnce(new AppError("settings.io", "Could not save settings: disk full."));
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(session.view().plan.calendar.region).toEqual(ZH);
    expect(inDialog().getByText("Could not save settings: disk full.")).toBeTruthy();
    fireEvent.click(inDialog().getByRole("button", { name: "Try again" }));
    await settle();
    expect(save.mock.calls).toEqual([[ZH], [ZH]]);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Could not save settings: disk full.")).toBeNull();
    expectFresh();
  });

  it("toasts a region save failure that arrives after Settings was closed", async () => {
    const { registry } = await realShell();
    await openDialog();
    await pickZurich();
    const write = deferred<void>();
    vi.spyOn(registry, "setLastRegion").mockImplementationOnce(() =>
      write.promise.then(() => {
        throw new AppError("settings.io", "Could not save settings: disk full.");
      }),
    );
    await clickApply();
    const before = toastNodes().map((n) => [n.textContent, n.className]);
    const bar = dialog().querySelector(".modal-head");
    if (!(bar instanceof HTMLElement)) throw new Error("no dialog head");
    fireEvent.click(within(bar).getByRole("button", { name: "Close" }));
    await settle();
    expect(screen.queryByRole("dialog", { name: WORKING_TIME })).toBeNull();
    await act(async () => write.resolve());
    await settle();
    expect(toastNodes().map((n) => [n.textContent, n.className])).toEqual([...before, ["Could not save settings: disk full.", "toast bad"]]);
  });

  it("starts the body afresh right after an apply whose region save fails, so the next edit is guarded and can be reviewed", async () => {
    const { registry } = await realShell();
    await openDialog();
    await pickZurich();
    vi.spyOn(registry, "setLastRegion").mockRejectedValueOnce(new AppError("settings.io", "Could not save settings: disk full."));
    await clickApply();
    const discard = (): HTMLButtonElement => {
      const b = inDialog().getByRole("button", { name: "Discard changes" });
      if (!(b instanceof HTMLButtonElement)) throw new Error("Discard changes is not a button");
      return b;
    };
    expect([inDialog().getAllByText("Could not save settings: disk full.").length, applyButton().disabled, discard().disabled]).toEqual([1, true, true]);
    fireEvent.click(weekday("Sat"));
    expect([applyButton().disabled, discard().disabled]).toEqual([false, false]);
    const bar = dialog().querySelector(".modal-head");
    if (!(bar instanceof HTMLElement)) throw new Error("no dialog head");
    fireEvent.click(within(bar).getByRole("button", { name: "Close" }));
    await settle();
    expect([screen.queryByRole("alertdialog", { name: "Discard calendar changes?" }) !== null, lastUi().settings]).toEqual([true, "working-time"]);
  });

  it("Discard changes drops the draft years that failed to load with the draft", async () => {
    const t = await made(LATE_2027, { calendar: zhPlan({ holidays: new Map() }), answers: { holidays_year: pending } });
    vi.spyOn(t.holidays, "draftYears").mockRejectedValue(new AppError("holidays.offline", "No network connection."));
    await shown(t);
    await openDialog();
    await choose("Holiday source", "opm");
    await pickZurich();
    fireEvent.click(weekday("Sat"));
    expect(inDialog().getAllByText(/No network connection\./).length).toBeGreaterThan(0);
    fireEvent.click(inDialog().getByRole("button", { name: "Discard changes" }));
    await settle();
    expect([inDialog().queryAllByText(/No network connection\./), weekday("Sat").getAttribute("aria-pressed")]).toEqual([[], "false"]);
  });

  it("does not save a region when the draft region is null", async () => {
    const { registry } = await realShell();
    await openDialog();
    const save = vi.spyOn(registry, "setLastRegion");
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    await clickApply();
    expect(save).not.toHaveBeenCalled();
    expectFresh();
  });

  it("does not save an unchanged region", async () => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    const save = vi.fn(async () => undefined);
    await shown(t, { setLastRegion: save });
    await openDialog();
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    await clickApply();
    expect(save).not.toHaveBeenCalled();
    expectFresh();
  });

  it("does not save the region of a refused apply and stays open", async () => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    const save = vi.fn(async () => undefined);
    await shown(t, { setLastRegion: save });
    await openDialog();
    await choose("Holiday source", "govuk");
    await choose("Division", "scotland");
    vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new Refused("A calendar needs at least one working day.");
    });
    await clickApply();
    expect(save).not.toHaveBeenCalled();
    expect(dialog()).toBeTruthy();
    expect(toastNodes().map((n) => [n.textContent, n.className])).toEqual([["A calendar needs at least one working day.", "toast bad"]]);
  });
});

describe("holiday state in the plan head", () => {
  it("shows the no-region line with Choose region, absent on a CH-ZH plan", async () => {
    const t = await made([]);
    await shown(t);
    const line = head().querySelector(".head-line.warn");
    expect(line?.textContent).toBe("No holiday region — dates use weekdays and closures · Choose region");
    fireEvent.click(within(head()).getByRole("button", { name: "Choose region" }));
    await settle();
    expect(lastUi().settings).toBe("working-time");
    expect(settingsWorkingTime()).toBeTruthy();
    cleanup();
    const zh = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    await shown(zh);
    expect(head().textContent).not.toContain("No holiday region");
  });

  it("renders each notice with its button and detail", async () => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    const y2028 = holidayYear("oh:CH:CH-ZH", 2028, [holidayDay("2028-01-01", "New Year's Day", "public")]);
    const intent = reviewIntent(t, 2028, y2028);
    const preview = t.session.preview(intent);
    const failed: HolidayNotice = { k: "failed", year: 2029, error: new AppError("holidays.offline", "No network connection."), coverage: null, at: new Date(2026, 10, 8, 14, 5).getTime() };
    const list: HolidayNotice[] = [
      { k: "loading", year: 2028 },
      { k: "notLoaded", year: 2028 },
      { k: "ready", year: 2028, count: 1, intent, preview },
      { k: "changed", year: 2027, count: 2, intent, preview },
      failed,
    ];
    vi.spyOn(t.holidays, "notices").mockReturnValue(list);
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    await shown(t);
    const line = (text: string): HTMLElement => {
      const el = within(head()).getByText(text).closest(".notice");
      if (!(el instanceof HTMLElement)) throw new Error(`no notice ${text}`);
      return el;
    };
    expect(within(line("Holidays for 2028 loading")).queryAllByRole("button")).toEqual([]);
    expect(within(line("Holidays for 2028 ready — review")).getByRole("button").textContent).toBe("Review");
    expect(within(line("2 days changed in the official calendar for 2027")).getByRole("button").textContent).toBe("Review");
    const detail = noticeText(failed).detail;
    expect(detail).toBe("No network connection. Tried 2026-11-08 14:05.");
    expect(line(noticeText(failed).text).querySelector(".notice-detail")?.textContent).toBe(detail);
    expect(within(line(noticeText(failed).text)).getByRole("button").textContent).toBe("Try again");
    expect(line("Holidays for 2028 loading").querySelector(".notice-detail")).toBeNull();
    fireEvent.click(within(line("Holidays for 2028 not loaded — load")).getByRole("button", { name: "Load" }));
    expect(load.mock.calls).toEqual([[t.session.view().plan.id, t.session, 2028]]);
  });

  it("shows a year a source has no data for, with Change calendar… and no retry (Review Focus 2)", async () => {
    const t = await made([{ name: "Far", start: "2031-03-03", dur: 3 }], { calendar: zhPlan(), answers: { holidays_year: pending } });
    const n: HolidayNotice = {
      k: "failed",
      year: 2031,
      error: new AppError("holidays.out_of_range", "OpenHolidays has CH holidays for 2020–2030, not 2031"),
      coverage: { from: 2020, to: 2030 },
      at: new Date(2026, 10, 8, 14, 5).getTime(),
    };
    vi.spyOn(t.holidays, "notices").mockReturnValue([n]);
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    await shown(t);
    const line = within(head()).getByText("Holidays for 2031 not available — open calendar").closest(".notice");
    if (!(line instanceof HTMLElement)) throw new Error("no notice line");
    const detail = line.querySelector(".notice-detail")?.textContent ?? "";
    expect(detail).toContain("OpenHolidays has CH holidays for 2020–2030, not 2031");
    expect(detail.endsWith("Tried 2026-11-08 14:05.")).toBe(true);
    expect(within(line).getAllByRole("button").map((b) => b.textContent)).toEqual(["Change calendar…"]);
    fireEvent.click(within(line).getByRole("button", { name: "Change calendar…" }));
    await settle();
    opened = "settings";
    expect([lastUi().settings, settingsWorkingTime().contains(missingRow(2031))]).toEqual(["working-time", true]);
    expect(within(missingRow(2031)).queryByRole("button", { name: "Try again" })).toBeNull();
    expect(within(missingRow(2031)).getByText(detail)).toBeTruthy();
    expect(load).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/no days off|no holidays/i);
  });

  it("loads again from a refreshFailed notice without changing the plan", async () => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    vi.spyOn(t.holidays, "notices").mockReturnValue([
      { k: "refreshFailed", year: 2027, error: new AppError("holidays.offline", "No network connection."), at: new Date(2026, 10, 8, 14, 5).getTime(), fetchedAt: "2026-10-01T08:00:00Z" },
    ]);
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    const apply = vi.spyOn(t.session, "apply");
    const before = t.session.view().plan.calendar;
    await shown(t);
    const line = within(head()).getByText("Holidays for 2027 not checked — retry").closest(".notice");
    if (!(line instanceof HTMLElement)) throw new Error("no notice line");
    expect(line.querySelector(".notice-detail")?.textContent?.endsWith("Last fetched 2026-10-01.")).toBe(true);
    fireEvent.click(within(line).getByRole("button", { name: "Try again" }));
    await settle();
    expect(load.mock.calls).toEqual([[t.session.view().plan.id, t.session, 2027]]);
    expect(apply).not.toHaveBeenCalled();
    expect(t.session.view().plan.calendar).toBe(before);
  });
});

describe("review notices", () => {
  const reviewOn = async (o: { year?: number; readOnly?: boolean } = {}) => {
    const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
    const year = o.year ?? 2028;
    const intent = reviewIntent(t, year, holidayYear("oh:CH:CH-ZH", year, [holidayDay(`${year}-01-03`, "Test Day", "public")]));
    const n: HolidayNotice = { k: "ready", year, count: 1, intent, preview: t.session.preview(intent) };
    vi.spyOn(t.holidays, "notices").mockReturnValue([n]);
    const dismiss = vi.spyOn(t.holidays, "dismiss");
    const save = vi.fn(async () => undefined);
    await shown(t, { setLastRegion: save });
    if (o.readOnly === true) act(() => t.session.setReadOnly(READ_ONLY));
    await openNotice();
    return { t, n, intent, dismiss, save };
  };

  it("applies the notice's intent as is when the draft is untouched, then dismisses", async () => {
    const { t, intent, dismiss, save } = await reviewOn();
    const apply = vi.spyOn(t.session, "apply");
    await clickApply();
    expect(apply.mock.calls.length).toBe(1);
    expect(apply.mock.calls[0][0]).toBe(intent);
    expect(dismiss.mock.calls).toEqual([[t.session.view().plan.id, 2028]]);
    expect(apply.mock.invocationCallOrder[0]).toBeLessThan(dismiss.mock.invocationCallOrder[0]);
    expect(save).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(t.session.view().plan.calendar.holidays.get(2028)?.days.map((d) => d.name)).toEqual(["Test Day"]);
  });

  it("applies the edited draft against the notice's base", async () => {
    const { t, intent } = await reviewOn();
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    await clickApply();
    const got = apply.mock.calls[0][0];
    if (got.t !== "calendar") throw new Error("not a calendar intent");
    expect(got.base).toBe(intent.base);
    expect(got.next.workdays).toEqual([1, 2, 3, 4]);
    expect(got.next.holidays.get(2028)).toBe(intent.next.holidays.get(2028));
  });

  it("dismisses without a toast when another device already applied it", async () => {
    const { t, dismiss } = await reviewOn();
    const apply = vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new Refused("Same calendar already.", "nothing");
    });
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    expect(dismiss.mock.calls).toEqual([[t.session.view().plan.id, 2028]]);
    expect(toastNodes()).toEqual([]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("toasts any other refusal and keeps the notice and the dialog", async () => {
    const { t, dismiss } = await reviewOn();
    vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new Refused("A calendar needs at least one working day.");
    });
    await clickApply();
    expect(dismiss).not.toHaveBeenCalled();
    expect(toastNodes().map((n) => [n.textContent, n.className])).toEqual([["A calendar needs at least one working day.", "toast bad"]]);
    expect(dialog()).toBeTruthy();
  });

  describe("a region save that settles after the review was closed", () => {
    const SCOTLAND: RegionRef = { src: "govuk", division: "scotland" };
    const closeReview = async (): Promise<void> => {
      fireEvent.click(within(noticeDialog()).getByRole("button", { name: "Cancel" }));
      await settle();
    };
    const applyScotland = async (): Promise<void> => {
      await choose("Holiday source", "govuk");
      await choose("Division", "scotland");
      await clickApply();
    };
    const savedOnce = async (outcome: "ok" | "fail"): Promise<{ save: ReturnType<typeof vi.fn>; finish(): void }> => {
      const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
      const year = 2028;
      const intent = reviewIntent(t, year, holidayYear("oh:CH:CH-ZH", year, [holidayDay(`${year}-01-03`, "Test Day", "public")]));
      vi.spyOn(t.holidays, "notices").mockReturnValue([{ k: "ready", year, count: 1, intent, preview: t.session.preview(intent) }]);
      const write = deferred<void>();
      const save = vi.fn(() =>
        write.promise.then(() => {
          if (outcome === "fail") throw new AppError("settings.io", "Could not save settings: disk full.");
        }),
      );
      await shown(t, { setLastRegion: save });
      await openNotice();
      return { save, finish: () => write.resolve() };
    };

    it("toasts a failure that arrives after the review was closed", async () => {
      const { save, finish } = await savedOnce("fail");
      await applyScotland();
      expect(save.mock.calls).toEqual([[SCOTLAND]]);
      await closeReview();
      expect(screen.queryByRole("dialog", { name: "Calendar · Plan" })).toBeNull();
      await act(async () => finish());
      await settle();
      expect(toastNodes().map((n) => [n.textContent, n.className])).toEqual([
        ["Changed the calendar. Undo puts the old one back.", "toast"],
        ["Could not save settings: disk full.", "toast bad"],
      ]);
    });

    it("a late successful save does not close a review opened after it", async () => {
      const { finish } = await savedOnce("ok");
      await applyScotland();
      await closeReview();
      await openNotice();
      expect(noticeDialog()).toBeTruthy();
      await act(async () => finish());
      await settle();
      expect(screen.queryByRole("dialog", { name: "Calendar · Plan" })).not.toBeNull();
      expect(toastNodes().map((n) => n.className)).toEqual(["toast"]);
    });
  });

  describe("keyboard focus while the region is saved", () => {
    const pressApplyWithScotland = async (outcome: "ok" | "fail"): Promise<{ t: TestSession; save: ReturnType<typeof vi.fn>; apply: HTMLButtonElement; finish(): void }> => {
      const t = await made([], { calendar: zhPlan(), answers: { holidays_year: pending } });
      const year = 2028;
      const intent = reviewIntent(t, year, holidayYear("oh:CH:CH-ZH", year, [holidayDay(`${year}-01-03`, "Test Day", "public")]));
      vi.spyOn(t.holidays, "notices").mockReturnValue([{ k: "ready", year, count: 1, intent, preview: t.session.preview(intent) }]);
      const write = deferred<void>();
      const save = vi.fn(() =>
        write.promise.then(() => {
          if (outcome === "fail") throw new AppError("settings.io", "Could not save settings: disk full.");
        }),
      );
      await shown(t, { setLastRegion: save });
      await openNotice();
      await choose("Holiday source", "govuk");
      await choose("Division", "scotland");
      const apply = applyButton();
      act(() => {
        apply.focus();
        fireEvent.click(apply);
      });
      await settle();
      return { t, save, apply, finish: () => write.resolve() };
    };

    it("Apply keeps the focus while the region is saved and ignores a second press", async () => {
      const { t, save, apply, finish } = await pressApplyWithScotland("ok");
      expect([document.activeElement === apply, apply.getAttribute("aria-disabled"), apply.matches(":disabled")]).toEqual([true, "true", false]);
      const applied = vi.spyOn(t.session, "apply");
      fireEvent.click(apply);
      await settle();
      expect([save.mock.calls.length, applied.mock.calls.length]).toEqual([1, 0]);
      await act(async () => finish());
      await settle();
      expect(screen.queryByRole("dialog", { name: "Calendar · Plan" })).toBeNull();
    });

    it("moves the focus to Try again when the region save fails", async () => {
      const { finish } = await pressApplyWithScotland("fail");
      await act(async () => finish());
      await settle();
      expect(document.activeElement).toBe(inDialog().getByRole("button", { name: "Try again" }));
    });

    it("Apply is no longer marked as running once the region save has failed", async () => {
      const { apply, finish } = await pressApplyWithScotland("fail");
      await act(async () => finish());
      await settle();
      expect([apply.getAttribute("aria-disabled"), apply.matches(":disabled")]).toEqual([null, true]);
    });
  });
});

describe("failed years in the day list", () => {
  it.each([
    ["holidays.rate_limited", "openholidaysapi.org asked WebBoard to wait 120 s before asking again (HTTP 429)."],
    ["holidays.offline", "No network connection."],
    ["holidays.http", "openholidaysapi.org answered HTTP 500."],
  ])("lists the plan region's %s year as not loaded with its detail and Try again → load", async (code, message) => {
    const t = await made([{ id: "N", name: "Next year", start: "2027-02-01", dur: 3 }], {
      calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }),
      answers: { holidays_year: pending },
    });
    vi.spyOn(t.holidays, "notices").mockReturnValue([{ k: "failed", year: 2027, error: new AppError(code, message), coverage: null, at: new Date(2026, 10, 8, 14, 5).getTime() }]);
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    const apply = vi.spyOn(t.session, "apply");
    await shown(t);
    await openDialog();
    const row = missingRow(2027);
    expect(within(row).getByText(`${message} Tried 2026-11-08 14:05.`)).toBeTruthy();
    fireEvent.click(within(row).getByRole("button", { name: "Try again" }));
    await settle();
    expect(load.mock.calls).toEqual([[t.session.view().plan.id, t.session, 2027]]);
    expect(apply).not.toHaveBeenCalled();
  });

  it("lists a missing year of the plan's region with no notice as not loaded, never empty", async () => {
    const t = await made([{ id: "N", name: "Next year", start: "2027-02-01", dur: 3 }], {
      calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }),
      answers: { holidays_year: pending },
    });
    vi.spyOn(t.holidays, "notices").mockReturnValue([]);
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    await shown(t);
    await openDialog();
    expect(within(missingRow(2027)).getAllByRole("button").map((b) => b.textContent)).toEqual(["Load"]);
    expect(inDialog().queryByText("Nothing listed in this span.")).toBeNull();
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    expect(load.mock.calls).toEqual([[t.session.view().plan.id, t.session, 2027]]);
  });

  it("offers Load for the next year of an empty plan whose year has no notice", async () => {
    const t = await made([], { calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }), answers: { holidays_year: pending } });
    const load = vi.spyOn(t.holidays, "load").mockResolvedValue(undefined);
    await shown(t);
    await openDialog();
    expect(t.holidays.notices(t.session.view().plan.id)).toEqual([]);
    expect(within(missingRow(2027)).getAllByRole("button").map((b) => b.textContent)).toEqual(["Load"]);
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    expect(load.mock.calls).toEqual([[t.session.view().plan.id, t.session, 2027]]);
  });

  it("takes a year Load brought into the plan into the open dialog, with no Load left and no write for it on Apply", async () => {
    const answer2027: Answer = (args) =>
      argOf(args, "year") === 2027 ? { days: NINE_2027.days, fetchedAt: "2026-11-09T08:00:00Z", fromCache: false, coverage: [2020, 2030] } : pending(args);
    const t = await made([], { calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }), answers: { holidays_year: answer2027 } });
    await shown(t);
    await openDialog();
    const plan = t.session.view().plan.id;
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    const ready = t.holidays.notices(plan).find((n): n is Extract<HolidayNotice, { k: "ready" | "changed" }> => n.k === "ready" && n.year === 2027);
    if (ready === undefined) throw new Error("Load left no ready notice for 2027");
    act(() => {
      t.session.apply(ready.intent);
    });
    await settle();
    expect(t.holidays.notices(plan)).toEqual([]);
    expect(t.session.view().plan.calendar.holidays.get(2027)?.days).toEqual(NINE_2027.days);
    const inSpan = NINE_2027.days.filter((d) => d.date <= "2027-11-09");
    expect(inSpan.length).toBe(7);
    inSpan.forEach((d) => expect(dayRow(d.name)).toBeTruthy());
    expect(inDialog().queryByText(NOT_LOADED(2027))).toBeNull();
    expect(inDialog().queryByRole("button", { name: "Load" })).toBeNull();
    expect(impact()).toBe(NONE);
    expect(applyButton().disabled).toBe(true);
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(weekday("Fri"));
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    const intent = apply.mock.calls[0][0];
    if (intent.t !== "calendar" || intent.base === undefined) throw new Error("Apply ran no calendar intent with a base");
    expect(intent.next.holidays.get(2027)).toEqual(intent.base.holidays.get(2027));
    expect(t.session.view().plan.calendar.holidays.get(2027)?.days).toEqual(NINE_2027.days);
    expect(t.session.view().plan.calendar.workdays).toEqual([1, 2, 3, 4]);
  });

  const year2027 = () => {
    const answer = deferred<unknown>();
    const holidaysYear: Answer = (args) => (argOf(args, "year") === 2027 ? answer.promise : pending(args));
    const resolve = async (): Promise<void> => {
      await act(async () => {
        answer.resolve({ days: NINE_2027.days, fetchedAt: "2026-11-09T08:00:00Z", fromCache: false, coverage: [2020, 2030] });
      });
      await settle();
    };
    return { holidaysYear, resolve };
  };

  const readyYear = (t: TestSession, year: number): HolidayYear => {
    const n = t.holidays.notices(t.session.view().plan.id).find((x) => x.k === "ready" && x.year === year);
    if (n === undefined || n.k !== "ready" || n.intent.t !== "calendar") throw new Error(`no ready notice for ${year}`);
    const y = n.intent.next.holidays.get(year);
    if (y === undefined) throw new Error(`the ready notice for ${year} holds no year`);
    return y;
  };

  const loadingRow = (y: number): HTMLElement => {
    const el = inDialog().getByText(`${y} · loading…`).closest("li");
    if (el === null) throw new Error(`no loading row ${y}`);
    return el;
  };

  it("takes the year Load brings into the open dialog's draft and writes it on Apply, which clears the ready notice", async () => {
    const y = year2027();
    const t = await made([], { calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }), answers: { holidays_year: y.holidaysYear } });
    await shown(t);
    await openDialog();
    const plan = t.session.view().plan.id;
    const base = t.session.view().plan.calendar;
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    expect(within(loadingRow(2027)).queryAllByRole("button")).toEqual([]);
    expect(inDialog().queryByText(NOT_LOADED(2027))).toBeNull();
    await y.resolve();
    const ready = readyYear(t, 2027);
    const next = { ...base, holidays: new Map([...base.holidays, [2027, ready]]) };
    const inSpan = NINE_2027.days.filter((d) => d.date <= "2027-11-09");
    expect(inSpan.length).toBe(7);
    inSpan.forEach((d) => expect(dayRow(d.name)).toBeTruthy());
    expect(inDialog().queryByText(NOT_LOADED(2027))).toBeNull();
    expect(inDialog().queryByText("2027 · loading…")).toBeNull();
    expect(inDialog().queryByRole("button", { name: "Load" })).toBeNull();
    expect(impact()).toBe(impactText(t.session.preview({ t: "calendar", next, base })));
    expect(applyButton().disabled).toBe(false);
    expect(t.session.view().plan.calendar.holidays.has(2027)).toBe(false);
    const apply = vi.spyOn(t.session, "apply");
    await clickApply();
    expect(apply).toHaveBeenCalledTimes(1);
    const sent = apply.mock.calls[0][0];
    if (sent.t !== "calendar") throw new Error("Apply ran no calendar intent");
    expect(sent.base).toBe(base);
    expect(sent.next.holidays.get(2027)).toBe(ready);
    expect(sent.next).toEqual(next);
    expect(t.session.view().plan.calendar.holidays.get(2027)?.days).toEqual(NINE_2027.days);
    expect(t.holidays.notices(plan).filter((n) => n.k === "ready" && n.year === 2027)).toEqual([]);
    expectFresh();
  });

  it("counts a loaded year in the impact preview of a plan with items in it", async () => {
    const y = year2027();
    const t = await made([{ id: "E", name: "Easter", start: "2027-03-25", dur: 3 }], {
      calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }),
      answers: { holidays_year: y.holidaysYear },
    });
    await shown(t);
    await openDialog();
    const plan = t.session.view().plan.id;
    expect(impact()).toBe(NONE);
    act(() => {
      void t.holidays.load(plan, t.session, 2027);
    });
    await settle();
    expect(within(loadingRow(2027)).queryAllByRole("button")).toEqual([]);
    await y.resolve();
    expect(dayRow("Holiday 3")).toBeTruthy();
    expect(impact()).toBe(`Applying changes the end date of 1 item. ${CLOSE}`);
    expect(applyButton().disabled).toBe(false);
  });

  it("keeps a year the draft already holds when a ready notice for it arrives", async () => {
    const y = year2027();
    const foreign = holidayYear("oh:DE:DE-BY", 2027, [holidayDay("2027-01-06", "Epiphany", "public")]);
    const t = await made([], {
      calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026], [2027, foreign]]) }),
      answers: { holidays_year: y.holidaysYear },
    });
    await shown(t);
    await openDialog();
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    await y.resolve();
    expect(readyYear(t, 2027).days).toEqual(NINE_2027.days);
    expect(impact()).toBe(NONE);
    expect(applyButton().disabled).toBe(true);
    expect(() => dayRow("Holiday 1")).toThrow("no day row Holiday 1");
  });

  it("leaves the plan and the ready notice for the plan head when Settings closes", async () => {
    const y = year2027();
    const t = await made([], { calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }), answers: { holidays_year: y.holidaysYear } });
    await shown(t);
    await openDialog();
    const before = t.session.view().plan.calendar;
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(within(missingRow(2027)).getByRole("button", { name: "Load" }));
    await settle();
    await y.resolve();
    expect(dayRow("Holiday 1")).toBeTruthy();
    fireEvent.click(within(dialog()).getAllByRole("button", { name: "Close" })[0]);
    await settle();
    expect([screen.queryByRole("dialog"), screen.queryByRole("alertdialog"), lastUi().settings]).toEqual([null, null, null]);
    expect(apply).not.toHaveBeenCalled();
    expect(t.session.view().plan.calendar).toBe(before);
    expect(readyYear(t, 2027).days).toEqual(NINE_2027.days);
    expect(within(head()).getByRole("button", { name: "Review" })).toBeTruthy();
    expect(within(head()).getByText("Holidays for 2027 ready — review")).toBeTruthy();
  });

  it("closes at once on ✕ when the only change is a year it took from a ready notice", async () => {
    const y = year2027();
    const t = await made([], { calendar: zhPlan({ holidays: new Map([[2026, CH_ZH_2026]]) }), answers: { holidays_year: y.holidaysYear } });
    await shown(t);
    const plan = t.session.view().plan.id;
    act(() => {
      void t.holidays.load(plan, t.session, 2027);
    });
    await settle();
    await y.resolve();
    expect(readyYear(t, 2027).days).toEqual(NINE_2027.days);
    await openDialog();
    expect(dayRow("Holiday 1")).toBeTruthy();
    const x = dialog().querySelector(".modal-head .modal-close");
    if (!(x instanceof HTMLElement)) throw new Error("no ✕ in the calendar dialog's head");
    fireEvent.click(x);
    await settle();
    expect([screen.queryByRole("dialog"), screen.queryByRole("alertdialog")]).toEqual([null, null]);
    expect(readyYear(t, 2027).days).toEqual(NINE_2027.days);
  });

  it("shows why a picked region's year did not load and loads it again in the dialog (refinement 43)", async () => {
    const t = await made(LATE_2027, { calendar: { region: { src: "govuk", division: "scotland" } } });
    await settle();
    const nine = NINE_2027;
    const draftYears = vi
      .spyOn(t.holidays, "draftYears")
      .mockResolvedValueOnce(
        new Map<number, HolidayYear | AppError>([
          [2026, CH_ZH_2026],
          [2027, new AppError("holidays.offline", "No network connection.")],
        ]),
      )
      .mockResolvedValueOnce(new Map<number, HolidayYear | AppError>([[2027, nine]]));
    const load = vi.spyOn(t.holidays, "load");
    const apply = vi.spyOn(t.session, "apply");
    const notices = t.holidays.notices(t.session.view().plan.id);
    expect(notices.map((n) => [n.k, n.year])).toEqual([
      ["notLoaded", 2026],
      ["notLoaded", 2027],
    ]);
    await shown(t, {}, fixedClock("2026-11-09", new Date(2026, 10, 9, 14, 5).getTime()));
    await openDialog();
    await pickZurich();
    expect(draftYears.mock.calls).toEqual([[ZH, [2026, 2027]]]);
    const row = missingRow(2027);
    expect(within(row).getByText("No network connection.")).toBeTruthy();
    expect(within(row).getByText("Tried 14:05")).toBeTruthy();
    expect(t.holidays.notices(t.session.view().plan.id)).toBe(notices);
    expect(load).not.toHaveBeenCalled();
    fireEvent.click(within(row).getByRole("button", { name: "Try again" }));
    await settle();
    expect(draftYears.mock.calls).toEqual([
      [ZH, [2026, 2027]],
      [ZH, [2027]],
    ]);
    nine.days.forEach((d) => expect(dayRow(d.name)).toBeTruthy());
    expect(inDialog().queryByText(NOT_LOADED(2027))).toBeNull();
    expect(inDialog().queryByRole("button", { name: "Try again" })).toBeNull();
    expect(apply).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });
});

describe("read-only", () => {
  it("disables Apply in the calendar dialog while the draft still previews", async () => {
    const t = await made(IMPACT_SEED);
    const save = vi.fn(async () => undefined);
    await shown(t, { setLastRegion: save });
    await openDialog();
    act(() => t.session.setReadOnly(READ_ONLY));
    const apply = vi.spyOn(t.session, "apply");
    fireEvent.click(within(inDialog().getByRole("group", { name: "Working days" })).getByRole("button", { name: "Fri" }));
    expect(impact()).toBe(`Applying changes the end date of 1 item. ${CLOSE}`);
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(applyButton());
    await settle();
    expect(apply).not.toHaveBeenCalled();
    expect(save).not.toHaveBeenCalled();
    expect(dialog()).toBeTruthy();
  });

  it("disables Apply in a review notice's dialog while the draft still previews", async () => {
    const t = await made(IMPACT_SEED, { calendar: zhPlan(), answers: { holidays_year: pending } });
    const intent = reviewIntent(t, 2028, holidayYear("oh:CH:CH-ZH", 2028, []));
    vi.spyOn(t.holidays, "notices").mockReturnValue([{ k: "ready", year: 2028, count: 0, intent, preview: t.session.preview(intent) }]);
    const dismiss = vi.spyOn(t.holidays, "dismiss");
    await shown(t);
    act(() => t.session.setReadOnly(READ_ONLY));
    await openNotice();
    const apply = vi.spyOn(t.session, "apply");
    expect(applyButton().disabled).toBe(true);
    const before = impact();
    fireEvent.click(weekday("Fri"));
    expect(impact()).toBe(impactText(t.session.preview({ t: "calendar", next: { ...intent.next, workdays: [1, 2, 3, 4] }, base: intent.base })));
    expect(impact()).toBe(`Applying changes the end date of 1 item. ${CLOSE}`);
    expect(impact()).not.toBe(before);
    expect(applyButton().disabled).toBe(true);
    fireEvent.click(applyButton());
    await settle();
    expect(apply).not.toHaveBeenCalled();
    expect(dismiss).not.toHaveBeenCalled();
    expect(dialog()).toBeTruthy();
  });
});

describe("closing with a draft", () => {
  const ASK = "Discard calendar changes?";
  const discardAsk = (): HTMLElement | null => screen.queryByRole("alertdialog", { name: ASK });
  const closeX = (): HTMLElement => {
    const bar = dialog().querySelector(".modal-head");
    if (!(bar instanceof HTMLElement)) throw new Error("no dialog head");
    return within(bar).getByRole("button", { name: "Close" });
  };
  const scrimPress = (): void => {
    const scrim = dialog().parentElement;
    if (scrim === null || !scrim.classList.contains("overlay")) throw new Error("the calendar dialog has no scrim");
    const under = vi.spyOn(document, "elementFromPoint").mockReturnValue(scrim);
    fireEvent.pointerDown(scrim, { button: 0, pointerType: "mouse", clientX: 5, clientY: 5 });
    fireEvent.pointerUp(scrim, { button: 0, pointerType: "mouse", clientX: 5, clientY: 5 });
    fireEvent.click(scrim, { button: 0, clientX: 5, clientY: 5 });
    under.mockRestore();
  };
  const keepEditing = async (): Promise<void> => {
    const box = discardAsk();
    if (box === null) throw new Error("no discard ask");
    expect(within(box).getByText("Your calendar changes are not applied yet.")).toBeTruthy();
    expect(document.activeElement).toBe(within(box).getByRole("button", { name: "Keep editing" }));
    fireEvent.click(within(box).getByRole("button", { name: "Keep editing" }));
    await settle();
    expect([discardAsk(), screen.queryAllByRole("dialog", { name: WORKING_TIME }).length, lastUi().settings]).toEqual([null, 1, "working-time"]);
  };

  it("asks before dropping a changed draft on ✕, Esc and scrim", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    const before = t.session.view().plan.calendar;
    fireEvent.click(weekday("Sat"));
    fireEvent.click(closeX());
    await settle();
    await keepEditing();
    fireEvent.keyDown(dialog(), { key: "Escape" });
    await settle();
    await keepEditing();
    scrimPress();
    await settle();
    await keepEditing();
    expect(weekday("Sat").getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(closeX());
    await settle();
    const box = discardAsk();
    if (box === null) throw new Error("no discard ask");
    fireEvent.click(within(box).getByRole("button", { name: "Discard" }));
    await settle();
    expect([screen.queryByRole("dialog"), discardAsk(), lastUi().settings]).toEqual([null, null, null]);
    expect(t.session.view().plan.calendar).toBe(before);
  });

  it("asks for a half-typed day off too", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    type("Day off name", "Team offsite");
    fireEvent.click(closeX());
    await settle();
    await keepEditing();
    type("Day off name", "");
    type("First day", "2026-12-24");
    fireEvent.click(closeX());
    await settle();
    expect(discardAsk()).not.toBeNull();
  });

  it("Discard changes drops the draft without asking and keeps Settings open", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    const before = t.session.view().plan.calendar;
    fireEvent.click(weekday("Sat"));
    fireEvent.click(inDialog().getByRole("button", { name: "Discard changes" }));
    await settle();
    expect([discardAsk(), weekday("Sat").getAttribute("aria-pressed"), lastUi().settings]).toEqual([null, "false", "working-time"]);
    expect(t.session.view().plan.calendar).toBe(before);
    fireEvent.click(closeX());
    await settle();
    expect([screen.queryByRole("dialog"), discardAsk(), lastUi().settings]).toEqual([null, null, null]);
  });

  it("an unchanged calendar closes at once", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    fireEvent.click(weekday("Sat"));
    fireEvent.click(weekday("Sat"));
    fireEvent.click(closeX());
    await settle();
    expect([screen.queryByRole("dialog"), discardAsk(), lastUi().settings]).toEqual([null, null, null]);
  });

  it("an applied calendar closes without asking", async () => {
    const t = await made([]);
    await shown(t);
    await openDialog();
    fireEvent.click(weekday("Sat"));
    await clickApply();
    expectFresh();
    fireEvent.click(closeX());
    await settle();
    expect([screen.queryByRole("dialog"), discardAsk(), t.session.view().plan.calendar.workdays]).toEqual([null, null, [1, 2, 3, 4, 5, 6]]);
  });
});

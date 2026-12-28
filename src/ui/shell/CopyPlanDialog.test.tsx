import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { refusal } from "../../actions/copy";
import type { HolidayYear, Tuning } from "../../domain/calendar";
import type { IsoDate } from "../../domain/dates";
import type { PlanId } from "../../domain/model";
import { AppError } from "../../services/ipc";
import type { ImportResult } from "../../store/file";
import type { PlanSession } from "../../store/session";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { CH_ZH, CH_ZH_2026, CH_ZH_2027, holidayYear } from "../../test/fixtures/calendars";
import { ANDROID_TABLET, IPAD, MAC, setPlatform } from "../../test/platform";
import { testSession, type SeedItem, type TestSession, type TestSessionOpts } from "../../test/session";
import { testRegistry } from "../../test/shell";
import { deviced } from "../../test/theme";
import { DATE_UNREADABLE } from "../copy";
import { askCopy, CopyPlanDialog, type CopyAsk } from "./CopyPlanDialog";
import { COPY_TEXT } from "./copyText";
import type { Made } from "./madeToast";
import { useCreating, usePlanFiles } from "./selection";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Site works", kind: "group" },
  { id: "a", name: "Pour the pier", parent: "g", start: "2026-11-02", dur: 5, status: "done", progress: 100, note: "Ask for dry weather." },
  { id: "b", name: "Raise the dome", parent: "g", start: "2026-11-09", dur: 3, deps: [{ from: "a", type: "FS", lag: 0 }] },
  { id: "u", name: "Solar telescope" },
];

const sessions: PlanSession[] = [];

beforeEach(() => {
  window.localStorage.clear();
  setPlatform(MAC);
});

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const made = async (seed: readonly SeedItem[] = SEED, opts?: TestSessionOpts): Promise<TestSession> => {
  const t = await testSession(seed, opts);
  sessions.push(t.session);
  return t;
};

interface Shown {
  created: ImportResult[];
  announced: Made[];
  opened: PlanId[];
  closed: ReturnType<typeof vi.fn<() => void>>;
  setSession(s: PlanSession | null): void;
}

async function shown(t: TestSession, create?: (r: ImportResult) => Promise<PlanId>): Promise<Shown> {
  const created: ImportResult[] = [];
  const announced: Made[] = [];
  const opened: PlanId[] = [];
  const closed = vi.fn<() => void>();
  const setters: ((s: PlanSession | null) => void)[] = [];
  const registry = testRegistry(t, {
    createPlanFrom: async (r) => {
      created.push(r);
      return create === undefined ? r.planId : create(r);
    },
  });
  const ask: CopyAsk = { from: "plan", id: t.session.view().plan.id, name: t.session.view().plan.name };
  const Host = () => {
    const [session, setSession] = useState<PlanSession | null>(t.session);
    const [open, setOpen] = useState(true);
    const files = usePlanFiles(registry, (id) => opened.push(id), useCreating());
    setters[0] = setSession;
    const close = (): void => {
      closed();
      setOpen(false);
    };
    return (
      <>
        {open && <CopyPlanDialog ask={ask} session={session} registry={registry} clock={t.clock} files={files} onMade={(m) => announced.push(m)} onClose={close} />}
        <Toasts />
      </>
    );
  };
  render(deviced(<Host />));
  await settle();
  return { created, announced, opened, closed, setSession: (s) => act(() => setters[0](s)) };
}

const dialog = (): HTMLElement => screen.getByRole("dialog", { name: "Duplicate plan" });
const nameField = (): HTMLInputElement => within(dialog()).getByLabelText<HTMLInputElement>("Name");
const startField = (): HTMLInputElement => within(dialog()).getByLabelText<HTMLInputElement>("Starts on");
const tick = (name: string): HTMLInputElement => within(dialog()).getByRole<HTMLInputElement>("checkbox", { name });
const confirm = (): HTMLElement => within(dialog()).getByRole("button", { name: "Duplicate" });
const alerts = (): (string | null)[] => within(dialog()).queryAllByRole("alert").map((e) => e.textContent);
const toasts = (): (string | null)[] => Array.from(document.querySelectorAll(".toasts .toast")).map((e) => e.textContent);
const type = (field: HTMLInputElement, value: string): void => {
  fireEvent.change(field, { target: { value } });
};
const press = async (): Promise<void> => {
  fireEvent.click(confirm());
  await settle();
};

const writesOf = (r: ImportResult, prefix: string): unknown[] => r.action.w.filter((w) => w.u.startsWith(prefix)).map((w) => w.v);

function deferred<T>(): { promise: Promise<T>; resolve(v: T): void; reject(e: unknown): void } {
  const settlers: { resolve(v: T): void; reject(e: unknown): void }[] = [];
  const promise = new Promise<T>((resolve, reject) => {
    settlers.push({ resolve, reject });
  });
  const [s] = settlers;
  return { promise, resolve: s.resolve, reject: s.reject };
}

type YearAnswers = ReadonlyMap<number, HolidayYear | AppError>;

const ZH_2028 = holidayYear("oh:CH:CH-ZH", 2028, []);
const withRegion: TestSessionOpts = { calendar: CH_ZH };
const NEW_YEAR: TestSessionOpts = { calendar: { ...CH_ZH, holidays: new Map([[2026, CH_ZH_2026]]) }, today: "2026-12-25" };
const failedLines = (): (string | null)[] => Array.from(dialog().querySelectorAll(".copy-dates .bad")).map((e) => e.textContent);

describe("the Duplicate plan dialog", () => {
  it("shows the approved fields, texts and ticks, with one close control", async () => {
    await shown(await made());
    const d = dialog();
    expect(d.getAttribute("aria-modal")).toBe("true");
    expect(within(d).getAllByRole("button", { name: "Close" })).toHaveLength(1);
    expect(nameField().value).toBe("Plan copy");
    expect(nameField().hasAttribute("maxlength")).toBe(false);
    expect(startField().type).toBe("date");
    expect(startField().value).toBe("2026-11-16");
    expect(within(d).getByText("The new plan runs from 16 Nov 2026 to 25 Nov 2026. Task lengths in working days stay the same.")).toBeTruthy();
    expect(within(d).getByRole("group", { name: "Take along" })).toBeTruthy();
    expect(within(d).getAllByRole<HTMLInputElement>("checkbox").map((c) => [c.closest("label")?.textContent, c.checked])).toEqual([
      ["People and who is assigned", true],
      ["Notes", true],
      ["Progress (steps stay as they are)", false],
    ]);
    expect(within(d).getByText("History, baselines, Trash and sharing are not copied.")).toBeTruthy();
    expect(Array.from(d.querySelectorAll(".modal-actions button")).map((b) => b.textContent)).toEqual(["Cancel", "Duplicate"]);
    expect(alerts()).toEqual([]);
  });

  it("starts on the first working day a week ahead", async () => {
    await shown(await made(SEED, { today: "2026-11-07" }));
    expect(startField().value).toBe("2026-11-16");
  });

  it("focuses and selects the name on a computer", async () => {
    await shown(await made());
    expect(document.activeElement).toBe(nameField());
    expect([nameField().selectionStart, nameField().selectionEnd]).toEqual([0, "Plan copy".length]);
  });

  it.each([
    ["iPad", IPAD],
    ["an Android tablet", ANDROID_TABLET],
  ])("focuses its own box on %s, so no keyboard jumps up", async (_name, platform) => {
    setPlatform(platform);
    await shown(await made());
    expect(document.activeElement).toBe(dialog());
  });

  it("creates the copy with the dates on screen, closes and announces it", async () => {
    const t = await made();
    const before = t.session.view().plan;
    const s = await shown(t);
    type(nameField(), "  Autumn run ");
    type(startField(), "2027-03-06");
    expect(within(dialog()).getByText("The new plan runs from 8 Mar 2027 to 17 Mar 2027. Task lengths in working days stay the same.")).toBeTruthy();
    await press();
    expect(s.created).toHaveLength(1);
    const [copy] = s.created;
    expect(copy.planId).not.toBe(before.id);
    expect(writesOf(copy, "pn")).toEqual(["Autumn run"]);
    expect(copy.action.lbl).toBe("Copied from “Plan”");
    expect(writesOf(copy, "s:").map((v) => (v as unknown[]).slice(0, 4))).toEqual([
      ["2027-03-08", 5, "todo", 0],
      ["2027-03-15", 3, "todo", 0],
      [null, 3, "todo", 0],
    ]);
    expect([...copy.notes.values()].filter((n) => n !== "")).toEqual(["Ask for dry weather."]);
    expect(copy.notes.size).toBe(4);
    expect(s.opened).toEqual([copy.planId]);
    expect(s.closed).toHaveBeenCalledTimes(1);
    expect(s.announced).toEqual([{ id: copy.planId, before: before.id, text: "Plan “Autumn run” created." }]);
    expect(t.session.view().plan).toBe(before);
  });

  it("takes progress along and leaves notes and people behind as ticked", async () => {
    const t = await made();
    act(() => {
      t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "cyan", after: null });
    });
    const s = await shown(t);
    fireEvent.click(tick("People and who is assigned"));
    fireEvent.click(tick("Notes"));
    fireEvent.click(tick("Progress (steps stay as they are)"));
    await press();
    const [copy] = s.created;
    expect(writesOf(copy, "s:").map((v) => (v as unknown[]).slice(2, 4))).toEqual([
      ["done", 100],
      ["todo", 0],
      ["todo", 0],
    ]);
    expect([...copy.notes.values()]).toEqual(["", "", "", ""]);
    expect(JSON.stringify(copy.action.w)).not.toContain('"Ada"');
  });

  it("takes the people along by default", async () => {
    const t = await made();
    act(() => {
      t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "cyan", after: null });
    });
    const s = await shown(t);
    await press();
    expect(JSON.stringify(s.created[0].action.w)).toContain("Ada");
  });

  it.each(["Name", "Starts on"])("confirms on Enter in the field %s, but not while a word is being composed", async (label) => {
    const s = await shown(await made());
    const field = within(dialog()).getByLabelText(label);
    fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    await settle();
    expect(s.created).toHaveLength(0);
    fireEvent.keyDown(field, { key: "Enter" });
    await settle();
    expect(s.created).toHaveLength(1);
  });

  it("refuses an empty name in the dialog and keeps the input", async () => {
    const s = await shown(await made());
    type(nameField(), "   ");
    type(startField(), "2027-03-01");
    await press();
    expect(alerts()).toEqual([refusal.emptyName]);
    expect([nameField().value, startField().value, s.created.length, s.closed.mock.calls.length]).toEqual(["   ", "2027-03-01", 0, 0]);
    type(nameField(), "Spring run");
    expect(alerts()).toEqual([]);
  });

  it("refuses a date that cannot be read and does nothing else", async () => {
    const s = await shown(await made());
    type(startField(), "");
    expect(within(dialog()).queryByText(/The new plan runs from/)).toBeNull();
    await press();
    expect([alerts(), s.created.length, s.closed.mock.calls.length]).toEqual([[DATE_UNREADABLE], 0, 0]);
    type(startField(), "2027-03-01");
    expect(alerts()).toEqual([]);
    await press();
    expect(s.created).toHaveLength(1);
  });

  it("refuses dates outside the plan window", async () => {
    const s = await shown(await made());
    type(startField(), "2199-12-30");
    expect(alerts()).toEqual([refusal.movedPast("Pour the pier")]);
    expect(confirm().getAttribute("aria-disabled")).toBe("true");
    await press();
    expect(s.created).toHaveLength(0);
  });

  it("says that a plan without dates has no start to choose", async () => {
    const s = await shown(await made([{ id: "u", name: "Solar telescope" }]));
    expect(within(dialog()).queryByLabelText("Starts on")).toBeNull();
    expect(within(dialog()).queryByText(/The new plan runs from/)).toBeNull();
    expect(within(dialog()).getByText("This plan has no dates, so there is no start to choose.")).toBeTruthy();
    await press();
    expect(s.created).toHaveLength(1);
  });

  it("says that a plan with open choices is copied as shown now", async () => {
    await shown(await made(SEED, { clashes: [{ unit: "n:a", mac: "Pour the pier today", iphone: "Pour the pier later" }] }));
    expect(within(dialog()).getByText("This plan has open choices. The copy takes the version shown now.")).toBeTruthy();
  });

  it("shows no line about open choices without one", async () => {
    await shown(await made());
    expect(within(dialog()).queryByText(COPY_TEXT.openChoices)).toBeNull();
  });

  it("follows changes to the plan while it is open", async () => {
    const t = await made();
    await shown(t);
    act(() => {
      t.session.apply({ t: "resize", item: "b", dur: 5 });
    });
    expect(within(dialog()).getByText(/The new plan runs from 16 Nov 2026 to 27 Nov 2026\./)).toBeTruthy();
  });

  it("ignores a second press while it creates", async () => {
    const wait = deferred<PlanId>();
    const s = await shown(await made(), () => wait.promise);
    await press();
    expect(confirm().getAttribute("aria-disabled")).toBe("true");
    await press();
    fireEvent.keyDown(nameField(), { key: "Enter" });
    await settle();
    expect(s.created).toHaveLength(1);
    await act(async () => wait.resolve("new00000001"));
    expect([s.opened, s.closed.mock.calls.length]).toEqual([["new00000001"], 1]);
  });

  it("shows a failure of the store and stays open", async () => {
    const s = await shown(await made(), () => Promise.reject(new AppError("store.io", "The disk is full.")));
    await press();
    expect([alerts(), s.closed.mock.calls.length, s.announced]).toEqual([["The disk is full."], 0, []]);
    expect(confirm().getAttribute("aria-disabled")).toBeNull();
  });

  it("still opens and announces the plan when it was closed while creating", async () => {
    const wait = deferred<PlanId>();
    const s = await shown(await made(), () => wait.promise);
    await press();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    await act(async () => wait.resolve("new00000001"));
    expect([s.opened, s.announced.map((m) => m.id)]).toEqual([["new00000001"], ["new00000001"]]);
  });

  it("reports a failure as a toast when it was closed while creating", async () => {
    const wait = deferred<PlanId>();
    await shown(await made(), () => wait.promise);
    await press();
    fireEvent.click(within(dialog()).getByRole("button", { name: "Close" }));
    await act(async () => wait.reject(new AppError("store.io", "The disk is full.")));
    expect(toasts()).toEqual(["The disk is full."]);
  });

  it("closes with a toast when the plan is no longer open", async () => {
    const s = await shown(await made());
    s.setSession(null);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect([toasts(), s.closed.mock.calls.length, s.created.length]).toEqual([["“Plan” is no longer open, so nothing was copied."], 1, 0]);
  });
});

describe("the holidays of the copy", () => {
  it("names the years while they load, waits, then shows the range", async () => {
    const t = await made(SEED, withRegion);
    const wait = deferred<YearAnswers>();
    const draft = vi.spyOn(t.holidays, "draftYears").mockReturnValue(wait.promise);
    const s = await shown(t);
    expect(draft).not.toHaveBeenCalled();
    type(startField(), "2028-03-01");
    await settle();
    expect(draft.mock.calls.map((c) => c[1])).toEqual([[2028]]);
    expect(within(dialog()).getByText("Loading holidays for 2028…")).toBeTruthy();
    expect(within(dialog()).queryByText(/The new plan runs from/)).toBeNull();
    expect(confirm().getAttribute("aria-disabled")).toBe("true");
    await press();
    expect(s.created).toHaveLength(0);
    await act(async () => wait.resolve(new Map([[2028, ZH_2028]])));
    expect(within(dialog()).getByText(/The new plan runs from 1 Mar 2028 to 10 Mar 2028\./)).toBeTruthy();
    await press();
    expect(writesOf(s.created[0], "ch:2028")).toHaveLength(1);
  });

  it("ignores the answer for a start that was changed since", async () => {
    const t = await made(SEED, withRegion);
    const first = deferred<YearAnswers>();
    const second = deferred<YearAnswers>();
    vi.spyOn(t.holidays, "draftYears").mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    await shown(t);
    type(startField(), "2028-03-01");
    await settle();
    type(startField(), "2028-04-03");
    await settle();
    await act(async () => second.resolve(new Map([[2028, ZH_2028]])));
    await act(async () => first.resolve(new Map([[2028, new AppError("holidays.offline", "No connection.")]])));
    expect(within(dialog()).getByText(/The new plan runs from 3 Apr 2028 to 12 Apr 2028\./)).toBeTruthy();
    expect(within(dialog()).queryByText(/could not be loaded/)).toBeNull();
  });

  it.each(["No connection.", "No connection"])("names a year that failed (%s) and still creates", async (message) => {
    const t = await made(SEED, withRegion);
    vi.spyOn(t.holidays, "draftYears").mockResolvedValue(new Map([[2028, new AppError("holidays.offline", message)]]));
    const s = await shown(t);
    type(startField(), "2028-03-01");
    await settle();
    expect(within(dialog()).getByText("Holidays for 2028 could not be loaded: No connection. The dates are worked out without them.")).toBeTruthy();
    await press();
    expect(s.created).toHaveLength(1);
  });

  it("names several failed years once, with each reason once", async () => {
    const t = await made([{ id: "a", name: "Pour the pier", start: "2026-11-02", dur: 1300 }], withRegion);
    vi.spyOn(t.holidays, "draftYears").mockImplementation(async (_region, years) => new Map(years.map((y) => [y, new AppError("holidays.offline", "No connection.")])));
    await shown(t);
    type(startField(), "2030-01-07");
    await settle();
    expect(failedLines()).toEqual(["Holidays for 2028 to 2034 could not be loaded: No connection. The dates are worked out without them."]);
  });

  it("moves the preset off a holiday that was loaded after the dialog opened", async () => {
    const t = await made(SEED, NEW_YEAR);
    const wait = deferred<YearAnswers>();
    vi.spyOn(t.holidays, "draftYears").mockReturnValue(wait.promise);
    const s = await shown(t);
    expect(startField().value).toBe("2027-01-01");
    await act(async () => wait.resolve(new Map([[2027, CH_ZH_2027]])));
    await settle();
    expect(startField().value).toBe("2027-01-04");
    expect(within(dialog()).getByText(/The new plan runs from 4 Jan 2027 to 13 Jan 2027\./)).toBeTruthy();
    await press();
    expect(writesOf(s.created[0], "s:").map((v) => (v as unknown[])[0])).toEqual(["2027-01-04", "2027-01-11", null]);
  });

  it("leaves a start alone that was chosen while the holidays loaded", async () => {
    const t = await made(SEED, NEW_YEAR);
    const wait = deferred<YearAnswers>();
    vi.spyOn(t.holidays, "draftYears").mockReturnValue(wait.promise);
    await shown(t);
    type(startField(), "2027-01-02");
    type(startField(), "2027-01-01");
    await act(async () => wait.resolve(new Map([[2027, CH_ZH_2027]])));
    await settle();
    expect(startField().value).toBe("2027-01-01");
    expect(within(dialog()).getByText(/The new plan runs from 4 Jan 2027/)).toBeTruthy();
  });

  it("leaves the preset alone when the year could not be loaded", async () => {
    const t = await made(SEED, NEW_YEAR);
    vi.spyOn(t.holidays, "draftYears").mockResolvedValue(new Map([[2027, new AppError("holidays.offline", "No connection.")]]));
    await shown(t);
    expect(startField().value).toBe("2027-01-01");
    expect(failedLines()).toHaveLength(1);
  });

  it("shows a load that failed as a whole, does not create, and tries again", async () => {
    const t = await made(SEED, withRegion);
    vi.spyOn(t.holidays, "draftYears")
      .mockRejectedValueOnce(new AppError("holidays.shape", "The holiday source sent something unreadable."))
      .mockResolvedValueOnce(new Map([[2028, ZH_2028]]));
    const s = await shown(t);
    type(startField(), "2028-03-01");
    await settle();
    expect(alerts()).toEqual(["The holiday source sent something unreadable."]);
    expect(within(dialog()).queryByText(/Loading holidays/)).toBeNull();
    await press();
    expect(s.created).toHaveLength(0);
    fireEvent.click(within(dialog()).getByRole("button", { name: "Try again" }));
    await settle();
    expect(alerts()).toEqual([]);
    await press();
    expect(s.created).toHaveLength(1);
  });

  it("copies closures and single days off without moving them", async () => {
    const tuning = new Map<IsoDate, Tuning>([["2026-11-18", { kind: "add", name: "Moving day" }]]);
    const s = await shown(await made(SEED, { calendar: { tuning } }));
    expect(within(dialog()).getByText(/The new plan runs from 16 Nov 2026 to 26 Nov 2026\./)).toBeTruthy();
    await press();
    expect(JSON.stringify(s.created[0].action.w)).toContain("Moving day");
  });
});

describe("the sentence about failed holiday years", () => {
  const failed = (years: readonly number[], reason: (y: number) => string = () => "No connection") => years.map((year) => ({ year, reason: reason(year) }));
  const said = (years: string, reason: string): string => `Holidays for ${years} could not be loaded: ${reason} The dates are worked out without them.`;

  it.each([
    [[2028], "2028"],
    [[2028, 2029], "2028 and 2029"],
    [[2030, 2028], "2028 and 2030"],
    [[2030, 2031, 2032, 2033, 2034, 2035], "2030 to 2035"],
    [[2028, 2030, 2031, 2032, 2034], "2028, 2030 to 2032 and 2034"],
  ])("names %j", (years, text) => {
    expect(COPY_TEXT.yearsFailed(failed(years))).toBe(said(text, "No connection."));
  });

  it("joins the years of one reason that follows a translated sentence in brackets", () => {
    const range = (y: number): string => `Die Feiertagsquelle enthält dieses Jahr nicht. (OpenHolidays has holidays for 2020–2027, not ${y}.)`;
    expect(COPY_TEXT.yearsFailed(failed([2028, 2029, 2030], range))).toBe(said("2028 to 2030", "Die Feiertagsquelle enthält dieses Jahr nicht. (OpenHolidays has holidays for 2020–2027, not 2028 to 2030.)"));
  });

  it("gives different reasons once each", () => {
    expect(COPY_TEXT.yearsFailed([...failed([2028, 2029]), ...failed([2030], () => "The source is busy.")])).toBe(said("2028 to 2030", "No connection. The source is busy."));
  });

  it("joins reasons that differ only in the year they name", () => {
    const range = (y: number): string => `OpenHolidays has CH holidays for 2020–2028, not ${y}.`;
    expect(COPY_TEXT.yearsFailed([...failed([2028]), ...failed([2029, 2030, 2031], range)])).toBe(said("2028 to 2031", "No connection. OpenHolidays has CH holidays for 2020–2028, not 2029 to 2031."));
  });
});

describe("asking for a copy", () => {
  it("gives the plan to copy", async () => {
    const t = await made();
    expect(askCopy(t.session)).toEqual({ from: "plan", id: t.session.view().plan.id, name: "Plan" });
  });

  it("refuses a plan with changes it cannot read, before a dialog opens", async () => {
    render(<Toasts />);
    const t = await made(SEED, { raw: { bad00000001: "nonsense" } });
    const got: { ask: CopyAsk | null } = { ask: null };
    act(() => {
      got.ask = askCopy(t.session);
    });
    expect([got.ask, toasts()]).toEqual([null, [refusal.copyUnreadable]]);
  });
});

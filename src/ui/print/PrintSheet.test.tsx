import { act, cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { toDay } from "../../domain/dates";
import type { PlanSession } from "../../store/session";
import { FilteredPrint } from "../../test/filtered";
import { fs, testSession, type SeedItem } from "../../test/session";
import { deviced } from "../../test/theme";
import { fitSpan } from "../timeline/geometry";
import { BLANK_FILTER, type PlanFilter } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { DEFAULT_PRINT, type PrintOptions } from "./options";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  cleanup();
  window.localStorage.clear();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const SEED: readonly SeedItem[] = [
  { id: "g1", name: "Kitchen", kind: "group" },
  { id: "a", name: "Fit", parent: "g1", start: "2026-11-10", dur: 3, status: "done", progress: 100 },
  { id: "b", name: "Tile", parent: "g1", start: "2026-11-16", dur: 2, deps: [fs("a", 1)] },
  { id: "m", name: "Gate", kind: "milestone", start: "2026-11-20", deps: [fs("b")] },
  { id: "u", name: "Later" },
];

const made = async (today = "2026-11-09") => {
  const t = await testSession(SEED, { today });
  sessions.push(t.session);
  return t;
};

const sheet = (): HTMLElement => {
  const el = document.body.querySelector(".print-sheet");
  if (!(el instanceof HTMLElement)) throw new Error("no print sheet");
  return el;
};

const row = (id: string): HTMLElement => {
  const el = sheet().querySelector(`[data-prow="${id}"]`);
  if (!(el instanceof HTMLElement)) throw new Error("no print row " + id);
  return el;
};

const cells = (id: string): string[] => Array.from(row(id).querySelectorAll("td")).map((td) => td.textContent ?? "");

describe("PrintSheet (product-8)", () => {
  it("renders into the body, outside the app root, with the plan name, its date range and the print day", async () => {
    const t = await made();
    const { container } = render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    expect(container.querySelector(".print-sheet")).toBeNull();
    expect(sheet().parentElement).toBe(document.body);
    expect(sheet().querySelector("h1")?.textContent).toBe(t.session.view().plan.name);
    expect(sheet().querySelector(".print-sub")?.textContent).toBe("10 Nov → 20 Nov · printed 9 Nov");
  });

  it("counts conflicts in the heading when there are some", async () => {
    const t = await made();
    t.session.apply({ t: "schedule", item: "b", set: { start: "2026-11-11" } });
    render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    expect(sheet().querySelector(".print-sub")?.textContent).toBe("10 Nov → 20 Nov · printed 9 Nov · 1 conflict");
  });

  it("prints one row per item with its columns, groups bold, milestones with a diamond and unscheduled rows bare", async () => {
    const t = await made();
    render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    expect(Array.from(sheet().querySelectorAll("tbody tr")).map((r) => r.getAttribute("data-prow"))).toEqual(["g1", "a", "b", "m", "u"]);
    expect(Array.from(sheet().querySelectorAll("thead th")).map((th) => th.textContent).slice(0, 6)).toEqual(["Item", "Start", "End", "Days", "Status", "Waits for"]);
    expect(row("g1").classList.contains("print-group")).toBe(true);
    expect(cells("a").slice(0, 6)).toEqual(["Fit", "10 Nov", "12 Nov", "3", "done", ""]);
    expect(cells("b").slice(0, 6)).toEqual(["Tile", "16 Nov", "17 Nov", "2", "not started", "Fit FS+1d"]);
    expect(cells("m").slice(0, 6)).toEqual(["◆ Gate", "20 Nov", "", "", "not started", "Tile FS"]);
    expect(cells("u").slice(0, 6)).toEqual(["Later", "", "", "3", "not started", ""]);
    expect(row("u").querySelector(".print-bar, .print-ms")).toBeNull();
    const indent = (id: string): string => {
      const el = row(id).querySelector(".print-name");
      if (!(el instanceof HTMLElement)) throw new Error("no name in " + id);
      return el.style.paddingLeft;
    };
    expect([indent("g1"), indent("a")]).toEqual(["0mm", "4mm"]);
  });

  it("draws a done task's bar lighter even when its incoming link does not hold", async () => {
    const t = await made();
    t.session.apply({ t: "schedule", item: "b", set: { start: "2026-11-11", status: "done" } });
    render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    expect(cells("b")[4]).toBe("conflict");
    expect(row("b").querySelector(".print-bar")?.classList.contains("done")).toBe(true);
  });

  it("places bars by percent of the fit span, the group thin, the done bar lighter", async () => {
    const t = await made();
    const view = t.session.view();
    render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    const { first, last } = fitSpan(view);
    const days = last - first + 1;
    const at = (iso: string): string => `${((toDay(iso) - first) / days) * 100}%`;
    const bar = (id: string): HTMLElement => {
      const el = row(id).querySelector(".print-bar, .print-ms");
      if (!(el instanceof HTMLElement)) throw new Error("no bar in " + id);
      return el;
    };
    expect([bar("b").style.left, bar("b").style.width]).toEqual([at("2026-11-16"), `${(2 / days) * 100}%`]);
    expect(bar("a").classList.contains("done")).toBe(true);
    expect(bar("b").classList.contains("done")).toBe(false);
    expect(bar("g1").classList.contains("group")).toBe(true);
    expect([bar("m").classList.contains("print-ms"), bar("m").style.left]).toEqual([true, at("2026-11-20")]);
    expect(Array.from(sheet().querySelectorAll("thead .print-tick")).map((x) => x.textContent)).toEqual(["9 Nov 2026", "16 Nov", "23 Nov"]);
  });

  it("draws the today line only when today is inside the span", async () => {
    const t = await made();
    render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
    expect(sheet().querySelectorAll("tbody .print-today")).toHaveLength(5);
    cleanup();
    const far = await made("2027-06-01");
    render(deviced(<FilteredPrint session={far.session} onDone={() => undefined} />));
    expect(sheet().querySelectorAll(".print-today")).toHaveLength(0);
  });

  it("ends printing on afterprint and stops listening once unmounted", async () => {
    const t = await made();
    const onDone = vi.fn();
    const { unmount } = render(deviced(<FilteredPrint session={t.session} onDone={onDone} />));
    act(() => {
      window.dispatchEvent(new Event("afterprint"));
    });
    expect(onDone).toHaveBeenCalledTimes(1);
    unmount();
    window.dispatchEvent(new Event("afterprint"));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  describe("while a filter is on", () => {
    const printed = async (filter: Partial<PlanFilter>, change: (t: Awaited<ReturnType<typeof made>>) => void = () => undefined) => {
      const t = await made();
      change(t);
      writeFilter(window.localStorage, t.session.view().plan.id, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, ...filter } });
      render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
      return t;
    };
    const subs = (): (string | null)[] => Array.from(sheet().querySelectorAll(".print-sub")).map((p) => p.textContent);
    const ids = (): (string | null)[] => Array.from(sheet().querySelectorAll("tbody tr")).map((r) => r.getAttribute("data-prow"));

    it("prints the tasks that fit with their groups, and names the filter and the count under the title", async () => {
      await printed({ values: [{ f: "kind", v: "task" }, { f: "group", v: "g1" }], only: "open" });
      expect(ids()).toEqual(["g1", "b"]);
      expect(subs()).toEqual(["16 Nov → 17 Nov · printed 9 Nov", "Filter: Show Open · Kind Task · Group Kitchen · 1 of 4 tasks"]);
    });

    it("joins several choices of one part with or, and keeps an undated task", async () => {
      await printed({ values: [{ f: "kind", v: "milestone" }, { f: "group", v: null }] });
      expect([ids(), subs()[1]]).toEqual([["m"], "Filter: Kind Milestone · Group Not in a group · 1 of 4 tasks"]);
      cleanup();
      await printed({ values: [{ f: "kind", v: "task" }, { f: "kind", v: "milestone" }, { f: "group", v: null }] });
      expect([ids(), subs()[1]]).toEqual([["m", "u"], "Filter: Kind Task or Milestone · Group Not in a group · 2 of 4 tasks"]);
    });

    it("names the dates, and prints no range when nothing that fits has dates", async () => {
      await printed({ only: "unscheduled" });
      expect([ids(), subs()]).toEqual([["u"], ["printed 9 Nov", "Filter: Show Unscheduled · 1 of 4 tasks"]]);
      cleanup();
      await printed({ when: "now" });
      expect(subs()[1]).toBe("Filter: Dates Running this week · 1 of 4 tasks");
    });

    it("keeps the scale and the bars of the whole plan", async () => {
      const t = await made();
      render(deviced(<FilteredPrint session={t.session} onDone={() => undefined} />));
      const look = () => {
        const bar = row("b").querySelector(".print-bar");
        if (!(bar instanceof HTMLElement)) throw new Error("no bar");
        return [bar.style.left, bar.style.width, ...Array.from(sheet().querySelectorAll(".print-tick")).map((x) => x.textContent)];
      };
      const all = look();
      cleanup();
      await printed({ only: "open" });
      expect([ids(), look()]).toEqual([["g1", "b", "m", "u"], all]);
    });

    it("counts only the conflicts of the tasks it prints", async () => {
      const early = (t: Awaited<ReturnType<typeof made>>): void => {
        t.session.apply({ t: "schedule", item: "b", set: { start: "2026-11-11" } });
      };
      await printed({ values: [{ f: "kind", v: "milestone" }] }, early);
      expect(subs()[0]).toBe("20 Nov → 20 Nov · printed 9 Nov");
      cleanup();
      await printed({ only: "open" }, early);
      expect(subs()[0]).toBe("11 Nov → 20 Nov · printed 9 Nov · 1 conflict");
    });
  });

  describe("with the choices of the print dialog (round 4)", () => {
    const STEPS: readonly SeedItem[] = [
      { id: "g1", name: "Kitchen", kind: "group" },
      { id: "a", name: "Fit", parent: "g1", start: "2026-11-10", dur: 3 },
      { id: "b", name: "Tile", parent: "g1", start: "2026-11-16", dur: 2, deps: [fs("a", 1)] },
      { id: "m", name: "Gate", kind: "milestone", start: "2026-11-20" },
    ];
    const printed = async (o: Partial<PrintOptions> = {}, collapsed: readonly string[] = []) => {
      const t = await testSession(STEPS, { today: "2026-11-09" });
      sessions.push(t.session);
      render(deviced(<FilteredPrint session={t.session} options={{ ...DEFAULT_PRINT, ...o }} collapsed={new Set(collapsed)} onDone={() => undefined} />));
    };
    const heads = (): string[] => [...sheet().querySelectorAll("thead th:not(.print-chart)")].map((th) => th.textContent ?? "");
    const widths = (): number[] => [...sheet().querySelectorAll<HTMLElement>("thead th")].map((th) => Number.parseFloat(th.style.width));

    it("prints what it printed before, plus the people and long names in full", async () => {
      await printed();
      expect([heads(), sheet().querySelector(".print-one-line"), sheet().querySelectorAll("thead .print-chart").length]).toEqual([["Item", "Assignees", "Start", "End", "Days", "Status", "Waits for"], null, 1]);
    });

    it("prints only the columns that are ticked, the step too, and fills the page with them", async () => {
      await printed({ person: false, dates: false, status: false, waits: false, chart: false });
      expect([heads(), sheet().querySelector(".print-chart"), widths()]).toEqual([["Item"], null, [100]]);
      cleanup();
      await printed({ step: true });
      expect(heads()).toEqual(["Item", "Assignees", "Start", "End", "Days", "Status", "Step", "Waits for"]);
      expect(Math.round(widths().reduce((a, b) => a + b, 0))).toBe(100);
    });

    it("cuts names to one line only when asked to", async () => {
      await printed({ wrap: false });
      expect(sheet().querySelector(".print-body")?.classList.contains("print-one-line")).toBe(true);
    });

    it("turns the page with the choice", async () => {
      await printed({ orientation: "portrait" });
      expect(sheet().querySelector("style")?.textContent).toBe("@page { size: portrait; margin: 12mm; }");
      cleanup();
      await printed();
      expect(sheet().querySelector("style")?.textContent).toBe("@page { size: landscape; margin: 12mm; }");
    });

    it("leaves out what is folded only when asked to, and says so", async () => {
      await printed({}, ["g1"]);
      expect(sheet().querySelectorAll("tbody tr")).toHaveLength(4);
      cleanup();
      await printed({ folded: true }, ["g1"]);
      expect([...sheet().querySelectorAll("tbody tr")].map((r) => r.getAttribute("data-prow"))).toEqual(["g1", "m"]);
      expect([...sheet().querySelectorAll(".print-sub")].map((p) => p.textContent)).toEqual(["10 Nov → 20 Nov · printed 9 Nov", "Without the contents of 1 folded group"]);
    });
  });
});

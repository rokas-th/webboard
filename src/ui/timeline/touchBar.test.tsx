import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refused, type Intent } from "../../actions/intents";
import { toDay, type IsoDate } from "../../domain/dates";
import { liveLinks } from "../../plan/project";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { IPAD, MAC, setPlatform, stubVisualViewport } from "../../test/platform";
import { setScreen } from "../../test/setup";
import { tauri } from "../../test/tauriMock";
import { fs, TEST_PLAN, testSession, type SeedItem, type TestSession } from "../../test/session";
import { shellFor } from "../../test/shell";
import { withSync } from "../../test/withSync";
import { clearToasts } from "../../design/ui/Toast";
import { BLANK_FILTER } from "../filter/filter";
import { BLANK_RECORD, writeFilter } from "../filter/store";
import { useUi, type UiState, type Zoom } from "../state";
import { geometry } from "./geometry";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../state", async (importOriginal) => {
  const m = await importOriginal<typeof import("../state")>();
  return { ...m, useUi: vi.fn(m.useUi) };
});

const sessions: PlanSession[] = [];
const clientHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");

beforeEach(() => {
  window.localStorage.clear();
  Object.defineProperty(HTMLElement.prototype, "clientHeight", {
    configurable: true,
    get(this: HTMLElement) {
      return this.classList.contains("tl-scroll") ? 700 : 0;
    },
  });
});

afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  clearToasts();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  vi.mocked(useUi).mockClear();
  if (clientHeight === undefined) Reflect.deleteProperty(HTMLElement.prototype, "clientHeight");
  else Object.defineProperty(HTMLElement.prototype, "clientHeight", clientHeight);
  await Promise.all(sessions.splice(0).map((s) => s.close()));
  window.localStorage.clear();
});

const SEED: readonly SeedItem[] = [
  { id: "Review", name: "Review", start: "2026-11-09", dur: 3 },
  { id: "Ship", name: "Ship", start: "2026-11-16", dur: 1 },
  { id: "u", name: "u" },
];

const settle = async (): Promise<void> => {
  await act(async () => {
    await new Promise<void>((r) => setTimeout(r, 0));
    await new Promise<void>((r) => setTimeout(r, 0));
  });
};

const shown = async (seed: readonly SeedItem[] = SEED): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  render(withSync(shellFor(t).ui));
  await settle();
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  return t;
};

const uiNow = (): [UiState, (patch: Partial<UiState>) => void] => {
  const results = vi.mocked(useUi).mock.results;
  const r = results[results.length - 1];
  if (r === undefined || r.type !== "return") throw new Error("useUi has not returned");
  return r.value;
};

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const barOf = (id: string): HTMLElement => one(`[data-bar="${id}"]`);
const chart = (): HTMLElement => one(".tl-chart");
const rowY = (id: string): number => parseFloat(barOf(id).style.top) + 9;
const toastTexts = (): (string | null)[] => Array.from(document.querySelectorAll<HTMLElement>(".toasts .toast")).map((e) => e.textContent);

type Kind = "down" | "move" | "up" | "cancel" | "lost";

const touch = (el: Element, kind: Kind, x: number, y: number, pointerId = 1, isPrimary = pointerId === 1): void => {
  const init = { clientX: x, clientY: y, button: 0, pointerId, pointerType: "touch", isPrimary };
  act(() => {
    if (kind === "down") fireEvent.pointerDown(el, init);
    else if (kind === "move") fireEvent.pointerMove(el, init);
    else if (kind === "up") fireEvent.pointerUp(el, init);
    else if (kind === "cancel") fireEvent.pointerCancel(el, init);
    else fireEvent.lostPointerCapture(el, init);
  });
};

const wait = (ms: number): void => {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
};

const touchMove = (el: Element): Event => {
  const e = new Event("touchmove", { bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};

const xOf = (t: TestSession, zoom: Zoom, day: IsoDate): number => geometry(t.session.view(), zoom, 1).x(toDay(day));
const x0 = (t: TestSession): number => xOf(t, "W", "2026-11-09");
const links = (t: TestSession): ReturnType<typeof liveLinks> => liveLinks(t.session.view().plan);

const holdAndDrag = (el: Element, from: number, to: number, y: number, upY = y): void => {
  touch(el, "down", from, y);
  wait(500);
  touch(el, "move", (from + to) / 2, y);
  touch(el, "move", to, upY);
  touch(el, "up", to, upY);
};

describe("a held bar at the edge of the chart", () => {
  const box = (left: number): DOMRect => ({ left, top: 0, right: left + 4000, bottom: 700, width: 4000, height: 700, x: left, y: 0, toJSON: () => ({}) });

  beforeEach(() => {
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList.contains("tl-scroll") ? 1000 : 0;
      },
    });
  });

  afterEach(() => {
    Reflect.deleteProperty(HTMLElement.prototype, "clientWidth");
  });

  it.each<[string, Kind | "escape", boolean]>([
    ["lands where the finger is", "up", true],
    ["Escape lands nothing", "escape", false],
    ["a lost pointer lands nothing", "lost", false],
  ])("scrolls under a still finger; %s", async (_name, end, lands) => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const scroll = one(".tl-scroll");
    act(() => void (scroll.scrollLeft = 0));
    let queued: FrameRequestCallback[] = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((f) => queued.push(f));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => void (queued = []));
    vi.spyOn(chart(), "getBoundingClientRect").mockImplementation(() => box(-scroll.scrollLeft));
    const from = x0(t) + 60;
    const y = rowY("Review");
    touch(barOf("Review"), "down", from, y);
    wait(500);
    touch(barOf("Review"), "move", 990, y);
    Array.from({ length: 11 }, (_, i) => i * 50).forEach((now) => {
      const due = queued;
      queued = [];
      act(() => due.forEach((f) => f(now)));
    });
    const gone = scroll.scrollLeft;
    expect(gone).toBeGreaterThanOrEqual(300);
    expect(document.querySelectorAll(".drop-ghost")).toHaveLength(1);
    if (end === "escape") act(() => void fireEvent.keyDown(window, { key: "Escape" }));
    else touch(barOf("Review"), end, 990, y);
    expect([queued.length, document.querySelectorAll(".drop-ghost").length]).toEqual([0, 0]);
    expect(apply).toHaveBeenCalledTimes(lands ? 1 : 0);
    if (!lands) return;
    const start = t.session.view().derived.start.get("Review");
    if (start === undefined) throw new Error("Review has no start");
    const raw = toDay("2026-11-09") + Math.round((990 + gone - from) / 40);
    expect([start >= raw, start - raw < 3]).toEqual([true, true]);
  });
});

describe("touch on the timeline bars", () => {
  it.each<[string, (t: TestSession) => number, number, Intent]>([
    ["body held, moved 80 px", (t) => x0(t) + 60, 80, { t: "move", items: ["Review"], days: 2 }],
    ["end +80 px", (t) => x0(t) + 115, 80, { t: "resize", item: "Review", dur: 5 }],
    ["start +40 px", (t) => x0(t) + 5, 40, { t: "schedule", item: "Review", set: { start: "2026-11-10", dur: 2 } }],
  ])("%s applies one intent through run", async (_name, at, dx, intent) => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const from = at(t);
    const before = JSON.stringify(t.session.view().plan.items.get("Review"));
    holdAndDrag(barOf("Review"), from, from + dx, rowY("Review"));
    expect(apply.mock.calls).toEqual([[intent]]);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    fireEvent.click(one(".toast-offer .button-small"));
    expect(JSON.stringify(t.session.view().plan.items.get("Review"))).toBe(before);
  });

  it("previews while held, before anything applies", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(500);
    expect(barOf("Review").classList.contains("dragging")).toBe(true);
    touch(barOf("Review"), "move", x0(t) + 140, y);
    expect([...document.querySelectorAll(".drop-ghost")].map((e) => e.textContent)).toEqual(["moves 1"]);
    expect(apply).not.toHaveBeenCalled();
    touch(barOf("Review"), "up", x0(t) + 140, y);
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("links by the link handle onto Ship, without lifting the bar", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const nub = one(".nub", barOf("Review"));
    const y = rowY("Review");
    touch(nub, "down", x0(t) + 140, y);
    wait(500);
    expect(barOf("Review").classList.contains("dragging")).toBe(false);
    touch(nub, "move", x0(t) + 220, y);
    expect(document.querySelectorAll(".tl-links .temp")).toHaveLength(1);
    expect(barOf("Review").classList.contains("dragging")).toBe(false);
    touch(nub, "move", x0(t) + 300, rowY("Ship"));
    touch(nub, "up", x0(t) + 300, rowY("Ship"));
    expect(apply.mock.calls).toEqual([[{ t: "link", from: "Review", to: "Ship", type: "FS", lag: 0 }]]);
    expect([toastTexts().length, document.querySelectorAll(".toast-offer").length]).toEqual([1, 0]);
    expect(document.querySelector(".tl-links .temp")).toBeNull();
  });

  it("hits the end handle 20 px past the drawn end", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const end = x0(t) + 120;
    holdAndDrag(chart(), end + 20, end + 100, rowY("Review"));
    expect(apply.mock.calls).toEqual([[{ t: "resize", item: "Review", dur: 5 }]]);
  });

  it("hits the start handle 20 px before the drawn start of a wide bar", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    holdAndDrag(chart(), x0(t) - 20, x0(t) + 20, rowY("Review"));
    expect(apply.mock.calls).toEqual([[{ t: "schedule", item: "Review", set: { start: "2026-11-10", dur: 2 } }]]);
  });

  it.each<[string, number, number, Intent]>([
    ["at its first pixel moves", 0, 12, { t: "move", items: ["Ship"], days: 2 }],
    ["in the middle moves", 3, 12, { t: "move", items: ["Ship"], days: 2 }],
    ["at its last pixel moves", 5, 12, { t: "move", items: ["Ship"], days: 2 }],
    ["10 px left of its start changes the start", -10, -12, { t: "schedule", item: "Ship", set: { start: "2026-11-13", dur: 2 } }],
    ["10 px right of its end resizes", 16, 12, { t: "resize", item: "Ship", dur: 3 }],
  ])("a hold on a 1-day bar at zoom Q %s", async (_name, at, dx, intent) => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    act(() => uiNow()[1]({ zoom: "Q" }));
    const from = xOf(t, "Q", "2026-11-16") + at;
    expect(parseFloat(barOf("Ship").style.width)).toBe(6);
    holdAndDrag(chart(), from, from + dx, rowY("Ship"));
    expect(apply.mock.calls).toEqual([[intent]]);
  });

  it("a tap on empty chart clears the selection", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    act(() => uiNow()[1]({ selected: "Review" }));
    const y = rowY("Review") + 200;
    touch(chart(), "down", 100, y);
    wait(120);
    touch(chart(), "up", 101, y);
    expect(uiNow()[0].selected).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("a tap on a group's bar selects the group, and a hold on it lifts nothing", async () => {
    const t = await shown([{ id: "g", name: "Site works", kind: "group" }, { id: "Review", name: "Review", parent: "g", start: "2026-11-09", dur: 3 }]);
    const apply = vi.spyOn(t.session, "apply");
    const bar = one('[data-gbar="g"]');
    const x = parseFloat(bar.style.left) + 20;
    touch(bar, "down", x, 17);
    touch(bar, "up", x, 17);
    expect(uiNow()[0].selected).toBe("g");
    holdAndDrag(bar, x, x + 80, 17);
    expect([uiNow()[0].selected, apply.mock.calls, document.querySelector(".drop-ghost")]).toEqual(["g", [], null]);
    touch(chart(), "down", x + 400, 17);
    touch(chart(), "up", x + 400, 17);
    expect(uiNow()[0].selected).toBeNull();
  });

  it("a row a peer trashes during the hold cancels the whole gesture", async () => {
    const t = await shown();
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(chart(), "down", x0(t) + 60, y);
    wait(500);
    expect(barOf("Review").classList.contains("dragging")).toBe(true);
    act(() => {
      peer.session.apply({ t: "trash", items: ["Review"] });
      peer.sync();
    });
    expect(document.querySelector('[data-bar="Review"]')).toBeNull();
    expect(touchMove(chart()).defaultPrevented).toBe(false);
    touch(chart(), "move", x0(t) + 140, y);
    touch(chart(), "up", x0(t) + 140, y);
    expect(apply).not.toHaveBeenCalled();
    expect(toastTexts()).toEqual([]);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(touchMove(chart()).defaultPrevented).toBe(false);
    const ship = xOf(t, "W", "2026-11-16") + 20;
    touch(barOf("Ship"), "down", ship, rowY("Ship"));
    touch(barOf("Ship"), "up", ship + 1, rowY("Ship"));
    expect(uiNow()[0].selected).toBe("Ship");
  });

  it("a new primary touch drops a pointer whose row went away without an up", async () => {
    const t = await shown();
    const peer = await t.peer("iphone");
    sessions.push(peer.session);
    touch(chart(), "down", x0(t) + 60, rowY("Review"), 1);
    act(() => {
      peer.session.apply({ t: "trash", items: ["Review"] });
      peer.sync();
    });
    const ship = xOf(t, "W", "2026-11-16") + 20;
    touch(barOf("Ship"), "down", ship, rowY("Ship"), 2, true);
    touch(barOf("Ship"), "up", ship + 1, rowY("Ship"), 2, true);
    expect(uiNow()[0].selected).toBe("Ship");
  });

  it("a lost pointer capture after pickup cancels like pointercancel", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(chart(), "down", x0(t) + 60, y);
    wait(500);
    touch(chart(), "move", x0(t) + 140, y);
    expect(document.querySelectorAll(".drop-ghost")).toHaveLength(1);
    touch(chart(), "lost", x0(t) + 140, y);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(barOf("Review").classList.contains("dragging")).toBe(false);
    expect(touchMove(chart()).defaultPrevented).toBe(false);
    touch(chart(), "up", x0(t) + 140, y);
    expect(apply).not.toHaveBeenCalled();
  });

  it("switching to read-only mid-hold cancels the gesture", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(chart(), "down", x0(t) + 60, y);
    wait(500);
    touch(chart(), "move", x0(t) + 140, y);
    expect(document.querySelectorAll(".drop-ghost")).toHaveLength(1);
    act(() => t.session.setReadOnly(READ_ONLY));
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(touchMove(chart()).defaultPrevented).toBe(false);
    touch(chart(), "move", x0(t) + 180, y);
    touch(chart(), "up", x0(t) + 180, y);
    expect(apply).not.toHaveBeenCalled();
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(touchMove(chart()).defaultPrevented).toBe(false);
  });

  it("toasts a drop that would close a loop and changes no link", async () => {
    const t = await shown([
      { id: "Review", name: "Review", start: "2026-11-09", dur: 3 },
      { id: "Ship", name: "Ship", start: "2026-11-16", dur: 1, deps: [fs("Review")] },
    ]);
    const apply = vi.spyOn(t.session, "apply");
    const loop: Intent = { t: "link", from: "Ship", to: "Review", type: "FS", lag: 0 };
    const message = ((): string => {
      try {
        t.session.preview(loop);
      } catch (e) {
        if (e instanceof Refused) return e.message;
        throw e;
      }
      throw new Error("expected the loop to be refused");
    })();
    const before = links(t);
    const shipEnd = geometry(t.session.view(), "W", 1).x(toDay("2026-11-16")) + 40;
    holdAndDrag(one(".nub", barOf("Ship")), shipEnd + 20, x0(t) + 60, rowY("Ship"), rowY("Review"));
    expect(apply.mock.calls).toEqual([[loop]]);
    expect(links(t)).toEqual(before);
    expect(toastTexts()).toEqual([message]);
    expect(one('[role="alert"]').className).toBe("toast bad");
  });

  it("drops nothing on pointercancel after pickup and leaves the bar where it was", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const left = barOf("Review").style.left;
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(500);
    touch(barOf("Review"), "move", x0(t) + 140, y);
    expect(document.querySelectorAll(".drop-ghost")).toHaveLength(1);
    touch(barOf("Review"), "cancel", x0(t) + 140, y);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(barOf("Review").classList.contains("dragging")).toBe(false);
    expect(barOf("Review").style.left).toBe(left);
    touch(barOf("Review"), "up", x0(t) + 140, y);
    expect(apply).not.toHaveBeenCalled();
    expect(toastTexts()).toEqual([]);
  });

  it("a tap selects and applies nothing", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(120);
    touch(barOf("Review"), "up", x0(t) + 62, y);
    expect(uiNow()[0].selected).toBe("Review");
    expect(apply).not.toHaveBeenCalled();
  });

  it("a scroll swipe across a bar does nothing", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    touch(barOf("Review"), "move", x0(t) + 90, y);
    wait(600);
    touch(barOf("Review"), "move", x0(t) + 200, y);
    touch(barOf("Review"), "up", x0(t) + 200, y);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    expect(uiNow()[0].selected).toBeNull();
    expect(apply).not.toHaveBeenCalled();
  });

  it("a pinch out zooms M to 2W at 1.4 and back as the fingers close, M to W at 1.96 in one move, and back in one move, and applies nothing", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    act(() => uiNow()[1]({ zoom: "M" }));
    const y = rowY("Review") + 200;
    touch(chart(), "down", 100, y, 1);
    touch(chart(), "down", 200, y, 2);
    touch(chart(), "move", 239, y, 2);
    expect(uiNow()[0].zoom).toBe("M");
    touch(chart(), "move", 240, y, 2);
    expect(uiNow()[0].zoom).toBe("2W");
    touch(chart(), "move", 200, y, 2);
    expect(uiNow()[0].zoom).toBe("M");
    touch(chart(), "move", 296, y, 2);
    expect(uiNow()[0].zoom).toBe("W");
    touch(chart(), "up", 296, y, 2);
    touch(chart(), "up", 100, y, 1);
    expect(uiNow()[0].zoom).toBe("W");
    touch(chart(), "down", 100, y, 1);
    touch(chart(), "down", 200, y, 2);
    touch(chart(), "move", 100 + 100 / 1.96, y, 2);
    touch(chart(), "up", 151, y, 2);
    touch(chart(), "up", 100, y, 1);
    expect(uiNow()[0].zoom).toBe("M");
    expect(apply).not.toHaveBeenCalled();
  });

  it("a pinch keeps the date under the middle of the two fingers in place", async () => {
    const t = await shown();
    act(() => uiNow()[1]({ zoom: "M" }));
    const scroll = one(".tl-scroll");
    const grid = 300;
    vi.spyOn(chart(), "getBoundingClientRect").mockImplementation(() => {
      const left = grid - scroll.scrollLeft;
      return { left, top: 0, right: left + 4000, bottom: 700, width: 4000, height: 700, x: left, y: 0, toJSON: () => ({}) };
    });
    act(() => {
      scroll.scrollLeft = 1000;
      fireEvent.scroll(scroll);
    });
    const y = rowY("Review") + 200;
    touch(chart(), "down", 700, y, 1);
    touch(chart(), "down", 800, y, 2);
    touch(chart(), "move", 840, y, 2);
    expect(uiNow()[0].zoom).toBe("2W");
    const a = geometry(t.session.view(), "M", 1);
    const b = geometry(t.session.view(), "2W", 1);
    const at = (700 + 840) / 2 - grid;
    const day = a.origin + (1000 + at) / a.ppd;
    expect(scroll.scrollLeft).toBe(Math.round((day - b.origin) * b.ppd - at));
    touch(chart(), "up", 840, y, 2);
    touch(chart(), "up", 700, y, 1);
  });

  it("a pinch out at fit zooms to the next fixed zoom wider than the fit", async () => {
    await shown();
    act(() => uiNow()[1]({ zoom: "F" }));
    const y = rowY("Review") + 200;
    touch(chart(), "down", 100, y, 1);
    touch(chart(), "down", 200, y, 2);
    touch(chart(), "move", 260, y, 2);
    touch(chart(), "up", 260, y, 2);
    touch(chart(), "up", 100, y, 1);
    expect(uiNow()[0].zoom).toBe("Y");
  });

  it.each(["Y", "M"] as const)("opens the menu of a bar held and lifted inside the slop at zoom %s, and moves it once the finger went further", async (zoom) => {
    const t = await shown();
    act(() => uiNow()[1]({ zoom }));
    const bar = barOf("Review");
    const x = parseFloat(bar.style.left) + parseFloat(bar.style.width) / 2;
    const y = rowY("Review");
    const before = t.session.view().plan;
    touch(bar, "down", x, y);
    wait(500);
    touch(bar, "move", x + 8, y);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    touch(bar, "up", x + 9, y);
    expect([document.querySelector(".context-menu-row")?.textContent, t.session.view().plan === before]).toEqual(["Open", true]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    touch(bar, "down", x, y);
    wait(500);
    touch(bar, "move", x + 60, y);
    touch(bar, "up", x + 60, y);
    expect([document.querySelector(".context-menu-row"), t.session.view().plan === before]).toEqual([null, false]);
  });

  it("touchmove is prevented only during a pickup", async () => {
    const t = await shown();
    const y = rowY("Review");
    const bar = barOf("Review");
    touch(bar, "down", x0(t) + 60, y);
    expect(touchMove(bar).defaultPrevented).toBe(false);
    wait(500);
    expect(touchMove(bar).defaultPrevented).toBe(true);
    touch(bar, "up", x0(t) + 60, y);
    expect(touchMove(bar).defaultPrevented).toBe(false);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    touch(bar, "down", x0(t) + 60, y);
    wait(500);
    expect(touchMove(bar).defaultPrevented).toBe(true);
    touch(bar, "cancel", x0(t) + 60, y);
    expect(touchMove(bar).defaultPrevented).toBe(false);
  });

  it("offers taps, pinch and the menu of a hold but no pickup while read-only", async () => {
    const t = await testSession(SEED);
    sessions.push(t.session);
    act(() => t.session.setReadOnly(READ_ONLY));
    render(withSync(shellFor(t).ui));
    await settle();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const apply = vi.spyOn(t.session, "apply");
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(800);
    expect(touchMove(barOf("Review")).defaultPrevented).toBe(true);
    touch(barOf("Review"), "up", x0(t) + 61, y);
    expect([uiNow()[0].selected, [...document.querySelectorAll(".context-menu-row")].map((r) => r.textContent)]).toEqual(["Review", ["Open"]]);
    expect([document.querySelector(".drop-ghost"), touchMove(barOf("Review")).defaultPrevented]).toEqual([null, false]);
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    touch(chart(), "down", 100, y, 1);
    touch(chart(), "down", 200, y, 2);
    touch(chart(), "move", 160, y, 2);
    expect(uiNow()[0].zoom).toBe("2W");
    expect(apply).not.toHaveBeenCalled();
  });

  it("mouse keeps Phase 4's behaviour", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const init = { button: 0, pointerId: 1, pointerType: "mouse" };
    act(() => {
      fireEvent.pointerDown(barOf("Review"), { ...init, clientX: 0, clientY: 0 });
    });
    act(() => {
      fireEvent.pointerMove(barOf("Review"), { ...init, clientX: 80, clientY: 0 });
    });
    expect(barOf("Review").classList.contains("dragging")).toBe(true);
    act(() => {
      fireEvent.pointerUp(barOf("Review"), { ...init, clientX: 80, clientY: 0 });
    });
    expect(apply.mock.calls).toEqual([[{ t: "move", items: ["Review"], days: 2 }]]);
  });
});

describe("touch on tasks a filter sets aside", () => {
  const dimShip = (): void =>
    act(() => writeFilter(window.localStorage, TEST_PLAN, { ...BLANK_RECORD, filter: { ...BLANK_FILTER, only: "soon" }, others: "dim" }));
  const FAR: readonly SeedItem[] = [
    { id: "Review", name: "Review", start: "2026-11-09", dur: 3 },
    { id: "Ship", name: "Ship", start: "2026-12-14", dur: 1 },
  ];
  const aside = (): HTMLElement => one('.bar[data-aside="Ship"]');
  const at = (el: HTMLElement): { x: number; y: number } => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top) + 9 });

  it("a tap on such a bar, or just beside it, keeps the selection, and one on empty ground lets go", async () => {
    await shown(FAR);
    dimShip();
    act(() => uiNow()[1]({ selected: "Review" }));
    const { x, y } = at(aside());
    touch(aside(), "down", x + 2, y);
    touch(aside(), "up", x + 2, y);
    expect(uiNow()[0].selected).toBe("Review");
    touch(chart(), "down", x - 12, y);
    touch(chart(), "up", x - 12, y);
    expect(uiNow()[0].selected).toBe("Review");
    touch(chart(), "down", x - 200, y);
    touch(chart(), "up", x - 200, y);
    expect(uiNow()[0].selected).toBeNull();
  });

  it("a hold lifts nothing, and a link let go on its row links nothing", async () => {
    const t = await shown(FAR);
    dimShip();
    const { x, y } = at(aside());
    touch(aside(), "down", x + 2, y);
    wait(800);
    touch(aside(), "move", x + 90, y);
    expect(document.querySelector(".drop-ghost")).toBeNull();
    touch(aside(), "up", x + 90, y);
    const apply = vi.spyOn(t.session, "apply");
    const nub = one(".nub", barOf("Review"));
    touch(nub, "down", 300, rowY("Review"));
    touch(chart(), "move", 340, y);
    touch(chart(), "up", x + 2, y);
    expect(apply).not.toHaveBeenCalled();
  });
});

describe("touch while selecting", () => {
  const tapBar = (id: string): void => {
    const x = parseFloat(barOf(id).style.left) + 4;
    touch(barOf(id), "down", x, rowY(id));
    touch(barOf(id), "up", x, rowY(id));
  };

  const tapBlank = (): void => {
    touch(chart(), "down", 5, 600);
    touch(chart(), "up", 5, 600);
  };

  const picked = (): string[] => [...uiNow()[0].picked].sort();

  it("a tap on a bar toggles it, and a blank tap changes nothing", async () => {
    await shown();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    tapBar("Review");
    tapBar("Ship");
    expect([picked(), uiNow()[0].dialog]).toEqual([["Review", "Ship"], null]);
    tapBar("Review");
    tapBlank();
    expect([picked(), uiNow()[0].selecting]).toEqual([["Ship"], true]);
  });

  it("a blank tap ends a set outside select mode", async () => {
    await shown();
    act(() => uiNow()[1]({ picked: new Set(["Review", "Ship"]), pickAnchor: "Ship" }));
    expect(picked()).toEqual(["Review", "Ship"]);
    tapBlank();
    expect(picked()).toEqual([]);
  });

  it("a held picked bar takes the whole set with it, and an unpicked one goes alone", async () => {
    const t = await shown();
    fireEvent.click(screen.getByRole("button", { name: "Select" }));
    tapBar("Review");
    tapBar("Ship");
    const apply = vi.spyOn(t.session, "apply");
    holdAndDrag(barOf("Review"), x0(t) + 60, x0(t) + 100, rowY("Review"));
    expect(apply.mock.calls).toEqual([[{ t: "move", items: ["Review", "Ship"], days: 1 }]]);
    expect(picked()).toEqual(["Review", "Ship"]);
    tapBar("Ship");
    apply.mockClear();
    holdAndDrag(barOf("Ship"), x0(t) + 60, x0(t) + 100, rowY("Ship"));
    expect(apply.mock.calls).toEqual([[{ t: "move", items: ["Ship"], days: 1 }]]);
    expect(picked()).toEqual(["Review"]);
  });
});

describe("touch in the Shell (iPad)", () => {
  const tap = (el: Element, moved: number): void => {
    touch(el, "down", 10, 10);
    touch(el, "up", 10 + moved, 10);
    act(() => {
      fireEvent.click(el);
    });
  };

  const panelTitle = (root: ParentNode = document): string | null => {
    const input = root.querySelector(".panel .title-input");
    return input instanceof HTMLInputElement ? input.value : null;
  };

  it("tray chip: a touch drag onto the chart schedules nothing", async () => {
    setScreen(1366, 1024);
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    vi.spyOn(document, "elementFromPoint").mockReturnValue(chart());
    const chip = one('[data-chip="u"]');
    touch(chip, "down", 0, 0);
    wait(600);
    touch(chip, "move", 100, 0);
    touch(chip, "move", 200, 0);
    expect(document.querySelector(".drag-ghost")).toBeNull();
    touch(chip, "up", 200, 0);
    expect(apply).toHaveBeenCalledTimes(0);
    expect(toastTexts()).toEqual([]);
  });

  it("taps open items: List row, Board card and tray chip (refinement 48)", async () => {
    setScreen(1366, 1024);
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    expect(document.documentElement.dataset.form).toBe("full");
    act(() => uiNow()[1]({ view: "list" }));
    tap(one('[data-lrow="Review"]'), 2);
    expect(uiNow()[0].selected).toBe("Review");
    expect(panelTitle()).toBe("Review");
    act(() => uiNow()[1]({ selected: null, view: "board" }));
    tap(one('[data-card="Review"]'), 2);
    expect(uiNow()[0].selected).toBe("Review");
    expect(panelTitle()).toBe("Review");
    act(() => uiNow()[1]({ selected: null, view: "timeline" }));
    tap(one('[data-chip="u"]'), 2);
    expect(uiNow()[0].selected).toBe("u");
    expect(panelTitle()).toBe("u");
    act(() => uiNow()[1]({ selected: null, view: "board" }));
    tap(one('[data-card="Review"]'), 6);
    expect(uiNow()[0].selected).toBeNull();
    act(() => setScreen(820, 1180));
    expect(document.documentElement.dataset.form).toBe("compact");
    act(() => uiNow()[1]({ view: "list" }));
    tap(one('[data-lrow="Review"]'), 2);
    expect(uiNow()[0].selected).toBe("Review");
    expect(panelTitle(screen.getByRole("dialog", { name: "Review" }))).toBe("Review");
    expect(apply).toHaveBeenCalledTimes(0);
  });
});

describe("haptics on the timeline", () => {
  const haptics = (from: number): unknown[] => tauri.calls.slice(from).filter((c) => c.cmd === "haptic").map((c) => c.args);

  afterEach(() => setPlatform(MAC));

  it("on iOS a pickup plays medium once and a drop that applies plays light once", async () => {
    setPlatform(IPAD);
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const from = tauri.calls.length;
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(500);
    expect(haptics(from)).toEqual([{ kind: "medium" }]);
    touch(barOf("Review"), "move", x0(t) + 100, y);
    touch(barOf("Review"), "move", x0(t) + 140, y);
    expect(haptics(from)).toEqual([{ kind: "medium" }]);
    touch(barOf("Review"), "up", x0(t) + 140, y);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(haptics(from)).toEqual([{ kind: "medium" }, { kind: "light" }]);
  });

  it("on iOS a hold that opens the menu and a cancelled one play only the pickup", async () => {
    setPlatform(IPAD);
    const unstub = stubVisualViewport();
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const from = tauri.calls.length;
    const y = rowY("Review");
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(500);
    touch(barOf("Review"), "up", x0(t) + 60, y);
    await act(async () => {
      for (let i = 0; i < 10; i += 1) await Promise.resolve();
    });
    expect(tauri.calls.filter((c) => c.cmd === "menu_show")).toHaveLength(1);
    touch(barOf("Review"), "down", x0(t) + 60, y);
    wait(500);
    touch(barOf("Review"), "move", x0(t) + 140, y);
    touch(barOf("Review"), "cancel", x0(t) + 140, y);
    expect(apply).not.toHaveBeenCalled();
    expect(haptics(from)).toEqual([{ kind: "medium" }, { kind: "medium" }]);
    unstub();
  });

  it("on iOS a refused drop plays the pickup and the error toast's haptic, and no light", async () => {
    setPlatform(IPAD);
    const t = await shown([
      { id: "Review", name: "Review", start: "2026-11-09", dur: 3 },
      { id: "Ship", name: "Ship", start: "2026-11-16", dur: 1, deps: [fs("Review")] },
    ]);
    const apply = vi.spyOn(t.session, "apply");
    const from = tauri.calls.length;
    const shipEnd = geometry(t.session.view(), "W", 1).x(toDay("2026-11-16")) + 40;
    holdAndDrag(one(".nub", barOf("Ship")), shipEnd + 20, x0(t) + 60, rowY("Ship"), rowY("Review"));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(one('[role="alert"]').className).toBe("toast bad");
    expect(haptics(from)).toEqual([{ kind: "medium" }, { kind: "error" }]);
  });

  it("on iOS a drop on a read-only session plays no light", async () => {
    setPlatform(IPAD);
    const t = await shown();
    vi.spyOn(t.session, "readOnlyReason", "get").mockReturnValue(READ_ONLY);
    const from = tauri.calls.length;
    holdAndDrag(barOf("Review"), x0(t) + 60, x0(t) + 140, rowY("Review"));
    expect(toastTexts()).toEqual([READ_ONLY]);
    expect(haptics(from)).toEqual([{ kind: "medium" }, { kind: "error" }]);
  });

  it("on iOS a tap plays nothing", async () => {
    setPlatform(IPAD);
    const t = await shown();
    const from = tauri.calls.length;
    touch(barOf("Review"), "down", x0(t) + 60, rowY("Review"));
    wait(120);
    touch(barOf("Review"), "up", x0(t) + 61, rowY("Review"));
    expect(haptics(from)).toEqual([]);
  });

  it("on macOS a touch pickup and drop send no haptic", async () => {
    const t = await shown();
    const apply = vi.spyOn(t.session, "apply");
    const from = tauri.calls.length;
    holdAndDrag(barOf("Review"), x0(t) + 60, x0(t) + 140, rowY("Review"));
    expect(apply).toHaveBeenCalledTimes(1);
    expect(haptics(from)).toEqual([]);
  });
});

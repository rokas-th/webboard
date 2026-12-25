import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Refused } from "../../actions/intents";
import { liveLinks } from "../../plan/project";
import type { PlanSession } from "../../store/session";
import { IPHONE, MAC, setPlatform } from "../../test/platform";
import { fs, testSession, type SeedItem, type TestSession } from "../../test/session";
import { themed } from "../../test/theme";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { DetailContext, type DetailApi } from "../detail/DetailContext";
import { ItemModal } from "../detail/ItemModal";
import { ItemSheet } from "../phone/ItemSheet";
import { OpenChoice } from "../run";
import { UiContext, type UiState } from "../state";
import { ItemPanel } from "./ItemPanel";
import { linkFinder, PICKER_LIMIT } from "./linkCandidates";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));

const sessions: PlanSession[] = [];

afterEach(async () => {
  cleanup();
  clearToasts();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const UI: UiState = {
  plan: null,
  view: "timeline",
  zoom: "W",
  fitPpd: null,
  selected: null,
  collapsed: new Set(),
  baseline: null,
  dialog: null,
  review: null,
  reveal: null,
  follow: null,
  naming: null,
  settings: null,
  settingsRow: null,
  settingsRoot: false,
  syncPane: null,
  sidebarOpen: true,
  sidebarWidth: null,
  query: "",
  searchAsk: 0,
  columnsAsk: 0,
  rowAsk: null,
};

const SEED: readonly SeedItem[] = [
  { id: "g", name: "Workshop", kind: "group" },
  { id: "gg", name: "Lathe", kind: "group", parent: "g" },
  { id: "cut", name: "Cut the blanks", parent: "gg", start: "2026-11-09", dur: 5 },
  { id: "oil", name: "Oil the spindle", parent: "g", start: "2026-11-09", dur: 3 },
  { id: "turn", name: "Turn the bowls", start: "2026-11-16", dur: 2, deps: [fs("cut"), fs("oil")] },
  { id: "sand", name: "Sand the bowls", start: "2026-11-18", dur: 2, deps: [fs("turn")] },
  { id: "fair", name: "Craft fair", start: "2026-12-01", dur: 1 },
  { id: "idea", name: "Glaze test", horizon: "next" },
];

const made = async (seed: readonly SeedItem[] = SEED): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return t;
};

const show = (t: TestSession, item: string, o: { readOnly?: boolean; frame?: "dialog" | "sheet" } = {}): void => {
  render(
    themed(
      <OpenChoice.Provider value={vi.fn()}>
        <UiContext.Provider value={{ ui: { ...UI, selected: item }, setUi: vi.fn() }}>
          <ItemPanel session={t.session} item={item} local="Mac" command readOnly={o.readOnly ?? false} frame={o.frame ?? "dialog"} naming={false} onNamed={() => undefined} />
          <Toasts />
        </UiContext.Provider>
      </OpenChoice.Provider>,
    ),
  );
};

const one = (sel: string, root: ParentNode = document): HTMLElement => {
  const el = root.querySelector(sel);
  if (!(el instanceof HTMLElement)) throw new Error("no " + sel);
  return el;
};

const texts = (sel: string, root: ParentNode = document): (string | null)[] => [...root.querySelectorAll(sel)].map((e) => e.textContent);

const press = (name: string | RegExp): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

const links = (t: TestSession): string[] =>
  liveLinks(t.session.view().plan)
    .map((l) => `${l.from}>${l.to} ${l.type}${l.lag}`)
    .sort();

const why = (): string | null => one(".why-text").textContent;

const dialog = (): HTMLElement => screen.getByRole("dialog");

const field = (): HTMLElement => within(dialog()).getByRole("combobox", { name: "Task name" });

const type = (text: string): void => {
  fireEvent.change(field(), { target: { value: text } });
};

const optionRows = (): (string | null)[][] => within(dialog()).queryAllByRole("option").map((o) => [...texts("span", o), o.getAttribute("aria-disabled")]);

const active = (): string | null | undefined => document.getElementById(field().getAttribute("aria-activedescendant") ?? "")?.querySelector(".link-option-name")?.textContent;

describe("the two lists", () => {
  it("says each link as a sentence with the group path and marks the one that holds the date", async () => {
    show(await made(), "turn");
    expect(texts('[data-links="waits"] .link-text')).toEqual([
      "Cut the blanksWorkshop › LatheThis starts after it finishes.holds the date",
      "Oil the spindleWorkshopThis starts after it finishes.leaves 2 working days of room",
    ]);
    expect(texts('[data-links="blocks"] .link-text')).toEqual(["Sand the bowlsIt starts after this finishes."]);
  });

  it("shows the empty sentences", async () => {
    show(await made(), "fair");
    expect([texts('[data-links="waits"]'), texts('[data-links="blocks"]'), why()]).toEqual([
      ["Nothing. This task starts when you put it."],
      ["Nothing waits for this task."],
      "Nothing. This task starts when you put it.",
    ]);
  });

  it("edits the same link from Blocks as from Waits for", async () => {
    const t = await made();
    show(t, "turn");
    fireEvent.click(one('[data-succ="sand"] button.link-text'));
    fireEvent.click(screen.getByRole("radio", { name: /^Start together/ }));
    press("One working day more");
    expect(links(t)).toEqual(["cut>turn FS0", "oil>turn FS0", "turn>sand SS1"]);
    expect(one('[data-succ="sand"] .link-sentence').textContent).toBe("It starts 1 working day after this starts.");
    cleanup();
    show(t, "sand");
    expect(one('[data-dep="turn"] .link-sentence').textContent).toBe("This starts 1 working day after it starts.");
  });

  it("removes a link from Blocks and keeps the focus in that list", async () => {
    const t = await made();
    show(t, "turn");
    press("Unlink “Sand the bowls”");
    expect(links(t)).toEqual(["cut>turn FS0", "oil>turn FS0"]);
    expect(document.activeElement?.textContent).toBe("+ This blocks…");
  });
});

describe("the kind cards", () => {
  it("is one tab stop whose arrows move the choice and wrap", async () => {
    const t = await made();
    show(t, "sand");
    fireEvent.click(one('[data-dep="turn"] button.link-text'));
    const state = (): unknown[] => screen.getAllByRole("radio").map((r) => [r.dataset.kind, r.getAttribute("aria-checked"), r.tabIndex, r.querySelector(".kind-tick") !== null]);
    expect(state()).toEqual([
      ["FS", "true", 0, true],
      ["SS", "false", -1, false],
      ["FF", "false", -1, false],
      ["SF", "false", -1, false],
    ]);
    expect(fireEvent.keyDown(screen.getByRole("radio", { checked: true }), { key: "ArrowLeft" })).toBe(false);
    expect([links(t)[2], document.activeElement?.getAttribute("data-kind"), screen.getByRole("radio", { checked: true }).dataset.kind]).toEqual(["turn>sand SF0", "SF", "SF"]);
    fireEvent.keyDown(screen.getByRole("radio", { checked: true }), { key: "ArrowDown" });
    expect(links(t)[2]).toBe("turn>sand FS0");
  });
});

describe("a refused change of kind", () => {
  const refused = async (): Promise<void> => {
    const t = await made();
    show(t, "sand");
    fireEvent.click(one('[data-dep="turn"] button.link-text'));
    vi.spyOn(t.session, "apply").mockImplementation(() => {
      throw new Refused("Not now.");
    });
    screen.getByRole("radio", { checked: true }).focus();
  };
  const state = (): unknown[] => [document.querySelector(".toast")?.textContent, document.activeElement?.getAttribute("data-kind"), screen.getByRole("radio", { checked: true }).dataset.kind];

  it("leaves the focus on the checked card after an arrow", async () => {
    await refused();
    fireEvent.keyDown(screen.getByRole("radio", { checked: true }), { key: "ArrowRight" });
    expect(state()).toEqual([expect.stringContaining("Not now."), "FS", "FS"]);
  });

  it("returns the focus to the checked card after a click", async () => {
    await refused();
    const card = screen.getByRole("radio", { name: /^Finish together/ });
    card.focus();
    fireEvent.click(card);
    expect(state()).toEqual([expect.stringContaining("Not now."), "FS", "FS"]);
  });
});

describe("the picker over an open item", () => {
  beforeEach(() => setPlatform(IPHONE));
  afterEach(() => setPlatform(MAC));

  const over = (t: TestSession, kind: "modal" | "sheet") => {
    const step = vi.fn<(by: 1 | -1) => void>();
    const onRename = vi.fn<() => void>();
    const onClose = vi.fn<() => void>();
    const api: DetailApi = { press: vi.fn(), step, promote: vi.fn(), rename: vi.fn(), order: ["turn", "sand"] };
    const common = { session: t.session, item: "turn", local: "Mac", naming: false, onNamed: vi.fn(), onClose };
    render(
      themed(
        <OpenChoice.Provider value={vi.fn()}>
          <UiContext.Provider value={{ ui: { ...UI, selected: "turn" }, setUi: vi.fn() }}>
            <DetailContext.Provider value={api}>
              {kind === "modal" ? <ItemModal {...common} command readOnly={false} memo={null} onRename={onRename} /> : <ItemSheet {...common} />}
            </DetailContext.Provider>
          </UiContext.Provider>
        </OpenChoice.Provider>,
      ),
    );
    press("+ This waits for…");
    const picker = one('[aria-label="This waits for…"][aria-modal="true"]');
    const option = (): string | null => one(".link-option.on .link-option-name").textContent;
    const behind = (): unknown[] => [step.mock.calls, onRename.mock.calls, onClose.mock.calls, document.querySelector(".sheet[data-detent]")?.getAttribute("data-detent")];
    return { picker, option, behind };
  };

  describe.each(["modal", "sheet"] as const)("in the %s", (kind) => {
    const untouched = [[], [], [], kind === "sheet" ? "medium" : undefined];

    it("starts with the focus on its own frame", async () => {
      const { picker } = over(await made(), kind);
      expect(document.activeElement).toBe(picker);
    });

    it.each(["ArrowDown", "ArrowUp", "j", "k", " ", "Enter"])("keeps %j from what is behind it", async (key) => {
      const { picker, behind } = over(await made(), kind);
      fireEvent.keyDown(picker, { key });
      expect(behind()).toEqual(untouched);
    });

    it("moves with the arrows, picks with Enter, and closes alone on Escape", async () => {
      const t = await made();
      const { picker, option, behind } = over(t, kind);
      fireEvent.keyDown(picker, { key: "ArrowDown" });
      expect(option()).toBe("Glaze test");
      fireEvent.keyDown(picker, { key: "ArrowUp" });
      expect(option()).toBe("Craft fair");
      fireEvent.keyDown(within(picker).getByRole("button", { name: "Close" }), { key: "Enter" });
      expect(links(t)).toHaveLength(3);
      fireEvent.keyDown(picker, { key: "Enter" });
      expect(links(t)).toContain("fair>turn FS0");
      press("+ This waits for…");
      fireEvent.keyDown(one('[aria-label="This waits for…"][aria-modal="true"]'), { key: "Escape" });
      expect([document.querySelector(".link-picker"), behind()]).toEqual([null, untouched]);
    });
  });
});

describe("the picker", () => {
  it("lists every item with its group path, and disables what the rules refuse with the rule's own reason", async () => {
    show(await made(), "turn");
    press("+ This waits for…");
    expect(optionRows()).toEqual([
      ["Workshop", "Groups take no dependencies; link the tasks inside them.", "true"],
      ["Lathe", "Workshop", "Groups take no dependencies; link the tasks inside them.", "true"],
      ["Cut the blanks", "Workshop › Lathe", "Already linked.", "true"],
      ["Oil the spindle", "Workshop", "Already linked.", "true"],
      ["Turn the bowls", "An item cannot depend on itself.", "true"],
      ["Sand the bowls", "This link would close a loop: “Sand the bowls” → “Turn the bowls” → “Sand the bowls”.", "true"],
      ["Craft fair", "false"],
      ["Glaze test", "false"],
    ]);
    fireEvent.click(one('[data-candidate="sand"]'));
    expect([dialog().getAttribute("aria-label"), document.querySelectorAll(".toast").length]).toEqual(["This waits for…", 0]);
  });

  it("gives the intent's own refusals", async () => {
    const t = await made();
    const find = linkFinder(t.session.view().plan, "waits", "turn");
    const reason = (id: string): string | null | undefined => find("").shown.find((c) => c.id === id)?.refusal;
    const refused = (from: string): string => {
      try {
        t.session.apply({ t: "link", from, to: "turn", type: "FS", lag: 0 });
      } catch (e) {
        if (e instanceof Error) return e.message;
      }
      throw new Error(`${from} was not refused`);
    };
    expect(["g", "turn", "sand"].map(reason)).toEqual(["g", "turn", "sand"].map(refused));
  });

  it("filters by name, picks with the keyboard and opens the new link", async () => {
    const t = await made();
    show(t, "turn");
    press("+ This waits for…");
    expect(active()).toBe("Craft fair");
    type("BOWL");
    expect(optionRows().map((r) => r[0])).toEqual(["Turn the bowls", "Sand the bowls"]);
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(links(t)).toHaveLength(3);
    type("t");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    expect(active()).toBe("Craft fair");
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(active()).toBe("Glaze test");
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(links(t)).toContain("idea>turn FS0");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(one('[data-dep="idea"] button.link-text').getAttribute("aria-expanded")).toBe("true");
    expect(one('[data-dep="idea"] .link-badge').textContent).toBe("has no dates yet, does not count");
  });

  it("writes the link the other way round from + This blocks…", async () => {
    const t = await made();
    show(t, "turn");
    press("+ This blocks…");
    fireEvent.click(one('[data-candidate="fair"]'));
    expect(links(t)).toContain("turn>fair FS0");
  });

  it("says when no name fits, and closes with Escape and with its close button", async () => {
    show(await made(), "turn", { frame: "sheet" });
    press("+ This waits for…");
    expect(document.querySelector('.sheet[data-sheet="link-picker"]')).not.toBeNull();
    type("zzz");
    expect([optionRows(), within(dialog()).getByRole("status").textContent]).toEqual([[], "No task with that name."]);
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    press("+ This waits for…");
    fireEvent.click(one(".sheet-close", dialog()));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("caps a list of thousands and says how many are left", async () => {
    const many = Array.from({ length: 3000 }, (_, i): SeedItem => ({ id: `n${i}`, name: `Step ${i}`, start: "2026-11-09", dur: 1 }));
    show(await made(many), "n0");
    press("+ This waits for…");
    expect([optionRows().length, within(dialog()).getByRole("status").textContent]).toEqual([PICKER_LIMIT, "2,960 more, keep typing"]);
    type("step 2999");
    expect([optionRows().map((r) => r[0]), within(dialog()).getByRole("status").textContent]).toEqual([["Step 2999"], ""]);
  });
});

describe("why it starts where it starts", () => {
  it("names the holder, and follows the plan as links change", async () => {
    const t = await made();
    show(t, "turn");
    expect(why()).toBe("Starts Mon 16 Nov because “Cut the blanks” finishes Fri 13 Nov.");
    expect(texts("[data-why-row]")).toEqual(["Cut the blanksholds the date", "Oil the spindleleaves 2 working days of room", "Turn the bowlsMon 16 Nov"]);
    act(() => {
      t.session.apply({ t: "unlink", link: "cut>turn" });
    });
    expect(why()).toBe("Starts Mon 16 Nov, where it was put. Its links allow Thu 12 Nov, 2 working days earlier.");
    expect(texts('[data-dep="oil"] .link-badge')).toEqual(["leaves 2 working days of room"]);
  });

  it("draws the waiting days", async () => {
    const t = await made();
    show(t, "sand");
    expect(document.querySelector('[data-line="wait"]')).toBeNull();
    fireEvent.click(one('[data-dep="turn"] button.link-text'));
    press("One working day more");
    expect(document.querySelector('[data-line="wait"]')).not.toBeNull();
    expect(why()).toBe("Starts Thu 19 Nov because “Turn the bowls” finishes Tue 17 Nov and this starts 1 working day after that.");
  });

  it("says why the only link does not count", async () => {
    const undated = await made([{ id: "u", name: "Glaze test", horizon: "next" }, { id: "s", name: "Fire the kiln", start: "2026-11-16", dur: 1, deps: [fs("u")] }]);
    show(undated, "s");
    expect([why(), document.querySelector(".why-picture")]).toEqual(["No link holds the date: “Glaze test” has no dates yet.", null]);
  });

  it("leaves out a link from inside a trashed group", async () => {
    const t = await made([
      { id: "g", name: "Workshop", kind: "group" },
      { id: "cut", name: "Cut the blanks", parent: "g", start: "2026-11-09", dur: 5 },
      { id: "turn", name: "Turn the bowls", start: "2026-11-16", dur: 2, deps: [fs("cut")] },
    ]);
    t.session.apply({ t: "trash", items: ["g"] });
    show(t, "turn");
    expect([texts('[data-links="waits"]'), why()]).toEqual([["Nothing. This task starts when you put it."], "Nothing. This task starts when you put it."]);
  });

  it("is left out for an item without dates", async () => {
    show(await made(), "idea");
    expect(document.querySelector(".why-text")).toBeNull();
  });

  it("stays readable and offers no edit in a read-only plan", async () => {
    show(await made(), "turn", { readOnly: true });
    expect(texts('[data-links="blocks"] .link-sentence')).toEqual(["It starts after this finishes."]);
    expect(document.querySelectorAll("[data-links] button, .link-add")).toHaveLength(0);
    expect(why()).toBe("Starts Mon 16 Nov because “Cut the blanks” finishes Fri 13 Nov.");
  });
});

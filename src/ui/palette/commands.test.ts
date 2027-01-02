import { afterEach, describe, expect, it, vi } from "vitest";
import type { Intent } from "../../actions/intents";
import { childrenOf } from "../../plan/project";
import { AppError } from "../../services/ipc";
import type { Registry } from "../../store/registry";
import { READ_ONLY, type PlanSession } from "../../store/session";
import { fs, MESA_SEED, testSession, type SeedItem, type TestSession } from "../../test/session";
import { testRegistry } from "../../test/shell";
import { savedTemplate, templatesReady } from "../../test/templates";
import { render } from "@testing-library/react";
import { createElement } from "react";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { clearToasts, Toasts } from "../../design/ui/Toast";
import { runWith } from "../run";
import { exportFlow, importFlow } from "../shell/fileFlows";
import type { UiState } from "../state";
import type { UpdateState, Updates } from "../../store/updates";
import type { ThemeApi } from "../../design/theme/ThemeContext";
import { ANDROID_PHONE, IPAD, LINUX, MAC, MAC_STORE, MAC_STORE_ABSENT, setPlatform, WINDOWS } from "../../test/platform";
import { uiState } from "../../test/ui";
import { commands as allCommands, createdItem, type Command, type CommandCtx } from "./commands";
import { GROUP_TEXT } from "./text";
import type { Picking } from "../pick/usePicks";
import { keyToCommand } from "./keymap";

vi.mock("@tauri-apps/api/core", () => import("../../test/tauriMock"));
vi.mock("../shell/fileFlows", () => ({ exportFlow: vi.fn(async () => undefined), importFlow: vi.fn(async () => undefined) }));

const sessions: PlanSession[] = [];

afterEach(async () => {
  clearToasts();
  vi.mocked(exportFlow).mockClear();
  vi.mocked(importFlow).mockClear();
  vi.resetAllMocks();
  vi.restoreAllMocks();
  await Promise.all(sessions.splice(0).map((s) => s.close()));
});

const made = async (seed: readonly SeedItem[]): Promise<TestSession> => {
  const t = await testSession(seed);
  sessions.push(t.session);
  return t;
};

const UI = uiState();

const SMALL: readonly SeedItem[] = [
  { id: "g1", name: "Group", kind: "group" },
  { id: "a", name: "A", parent: "g1", start: "2026-11-10", dur: 3 },
  { id: "b", name: "B", parent: "g1", start: "2026-11-10", dur: 2, deps: [fs("a")] },
  { id: "one", name: "One day", start: "2026-11-16", dur: 1 },
  { id: "m", name: "Gate", kind: "milestone", start: "2026-11-20" },
  { id: "u", name: "Unscheduled" },
];

interface Harness {
  ctx: CommandCtx;
  setUi: ReturnType<typeof vi.fn<(p: Partial<UiState>) => void>>;
  select: ReturnType<typeof vi.fn<(id: string) => void>>;
  newPlan: ReturnType<typeof vi.fn<() => void>>;
  newExample: ReturnType<typeof vi.fn<() => void>>;
  copyPlan: ReturnType<typeof vi.fn<() => void>>;
  saveTemplate: ReturnType<typeof vi.fn<() => void>>;
  useTemplate: ReturnType<typeof vi.fn<(id: string) => void>>;
  reveal: ReturnType<typeof vi.fn<(target: string) => void>>;
  print: ReturnType<typeof vi.fn<() => void>>;
  shortcuts: ReturnType<typeof vi.fn<() => void>>;
  open: ReturnType<typeof vi.fn<(choice: string, side?: string) => void>>;
  useCyberdeck: ReturnType<typeof vi.fn<() => void>>;
  preview: ReturnType<typeof vi.fn<(id: string | null) => void>>;
  toggleList: ReturnType<typeof vi.fn<() => void>>;
  promote: ReturnType<typeof vi.fn<(id: string) => void>>;
  toggleModal: ReturnType<typeof vi.fn<() => void>>;
  rename: ReturnType<typeof vi.fn<(id: string) => void>>;
}

function harness(t: TestSession, ui: Partial<UiState> = {}, plans: readonly string[] = [], more: Partial<Registry> = {}): Harness {
  const setUi = vi.fn<(p: Partial<UiState>) => void>();
  const select = vi.fn<(id: string) => void>();
  const newPlan = vi.fn<() => void>();
  const newExample = vi.fn<() => void>();
  const copyPlan = vi.fn<() => void>();
  const saveTemplate = vi.fn<() => void>();
  const useTemplate = vi.fn<(id: string) => void>();
  const reveal = vi.fn<(target: string) => void>();
  const print = vi.fn<() => void>();
  const shortcuts = vi.fn<() => void>();
  const toggleList = vi.fn<() => void>();
  const open = vi.fn<(choice: string, side?: string) => void>();
  const useCyberdeck = vi.fn<() => void>();
  const preview = vi.fn<(id: string | null) => void>();
  const promote = vi.fn<(id: string) => void>();
  const toggleModal = vi.fn<() => void>();
  const rename = vi.fn<(id: string) => void>();
  const theme = { useCyberdeck, preview } as unknown as ThemeApi;
  const id = t.session.view().plan.id;
  const registry = testRegistry(t, {
    plans: () => [
      { id, name: "Plan", trashed: false, loaded: true, space: null, example: false },
      ...plans.map((p) => ({ id: p, name: `Plan ${p}`, trashed: false, loaded: true, space: null, example: false })),
      { id: "gone", name: "Gone", trashed: true, loaded: true, space: null, example: false },
    ],
    ...more,
  });
  const r = runWith(t.session, open);
  const ctx: CommandCtx = {
    session: t.session,
    registry,
    ui: { ...UI, plan: id, ...ui },
    setUi,
    run: r.run,
    undo: r.undo,
    redo: r.redo,
    readOnly: t.session.readOnly,
    command: true,
    listMode: "sheet",
    list: { open: false, toggle: toggleList },
    inspector: null,
    outline: null,
    clock: t.clock,
    select,
    newPlan,
    newExample,
    copyPlan,
    saveTemplate,
    useTemplate,
    reveal,
    print,
    shortcuts,
    updates: null,
    theme,
    detail: { promote, toggleModal, rename },
    me: null,
    week: 1,
    pick: null,
  };
  return { ctx, setUi, select, newPlan, newExample, copyPlan, saveTemplate, useTemplate, reveal, print, shortcuts, open, useCyberdeck, preview, toggleList, promote, toggleModal, rename };
}

const commands = (ctx: CommandCtx): (Omit<Command, "group"> & { group: string })[] => allCommands(ctx).map((c) => ({ ...c, group: GROUP_TEXT[c.group] }));

const find = (ctx: CommandCtx, id: string) => {
  const c = commands(ctx).find((x) => x.id === id);
  if (c === undefined) throw new Error("no command " + id);
  return c;
};

const ids = (ctx: CommandCtx): string[] => commands(ctx).map((c) => c.id);

const created = (apply: { mock: { calls: Intent[][] } }): Intent[] => apply.mock.calls.map((c) => c[0]);

describe("commands()", () => {
  it("names the delete key Delete on every platform", async () => {
    const h = harness(await made(SMALL), { selected: "a" });
    expect([true, false].map((command) => find({ ...h.ctx, command }, "trash").keys)).toEqual(["Delete", "Delete"]);
  });

  it("names every command in the other language too, but not the items to go to", async () => {
    const t = await made(SMALL);
    const h = harness(t, { selected: "a" });
    const all = allCommands(h.ctx);
    expect(all.filter((c) => (c.also === undefined) !== (c.group === "goTo")).map((c) => c.id)).toEqual([]);
    const also = new Map(all.map((c) => [c.id, c.also]));
    expect(["new-task", "view-list", "trash", "undo", "settings", "print"].map((id) => also.get(id))).toEqual([
      "Neue Aufgabe",
      "Liste",
      "«A» in den Papierkorb verschieben",
      "Rückgängig",
      "Einstellungen…",
      "Drucken…",
    ]);
  });

  it("holds every command a key returns but close-dialog and deselect, plus the palette-only ones", async () => {
    const t = await made(SMALL);
    t.session.apply({ t: "baseline", op: "save", name: "B1" });
    const baseline = [...t.session.view().plan.baselines.keys()][0];
    const h = harness(t, { selected: "a" }, ["p2"]);
    const all = ids(h.ctx);
    const keyed = ["palette", "undo", "redo", "new-task", "view-timeline", "view-board", "view-list", "nudge+1", "nudge-1", "nudge+5", "nudge-5", "resize+1", "resize-1", "resize+5", "resize-5", "trash", "today", "select-next", "select-prev", "duplicate", "print", "detail-modal", "detail-open", "rename", "zoom-in", "zoom-out", "zoom-F"];
    const more = ["new-milestone", "new-group", "zoom-Y", "zoom-Q", "zoom-2M", "zoom-M", "zoom-2W", "zoom-W", "zoom-D",`baseline-show:${baseline}`, "open-plan:p2", "new-plan", "calendar", "save-baseline", "go-first-conflict", "plan-settings", "settings", "about"];
    const goTo = ["g1", "a", "b", "one", "m", "u"].map((x) => `goto:${x}`);
    expect([...keyed, ...more, ...goTo].filter((x) => !all.includes(x))).toEqual([]);
    expect(all.filter((x) => x === "close-dialog" || x === "deselect")).toEqual([]);    expect(all.filter((x) => x.startsWith("open-plan:"))).toEqual(["open-plan:p2"]);
    expect(new Set(all).size).toBe(all.length);
    const byId = new Map(commands(h.ctx).map((c) => [c.id, c]));
    expect([byId.get("new-group")?.label, byId.get("new-group")?.group]).toEqual(["New group", "Create"]);
    expect(commands(h.ctx).filter((c) => c.group === "Go to").map((c) => c.label)).toEqual(["Group", "A", "B", "One day", "Gate", "Unscheduled"]);
    expect(new Set(commands(h.ctx).map((c) => c.group))).toEqual(new Set(["Create", "View", "Zoom", "Plan", "Edit", "Go to", "File", "Help"]));
  });

  it("drops edit commands without a selection and go-first-conflict without a conflict", async () => {
    const t = await made([{ name: "A", start: "2026-11-10" }]);
    const all = ids(harness(t).ctx);
    expect(all.filter((x) => x.startsWith("nudge") || x.startsWith("resize") || x === "trash" || x === "go-first-conflict")).toEqual([]);
  });

  it("holds exactly new-plan, example-plan, import, import-table, the sync commands, share-join, open-plan, palette and about with no session", async () => {
    const t = await made(SMALL);
    const h = harness(t, { plan: null }, ["p2"]);
    const ctx: CommandCtx = { ...h.ctx, session: null, run: null, undo: null, redo: null };
    expect(ids(ctx)).toEqual(["new-plan", "example-plan", "import", "import-table", "sync-setup", "sync-join", "sync-devices", "share-join", `open-plan:${t.session.view().plan.id}`, "open-plan:p2", "settings", "theme", "theme-cyberdeck", "palette", "shortcuts", "about"]);
  });

  it("has no sync command where the build has no sync", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const synced = (): string[] => ids(h.ctx).filter((id) => id.startsWith("sync"));
    expect(synced()).toEqual(["sync-setup", "sync-join", "sync-devices"]);
    setPlatform(MAC_STORE_ABSENT);
    expect(synced()).toEqual([]);
  });

  it.each([
    ["direct Mac", MAC, ["share-join"]],
    ["direct Linux", LINUX, ["share-join"]],
    ["App Store Mac with sync", MAC_STORE, ["share-join"]],
    ["App Store Mac without sync", MAC_STORE_ABSENT, []],
    ["iPad", IPAD, []],
    ["Windows", WINDOWS, []],
    ["Android", ANDROID_PHONE, []],
  ] as const)("has the shared plan command only where plans can be shared: %s", async (_name, platform, expected) => {
    const t = await made(SMALL);
    const h = harness(t);
    setPlatform(platform);
    expect(ids(h.ctx).filter((id) => id.startsWith("share"))).toEqual(expected);
  });

  it("opens the shared plan dialog from the palette command", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const setUi = vi.fn();
    find({ ...h.ctx, setUi }, "share-join").run();
    expect(setUi).toHaveBeenCalledWith({ dialog: { t: "share-join" } });
  });

  it("holds export and import in the File group with an open plan", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    expect([find(h.ctx, "export"), find(h.ctx, "import")].map((c) => [c.label, c.group])).toEqual([
      ["Export plan…", "File"],
      ["Import plan…", "File"],
    ]);
  });

  it("lists the File commands together: New plan, Create the example plan, Duplicate plan…, Save as template…, Export plan…, Import plan…, Import CSV…, Print…, then sync and sharing", async () => {
    const t = await made(SMALL);
    const h = harness(t, { selected: "a" }, ["p2"]);
    const all = commands(h.ctx);
    const at = all.findIndex((c) => c.group === "File");
    expect(all.slice(at, at + 12).map((c) => [c.id, c.group])).toEqual([
      ["new-plan", "File"],
      ["example-plan", "File"],
      ["plan-copy", "File"],
      ["template-save", "File"],
      ["export", "File"],
      ["import", "File"],
      ["import-table", "File"],
      ["print", "File"],
      ["sync-setup", "File"],
      ["sync-join", "File"],
      ["sync-devices", "File"],
      ["share-join", "File"],
    ]);
    expect(all.filter((c) => c.group === "File")).toHaveLength(12);
    const none: CommandCtx = { ...h.ctx, session: null, run: null, undo: null, redo: null };
    expect(commands(none).filter((c) => c.group === "File").map((c) => c.id)).toEqual(["new-plan", "example-plan", "import", "import-table", "sync-setup", "sync-join", "sync-devices", "share-join"]);
  });

  it.each([
    ["with", "sync-setup", "setup", "Set up sync"],
    ["with", "sync-join", "join", "Join with a code"],
    ["with", "sync-devices", "devices", "Sync devices"],
    ["without", "sync-setup", "setup", "Set up sync"],
    ["without", "sync-join", "join", "Join with a code"],
    ["without", "sync-devices", "devices", "Sync devices"],
  ])("a plan open %s: %s opens the %s pane", async (mode, id, pane, label) => {
    const t = await made(SMALL);
    const h = harness(t);
    const ctx: CommandCtx = mode === "with" ? h.ctx : { ...h.ctx, session: null, run: null, undo: null, redo: null };
    const cmd = find(ctx, id);
    expect([cmd.label, cmd.group]).toEqual([label, "File"]);
    cmd.run();
    expect(h.setUi.mock.calls).toEqual([[{ settings: "sync", syncPane: pane }]]);
  });

  it("runs export through exportFlow once, on the open session", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    find(h.ctx, "export").run();
    expect(vi.mocked(exportFlow).mock.calls).toEqual([[t.session]]);
    expect(importFlow).not.toHaveBeenCalled();
  });

  it.each(["with", "without"])("runs import through importFlow once %s a session, opening the plan through select", async (mode) => {
    const t = await made(SMALL);
    const h = harness(t, mode === "with" ? {} : { plan: null });
    const ctx: CommandCtx = mode === "with" ? h.ctx : { ...h.ctx, session: null, run: null, undo: null, redo: null };
    find(ctx, "import").run();
    const calls = vi.mocked(importFlow).mock.calls;
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(h.ctx.registry);
    calls[0][1]("p9");
    expect(h.select.mock.calls).toEqual([["p9"]]);
    expect(exportFlow).not.toHaveBeenCalled();
  });

  it.each(["with", "without"])("runs Create the example plan through the shell's one path, once, %s a session", async (mode) => {
    const t = await made(SMALL);
    const h = harness(t, mode === "with" ? {} : { plan: null });
    const ctx: CommandCtx = mode === "with" ? h.ctx : { ...h.ctx, session: null, run: null, undo: null, redo: null };
    const cmd = find(ctx, "example-plan");
    expect([cmd.label, cmd.group]).toEqual(["Create the example plan", "File"]);
    cmd.run();
    expect(h.newExample).toHaveBeenCalledTimes(1);
    expect(h.newPlan).not.toHaveBeenCalled();
  });

  it("runs Duplicate plan… through the shell, once, and leaves it out of a plan without items", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const cmd = find(h.ctx, "plan-copy");
    expect([cmd.label, cmd.group]).toEqual(["Duplicate plan…", "File"]);
    cmd.run();
    expect(h.copyPlan).toHaveBeenCalledTimes(1);
    t.session.apply({ t: "trash", items: ["g1", "one", "m", "u"] });
    expect(ids(h.ctx)).not.toContain("plan-copy");
    expect(ids(h.ctx)).not.toContain("template-save");
  });

  it("runs Save as template… through the shell, and lists one command for each template, with and without a plan", async () => {
    const seen = await templatesReady([await savedTemplate("t1", "Mirror run", SMALL), await savedTemplate("t2", "Dome run", SMALL)]);
    const t = await made(SMALL);
    const h = harness(t, {}, [], { templates: seen });
    const save = find(h.ctx, "template-save");
    expect([save.label, save.group]).toEqual(["Save as template…", "File"]);
    save.run();
    expect(h.saveTemplate).toHaveBeenCalledTimes(1);
    const none: CommandCtx = { ...h.ctx, session: null, run: null, undo: null, redo: null };
    [h.ctx, none].forEach((ctx) =>
      expect(commands(ctx).filter((c) => c.id.startsWith("template-use:")).map((c) => [c.id, c.group, c.label])).toEqual([
        ["template-use:t1", "File", "New plan from “Mirror run”…"],
        ["template-use:t2", "File", "New plan from “Dome run”…"],
      ]),
    );
    find(none, "template-use:t2").run();
    expect(h.useTemplate.mock.calls).toEqual([["t2"]]);
  });

  it("runs new-plan through the shell's one path, once", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    find(h.ctx, "new-plan").run();
    expect(h.newPlan).toHaveBeenCalledTimes(1);
  });

  it("opens the palette, Settings at General for About and Settings at Working time for the calendar through UI state", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    ["palette", "about", "calendar"].forEach((id) => find(h.ctx, id).run());
    expect(h.setUi.mock.calls).toEqual([[{ dialog: { t: "palette" } }], [{ settings: "general" }], [{ settings: "working-time" }]]);
    expect(h.preview.mock.calls).toEqual([[null]]);
    expect([find(h.ctx, "about").label, find(h.ctx, "about").group]).toEqual(["About WebBoard", "Help"]);
  });

  it("opens the list of shortcuts, and names its key", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const command = find(h.ctx, "shortcuts");
    command.run();
    expect([command.label, command.group, command.keys, h.shortcuts.mock.calls.length]).toEqual(["Shortcuts", "Help", "?", 1]);
  });

  it("offers Plan settings… with a plan only, opening Settings at Overview", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const command = find(h.ctx, "plan-settings");
    expect([command.label, command.group, command.keys]).toEqual(["Plan settings…", "Plan", undefined]);
    command.run();
    expect([h.setUi.mock.calls, h.preview.mock.calls]).toEqual([[[{ settings: "overview" }]], [[null]]]);
    expect(ids({ ...h.ctx, session: null, run: null, undo: null, redo: null })).not.toContain("plan-settings");
  });

  it.each([
    ["with", true],
    ["without", false],
  ])("offers Settings…, Theme… and Use Cyberdeck theme in View %s a plan", async (_w, open) => {
    const t = await made(SMALL);
    const h = harness(t);
    const ctx: CommandCtx = open ? h.ctx : { ...h.ctx, session: null, run: null, undo: null, redo: null };
    expect([find(ctx, "settings"), find(ctx, "theme"), find(ctx, "theme-cyberdeck")].map((c) => [c.label, c.group])).toEqual([
      ["Settings…", "View"],
      ["Theme…", "View"],
      ["Use Cyberdeck theme", "View"],
    ]);
    expect([find({ ...ctx, command: true }, "settings").keys, find({ ...ctx, command: false }, "settings").keys]).toEqual(["⌘,", "Ctrl ,"]);
    find(ctx, "settings").run();
    window.localStorage.setItem("webboard.settings", JSON.stringify({ v: 1, at: "sync" }));
    find(ctx, "settings").run();
    find(ctx, "theme").run();
    window.localStorage.removeItem("webboard.settings");
    expect(h.setUi.mock.calls).toEqual([[{ settings: "general", settingsRoot: true }], [{ settings: "sync", settingsRoot: true }], [{ settings: "theme" }]]);
    expect(h.preview.mock.calls).toEqual([[null], [null], [null]]);
    expect(h.useCyberdeck).not.toHaveBeenCalled();
    find(ctx, "theme-cyberdeck").run();
    expect(h.useCyberdeck).toHaveBeenCalledTimes(1);
    expect(h.setUi).toHaveBeenCalledTimes(3);
  });

  it("switches views and zooms, and jumps to today", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    ["view-board", "view-list", "view-timeline", "zoom-2M", "zoom-F"].forEach((id) => find(h.ctx, id).run());
    find(h.ctx, "today").run();
    expect(h.setUi.mock.calls).toEqual([[{ view: "board" }], [{ view: "list" }], [{ view: "timeline" }], [{ view: "timeline", zoom: "2M" }], [{ view: "timeline", zoom: "F" }]]);
    expect(h.reveal.mock.calls).toEqual([["today"]]);
  });

  it("lists the Zoom group in order: in, out, the seven steps by name, then Fit, with keys", async () => {
    const t = await made(SMALL);
    const h = harness(t, { zoom: "M" });
    expect(commands(h.ctx).filter((c) => c.group === "Zoom").map((c) => [c.id, c.label, c.keys])).toEqual([
      ["zoom-in", "Zoom in", "⌘="],
      ["zoom-out", "Zoom out", "⌘−"],
      ["zoom-Y", "Year", undefined],
      ["zoom-Q", "Quarter", undefined],
      ["zoom-2M", "2 months", undefined],
      ["zoom-M", "Month", undefined],
      ["zoom-2W", "2 weeks", undefined],
      ["zoom-W", "Week", undefined],
      ["zoom-D", "Days", undefined],
      ["zoom-F", "Fit", "⌘0"],
    ]);
    const pc = { ...h.ctx, command: false };
    expect(["zoom-in", "zoom-out", "zoom-F"].map((id) => find(pc, id).keys)).toEqual(["Ctrl =", "Ctrl −", "Ctrl 0"]);
  });

  it("Zoom in and out only on the timeline and only with a step left, with keys", async () => {
    const t = await made(SMALL);
    const zoomIds = (ui: Partial<UiState>): string[] => ids(harness(t, ui).ctx).filter((id) => id === "zoom-in" || id === "zoom-out");
    expect(zoomIds({ zoom: "M" })).toEqual(["zoom-in", "zoom-out"]);
    expect(zoomIds({ zoom: "D" })).toEqual(["zoom-out"]);
    expect(zoomIds({ zoom: "Y" })).toEqual(["zoom-in"]);
    expect(zoomIds({ zoom: "M", view: "board" })).toEqual([]);
    expect(zoomIds({ zoom: "M", view: "list" })).toEqual([]);
    expect(zoomIds({ zoom: "F", fitPpd: 2.5 })).toEqual(["zoom-in"]);
    expect(zoomIds({ zoom: "F", fitPpd: 40 })).toEqual(["zoom-in", "zoom-out"]);
    expect(zoomIds({ zoom: "F", fitPpd: null })).toEqual([]);
    expect(ids(harness(t, { view: "board" }).ctx).filter((id) => id.startsWith("zoom-"))).toEqual(["zoom-Y", "zoom-Q", "zoom-2M", "zoom-M", "zoom-2W", "zoom-W", "zoom-D", "zoom-F"]);
    const h = harness(t, { zoom: "M" });
    find(h.ctx, "zoom-in").run();
    find(h.ctx, "zoom-out").run();
    const fit = harness(t, { zoom: "F", fitPpd: 40 });
    find(fit.ctx, "zoom-in").run();
    find(fit.ctx, "zoom-out").run();
    expect([...h.setUi.mock.calls, ...fit.setUi.mock.calls]).toEqual([[{ zoom: "2W" }], [{ zoom: "2M" }], [{ zoom: "D" }], [{ zoom: "2W" }]]);
  });

  it("gives Jump to today the key T", async () => {
    const t = await made(SMALL);
    expect(find(harness(t).ctx, "today").keys).toBe("T");
  });

  it("steps the selection through the timeline's visible rows and reveals it", async () => {
    const t = await made(SMALL);
    const step = (ui: Partial<UiState>, id: string): unknown[] => {
      const h = harness(t, ui);
      find(h.ctx, id).run();
      return h.setUi.mock.calls;
    };
    expect([
      step({}, "select-next"),
      step({}, "select-prev"),
      step({ selected: "g1" }, "select-next"),
      step({ selected: "b" }, "select-next"),
      step({ selected: "one" }, "select-prev"),
      step({ selected: "g1" }, "select-prev"),
      step({ selected: "m" }, "select-next"),
      step({ selected: "g1", collapsed: new Set(["g1"]) }, "select-next"),
      step({ selected: "u" }, "select-next"),
    ]).toEqual([
      [[{ selected: "g1", follow: "g1" }]],
      [[{ selected: "m", follow: "m" }]],
      [[{ selected: "a", follow: "a" }]],
      [[{ selected: "one", follow: "one" }]],
      [[{ selected: "b", follow: "b" }]],
      [[{ selected: "g1", follow: "g1" }]],
      [[{ selected: "m", follow: "m" }]],
      [[{ selected: "one", follow: "one" }]],
      [[{ selected: "g1", follow: "g1" }]],
    ]);
    const next = find(harness(t).ctx, "select-next");
    const prev = find(harness(t).ctx, "select-prev");
    expect([next.label, next.keys, prev.label, prev.keys]).toEqual(["Select the next item", "↓ or J", "Select the previous item", "↑ or K"]);
  });

  it("toggles the item modal, opens and renames the selected item, labelled with their keys", async () => {
    const t = await made(SMALL);
    const h = harness(t, { selected: "a" });
    const [modal, open, rename] = ["detail-modal", "detail-open", "rename"].map((id) => find(h.ctx, id));
    expect([modal, open, rename].map((c) => [c.group, c.label, c.keys])).toEqual([
      ["Edit", "Toggle the item modal", "Space"],
      ["Edit", "Open the item", "⌘↓"],
      ["Edit", "Rename the item", "Return"],
    ]);
    modal.run();
    open.run();
    rename.run();
    expect([h.toggleModal.mock.calls, h.promote.mock.calls, h.rename.mock.calls]).toEqual([[[]], [["a"]], [["a"]]]);
    expect(find({ ...h.ctx, command: false }, "detail-open").keys).toBe("Ctrl ↓");
    expect(ids(harness(t).ctx).filter((x) => x.startsWith("detail-") || x === "rename")).toEqual([]);
    expect(ids({ ...h.ctx, detail: null }).filter((x) => x.startsWith("detail-") || x === "rename")).toEqual([]);
  });

  it("keeps Space and Return working on a read-only plan and a trashed selection, where Return only shows the item", async () => {
    const t = await made(SMALL);
    const ro = harness(t, { selected: "a" });
    const shownOnly = find({ ...ro.ctx, readOnly: true }, "rename");
    expect([shownOnly.label, shownOnly.keys]).toEqual(["Show the item in the inspector", "Return"]);
    shownOnly.run();
    expect(ro.rename.mock.calls).toEqual([["a"]]);
    t.session.apply({ t: "trash", items: ["one"] });
    const gone = harness(t, { selected: "one" });
    expect(ids(gone.ctx).filter((x) => x.startsWith("detail-") || x === "rename" || x === "trash" || x.startsWith("nudge"))).toEqual(["detail-modal", "detail-open", "rename"]);
    expect(find(gone.ctx, "rename").label).toBe("Show the item in the inspector");
  });

  it("offers the steps on every tab", async () => {
    const t = await made(SMALL);
    const steps = (view: UiState["view"]): string[] => ids(harness(t, { view }).ctx).filter((x) => x.startsWith("select-"));
    expect([steps("board"), steps("list"), steps("timeline")]).toEqual([
      ["select-next", "select-prev"],
      ["select-next", "select-prev"],
      ["select-next", "select-prev"],
    ]);
  });

  it("steps through the Board's cards and the List's rows in their own order, selecting without following a bar", async () => {
    const t = await made(SMALL);
    const step = (ui: Partial<UiState>, id: string): unknown[] => {
      const h = harness(t, ui);
      find(h.ctx, id).run();
      return h.setUi.mock.calls;
    };
    expect([
      step({ view: "board" }, "select-next"),
      step({ view: "board", selected: "b" }, "select-next"),
      step({ view: "board", selected: "g1" }, "select-prev"),
      step({ view: "list" }, "select-prev"),
      step({ view: "list", selected: "one" }, "select-prev"),
    ]).toEqual([[[{ selected: "a" }]], [[{ selected: "one" }]], [[{ selected: "u" }]], [[{ selected: "u" }]], [[{ selected: "b" }]]]);
  });

  it("selects and reveals on Go to, for an item and for a group", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    find(h.ctx, "goto:one").run();
    find(h.ctx, "goto:g1").run();
    expect(h.setUi.mock.calls).toEqual([[{ selected: "one", kept: null }], [{ selected: "g1", kept: null }]]);
    expect(h.reveal.mock.calls).toEqual([["one"], ["g1"]]);
  });

  it("goes to the first conflict's task successor in one patch, opening its group", async () => {
    const t = await made(SMALL);
    const open = harness(t);
    find(open.ctx, "go-first-conflict").run();
    const shut = harness(t, { collapsed: new Set(["g1"]) });
    find(shut.ctx, "go-first-conflict").run();
    expect([open.setUi.mock.calls, shut.setUi.mock.calls]).toEqual([
      [[{ selected: "b", kept: null, view: "timeline", collapsed: new Set(), reveal: "b" }]],
      [[{ selected: "b", kept: null, view: "timeline", collapsed: new Set(), reveal: "b" }]],
    ]);
    expect([open.reveal, shut.reveal].map((r) => r.mock.calls.length)).toEqual([0, 0]);
  });

  it("shows and hides a baseline", async () => {
    const t = await made(SMALL);
    t.session.apply({ t: "baseline", op: "save", name: "B1" });
    const id = [...t.session.view().plan.baselines.keys()][0];
    const shown = harness(t);
    expect(find(shown.ctx, `baseline-show:${id}`).label).toBe("Compare with B1");
    find(shown.ctx, `baseline-show:${id}`).run();
    const hidden = harness(t, { baseline: id });
    expect(find(hidden.ctx, `baseline-show:${id}`).label).toBe("Hide B1");
    find(hidden.ctx, `baseline-show:${id}`).run();
    expect([shown.setUi.mock.calls, hidden.setUi.mock.calls]).toEqual([[[{ view: "timeline", baseline: id }]], [[{ baseline: null }]]]);
  });

  it("opens another plan", async () => {
    const t = await made(SMALL);
    const h = harness(t, {}, ["p2"]);
    expect(find(h.ctx, "open-plan:p2").label).toBe("Open Plan p2");
    find(h.ctx, "open-plan:p2").run();
    expect(h.select.mock.calls).toEqual([["p2"]]);
    expect(h.setUi).not.toHaveBeenCalled();
  });

  it("leaves failed plans out and labels a loading plan Loading…", async () => {
    const t = await made(SMALL);
    const id = t.session.view().plan.id;
    const h = harness(t, {}, [], {
      plans: () => [
        { id, name: "Plan", trashed: false, loaded: true, space: null, example: false },
        { id: "bad", name: null, trashed: false, loaded: false, space: null, example: false },
        { id: "slow", name: null, trashed: false, loaded: false, space: null, example: false },
      ],
      failures: () => new Map([["bad", new AppError("store.corrupt", "The plan file is damaged.")]]),
    });
    expect(commands(h.ctx).filter((c) => c.id.startsWith("open-plan:")).map((c) => [c.id, c.label])).toEqual([["open-plan:slow", "Open Loading…"]]);
  });

  it("saves a baseline named for the shell clock's today", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const apply = vi.spyOn(t.session, "apply");
    find(h.ctx, "save-baseline").run();
    expect(created(apply)).toEqual([{ t: "baseline", op: "save", name: "Baseline 9 Nov 2026" }]);
  });
});

describe("nudge and resize", () => {
  it("moves the selection by working days", async () => {
    const t = await made(SMALL);
    const h = harness(t, { selected: "one" });
    const apply = vi.spyOn(t.session, "apply");
    ["nudge+5", "nudge-1"].forEach((id) => find(h.ctx, id).run());
    expect(created(apply)).toEqual([
      { t: "move", items: ["one"], days: 5 },
      { t: "move", items: ["one"], days: -1 },
    ]);
  });

  it("resizes by max(1, dur ± n) and floors at 1 with no intent and no toast", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t, { selected: "one" }).ctx, "resize-1").run();
    find(harness(t, { selected: "one" }).ctx, "resize-5").run();
    expect(apply).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".toast")).toHaveLength(0);
    find(harness(t, { selected: "a" }).ctx, "resize-5").run();
    find(harness(t, { selected: "a" }).ctx, "resize+5").run();
    expect(created(apply)).toEqual([
      { t: "resize", item: "a", dur: 1 },
      { t: "resize", item: "a", dur: 6 },
    ]);
  });

  it("issues nothing when resizing a milestone", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    ["resize+1", "resize-1", "resize+5"].forEach((id) => find(harness(t, { selected: "m" }).ctx, id).run());
    expect(apply).not.toHaveBeenCalled();
    expect(document.querySelectorAll(".toast")).toHaveLength(0);
  });

  it("lists nudge and resize only for a selection with a dated schedule", async () => {
    const t = await made(SMALL);
    const edits = (sel: string): string[] => ids(harness(t, { selected: sel }).ctx).filter((x) => x.startsWith("nudge") || x.startsWith("resize") || x === "trash");
    const dated = ["nudge+1", "nudge-1", "nudge+5", "nudge-5", "resize+1", "resize-1", "resize+5", "resize-5", "trash"];
    const group = ["nudge+1", "nudge-1", "nudge+5", "nudge-5", "trash"];
    expect([edits("a"), edits("m"), edits("u"), edits("g1")]).toEqual([dated, dated, ["trash"], group]);
  });

  it("nudges a selected group by moving its dated items", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t, { selected: "g1" }).ctx, "nudge+1").run();
    expect(apply.mock.calls).toEqual([[{ t: "move", items: ["g1"], days: 1 }]]);
  });

  it("throws by name when the task lost its start between listing and running", async () => {
    const t = await made(SMALL);
    const resize = find(harness(t, { selected: "a" }).ctx, "resize+1");
    t.session.apply({ t: "schedule", item: "a", set: { start: null } });
    expect(t.session.view().plan.items.get("a")?.schedule?.start).toBeNull();
    const apply = vi.spyOn(t.session, "apply");
    expect(() => resize.run()).toThrow("Command: cannot resize task a, which has no dated schedule");
    expect(apply).not.toHaveBeenCalled();
  });

  it("trashes the selection", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t, { selected: "u" }).ctx, "trash").run();
    expect(created(apply)).toEqual([{ t: "trash", items: ["u"] }]);
  });
});

describe("new items", () => {
  const cases: [string, string | null, { parent: string | null; after: string | null }][] = [
    ["nothing", null, { parent: null, after: null }],
    ["a group", "g1", { parent: "g1", after: null }],
    ["an item in a group", "a", { parent: "g1", after: "a" }],
    ["a top-level item", "one", { parent: null, after: "one" }],
  ];

  it.each(cases)("places a new task with %s selected", async (_what, selected, place) => {
    const t = await made(SMALL);
    const h = harness(t, { selected });
    const apply = vi.spyOn(t.session, "apply");
    find(h.ctx, "new-task").run();
    expect(created(apply)).toEqual([{ t: "create", kind: "task", name: "New task", ...place, start: "2026-11-10", dur: 3 }]);
    expect(t.session.history()[0].label).toBe("Added task “New task”");
    const id = h.setUi.mock.calls[0][0].selected;
    expect(typeof id).toBe("string");
    expect(h.setUi.mock.calls).toEqual([[{ selected: id, kept: null, naming: id }]]);
    expect(t.session.view().plan.items.get(id ?? "")?.name).toBe("New task");
  });

  it.each(cases)("places a new milestone with %s selected", async (_what, selected, place) => {
    const t = await made(SMALL);
    const h = harness(t, { selected });
    const apply = vi.spyOn(t.session, "apply");
    find(h.ctx, "new-milestone").run();
    expect(created(apply)).toEqual([{ t: "create", kind: "milestone", name: "New milestone", ...place, start: "2026-11-10" }]);
    expect(t.session.history()[0].label).toBe("Added milestone “New milestone”");
  });

  it.each(cases)("places a new group with %s selected", async (_what, selected, place) => {
    const t = await made(SMALL);
    const h = harness(t, { selected });
    const apply = vi.spyOn(t.session, "apply");
    find(h.ctx, "new-group").run();
    expect(created(apply)).toEqual([{ t: "create", kind: "group", name: "New group", ...place, start: null }]);
    expect(t.session.history()[0].label).toBe("Added group “New group”");
    const id = h.setUi.mock.calls[0][0].selected;
    expect(h.setUi.mock.calls).toEqual([[{ selected: id, kept: null, naming: id }]]);
  });

  it("creates with the plan defaults", async () => {
    const t = await made(SMALL);
    t.session.apply({ t: "person", op: "add", name: "Mira Okafor", initials: "MO", colour: "cyan", after: null });
    const mira = [...t.session.view().plan.people.persons.keys()][0];
    t.session.apply({ t: "defaults", field: "dur", value: 5 });
    t.session.apply({ t: "defaults", field: "dated", value: false });
    t.session.apply({ t: "defaults", field: "who", value: mira });
    t.session.apply({ t: "defaults", field: "group", value: "g1" });
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t, { selected: "one" }).ctx, "new-task").run();
    find(harness(t).ctx, "new-milestone").run();
    expect(created(apply)).toEqual([
      { t: "create", kind: "task", name: "New task", parent: null, after: "one", start: null, dur: 5, who: mira },
      { t: "create", kind: "milestone", name: "New milestone", parent: null, after: null, start: null, who: mira },
    ]);
    const task = [...t.session.view().plan.items.values()].find((i) => i.name === "New task");
    if (task === undefined) throw new Error("no new task");
    expect(task.schedule).toMatchObject({ start: null, dur: 5 });
    expect(t.session.view().plan.people.assignees.get(task.id)).toEqual([mira]);
  });

  it("starts on the next working day after the clock's today", async () => {
    const t = await made(MESA_SEED);
    t.clock.set("2026-11-13");
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t).ctx, "new-task").run();
    expect(created(apply).map((i) => (i.t === "create" ? i.start : null))).toEqual(["2026-11-16"]);
  });

  it("takes the new item from the build's one new id, and throws unless there is exactly one", async () => {
    const t = await made(SMALL);
    const built = t.session.apply({ t: "create", kind: "task", name: "X", parent: null, after: null, start: null });
    const [id] = built.newNotes;
    expect(createdItem(built)).toBe(id);
    expect(() => createdItem({ ...built, newNotes: [] })).toThrow("Command: the create “Added task “X”” made 0 items, not one");
    expect(() => createdItem({ ...built, newNotes: [id, "other"] })).toThrow("Command: the create “Added task “X”” made 2 items, not one");
  });

  it("selects nothing when the create is refused", async () => {
    const t = await made(SMALL);
    t.session.setReadOnly(READ_ONLY);
    const h = harness(t);
    const apply = vi.spyOn(t.session, "apply");
    ["new-task", "new-milestone", "new-group"].forEach((id) => find(h.ctx, id).run());
    expect(apply).not.toHaveBeenCalled();
    expect(h.setUi).not.toHaveBeenCalled();
  });

  it("puts M on New milestone", async () => {
    const t = await made(SMALL);
    expect(find(harness(t).ctx, "new-milestone").keys).toBe("M");
  });
});

describe("order and groups", () => {
  it("moves the selected item one place up or down among its siblings with the place intent", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    const up = find(harness(t, { selected: "b" }).ctx, "move-up");
    expect([up.label, up.keys, up.group]).toEqual(["Move up", "⌥↑", "Edit"]);
    up.run();
    expect(created(apply)).toEqual([{ t: "place", item: "b", parent: "g1", after: null }]);
    expect(childrenOf(t.session.view().plan, "g1").map((i) => i.id)).toEqual(["b", "a"]);
    find(harness(t, { selected: "b" }).ctx, "move-down").run();
    expect(created(apply)[1]).toEqual({ t: "place", item: "b", parent: "g1", after: "a" });
    find(harness(t, { selected: "one" }).ctx, "move-down").run();
    expect(created(apply)[2]).toEqual({ t: "place", item: "one", parent: null, after: "m" });
    find(harness(t, { selected: "one" }).ctx, "move-up").run();
    expect(created(apply)[3]).toEqual({ t: "place", item: "one", parent: null, after: "g1" });
    expect(childrenOf(t.session.view().plan, null).map((i) => i.id)).toEqual(["g1", "one", "m", "u"]);
  });

  it("offers Move up only below the first sibling and Move down only above the last, with Alt keys off macOS", async () => {
    const t = await made(SMALL);
    const first = ids(harness(t, { selected: "a" }).ctx);
    const last = ids(harness(t, { selected: "b" }).ctx);
    expect([first.includes("move-up"), first.includes("move-down"), last.includes("move-up"), last.includes("move-down")]).toEqual([false, true, true, false]);
    expect(ids(harness(t).ctx).filter((x) => x.startsWith("move-"))).toEqual([]);
    const pc = harness(t, { selected: "b" });
    expect(find({ ...pc.ctx, command: false }, "move-up").keys).toBe("Alt ↑");
    expect(find({ ...pc.ctx, command: false, ui: { ...pc.ctx.ui, selected: "a" } }, "move-down").keys).toBe("Alt ↓");
  });

  it("asks the List to move a task in the List view, both ways, and keeps the plan's place for a group, another view and a read-only plan", async () => {
    const t = await made(SMALL);
    const inList = (selected: string, over: Partial<CommandCtx> = {}): ReturnType<typeof harness> => {
      const h = harness(t, { selected });
      return { ...h, ctx: { ...h.ctx, ui: { ...h.ctx.ui, view: "list" }, ...over } };
    };
    const apply = vi.spyOn(t.session, "apply");
    const a = inList("a");
    find(a.ctx, "move-up").run();
    find(a.ctx, "move-down").run();
    expect([a.setUi.mock.calls, created(apply)]).toEqual([[[{ rowAsk: { item: "a", by: -1 } }], [{ rowAsk: { item: "a", by: 1 } }]], []]);
    const g = inList("g1");
    find(g.ctx, "move-down").run();
    expect([g.setUi.mock.calls, created(apply)]).toEqual([[], [{ t: "place", item: "g1", parent: null, after: "one" }]]);
    expect(ids(inList("a", { readOnly: true }).ctx).filter((x) => x === "move-up")).toEqual([]);
  });

  it("collapses every group and expands them all again", async () => {
    const t = await made([...SMALL, { id: "g2", name: "Inner", kind: "group", parent: "g1" }, { id: "g3", name: "Gone", kind: "group" }]);
    t.session.apply({ t: "trash", items: ["g3"] });
    const h = harness(t);
    const collapse = find(h.ctx, "collapse-all");
    const expand = find(h.ctx, "expand-all");
    expect([collapse.label, collapse.group, expand.label, expand.group]).toEqual(["Collapse all groups", "View", "Expand all groups", "View"]);
    collapse.run();
    expand.run();
    expect(h.setUi.mock.calls).toEqual([[{ collapsed: new Set(["g1", "g2"]) }], [{ collapsed: new Set() }]]);
  });

  it("offers neither collapse nor expand in a plan with no group", async () => {
    const t = await made([{ id: "a", name: "A", start: "2026-11-10", dur: 2 }]);
    expect(ids(harness(t).ctx).filter((x) => x.endsWith("-all"))).toEqual([]);
  });
});

describe("update commands", () => {
  const updatesIn = (state: UpdateState): Updates & { check: ReturnType<typeof vi.fn>; install: ReturnType<typeof vi.fn> } => ({
    state: () => state,
    subscribe: () => () => undefined,
    start: () => undefined,
    stop: () => undefined,
    check: vi.fn(async () => undefined),
    install: vi.fn(async () => undefined),
  });

  const STATES: readonly (readonly [UpdateState, boolean])[] = [
    [{ k: "idle" }, false],
    [{ k: "checking" }, false],
    [{ k: "current", at: 0 }, false],
    [{ k: "available", version: "0.2.0" }, true],
    [{ k: "downloading", version: "0.2.0", percent: 10 }, false],
    [{ k: "installing", version: "0.2.0" }, false],
    [{ k: "checkFailed", message: "offline" }, false],
    [{ k: "installFailed", version: "0.2.0", message: "x" }, true],
    [{ k: "closeFailed", version: "0.2.0", line: "x" }, false],
    [{ k: "restartFailed", version: "0.2.0", line: "x" }, false],
  ];

  it.each(STATES)("in %j lists Check for updates always and Install update and restart only when it can install (%s)", async (state, installable) => {
    const t = await made(SMALL);
    const h = harness(t);
    const u = updatesIn(state);
    const ctx: CommandCtx = { ...h.ctx, updates: u };
    const update = commands(ctx).filter((c) => c.id === "update-check" || c.id === "update-install");
    expect(update.map((c) => [c.id, c.group, c.label])).toEqual([
      ["update-check", "Help", "Check for updates"],
      ...(installable ? [["update-install", "Help", "Install update and restart"]] : []),
    ]);
    const none: CommandCtx = { ...ctx, session: null, run: null, undo: null, redo: null };
    expect(ids(none).filter((x) => x.startsWith("update-"))).toEqual(installable ? ["update-check", "update-install"] : ["update-check"]);
  });

  it("Check for updates checks and Install update and restart installs", async () => {
    const t = await made(SMALL);
    const u = updatesIn({ k: "available", version: "0.2.0" });
    const ctx: CommandCtx = { ...harness(t).ctx, updates: u };
    find(ctx, "update-check").run();
    expect(u.check).toHaveBeenCalledTimes(1);
    expect(u.install).not.toHaveBeenCalled();
    find(ctx, "update-install").run();
    expect(u.install).toHaveBeenCalledTimes(1);
  });

  it("without updates (a phone or iPad) neither command is listed", async () => {
    const t = await made(SMALL);
    expect(ids(harness(t).ctx).filter((x) => x.startsWith("update-"))).toEqual([]);
  });
});

describe("duplicate (product-7)", () => {
  it("is offered for a live selection only, with ⌘D on macOS and Ctrl D elsewhere", async () => {
    const t = await made(SMALL);
    const d = find(harness(t, { selected: "a" }).ctx, "duplicate");
    expect([d.label, d.group, d.keys]).toEqual(["Duplicate “A”", "Edit", "⌘D"]);
    expect(find({ ...harness(t, { selected: "u" }).ctx, command: false }, "duplicate").keys).toBe("Ctrl D");
    expect(ids(harness(t).ctx)).not.toContain("duplicate");
    t.session.apply({ t: "trash", items: ["one"] });
    expect(ids(harness(t, { selected: "one" }).ctx)).not.toContain("duplicate");
  });

  it("is not offered on a read-only plan", async () => {
    const t = await made(SMALL);
    const all = ids({ ...harness(t, { selected: "a" }).ctx, readOnly: true });
    expect(all).not.toContain("duplicate");
    expect(all).toContain("trash");
  });

  it("runs the duplicate intent and selects and follows the copy on the timeline", async () => {
    const t = await made(SMALL);
    const apply = vi.spyOn(t.session, "apply");
    const h = harness(t, { selected: "one" });
    find(h.ctx, "duplicate").run();
    expect(created(apply)).toEqual([{ t: "duplicate", item: "one" }]);
    const copy = childrenOf(t.session.view().plan, null).find((i) => i.name === "One day copy");
    if (copy === undefined) throw new Error("no copy");
    expect(h.setUi.mock.calls).toEqual([[{ selected: copy.id, kept: null, follow: copy.id }]]);
  });
});

describe("assign commands", () => {
  const crew = (t: TestSession): Record<string, string> => {
    t.session.apply({ t: "person", op: "add", name: "Mira Okafor", initials: "MO", colour: "violet", after: null });
    const mira = t.session.view().people.people[0].id;
    t.session.apply({ t: "person", op: "add", name: "Ole Berg", initials: "OB", colour: "lime", after: mira });
    return Object.fromEntries(t.session.view().people.people.map((p) => [p.initials, p.id]));
  };

  const assigns = (ctx: CommandCtx): [string, string, string][] => commands(ctx).filter((c) => c.group === "Assign").map((c) => [c.id, c.group, c.label]);

  it("offers one command per live person for a selected task or milestone, Unassign for the held ones", async () => {
    const t = await made(SMALL);
    const p = crew(t);
    t.session.apply({ t: "assign", items: ["a"], person: p.OB });
    expect(assigns(harness(t, { selected: "a" }).ctx)).toEqual([
      [`assign:${p.MO}`, "Assign", "Assign to Mira Okafor"],
      [`assign:${p.OB}`, "Assign", "Unassign Ole Berg"],
    ]);
    expect(assigns(harness(t, { selected: "m" }).ctx).map(([, , label]) => label)).toEqual(["Assign to Mira Okafor", "Assign to Ole Berg"]);
  });

  it("runs assign and unassign on the selection, each one undo entry", async () => {
    const t = await made(SMALL);
    const p = crew(t);
    t.session.apply({ t: "assign", items: ["a"], person: p.OB });
    const apply = vi.spyOn(t.session, "apply");
    find(harness(t, { selected: "a" }).ctx, `assign:${p.MO}`).run();
    find(harness(t, { selected: "a" }).ctx, `assign:${p.OB}`).run();
    expect(created(apply)).toEqual([
      { t: "assign", items: ["a"], person: p.MO },
      { t: "unassign", items: ["a"], person: p.OB },
    ]);
    expect(t.session.view().people.assignees.get("a")?.map((x) => (x.kind === "live" ? x.person.name : null))).toEqual(["Mira Okafor"]);
    t.session.undo();
    expect(t.session.view().people.assignees.get("a")?.map((x) => (x.kind === "live" ? x.person.name : null))).toEqual(["Mira Okafor", "Ole Berg"]);
  });

  it("offers none for a group, a trashed item, a read-only plan, no selection or a plan without people", async () => {
    const t = await made(SMALL);
    expect(assigns(harness(t, { selected: "a" }).ctx)).toEqual([]);
    crew(t);
    expect(assigns(harness(t, { selected: "g1" }).ctx)).toEqual([]);
    expect(assigns({ ...harness(t, { selected: "a" }).ctx, readOnly: true })).toEqual([]);
    expect(assigns(harness(t).ctx)).toEqual([]);
    t.session.apply({ t: "trash", items: ["one"] });
    expect(assigns(harness(t, { selected: "one" }).ctx)).toEqual([]);
  });

  it("toasts the stale confirmation when the person or the item went away after listing", async () => {
    const t = await made(SMALL);
    const p = crew(t);
    const listed = harness(t, { selected: "a" }).ctx;
    const mira = find(listed, `assign:${p.MO}`);
    const ole = find(listed, `assign:${p.OB}`);
    t.session.apply({ t: "person", op: "remove", person: p.MO, to: null });
    const apply = vi.spyOn(t.session, "apply");
    mira.run();
    t.session.apply({ t: "trash", items: ["a"] });
    ole.run();
    expect(created(apply)).toEqual([{ t: "trash", items: ["a"] }]);
    const shown = render(createElement(Toasts));
    const toasts = [...shown.container.querySelectorAll(".toast")];
    expect(toasts.map((e) => [e.className, e.textContent?.includes(STALE_CONFIRM)])).toEqual([
      ["toast bad", true],
      ["toast bad", true],
    ]);
    shown.unmount();
  });

  it("throws, without a toast, when the item is no longer in the plan at all", async () => {
    const t = await made(SMALL);
    const p = crew(t);
    const mira = find(harness(t, { selected: "a" }).ctx, `assign:${p.MO}`);
    const real = t.session.view();
    const items = new Map([...real.plan.items].filter(([id]) => id !== "a"));
    const view = vi.spyOn(t.session, "view").mockReturnValue({ ...real, plan: { ...real.plan, items } });
    const apply = vi.spyOn(t.session, "apply");
    expect(() => mira.run()).toThrow("Palette: assign names item a, which is not in the plan");
    expect(apply).not.toHaveBeenCalled();
    view.mockRestore();
    apply.mockRestore();
    const shown = render(createElement(Toasts));
    expect(shown.container.querySelectorAll(".toast")).toHaveLength(0);
    shown.unmount();
  });
});

describe("print (product-8)", () => {
  it("prints the open plan from the File group with ⌘P on macOS and Ctrl P on Linux and Windows", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const p = find(h.ctx, "print");
    expect([p.label, p.group, p.keys]).toEqual(["Print…", "File", "⌘P"]);
    p.run();
    expect(h.print).toHaveBeenCalledTimes(1);
    const linux = harness(t, {}, [], { device: { deviceId: "pc", name: "pop-os", platform: "linux" } });
    expect(find({ ...linux.ctx, command: false }, "print").keys).toBe("Ctrl P");
    const windows = harness(t, {}, [], { device: { deviceId: "pc", name: "PC", platform: "windows" } });
    expect(find({ ...windows.ctx, command: false }, "print").keys).toBe("Ctrl P");
  });

  it("is not offered without a plan, or on iOS and Android", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    expect(ids({ ...h.ctx, session: null, run: null, undo: null, redo: null })).not.toContain("print");
    const ipad = harness(t, {}, [], { device: { deviceId: "ipad", name: "iPad", platform: "ios" } });
    expect(ids(ipad.ctx)).not.toContain("print");
    const tablet = harness(t, {}, [], { device: { deviceId: "tablet", name: "Android tablet", platform: "android" } });
    expect(ids(tablet.ctx)).not.toContain("print");
  });
});

describe("plan list command", () => {
  it("offers Hide the plan list in the View group with ⌘B in the full form, and toggles the pane", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const ctx: CommandCtx = { ...h.ctx, listMode: "column", list: { open: true, toggle: h.toggleList } };
    const c = find(ctx, "sidebar");
    expect([c.group, c.label, c.keys]).toEqual(["View", "Hide the plan list", "⌘B"]);
    c.run();
    expect([h.toggleList.mock.calls.length, h.setUi.mock.calls]).toEqual([1, []]);
  });

  it("offers Show the plan list with Ctrl B off the Mac for a hidden list, and toggles the pane", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const ctx: CommandCtx = { ...h.ctx, listMode: "column", command: false };
    const c = find(ctx, "sidebar");
    expect([c.group, c.label, c.keys]).toEqual(["View", "Show the plan list", "Ctrl B"]);
    c.run();
    expect([h.toggleList.mock.calls.length, h.setUi.mock.calls]).toEqual([1, []]);
  });

  it("offers it with no open plan too", async () => {
    const t = await made(SMALL);
    const h = harness(t, { plan: null });
    const ctx: CommandCtx = { ...h.ctx, listMode: "column", list: { open: true, toggle: h.toggleList }, session: null, run: null, undo: null, redo: null };
    expect(find(ctx, "sidebar").label).toBe("Hide the plan list");
  });

  it("is not listed outside the full form", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    expect(ids(h.ctx).includes("sidebar")).toBe(false);
    expect(ids({ ...h.ctx, session: null, run: null, undo: null, redo: null }).includes("sidebar")).toBe(false);
    expect(ids({ ...h.ctx, listMode: "phone" }).includes("sidebar")).toBe(false);
  });

  it("toggles the iPad overlay by its own open state, never the saved column", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const shown = find({ ...h.ctx, listMode: "overlay" }, "sidebar");
    expect([shown.group, shown.label, shown.keys]).toEqual(["View", "Show the plan list", "⌘B"]);
    shown.run();
    const hidden = find({ ...h.ctx, listMode: "overlay", list: { open: true, toggle: h.toggleList } }, "sidebar");
    expect(hidden.label).toBe("Hide the plan list");
    hidden.run();
    expect([h.toggleList.mock.calls.length, h.setUi.mock.calls]).toEqual([2, []]);
  });
});

describe("inspector and outline commands", () => {
  it("offers Show and Hide the inspector with ⌥⌘I outside the sheet form with a plan open, and toggles it", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const toggle = vi.fn<() => void>();
    const shown = find({ ...h.ctx, listMode: "column", inspector: { open: true, toggle } }, "inspector");
    expect([shown.group, shown.label, shown.keys]).toEqual(["View", "Hide the inspector", "⌥⌘I"]);
    shown.run();
    expect(toggle).toHaveBeenCalledTimes(1);
    const hidden = find({ ...h.ctx, listMode: "overlay", command: false, inspector: { open: false, toggle } }, "inspector");
    expect([hidden.label, hidden.keys]).toEqual(["Show the inspector", "Ctrl Alt I"]);
    expect(ids({ ...h.ctx, listMode: "sheet", inspector: { open: true, toggle } }).includes("inspector")).toBe(false);
    expect(ids({ ...h.ctx, listMode: "column" }).includes("inspector")).toBe(false);
    expect(ids({ ...h.ctx, listMode: "column", inspector: { open: false, toggle }, session: null, run: null, undo: null, redo: null }).includes("inspector")).toBe(false);
  });

  it("offers Show and Hide the outline with ⌥⌘L on the Timeline only", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const toggle = vi.fn<() => void>();
    const ctx: CommandCtx = { ...h.ctx, listMode: "column", outline: { open: false, toggle } };
    const c = find(ctx, "outline");
    expect([c.group, c.label, c.keys]).toEqual(["View", "Show the outline", "⌥⌘L"]);
    c.run();
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(find({ ...ctx, command: false, outline: { open: true, toggle } }, "outline").label).toBe("Hide the outline");
    expect(find({ ...ctx, command: false }, "outline").keys).toBe("Ctrl Alt L");
    expect(ids({ ...ctx, ui: { ...ctx.ui, view: "board" } }).includes("outline")).toBe(false);
    expect(ids({ ...ctx, session: null, run: null, undo: null, redo: null }).includes("outline")).toBe(false);
  });

  it("offers the outline with its key in the sheet form too, where the key works", async () => {
    const t = await made(SMALL);
    const h = harness(t);
    const toggle = vi.fn<() => void>();
    const c = find({ ...h.ctx, listMode: "sheet", outline: { open: true, toggle } }, "outline");
    expect([c.label, c.keys]).toEqual(["Hide the outline", "⌥⌘L"]);
    expect(keyToCommand({ key: "¬", code: "KeyL", metaKey: true, ctrlKey: false, shiftKey: false, altKey: true }, { command: true, typing: false, dialog: false, selected: false, picked: false, pickable: false, control: false, listMode: "sheet", timeline: true })).toBe(c.id);
  });
});

describe("commands for several items", () => {
  const picking = (picked: readonly string[], pickable: readonly string[] = SMALL.map((s) => s.id ?? s.name), selecting = false) => {
    const all = vi.fn<() => void>();
    const toggleMode = vi.fn<() => void>();
    const clear = vi.fn<() => void>();
    const extend = vi.fn<(by: 1 | -1) => void>();
    const pick: Picking = { state: { picked: new Set(picked), pickAnchor: null, selecting, selected: null }, pickable, api: null, press: () => false, only: vi.fn(), all, toggleMode, clear, extend };
    return { pick, all, toggleMode, clear, extend };
  };

  it("offers Select all shown where something can be picked", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const { pick, all } = picking([]);
    const c = find({ ...ctx, pick }, "select-all");
    expect([c.group, c.label, c.keys, find({ ...ctx, pick, command: false }, "select-all").keys]).toEqual(["Edit", "Select all shown", "⌘A", "Ctrl A"]);
    c.run();
    expect(all).toHaveBeenCalledTimes(1);
    expect(ids(ctx).includes("select-all")).toBe(false);
    expect(ids({ ...ctx, pick: picking([], []).pick }).includes("select-all")).toBe(false);
  });

  it("turns select mode on and off by its name", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const off = picking([]);
    const c = find({ ...ctx, pick: off.pick }, "select-mode");
    expect([c.group, c.label]).toEqual(["Edit", "Select several"]);
    c.run();
    expect(off.toggleMode).toHaveBeenCalledTimes(1);
    expect(find({ ...ctx, pick: picking([], undefined, true).pick }, "select-mode").label).toBe("Done selecting");
    expect(find({ ...ctx, pick: picking([], [], true).pick }, "select-mode").label).toBe("Done selecting");
    expect(ids(ctx).includes("select-mode")).toBe(false);
  });

  it("offers Clear the selection only while several items are selected", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const { pick, clear } = picking(["a", "one"]);
    const c = find({ ...ctx, pick }, "select-clear");
    expect([c.group, c.label, c.keys]).toEqual(["Edit", "Clear the selection", "Esc"]);
    c.run();
    expect(clear).toHaveBeenCalledTimes(1);
    expect(ids({ ...ctx, pick: picking([]).pick }).includes("select-clear")).toBe(false);
  });

  it("extends the selection down and up", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const { pick, extend } = picking([]);
    const both = ["extend-next", "extend-prev"].map((id) => find({ ...ctx, pick }, id));
    expect(both.map((c) => [c.group, c.label, c.keys])).toEqual([
      ["Edit", "Add the next task to the selection", "⇧↓"],
      ["Edit", "Add the previous task to the selection", "⇧↑"],
    ]);
    expect(find({ ...ctx, pick, command: false }, "extend-next").keys).toBe("Shift ↓");
    both.forEach((c) => c.run());
    expect(extend.mock.calls).toEqual([[1], [-1]]);
  });

  it("sets the step of the set, with the keys of the first nine steps, and leaves out the step they all have", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const set = { ...ctx, pick: picking(["a", "one"]).pick };
    expect(ids(ctx).filter((x) => x.startsWith("set-step:"))).toEqual([]);
    const steps = commands(set).filter((c) => c.id.startsWith("set-step:"));
    expect(steps.map((c) => [c.group, c.label, c.keys])).toEqual([
      ["Edit", "Move 2 tasks to Next", "⌥⌘2"],
      ["Edit", "Move 2 tasks to Later", "⌥⌘3"],
      ["Edit", "Move 2 tasks to Done", "⌥⌘4"],
    ]);
    expect(commands({ ...set, command: false }).find((c) => c.id === steps[0].id)?.keys).toBe("Ctrl Alt 2");
    const apply = vi.spyOn(t.session, "apply");
    steps[1].run();
    expect(created(apply)).toEqual([{ t: "toStep", items: ["a", "one"], step: "later" }]);
  });

  it("assigns the set to a person, and takes one off it whom every task has", async () => {
    const t = await made(SMALL);
    ["Ada", "Ben"].forEach((name) => t.session.apply({ t: "person", op: "add", name, initials: name.slice(0, 2).toUpperCase(), colour: "sky", after: null }));
    const idOf = (name: string): string => {
      const p = t.session.view().people.people.find((x) => x.name === name);
      if (p === undefined) throw new Error(`no person ${name}`);
      return p.id;
    };
    t.session.apply({ t: "assign", items: ["a", "one"], person: idOf("Ada") });
    t.session.apply({ t: "assign", items: ["a"], person: idOf("Ben") });
    const { ctx } = harness(t);
    const set = { ...ctx, pick: picking(["a", "one"]).pick };
    const [ada, ben] = ["Ada", "Ben"].map((name) => find(set, `assign-set:${idOf(name)}`));
    expect([ada.group, ada.label, ben.label]).toEqual(["Assign", "Unassign 2 tasks from Ada", "Assign 2 tasks to Ben"]);
    const apply = vi.spyOn(t.session, "apply");
    ada.run();
    ben.run();
    expect(created(apply)).toEqual([
      { t: "unassign", items: ["a", "one"], person: idOf("Ada") },
      { t: "assign", items: ["one"], person: idOf("Ben") },
    ]);
  });

  it("offers no edit that can change nothing in the set", async () => {
    const t = await made(SMALL);
    t.session.apply({ t: "person", op: "add", name: "Ada", initials: "AD", colour: "sky", after: null });
    ["Sort bolts", "Choose paint"].forEach((name) => t.session.apply({ t: "create", kind: "task", name, parent: null, after: null, start: null }));
    const undated = [...t.session.view().plan.items.values()].filter((i) => ["Sort bolts", "Choose paint"].includes(i.name)).map((i) => i.id);
    const { ctx } = harness(t);
    const offered = (picked: readonly string[]): string[] => {
      const set = commands({ ...ctx, pick: picking(picked).pick }).filter((x) => /^(nudge|set-step:|assign-set:)/.test(x.id));
      return [...new Set(set.map((x) => x.id.replace(/([+-]\d|:).*$/, "")))];
    };
    expect(undated).toHaveLength(2);
    expect(offered(undated)).toEqual(["set-step", "assign-set"]);
    expect(offered([...undated, "a"])).toEqual(["nudge", "set-step", "assign-set"]);
    expect(offered(["g1"])).toEqual(["nudge"]);
  });

  it("puts the edits of the set in place of those of one item, each one action", async () => {
    const t = await made(SMALL);
    const { ctx } = harness(t);
    const set = { ...ctx, pick: picking(["a", "one"]).pick };
    expect(ids(set).filter((x) => /^(nudge|resize|trash|duplicate|rename|detail|move|assign:)/.test(x))).toEqual(["nudge+1", "nudge-1", "nudge+5", "nudge-5", "trash"]);
    expect(["nudge+1", "nudge-5", "trash"].map((x) => find(set, x).label)).toEqual(["Move 2 tasks later by 1 working day", "Move 2 tasks earlier by 5 working days", "Move 2 tasks to the Trash"]);
    expect(find({ ...ctx, pick: picking(["g1", "one"]).pick }, "trash").label).toBe("Move 2 items to the Trash");
    const apply = vi.spyOn(t.session, "apply");
    find(set, "nudge+1").run();
    find(set, "trash").run();
    expect(created(apply)).toEqual([
      { t: "move", items: ["a", "one"], days: 1 },
      { t: "trash", items: ["a", "one"] },
    ]);
  });
});

describe("search commands", () => {
  it("offers Search this plan with ⌘F or Ctrl F, asking the toolbar once more, and not on the phone or without a plan", async () => {
    const t = await made(SMALL);
    const h = harness(t, { searchAsk: 4 });
    const c = find(h.ctx, "find");
    expect([c.group, c.label, c.keys]).toEqual(["Edit", "Search this plan", "⌘F"]);
    c.run();
    expect(h.setUi.mock.calls).toEqual([[{ searchAsk: 5 }]]);
    expect(find({ ...h.ctx, command: false }, "find").keys).toBe("Ctrl F");
    expect(ids({ ...h.ctx, listMode: "phone" }).includes("find")).toBe(false);
    expect(ids({ ...h.ctx, session: null, run: null, undo: null, redo: null }).includes("find")).toBe(false);
  });

  it("steps through the List's matches only while a search is set", async () => {
    const t = await made(SMALL);
    const h = harness(t, { view: "list", query: "one", selected: null });
    find(h.ctx, "select-next").run();
    expect(h.setUi.mock.calls).toEqual([[{ selected: "one" }]]);
  });
});

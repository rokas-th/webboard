import { bulkAssign, bulkMove, bulkStep } from "../../actions/bulk";
import type { Built, Intent } from "../../actions/intents";
import { newItemIntent } from "../../actions/newItem";
import type { WeekStart } from "../../domain/dates";
import { stepsOf } from "../../domain/steps";
import type { Item, ItemId, ItemKind, PersonId, PlanId } from "../../domain/model";
import { isTouchOs } from "../../platform";
import type { Clock } from "../../services/clock";
import type { Registry } from "../../store/registry";
import { childrenOf } from "../../plan/project";
import { liveItems } from "../../store/copyPlan";
import type { TemplateId } from "../../store/templates";
import type { PlanSession } from "../../store/session";
import type { Updates } from "../../store/updates";
import { shareOffered, syncOffered } from "../../sync/offered";
import type { ThemeApi } from "../../design/theme/ThemeContext";
import { duplicateRow } from "../duplicate";
import { countedConflicts, goToFirstPatch } from "../choices/HeadCounts";
import { baselineDefault } from "../panel/Baselines";
import { placeStep } from "../panel/placeStep";
import { exportFlow, importFlow } from "../shell/fileFlows";
import { ZOOMS, zoomKeys, zoomStep } from "../shell/zooms";
import type { PlanListMode } from "../shell/planListMode";
import { readBoardPrefs } from "../board/prefs";
import { readListPrefs } from "../list/prefs";
import { stepPatch, tabSearch, unfoldOnBoard } from "../detail/order";
import { savedMatcher, showItem } from "../filter/show";
import { readFilter } from "../filter/store";
import { hasGroup, heldByAll, runBulk } from "../pick/bulkRun";
import type { Picked } from "../pick/text";
import type { Picking } from "../pick/usePicks";
import { WITH_UNDO, type Run } from "../run";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { toast } from "../../design/ui/Toast";
import { heldOf } from "../people/assign";
import { templateList } from "../shell/templateFlows";
import { openTable } from "../shell/tableDraft";
import { lastSection } from "../settings/lastSection";
import type { SettingsSection, SyncPane, UiState, ViewKind, Zoom } from "../state";
import { OTHER, T, type Text } from "../../text";
import { stepLabel } from "../../text/step";
import { PALETTE_TEXT } from "./text";

export type CommandGroup = "create" | "view" | "zoom" | "plan" | "edit" | "assign" | "goTo" | "file" | "help";

export interface Command {
  id: string;
  group: CommandGroup;
  label: string;
  also?: string;
  keys?: string;
  run(): void;
}

type Named = Required<Pick<Command, "label" | "also">>;

const named = (say: (text: Text) => string): Named => ({ label: say(T), also: say(OTHER) });

export interface PaneToggle {
  open: boolean;
  toggle(): void;
}

export interface DetailCommands {
  promote(id: ItemId): void;
  toggleModal(): void;
  rename(id: ItemId): void;
}

export interface CommandCtx {
  session: PlanSession | null;
  registry: Registry;
  ui: UiState;
  setUi(p: Partial<UiState>): void;
  run: Run["run"] | null;
  undo: (() => Built | null) | null;
  redo: (() => Built | null) | null;
  readOnly: boolean;
  command: boolean;
  listMode: PlanListMode;
  list: PaneToggle;
  inspector: PaneToggle | null;
  outline: PaneToggle | null;
  clock: Clock;
  select(id: PlanId): void;
  newPlan(): void;
  newExample(): void;
  copyPlan(): void;
  saveTemplate(): void;
  useTemplate(id: TemplateId): void;
  reveal(target: ItemId | "today"): void;
  print(): void;
  shortcuts(): void;
  updates: Updates | null;
  theme: ThemeApi;
  detail: DetailCommands | null;
  me: PersonId | null;
  week: WeekStart;
  pick: Picking | null;
}

export const NEW_NAME: Readonly<Record<ItemKind, string>> = T.names.newItem;

const KEY = T.common.key;

const VIEWS: readonly (readonly [ViewKind, string])[] = [
  ["timeline", "1"],
  ["board", "2"],
  ["list", "3"],
];

const STEPS: readonly number[] = [1, -1, 5, -5];

const ORDER: readonly (readonly [1 | -1, string, "moveUp" | "moveDown", string])[] = [
  [-1, "up", "moveUp", "↑"],
  [1, "down", "moveDown", "↓"],
];

const signed = (n: number): string => `${n > 0 ? "+" : ""}${n}`;

const deleteKey = (command: boolean): string => (command ? KEY.deleteMac : KEY.delete);

function arrowKeys(command: boolean, n: number, resize: boolean): string {
  const arrow = n > 0 ? "→" : "←";
  const mods = [resize ? (command ? "⇧" : `${KEY.shift} `) : "", Math.abs(n) === 5 ? (command ? "⌥" : `${KEY.alt} `) : ""].join("");
  return mods + arrow;
}

function itemOf(session: PlanSession, id: ItemId): Item {
  const it = session.view().plan.items.get(id);
  if (it === undefined) throw new Error(`Command: no item ${id}`);
  return it;
}

export function createdItem(built: Built): ItemId {
  const [id, ...more] = built.newNotes;
  if (id === undefined || more.length > 0) throw new Error(`Command: the create “${built.action.lbl}” made ${built.newNotes.length} items, not one`);
  return id;
}

function placeOf(session: PlanSession, selected: ItemId | null): { parent: ItemId | null; after: ItemId | null } {
  if (selected === null) return { parent: null, after: null };
  const sel = itemOf(session, selected);
  return sel.kind === "group" ? { parent: sel.id, after: null } : { parent: sel.place.parent, after: sel.id };
}

function newItem(ctx: CommandCtx, session: PlanSession, run: (i: Intent) => Built | null, kind: ItemKind): void {
  const built = run(newItemIntent(session.view(), ctx.clock.today(), kind, NEW_NAME[kind], placeOf(session, ctx.ui.selected)));
  if (built === null) return;
  const id = createdItem(built);
  ctx.setUi({ ...showItem(session.view(), ctx.ui.view, ctx, id), naming: id });
}

const dated = (it: Item): boolean => it.schedule !== null && it.schedule.start !== null;

function resize(session: PlanSession, run: Run["run"], id: ItemId, n: number): void {
  const it = itemOf(session, id);
  if (it.kind === "milestone") return;
  const sc = it.schedule;
  if (it.kind !== "task" || sc === null || sc.start === null) throw new Error(`Command: cannot resize ${it.kind} ${id}, which has no dated schedule`);
  const dur = Math.max(1, sc.dur + n);
  if (dur === sc.dur) return;
  run({ t: "resize", item: id, dur }, WITH_UNDO);
}

function pickCommands(ctx: CommandCtx): Command[] {
  const { pick } = ctx;
  if (pick === null) return [];
  const { selecting, picked } = pick.state;
  const shift = ctx.command ? "⇧" : `${KEY.shift} `;
  const offered = pick.pickable.length > 0;
  const extending: Command[] = offered
    ? [
        { id: "select-all", group: "edit", ...named((text) => text.pick.selectAll), keys: ctx.command ? "⌘A" : `${KEY.ctrl} A`, run: () => pick.all() },
        { id: "extend-next", group: "edit", ...named((text) => text.pick.extendNext), keys: `${shift}↓`, run: () => pick.extend(1) },
        { id: "extend-prev", group: "edit", ...named((text) => text.pick.extendPrev), keys: `${shift}↑`, run: () => pick.extend(-1) },
      ]
    : [];
  const mode: Command[] =
    offered || selecting ? [{ id: "select-mode", group: "edit", ...named((text) => selecting ? text.pick.doneSelecting : text.pick.selectSeveral), run: () => pick.toggleMode() }] : [];
  const clear: Command[] = picked.size > 0 ? [{ id: "select-clear", group: "edit", ...named((text) => text.pick.clearCommand), keys: KEY.escape, run: () => pick.clear() }] : [];
  return [...extending, ...mode, ...clear];
}

function bulkCommands(ctx: CommandCtx, session: PlanSession, run: Run["run"], picks: readonly ItemId[]): Command[] {
  const view = session.view();
  const what: Picked = { n: picks.length, groups: hasGroup(view, picks) };
  const held = heldByAll(view, picks);
  const nudges = STEPS.filter((n) => bulkMove(view, picks, n).intent !== null).map(
    (n): Command => ({
      id: `nudge${signed(n)}`,
      group: "edit",
      ...named((text) => text.pick.moveCommand(what, n)),
      keys: arrowKeys(ctx.command, n, false),
      run: () => void runBulk(session, run, picks, { t: "move", days: n }),
    }),
  );
  const trash: Command = { id: "trash", group: "edit", ...named((text) => text.pick.trashCommand(what)), keys: deleteKey(ctx.command), run: () => void runBulk(session, run, picks, { t: "trash" }) };
  const steps = stepsOf(view.plan).flatMap((s, n): Command[] =>
    bulkStep(view, picks, s.id).intent === null
      ? []
      : [
          {
            id: `set-step:${s.id}`,
            group: "edit",
            ...named((text) => text.pick.stepCommand(what, stepLabel(s))),
            ...(n < 9 ? { keys: `${ctx.command ? "⌥⌘" : `${KEY.ctrl} ${KEY.alt} `}${n + 1}` } : {}),
            run: () => void runBulk(session, run, picks, { t: "step", step: s.id }),
          },
        ],
  );
  const people = view.people.people.flatMap((p): Command[] => {
    const adding = !held.has(p.id);
    if (bulkAssign(view, picks, p.id, adding).intent === null) return [];
    return [
      {
        id: `assign-set:${p.id}`,
        group: "assign",
        ...named((text) => adding ? text.pick.assignCommand(what, p.name) : text.pick.unassignCommand(what, p.name)),
        run: () => void runBulk(session, run, picks, { t: "assign", person: p.id, adding }),
      },
    ];
  });
  return [...nudges, trash, ...steps, ...people];
}

function editCommands(ctx: CommandCtx, session: PlanSession, run: Run["run"]): Command[] {
  if (ctx.pick !== null && ctx.pick.state.picked.size > 0) return bulkCommands(ctx, session, run, [...ctx.pick.state.picked]);
  const sel = ctx.ui.selected;
  if (sel === null) return [];
  const it = session.view().plan.items.get(sel);
  if (it === undefined) return [];
  const detail = ctx.detail;
  const opening: Command[] =
    detail === null
      ? []
      : [
          { id: "detail-modal", group: "edit", ...named((text) => text.palette.toggleModal), keys: KEY.space, run: () => detail.toggleModal() },
          { id: "detail-open", group: "edit", ...named((text) => text.palette.openItem), keys: ctx.command ? "⌘↓" : `${KEY.ctrl} ↓`, run: () => detail.promote(sel) },
          { id: "rename", group: "edit", ...named((text) => ctx.readOnly || it.trashed ? text.palette.showItem : text.palette.renameItem), keys: KEY.enter, run: () => detail.rename(sel) },
        ];
  if (it.trashed) return opening;
  const trash: Command = {
    id: "trash",
    group: "edit",
    ...named((text) => text.palette.trash(it.name)),
    keys: deleteKey(ctx.command),
    run: () => {
      run({ t: "trash", items: [sel] }, WITH_UNDO);
    },
  };
  const duplicate: Command = {
    id: "duplicate",
    group: "edit",
    ...named((text) => text.palette.duplicate(it.name)),
    keys: ctx.command ? "⌘D" : `${KEY.ctrl} D`,
    run: () => duplicateRow(run, () => session.view(), ctx.ui, ctx.setUi, ctx, sel),
  };
  const nudges = STEPS.map(
    (n): Command => ({
      id: `nudge${signed(n)}`,
      group: "edit",
      ...named((text) => text.palette.move(n)),
      keys: arrowKeys(ctx.command, n, false),
      run: () => {
        run({ t: "move", items: [sel], days: n }, WITH_UNDO);
      },
    }),
  );
  const resizes = STEPS.map(
    (n): Command => ({
      id: `resize${signed(n)}`,
      group: "edit",
      ...named((text) => text.palette.resize(n)),
      keys: arrowKeys(ctx.command, n, true),
      run: () => resize(session, run, sel, n),
    }),
  );
  const inList = ctx.ui.view === "list" && it.kind !== "group" && !ctx.readOnly;
  const order = ORDER.flatMap(([by, id, name, arrow]): Command[] => {
    const keys = `${ctx.command ? "⌥" : `${KEY.alt} `}${arrow}`;
    if (inList) return [{ id: `move-${id}`, group: "edit", ...named((text) => text.panel.item[name]), keys, run: () => ctx.setUi({ rowAsk: { item: sel, by } }) }];
    const step = placeStep(session.view().plan, it, by);
    if (step === null) return [];
    return [{ id: `move-${id}`, group: "edit", ...named((text) => text.panel.item[name]), keys, run: () => void run(step, WITH_UNDO) }];
  });
  const copy = ctx.readOnly ? [] : [duplicate];
  if (it.kind === "group") return [...opening, ...nudges, ...order, ...copy, trash];
  const assigns = ctx.readOnly ? [] : assignCommands(session, run, sel);
  if (!dated(it)) return [...opening, ...order, ...copy, trash, ...assigns];
  return [...opening, ...nudges, ...resizes, ...order, ...copy, trash, ...assigns];
}

function assignCommands(session: PlanSession, run: (i: Intent) => Built | null, item: ItemId): Command[] {
  const view = session.view();
  const held = new Set(heldOf(view, item));
  return view.people.people.map(
    (p): Command => ({
      id: `assign:${p.id}`,
      group: "assign",
      ...named((text) => (held.has(p.id) ? text.people.unassign(p.name) : text.people.assignTo(p.name))),
      run: () => {
        const now = session.view();
        const it = now.plan.items.get(item);
        if (it === undefined) throw new Error(`Palette: assign names item ${item}, which is not in the plan`);
        if (it.trashed || !now.people.people.some((x) => x.id === p.id)) {
          toast(STALE_CONFIRM, "bad");
          return;
        }
        run({ t: held.has(p.id) ? "unassign" : "assign", items: [item], person: p.id });
      },
    }),
  );
}

function settingsAt(ctx: CommandCtx, section: SettingsSection): void {
  ctx.theme.preview(null);
  ctx.setUi({ settings: section });
}

function zoomCommands(ctx: CommandCtx): Command[] {
  const keys = zoomKeys(ctx.command);
  const step = (id: string, name: "in" | "out", by: 1 | -1, k: string): Command[] => {
    const next = ctx.ui.view === "timeline" ? zoomStep(ctx.ui.zoom, ctx.ui.fitPpd, by) : null;
    return next === null ? [] : [{ id, group: "zoom", ...named((text) => text.shell.zoom[name]), keys: k, run: () => ctx.setUi({ zoom: next }) }];
  };
  const to = (z: Zoom): Command => ({
    id: `zoom-${z}`,
    group: "zoom",
    ...named((text) => text.shell.zoom.level[z]),
    ...(z === "F" ? { keys: keys.fit } : {}),
    run: () => ctx.setUi({ view: "timeline", zoom: z }),
  });
  return [...step("zoom-in", "in", 1, keys.in), ...step("zoom-out", "out", -1, keys.out), ...ZOOMS.map((z) => to(z.zoom))];
}

function settingsRootAt(ctx: CommandCtx, section: SettingsSection): void {
  ctx.theme.preview(null);
  ctx.setUi({ settings: section, settingsRoot: true });
}

function planCommands(ctx: CommandCtx, session: PlanSession): Command[] {
  const run = ctx.run;
  const undo = ctx.undo;
  const redo = ctx.redo;
  if (run === null || undo === null || redo === null) throw new Error("Commands: an open plan needs run, undo and redo");
  const view = session.view();
  const create = (kind: ItemKind, keys?: string): Command => ({
    id: `new-${kind}`,
    group: "create",
    ...named((text) => text.names.newItem[kind]),
    ...(keys === undefined ? {} : { keys }),
    run: () => newItem(ctx, session, run, kind),
  });
  const views = VIEWS.map(([kind, keys]): Command => ({ id: `view-${kind}`, group: "view", ...named((text) => text.common.view[kind]), keys, run: () => ctx.setUi({ view: kind }) }));
  const zooms = zoomCommands(ctx);
  const baselines = [...view.plan.baselines.values()].map(
    (b): Command => ({
      id: `baseline-show:${b.id}`,
      group: "view",
      ...named((text) => ctx.ui.baseline === b.id ? text.palette.hideBaseline(b.name) : text.palette.compareBaseline(b.name)),
      run: () => ctx.setUi(ctx.ui.baseline === b.id ? { baseline: null } : { view: "timeline", baseline: b.id }),
    }),
  );
  const conflict: Command[] =
    countedConflicts(view).length === 0
      ? []
      : [{ id: "go-first-conflict", group: "plan", ...named((text) => text.choices.goToFirst), run: () => ctx.setUi(goToFirstPatch(session.view(), ctx.ui.collapsed, ctx)) }];
  const tree = (parent: ItemId | null): Item[] =>
    childrenOf(view.plan, parent)
      .filter((it) => !it.trashed)
      .flatMap((it) => [it, ...(it.kind === "group" ? tree(it.id) : [])]);
  const goTo = tree(null).map(
      (it): Command => ({
        id: `goto:${it.id}`,
        group: "goTo",
        label: it.name,
        run: () => {
          ctx.setUi(showItem(session.view(), "timeline", ctx, it.id));
          ctx.reveal(it.id);
        },
      }),
  );
  const step = (id: string, name: "selectNext" | "selectPrevious", keys: string, by: 1 | -1): Command => ({
    id,
    group: "edit",
    ...named((text) => text.palette[name]),
    keys,
    run: () => {
      const view = session.view();
      const plan = view.plan.id;
      const notes = (item: ItemId): string => session.note(item).toString();
      const boardPrefs = readBoardPrefs(window.localStorage, plan);
      const { order } = tabSearch({
        view,
        ui: ctx.ui,
        board: boardPrefs,
        list: readListPrefs(window.localStorage, plan),
        filter: savedMatcher(view, ctx),
        others: readFilter(window.localStorage, plan).others,
        notes,
        me: ctx.me,
        surface: "desk",
      });
      const patch = stepPatch(order, ctx.ui.selected ?? ctx.ui.pickAnchor, by, ctx.ui.view === "timeline");
      if (patch === null) return;
      ctx.setUi(patch);
      unfoldOnBoard(window.localStorage, view, ctx.ui.view, boardPrefs, patch.selected);
    },
  });
  const groups = [...view.plan.items.values()].filter((it) => it.kind === "group" && !it.trashed).map((it) => it.id);
  const folding: Command[] =
    groups.length === 0
      ? []
      : [
          { id: "collapse-all", group: "view", ...named((text) => text.palette.collapseAll), run: () => ctx.setUi({ collapsed: new Set(groups) }) },
          { id: "expand-all", group: "view", ...named((text) => text.palette.expandAll), run: () => ctx.setUi({ collapsed: new Set() }) },
        ];
  const steps = [step("select-next", "selectNext", PALETTE_TEXT.selectNextKeys, 1), step("select-prev", "selectPrevious", PALETTE_TEXT.selectPreviousKeys, -1)];
  const find: Command[] =
    ctx.listMode === "phone" ? [] : [{ id: "find", group: "edit", ...named((text) => text.search.thisPlan), keys: ctx.command ? "⌘F" : `${KEY.ctrl} F`, run: () => ctx.setUi({ searchAsk: ctx.ui.searchAsk + 1 }) }];
  return [
    create("task", "N"),
    create("milestone", "M"),
    create("group"),
    ...views,
    { id: "today", group: "view", ...named((text) => text.shell.toolbar.jumpToday), keys: "T", run: () => ctx.reveal("today") },
    ...steps,
    ...find,
    ...folding,
    ...baselines,
    ...zooms,
    { id: "calendar", group: "plan", ...named((text) => text.palette.calendar), run: () => ctx.setUi({ settings: "working-time" }) },
    {
      id: "save-baseline",
      group: "plan",
      ...named((text) => text.palette.saveBaseline),
      run: () => {
        run({ t: "baseline", op: "save", name: baselineDefault(ctx.clock.today()) });
      },
    },
    ...conflict,
    {
      id: "undo",
      group: "edit",
      ...named((text) => text.common.undo),
      keys: ctx.command ? "⌘Z" : `${KEY.ctrl} Z`,
      run: () => {
        undo();
      },
    },
    {
      id: "redo",
      group: "edit",
      ...named((text) => text.common.redo),
      keys: ctx.command ? "⇧⌘Z" : `${KEY.ctrl} Y`,
      run: () => {
        redo();
      },
    },
    ...pickCommands(ctx),
    ...editCommands(ctx, session, run),
    ...goTo,
  ];
}

function updateCommands(updates: Updates | null): Command[] {
  if (updates === null) return [];
  const k = updates.state().k;
  const check: Command = { id: "update-check", group: "help", ...named((text) => text.palette.checkUpdates), run: () => void updates.check() };
  const install: Command = { id: "update-install", group: "help", ...named((text) => text.palette.installUpdate), run: () => void updates.install() };
  return k === "available" || k === "installFailed" ? [check, install] : [check];
}

export function commands(ctx: CommandCtx): Command[] {
  const current = ctx.ui.plan;
  const failed = ctx.registry.failures();
  const openPlans = ctx.registry
    .plans()
    .filter((l) => !l.trashed && l.id !== current && !failed.has(l.id))
    .map(
      (l): Command => ({
        id: `open-plan:${l.id}`,
        group: "plan",
        ...named((text) => l.name === null ? text.palette.openLoadingPlan : text.palette.openPlan(l.name)),
        run: () => ctx.select(l.id),
      }),
    );
  const session = ctx.session;
  const platform = ctx.registry.device.platform;
  const exportCommand: Command[] = session === null ? [] : [{ id: "export", group: "file", ...named((text) => text.plans.file.export), run: () => void exportFlow(session) }];
  const copyCommands: Command[] =
    session === null || liveItems(session.view().plan).length === 0
      ? []
      : [
          { id: "plan-copy", group: "file", ...named((text) => text.plans.copy.menu), run: () => ctx.copyPlan() },
          { id: "template-save", group: "file", ...named((text) => text.plans.templates.saveMenu), run: () => ctx.saveTemplate() },
        ];
  const templateCommands = templateList(ctx.registry.templates.state()).map(
    (t): Command => ({ id: `template-use:${t.id}`, group: "file", ...named((text) => text.plans.templates.useCommand(t.name)), run: () => ctx.useTemplate(t.id) }),
  );
  const printCommand: Command[] =
    session === null || isTouchOs(platform) ? [] : [{ id: "print", group: "file", ...named((text) => text.palette.print), keys: ctx.command ? "⌘P" : `${KEY.ctrl} P`, run: () => ctx.print() }];
  const planSettingsCommand: Command[] = session === null ? [] : [{ id: "plan-settings", group: "plan", ...named((text) => text.palette.planSettings), run: () => settingsAt(ctx, "overview") }];
  const syncAt = (pane: SyncPane): void => {
    ctx.theme.preview(null);
    ctx.setUi({ settings: "sync", syncPane: pane });
  };
  const syncCommands: Command[] = syncOffered()
    ? [
        { id: "sync-setup", group: "file", ...named((text) => text.sync.pane.setup), run: () => syncAt("setup") },
        { id: "sync-join", group: "file", ...named((text) => text.sync.pane.join), run: () => syncAt("join") },
        { id: "sync-devices", group: "file", ...named((text) => text.palette.syncDevices), run: () => syncAt("devices") },
      ]
    : [];
  const shareCommands: Command[] = shareOffered() ? [{ id: "share-join", group: "file", ...named((text) => text.share.open), run: () => ctx.setUi({ dialog: { t: "share-join" } }) }] : [];
  const paneToggle = (id: string, pane: PaneToggle | null, hide: "hideInspector" | "hideOutline", show: "showInspector" | "showOutline", letter: string): Command[] =>
    pane === null
      ? []
      : [{ id, group: "view", ...named((text) => text.palette[pane.open ? hide : show]), keys: ctx.command ? `⌥⌘${letter}` : `${KEY.ctrl} ${KEY.alt} ${letter}`, run: () => pane.toggle() }];
  const list = ctx.list;
  const sidebarCommand: Command[] =
    ctx.listMode === "column" || ctx.listMode === "overlay"
      ? [{ id: "sidebar", group: "view", ...named((text) => list.open ? text.palette.hidePlanList : text.palette.showPlanList), keys: ctx.command ? "⌘B" : `${KEY.ctrl} B`, run: () => list.toggle() }]
      : [];
  const paneCommands: Command[] = [
    ...(session !== null && (ctx.listMode === "column" || ctx.listMode === "overlay") ? paneToggle("inspector", ctx.inspector, "hideInspector", "showInspector", "I") : []),
    ...(session !== null && ctx.ui.view === "timeline" ? paneToggle("outline", ctx.outline, "hideOutline", "showOutline", "L") : []),
  ];
  const always: Command[] = [
    { id: "new-plan", group: "file", ...named((text) => text.names.newPlan), run: () => ctx.newPlan() },
    { id: "example-plan", group: "file", ...named((text) => text.palette.example), run: () => ctx.newExample() },
    ...copyCommands,
    ...templateCommands,
    ...exportCommand,
    { id: "import", group: "file", ...named((text) => text.plans.file.import), run: () => void importFlow(ctx.registry, (id) => ctx.select(id)) },
    { id: "import-table", group: "file", ...named((text) => text.import.dialog.menu), run: () => openTable(session) },
    ...printCommand,
    ...syncCommands,
    ...shareCommands,
    ...openPlans,
    ...sidebarCommand,
    ...paneCommands,
    { id: "settings", group: "view", ...named((text) => text.settings.open), keys: ctx.command ? "⌘," : `${KEY.ctrl} ,`, run: () => settingsRootAt(ctx, lastSection(window.localStorage, session !== null)) },
    ...planSettingsCommand,
    { id: "theme", group: "view", ...named((text) => text.palette.theme), run: () => settingsAt(ctx, "theme") },
    { id: "theme-cyberdeck", group: "view", ...named((text) => text.palette.cyberdeck), run: () => ctx.theme.useCyberdeck() },
    { id: "palette", group: "help", ...named((text) => text.palette.title), keys: ctx.command ? "⌘K" : `${KEY.ctrl} K`, run: () => ctx.setUi({ dialog: { t: "palette" } }) },
    { id: "shortcuts", group: "help", ...named((text) => text.palette.shortcuts.title), keys: "?", run: () => ctx.shortcuts() },
    { id: "about", group: "help", ...named((text) => text.palette.about), run: () => settingsAt(ctx, "general") },
    ...updateCommands(ctx.updates),
  ];
  return session === null ? always : [...planCommands(ctx, session), ...always];
}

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
import { PICK_TEXT } from "../pick/text";
import type { Picking } from "../pick/usePicks";
import type { Run } from "../run";
import { SEARCH_THIS_PLAN } from "../search/text";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { toast } from "../../design/ui/Toast";
import { heldOf } from "../people/assign";
import { ASSIGN, assignToLabel, unassignLabel } from "../people/text";
import { SHARE_TEXT } from "../share/text";
import { COPY_TEXT, TEMPLATE_TEXT } from "../shell/copyText";
import { templateList } from "../shell/templateFlows";
import { openTable } from "../shell/tableDraft";
import { TABLE_TEXT } from "../shell/tableText";
import { lastSection } from "../settings/lastSection";
import type { SettingsSection, SyncPane, UiState, ViewKind, Zoom } from "../state";

export interface Command {
  id: string;
  group: string;
  label: string;
  keys?: string;
  run(): void;
}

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
  updates: Updates | null;
  theme: ThemeApi;
  detail: DetailCommands | null;
  me: PersonId | null;
  week: WeekStart;
  pick: Picking | null;
}

export const NEW_NAME: Readonly<Record<ItemKind, string>> = { task: "New task", milestone: "New milestone", group: "New group" };

const VIEWS: readonly (readonly [ViewKind, string, string])[] = [
  ["timeline", "Timeline", "1"],
  ["board", "Board", "2"],
  ["list", "List", "3"],
];

const STEPS: readonly number[] = [1, -1, 5, -5];

const ORDER: readonly (readonly [1 | -1, string, string, string])[] = [
  [-1, "up", "Move up", "↑"],
  [1, "down", "Move down", "↓"],
];

const signed = (n: number): string => `${n > 0 ? "+" : ""}${n}`;

const days = (n: number): string => `${Math.abs(n)} working ${Math.abs(n) === 1 ? "day" : "days"}`;

function arrowKeys(command: boolean, n: number, resize: boolean): string {
  const arrow = n > 0 ? "→" : "←";
  const mods = [resize ? (command ? "⇧" : "Shift ") : "", Math.abs(n) === 5 ? (command ? "⌥" : "Alt ") : ""].join("");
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

function resize(session: PlanSession, run: (i: Intent) => Built | null, id: ItemId, n: number): void {
  const it = itemOf(session, id);
  if (it.kind === "milestone") return;
  const sc = it.schedule;
  if (it.kind !== "task" || sc === null || sc.start === null) throw new Error(`Command: cannot resize ${it.kind} ${id}, which has no dated schedule`);
  const dur = Math.max(1, sc.dur + n);
  if (dur === sc.dur) return;
  run({ t: "resize", item: id, dur });
}

function pickCommands(ctx: CommandCtx): Command[] {
  const { pick } = ctx;
  if (pick === null) return [];
  const { selecting, picked } = pick.state;
  const shift = ctx.command ? "⇧" : "Shift ";
  const offered = pick.pickable.length > 0;
  return [
    ...(offered
      ? [
          { id: "select-all", group: "Edit", label: PICK_TEXT.selectAll, keys: ctx.command ? "⌘A" : "Ctrl A", run: () => pick.all() },
          { id: "extend-next", group: "Edit", label: PICK_TEXT.extendNext, keys: `${shift}↓`, run: () => pick.extend(1) },
          { id: "extend-prev", group: "Edit", label: PICK_TEXT.extendPrev, keys: `${shift}↑`, run: () => pick.extend(-1) },
        ]
      : []),
    ...(offered || selecting ? [{ id: "select-mode", group: "Edit", label: selecting ? PICK_TEXT.doneSelecting : PICK_TEXT.selectSeveral, run: () => pick.toggleMode() }] : []),
    ...(picked.size > 0 ? [{ id: "select-clear", group: "Edit", label: PICK_TEXT.clearCommand, keys: "Esc", run: () => pick.clear() }] : []),
  ];
}

function bulkCommands(ctx: CommandCtx, session: PlanSession, run: Run["run"], picks: readonly ItemId[]): Command[] {
  const view = session.view();
  const what = PICK_TEXT.what(picks.length, hasGroup(view, picks));
  const held = heldByAll(view, picks);
  const nudges = STEPS.filter((n) => bulkMove(view, picks, n).intent !== null).map(
    (n): Command => ({
      id: `nudge${signed(n)}`,
      group: "Edit",
      label: PICK_TEXT.moveCommand(what, n),
      keys: arrowKeys(ctx.command, n, false),
      run: () => void runBulk(session, run, picks, { t: "move", days: n }),
    }),
  );
  const trash: Command = { id: "trash", group: "Edit", label: PICK_TEXT.trashCommand(what), keys: "Delete", run: () => void runBulk(session, run, picks, { t: "trash" }) };
  const steps = stepsOf(view.plan).flatMap((s, n): Command[] =>
    bulkStep(view, picks, s.id).intent === null
      ? []
      : [
          {
            id: `set-step:${s.id}`,
            group: "Edit",
            label: PICK_TEXT.stepCommand(what, s.name),
            ...(n < 9 ? { keys: `${ctx.command ? "⌥⌘" : "Ctrl Alt "}${n + 1}` } : {}),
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
        group: ASSIGN,
        label: adding ? PICK_TEXT.assignCommand(what, p.name) : PICK_TEXT.unassignCommand(what, p.name),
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
          { id: "detail-modal", group: "Edit", label: "Toggle the item modal", keys: "Space", run: () => detail.toggleModal() },
          { id: "detail-open", group: "Edit", label: "Open the item", keys: ctx.command ? "⌘↓" : "Ctrl ↓", run: () => detail.promote(sel) },
          { id: "rename", group: "Edit", label: ctx.readOnly || it.trashed ? "Show the item in the inspector" : "Rename the item", keys: "Return", run: () => detail.rename(sel) },
        ];
  if (it.trashed) return opening;
  const trash: Command = {
    id: "trash",
    group: "Edit",
    label: `Move “${it.name}” to the Trash`,
    keys: "Delete",
    run: () => {
      run({ t: "trash", items: [sel] });
    },
  };
  const duplicate: Command = {
    id: "duplicate",
    group: "Edit",
    label: `Duplicate “${it.name}”`,
    keys: ctx.command ? "⌘D" : "Ctrl D",
    run: () => duplicateRow(run, () => session.view(), ctx.ui, ctx.setUi, ctx, sel),
  };
  const nudges = STEPS.map(
    (n): Command => ({
      id: `nudge${signed(n)}`,
      group: "Edit",
      label: `Move ${n > 0 ? "later" : "earlier"} by ${days(n)}`,
      keys: arrowKeys(ctx.command, n, false),
      run: () => {
        run({ t: "move", items: [sel], days: n });
      },
    }),
  );
  const resizes = STEPS.map(
    (n): Command => ({
      id: `resize${signed(n)}`,
      group: "Edit",
      label: `${n > 0 ? "Longer" : "Shorter"} by ${days(n)}`,
      keys: arrowKeys(ctx.command, n, true),
      run: () => resize(session, run, sel, n),
    }),
  );
  const inList = ctx.ui.view === "list" && it.kind !== "group" && !ctx.readOnly;
  const order = ORDER.flatMap(([by, id, label, arrow]): Command[] => {
    const keys = `${ctx.command ? "⌥" : "Alt "}${arrow}`;
    if (inList) return [{ id: `move-${id}`, group: "Edit", label, keys, run: () => ctx.setUi({ rowAsk: { item: sel, by } }) }];
    const step = placeStep(session.view().plan, it, by);
    if (step === null) return [];
    return [{ id: `move-${id}`, group: "Edit", label, keys, run: () => void run(step) }];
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
      group: ASSIGN,
      label: held.has(p.id) ? unassignLabel(p.name) : assignToLabel(p.name),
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
  const step = (id: string, label: string, by: 1 | -1, k: string): Command[] => {
    const next = ctx.ui.view === "timeline" ? zoomStep(ctx.ui.zoom, ctx.ui.fitPpd, by) : null;
    return next === null ? [] : [{ id, group: "Zoom", label, keys: k, run: () => ctx.setUi({ zoom: next }) }];
  };
  const to = (z: Zoom, label: string): Command => ({
    id: `zoom-${z}`,
    group: "Zoom",
    label,
    ...(z === "F" ? { keys: keys.fit } : {}),
    run: () => ctx.setUi({ view: "timeline", zoom: z }),
  });
  return [...step("zoom-in", "Zoom in", 1, keys.in), ...step("zoom-out", "Zoom out", -1, keys.out), ...ZOOMS.map((z) => to(z.zoom, z.name))];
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
    group: "Create",
    label: NEW_NAME[kind],
    ...(keys === undefined ? {} : { keys }),
    run: () => newItem(ctx, session, run, kind),
  });
  const views = VIEWS.map(([kind, label, keys]): Command => ({ id: `view-${kind}`, group: "View", label, keys, run: () => ctx.setUi({ view: kind }) }));
  const zooms = zoomCommands(ctx);
  const baselines = [...view.plan.baselines.values()].map(
    (b): Command => ({
      id: `baseline-show:${b.id}`,
      group: "View",
      label: ctx.ui.baseline === b.id ? `Hide ${b.name}` : `Compare with ${b.name}`,
      run: () => ctx.setUi(ctx.ui.baseline === b.id ? { baseline: null } : { view: "timeline", baseline: b.id }),
    }),
  );
  const conflict: Command[] =
    countedConflicts(view).length === 0
      ? []
      : [{ id: "go-first-conflict", group: "Plan", label: "Go to first conflict", run: () => ctx.setUi(goToFirstPatch(session.view(), ctx.ui.collapsed, ctx)) }];
  const tree = (parent: ItemId | null): Item[] =>
    childrenOf(view.plan, parent)
      .filter((it) => !it.trashed)
      .flatMap((it) => [it, ...(it.kind === "group" ? tree(it.id) : [])]);
  const goTo = tree(null).map(
      (it): Command => ({
        id: `goto:${it.id}`,
        group: "Go to",
        label: it.name,
        run: () => {
          ctx.setUi(showItem(session.view(), "timeline", ctx, it.id));
          ctx.reveal(it.id);
        },
      }),
  );
  const step = (id: string, label: string, keys: string, by: 1 | -1): Command => ({
    id,
    group: "Edit",
    label,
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
          { id: "collapse-all", group: "View", label: "Collapse all groups", run: () => ctx.setUi({ collapsed: new Set(groups) }) },
          { id: "expand-all", group: "View", label: "Expand all groups", run: () => ctx.setUi({ collapsed: new Set() }) },
        ];
  const steps = [step("select-next", "Select the next item", "↓ or J", 1), step("select-prev", "Select the previous item", "↑ or K", -1)];
  const find: Command[] =
    ctx.listMode === "phone" ? [] : [{ id: "find", group: "Edit", label: SEARCH_THIS_PLAN, keys: ctx.command ? "⌘F" : "Ctrl F", run: () => ctx.setUi({ searchAsk: ctx.ui.searchAsk + 1 }) }];
  return [
    create("task", "N"),
    create("milestone", "M"),
    create("group"),
    ...views,
    { id: "today", group: "View", label: "Jump to today", keys: "T", run: () => ctx.reveal("today") },
    ...steps,
    ...find,
    ...folding,
    ...baselines,
    ...zooms,
    { id: "calendar", group: "Plan", label: "Change calendar: region, working days, closures", run: () => ctx.setUi({ settings: "working-time" }) },
    {
      id: "save-baseline",
      group: "Plan",
      label: "Save baseline",
      run: () => {
        run({ t: "baseline", op: "save", name: baselineDefault(ctx.clock.today()) });
      },
    },
    ...conflict,
    {
      id: "undo",
      group: "Edit",
      label: "Undo",
      keys: ctx.command ? "⌘Z" : "Ctrl Z",
      run: () => {
        undo();
      },
    },
    {
      id: "redo",
      group: "Edit",
      label: "Redo",
      keys: ctx.command ? "⇧⌘Z" : "Ctrl Y",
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
  const check: Command = { id: "update-check", group: "Help", label: "Check for updates", run: () => void updates.check() };
  const install: Command = { id: "update-install", group: "Help", label: "Install update and restart", run: () => void updates.install() };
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
        group: "Plan",
        label: `Open ${l.name ?? "Loading…"}`,
        run: () => ctx.select(l.id),
      }),
    );
  const session = ctx.session;
  const platform = ctx.registry.device.platform;
  const exportCommand: Command[] = session === null ? [] : [{ id: "export", group: "File", label: "Export plan…", run: () => void exportFlow(session) }];
  const copyCommands: Command[] =
    session === null || liveItems(session.view().plan).length === 0
      ? []
      : [
          { id: "plan-copy", group: "File", label: COPY_TEXT.menu, run: () => ctx.copyPlan() },
          { id: "template-save", group: "File", label: TEMPLATE_TEXT.saveMenu, run: () => ctx.saveTemplate() },
        ];
  const templateCommands = templateList(ctx.registry.templates.state()).map(
    (t): Command => ({ id: `template-use:${t.id}`, group: "File", label: TEMPLATE_TEXT.useCommand(t.name), run: () => ctx.useTemplate(t.id) }),
  );
  const printCommand: Command[] =
    session === null || isTouchOs(platform) ? [] : [{ id: "print", group: "File", label: "Print…", keys: ctx.command ? "⌘P" : "Ctrl P", run: () => ctx.print() }];
  const planSettingsCommand: Command[] = session === null ? [] : [{ id: "plan-settings", group: "Plan", label: "Plan settings…", run: () => settingsAt(ctx, "overview") }];
  const syncAt = (pane: SyncPane): void => {
    ctx.theme.preview(null);
    ctx.setUi({ settings: "sync", syncPane: pane });
  };
  const syncCommands: Command[] = syncOffered()
    ? [
        { id: "sync-setup", group: "File", label: "Set up sync", run: () => syncAt("setup") },
        { id: "sync-join", group: "File", label: "Join with a code", run: () => syncAt("join") },
        { id: "sync-devices", group: "File", label: "Sync devices", run: () => syncAt("devices") },
      ]
    : [];
  const shareCommands: Command[] = shareOffered() ? [{ id: "share-join", group: "File", label: SHARE_TEXT.open, run: () => ctx.setUi({ dialog: { t: "share-join" } }) }] : [];
  const paneToggle = (id: string, pane: PaneToggle | null, name: string, letter: string): Command[] =>
    pane === null
      ? []
      : [{ id, group: "View", label: `${pane.open ? "Hide" : "Show"} the ${name}`, keys: ctx.command ? `⌥⌘${letter}` : `Ctrl Alt ${letter}`, run: () => pane.toggle() }];
  const list = ctx.list;
  const sidebarCommand: Command[] =
    ctx.listMode === "column" || ctx.listMode === "overlay"
      ? [{ id: "sidebar", group: "View", label: list.open ? "Hide the plan list" : "Show the plan list", keys: ctx.command ? "⌘B" : "Ctrl B", run: () => list.toggle() }]
      : [];
  const paneCommands: Command[] = [
    ...(session !== null && (ctx.listMode === "column" || ctx.listMode === "overlay") ? paneToggle("inspector", ctx.inspector, "inspector", "I") : []),
    ...(session !== null && ctx.ui.view === "timeline" ? paneToggle("outline", ctx.outline, "outline", "L") : []),
  ];
  const always: Command[] = [
    { id: "new-plan", group: "File", label: "New plan", run: () => ctx.newPlan() },
    { id: "example-plan", group: "File", label: "Create the example plan", run: () => ctx.newExample() },
    ...copyCommands,
    ...templateCommands,
    ...exportCommand,
    { id: "import", group: "File", label: "Import plan…", run: () => void importFlow(ctx.registry, (id) => ctx.select(id)) },
    { id: "import-table", group: "File", label: TABLE_TEXT.menu, run: () => openTable(session) },
    ...printCommand,
    ...syncCommands,
    ...shareCommands,
    ...openPlans,
    ...sidebarCommand,
    ...paneCommands,
    { id: "settings", group: "View", label: "Settings…", keys: ctx.command ? "⌘," : "Ctrl ,", run: () => settingsRootAt(ctx, lastSection(window.localStorage, session !== null)) },
    ...planSettingsCommand,
    { id: "theme", group: "View", label: "Theme…", run: () => settingsAt(ctx, "theme") },
    { id: "theme-cyberdeck", group: "View", label: "Use Cyberdeck theme", run: () => ctx.theme.useCyberdeck() },
    { id: "palette", group: "Help", label: "Command palette", keys: ctx.command ? "⌘K" : "Ctrl K", run: () => ctx.setUi({ dialog: { t: "palette" } }) },
    { id: "about", group: "Help", label: "About WebBoard", run: () => settingsAt(ctx, "general") },
    ...updateCommands(ctx.updates),
  ];
  return session === null ? always : [...planCommands(ctx, session), ...always];
}

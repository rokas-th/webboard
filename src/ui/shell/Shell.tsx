import { useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode, type RefObject } from "react";
import { createPortal, flushSync } from "react-dom";
import { Refused } from "../../actions/intents";
import type { ItemId, PlanId } from "../../domain/model";
import { usesNativeAlert } from "../../services/alert";
import type { Clock } from "../../services/clock";
import { AppError } from "../../services/ipc";
import { liveItems } from "../../store/copyPlan";
import { SPACE_PREFIX } from "../../store/plan-id";
import { isGuestCopy, type PlanListing, type Registry } from "../../store/registry";
import type { Template, TemplateId } from "../../store/templates";
import { useNotes, usePlanViewOf, type PlanSession } from "../../store/session";
import { isTouchOs, readPlatform, shortcutsUseCommand, type Platform } from "../../platform";
import { openersFrom, returnLastTo } from "../common/Dialog";
import { closeTopOverlay, commitFocus, letGoOfFocus, useShellLayer } from "../common/dismiss";
import { Sheet } from "../common/Sheet";
import { detailsOf } from "../common/errorText";
import { useFieldAboveKeyboard } from "../common/keyboard";
import { inFlight } from "../../design/ui/inFlight";
import { takeHapticFault } from "../../services/haptics";
import { toast, Toasts, toastWithoutHaptic } from "../../design/ui/Toast";
import { commands, type CommandCtx } from "../palette/commands";
import { isControl, isTyping, keyToCommand } from "../palette/keymap";
import { Palette } from "../palette/Palette";
import { Shortcuts, useMenuShortcuts } from "../palette/Shortcuts";
import { PhoneShell } from "../phone/PhoneShell";
import { withdrawPlanActions } from "../planOffers";
import { OpenChoice, runWith } from "../run";
import { meFor } from "../device";
import { useDevice } from "../DeviceProvider";
import { useAppliedLook } from "../settings/Look";
import { dialogIn, reviewIn, UiContext, useUi, useUiValue, type ShellKind, type SyncPane } from "../state";
import { Board } from "../board/Board";
import type { CalendarStash } from "../calendar/CalendarDialog";
import { ChoiceDialog } from "../choices/ChoiceDialog";
import { ChoiceStashes, type ChoiceStash } from "../choices/pick";
import { FilterBar } from "../filter/FilterBar";
import { SaveView } from "../filter/SaveView";
import { BLANK_RECORD } from "../filter/store";
import { PRINT_NONE_FITS } from "../filter/text";
import { noTaskFits, useFiltered } from "../filter/useFiltered";
import { ghostIds } from "../ghosts";
import { List } from "../list/List";
import { RevertDialog } from "../panel/History";
import { PlanPanel } from "../panel/PlanPanel";
import { DetailContext, type DetailApi } from "../detail/DetailContext";
import { createClickPair, type ClickMark } from "../../design/ui/clickPair";
import { ItemDetail, promoteText, type DetailContainer } from "../detail/ItemDetail";
import { ItemModal, rememberFocus, type FocusMemo } from "../detail/ItemModal";
import { useBoardPrefs } from "../board/prefs";
import { useListPrefs } from "../list/prefs";
import { GROUP_NO_STEP, noStepNumber, SELECTION_GONE } from "../board/text";
import { stepsOf } from "../../domain/steps";
import { stepPatch, tabSearch, unfoldOnBoard, type TabSearch } from "../detail/order";
import type { SearchProps } from "../search/SearchField";
import { countText, HIDDEN_MATCHES } from "../search/text";
import { T } from "../../text";
import { PrintSheet } from "../print/PrintSheet";
import { PrintDialog } from "../print/PrintDialog";
import type { PrintOptions } from "../print/options";
import { loadPrint, savePrint } from "../print/remember";
import { startPrint } from "../print/start";
import { useCanHover } from "../../design/ui/ThemePanel";
import { settingsFrame } from "../settings/frame";
import { lastSection } from "../settings/lastSection";
import { Settings, type SettingsCloser } from "../settings/Settings";
import { followPatch, revealPatch } from "../timeline/open";
import { Timeline, type OutlineControl } from "../timeline/Timeline";
import { runBulk } from "../pick/bulkRun";
import { barShown, clearPicks, NO_KEYS, type PressKeys } from "../pick/picks";
import { usePicks, usePicksLetGo, type Picking } from "../pick/usePicks";
import { SelectionBar } from "../pick/SelectionBar";
import { FirstPlan } from "./FirstPlan";
import { toastRemoteTrash } from "../trashed";
import { HolidayState } from "./HolidayState";
import { ListEdge } from "./ListEdge";
import { shareOffered, syncOffered } from "../../sync/offered";
import { canReload, stopsArrival } from "../../sync/reload";
import { docName, useSyncState } from "../../sync/SyncProvider";
import { RemovedBanner } from "../sync/RemovedBanner";
import { SizeBanner } from "../sync/SizeBanner";
import { SyncActionButtons, syncMessage } from "../sync/SyncPanes";
import { GuestPeopleDialog } from "../share/GuestPeopleDialog";
import { JoinShareDialog } from "../share/JoinShareDialog";
import { ShareBanner } from "../share/ShareBanner";
import { OwnerShareDialog } from "../share/OwnerShareDialog";
import { OwnShareButton } from "../share/OwnShareButton";
import { SHARE_TEXT, shareRole } from "../share/text";
import { FILES_STAY, PlanFailed, ReloadButton } from "./PlanFailed";
import { PlanHead } from "./PlanHead";
import { PlanMenu } from "./PlanMenu";
import { PaneDivider } from "../../design/ui/PaneDivider";
import { PaneEdge, returnFocus } from "../../design/ui/PaneEdge";
import { usePaneEdgeReveal } from "../../design/ui/paneEdgeReveal";
import { PANE_LIMITS, paneLayout, RAIL } from "../../design/ui/paneLayout";
import { paneDevice, usePanes, type PaneDevice, type PaneKey, type PaneSet, type PaneState } from "../../design/ui/panes";
import { NOT_A_PANE_OVERLAY, PaneOverlay } from "./PlanOverlay";
import { useShellShape, type PlanListMode, type Shape, type ToolbarTier } from "./planListMode";
import { ConvertedReport } from "./ConvertedReport";
import { ImportTable } from "./ImportTable";
import { shownTable } from "./tableDraft";
import { askCopy, CopyPlanDialog, type CopyAsk } from "./CopyPlanDialog";
import { useMadeToast, type Made } from "./madeToast";
import { shownUpdate, UpdatePreview } from "./UpdatePreview";
import { PurgeConfirm } from "./PurgeConfirm";
import { ReloadConfirm } from "./ReloadConfirm";
import { moveAllToSpace } from "./moving";
import { restorePlan, useCreating, usePlanFiles, usePlanSelection, type Creating, type PlanSelection } from "./selection";
import { ExampleButton, NewPlanButton, Sidebar } from "./Sidebar";
import { listAttention } from "./sidebarAttention";
import { SyncStart } from "./SyncStart";
import { askSave, askTemplate, type AskState, type SaveAsk } from "./templateFlows";
import { RenameTemplateDialog, SaveTemplateDialog } from "./TemplateNameDialog";
import { Toolbar } from "./Toolbar";
import { Tray } from "./Tray";
import { useUpdates, useUpdateState } from "./UpdateLine";
import { INSPECTOR_ID, PLAN_LIST_ID } from "../../design/host";
import { useNativeBackground, useNativeScheme, useTheme } from "../../design/theme/ThemeContext";
import { errorSaid, errorWhole } from "../../services/errorSaid";
import { toastError } from "../common/toastError";

export interface ShellProps {
  registry: Registry;
  clock: Clock;
}

type Reshaping = RefObject<((to: Shape) => void) | null>;

interface WideProps extends ShellProps {
  selection: PlanSelection;
  calendar: RefObject<CalendarStash | null>;
  copying: AskState<CopyAsk>;
  creating: Creating;
  naming: boolean;
  onSaveTemplate(ask: SaveAsk | null): void;
  onRenameTemplate(template: Template): void;
  platform: Platform;
  listMode: WideMode;
  tier: ToolbarTier | null;
  size: WindowSize;
  reshaping: Reshaping;
}

type CompactSheet = "plans" | "plan" | null;

type WideMode = Exclude<PlanListMode, "phone">;

type Drawer = Exclude<PaneKey, "outline">;

const DRAWER_PASS: ReadonlySet<string> = new Set(["sidebar", "inspector", "outline", "palette", "settings", "shortcuts"]);

const SETTINGS_PASSES = "[data-item-modal], [data-settings-modal]";

const INSPECTOR_DRAWER_PASS: ReadonlySet<string> = new Set(["select-all", "extend-next", "extend-prev", "select-next", "select-prev", "detail-modal", "detail-open", "rename"]);

const TO_STEP = /^to-step-([1-9])$/;

const NUDGE = /^nudge([+-][15])$/;

const PICK_ROWS = 'tr[data-lrow], [data-card], [data-outline="open"] .tl-row[data-row]';

const NO_SEARCH: TabSearch = { order: [], match: null, count: null, first: null, pickable: [] };

function nudgeSetByKey(c: CommandCtx, days: number): boolean {
  if (c.pick === null || c.pick.state.picked.size === 0) return false;
  if (c.session === null || c.run === null) throw new Error("Shell: several items are selected without an open plan");
  runBulk(c.session, c.run, [...c.pick.state.picked], { t: "move", days });
  return true;
}

function toStepByKey(c: CommandCtx, n: number): void {
  if (c.session === null) throw new Error(`Shell: ⌥⌘${n} reached the shell without an open plan`);
  if (c.run === null) throw new Error("Shell: an open plan has no run");
  const plan = c.session.view().plan;
  const step = stepsOf(plan)[n - 1];
  if (c.pick !== null && c.pick.state.picked.size > 0) {
    if (step === undefined) toast(noStepNumber(n), "bad");
    else runBulk(c.session, c.run, [...c.pick.state.picked], { t: "step", step: step.id });
    return;
  }
  const sel = c.ui.selected;
  if (sel === null) throw new Error(`Shell: ⌥⌘${n} reached the shell without a selection`);
  const item = plan.items.get(sel);
  if (item === undefined) {
    toast(SELECTION_GONE, "bad");
    return;
  }
  if (item.kind === "group") {
    toast(GROUP_NO_STEP, "bad");
    return;
  }
  if (step === undefined) {
    toast(noStepNumber(n), "bad");
    return;
  }
  c.run({ t: "toStep", items: [sel], step: step.id });
}

const drawerPasses = (drawer: Drawer | null, dialog: boolean, id: string): boolean =>
  drawer === null || dialog || DRAWER_PASS.has(id) || (drawer === "inspector" && INSPECTOR_DRAWER_PASS.has(id));

interface WindowSize {
  w: number;
  h: number;
}

const subscribeResize = (cb: () => void): (() => void) => {
  window.addEventListener("resize", cb);
  return () => window.removeEventListener("resize", cb);
};

function stylesheetListWidth(): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue("--sidebar-w").trim();
  const px = /^(\d+(?:\.\d+)?)px$/.exec(raw);
  if (px === null) throw new Error(`list pane: the stylesheet's --sidebar-w is ${JSON.stringify(raw)}, not a px length`);
  return Number(px[1]);
}

function wideDevice(platform: Platform, size: WindowSize): PaneDevice {
  const device = paneDevice(platform, size.w, size.h);
  if (device === "phone") throw new Error("Shell: the wide shell has no pane record for a phone");
  return device;
}

function itemName(s: PlanSession, id: ItemId): string {
  const it = s.view().plan.items.get(id);
  if (it === undefined) throw new Error(`Shell: no item ${id}`);
  return it.name;
}

function Banner(p: { message: string; children?: ReactNode }) {
  return (
    <div className="banner bad">
      <span className="banner-text">{p.message}</span>
      {p.children}
    </div>
  );
}

function IndexBanner(p: { registry: Registry; error: AppError }) {
  const reloadable = canReload(useSyncState().state);
  const [confirm, setConfirm] = useState<string | null>(null);
  const doc = p.registry.indexErrorDoc();
  const space = p.error.code === "store.corrupt" && doc !== null && doc.startsWith(SPACE_PREFIX) ? doc : null;
  const readOnly = p.registry.spaceReadOnly();
  const offer = space !== null && !readOnly && syncOffered() ? space : null;
  const asking = usesNativeAlert() && offer !== null && (confirm !== null || p.registry.reloading(offer));
  return (
    <Banner message={errorWhole(p.error)}>
      <button type="button" className="button-small" disabled={asking} onClick={() => void p.registry.retryIndex()}>
        {T.common.tryAgain}
      </button>
      {offer !== null && <ReloadButton enabled={reloadable} small asking={asking} onOpen={() => setConfirm(offer)} />}
      {space !== null && readOnly && <span className="banner-note">{FILES_STAY}</span>}
      {confirm !== null && <ReloadConfirm registry={p.registry} docId={confirm} offered={offer === confirm} onClose={() => setConfirm(null)} />}
    </Banner>
  );
}

function ShownList(p: { children: ReactNode; onFocusOut(): void }) {
  const onFocusOut = useRef(p.onFocusOut);
  useLayoutEffect(() => {
    onFocusOut.current = p.onFocusOut;
  });
  useLayoutEffect(() => {
    const inList = (el: Element | null): boolean => openersFrom(el).some((x) => x.closest(`#${PLAN_LIST_ID}, [data-pane-divider="list"]`) !== null);
    let last = inList(document.activeElement);
    const onFocusIn = (e: FocusEvent): void => {
      last = inList(e.target instanceof Element ? e.target : null);
    };
    const onBlurOut = (e: FocusEvent): void => {
      if (e.relatedTarget !== null) return;
      queueMicrotask(() => {
        const active = document.activeElement;
        if (active === null || active === document.body) last = false;
      });
    };
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onBlurOut);
    return () => {
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("focusout", onBlurOut);
      const active = document.activeElement;
      if (active === null || active === document.body ? last : inList(active)) onFocusOut.current();
    };
  }, []);
  return <>{p.children}</>;
}

function WideShell(p: WideProps) {
  const registry = p.registry;
  const listMode = p.listMode;
  const sheetBase = listMode === "sheet";
  const { state: syncState } = useSyncState();
  const updates = useUpdates();
  const updateState = useUpdateState(updates);
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const inspectorButton = useRef<HTMLButtonElement>(null);
  const focusLeftList = useRef(false);
  const appBody = useRef<HTMLDivElement>(null);
  const { ui, setUi } = useUiValue();
  const theme = useTheme();
  const size = p.size;
  const listDefault = useSyncExternalStore(subscribeResize, stylesheetListWidth);
  const device = wideDevice(p.platform, size);
  const { panes, setPane } = usePanes(device);
  const [drawerAsked, setDrawerAsked] = useState<Drawer | null>(null);
  const closeDrawer = useCallback(() => setDrawerAsked(null), []);
  const { main, open: selectPlan, trashOwn } = p.selection;
  const openPlan = useCallback(
    (id: PlanId): void => {
      selectPlan(id);
      closeDrawer();
    },
    [selectPlan, closeDrawer],
  );
  const files = usePlanFiles(registry, openPlan, p.creating);
  const { creating, importing, importPlan } = files;
  const [namingPlan, setNamingPlan] = useState<PlanId | null>(null);
  const newPlan = (): void => files.newPlan(T.names.newPlan, (message) => toast(message, "bad"), setNamingPlan);
  const newExample = (): void => files.newExample((message) => toast(message, "bad"));
  const [tick, bump] = useReducer((n: number) => n + 1, 0);
  const [sheet, setSheet] = useState<CompactSheet>(null);
  const [printing, setPrinting] = useState<PrintOptions | null>(null);
  const [purging, setPurging] = useState<PlanId | null>(null);
  const [copying, setCopying] = p.copying;
  const root = useRef<HTMLDivElement>(null);
  const drawerDroppedFocus = useRef<Drawer | null>(null);
  const selectedItem = useRef<ItemId | null>(ui.selected);

  const session = main.k === "open" && main.id === ui.plan ? main.session : null;
  const boardPrefs = useBoardPrefs(session === null ? null : session.view().plan.id);
  const listPrefs = useListPrefs(session === null ? null : session.view().plan.id);
  const notesSeen = useNotes(session, ui.query.trim() !== "" || (ui.view === "list" && listPrefs.cols.some((c) => c.id === "note")));
  const shownView = usePlanViewOf(session);
  const filtered = useFiltered(shownView);
  const filter = filtered === null ? null : filtered.match;
  const { others } = filtered === null ? BLANK_RECORD : filtered.record;
  const devicePrefs = useDevice().prefs;
  const me = shownView === null ? null : meFor(devicePrefs, shownView.plan.id);
  const found = useMemo(
    () =>
      session === null || shownView === null
        ? NO_SEARCH
        : tabSearch({
            view: shownView,
            ui: { view: ui.view, collapsed: ui.collapsed, query: ui.query, kept: ui.kept },
            board: boardPrefs,
            list: listPrefs,
            filter,
            others,
            notes: (id) => session.note(id).toString(),
            me,
            surface: "desk",
          }),
    [session, shownView, ui.view, ui.collapsed, ui.query, ui.kept, boardPrefs, listPrefs, filter, others, notesSeen, me],
  );
  const selectedItemShown = session !== null && ui.selected !== null && session.view().plan.items.has(ui.selected) ? ui.selected : null;
  const itemModal = session !== null && selectedItemShown !== null && ui.dialog !== null && ui.dialog.t === "item";
  const modalHidesInspector = itemModal;
  const settingsCloser = useRef<SettingsCloser | null>(null);

  const timeline = session !== null && ui.view === "timeline";
  const inspectorHolds = session !== null;
  const edges = device === "desk" && listMode === "column";
  usePaneEdgeReveal(appBody, edges);
  const layoutOf = (set: PaneSet, hidden: boolean = modalHidesInspector, w: number = size.w) =>
    paneLayout({
      window: w,
      base: listMode,
      outlined: timeline,
      panes: inspectorHolds && !hidden ? set : { ...set, inspector: { ...set.inspector, open: false } },
      listDefault,
      rails: { list: edges, inspector: edges && session !== null && !hidden },
    });
  const layout = layoutOf(panes);
  const { reshaping } = p;
  useLayoutEffect(() => {
    reshaping.current = (to) => {
      const field = document.activeElement;
      const detail = field === null ? null : field.closest('[data-detail="column"], [data-detail="drawer"]');
      if (detail === null) return;
      const stays = to.mode === listMode && wideDevice(to.platform, to.window) === device && layoutOf(panes, modalHidesInspector, to.window.w).inspector.mode === layout.inspector.mode;
      if (stays) return;
      const inDrawer = detail.closest(".inspector-overlay") !== null;
      flushSync(letGoOfFocus);
      if (inDrawer) drawerDroppedFocus.current = "inspector";
    };
    return () => {
      reshaping.current = null;
    };
  });
  const listDrawer = drawerAsked === "list" && layout.list.mode === "overlay";
  const inspectorDrawer = drawerAsked === "inspector" && layout.inspector.mode === "overlay" && session !== null;
  const drawerOpen = listDrawer || inspectorDrawer;
  useEffect(() => {
    if (drawerAsked === "list" && !listDrawer) setDrawerAsked(null);
    if (drawerAsked === "inspector" && !inspectorDrawer) setDrawerAsked(null);
  }, [drawerAsked, listDrawer, inspectorDrawer]);

  const commitPane = (key: PaneKey, next: PaneState): void => {
    setPane(key, next);
    if (device === "desk" && key === "list") setUi({ sidebarOpen: next.open, sidebarWidth: next.w });
  };
  const closeInspectorDrawer = (): void => {
    closeDrawer();
    if (ui.selected !== null) setUi({ selected: null });
  };
  const togglePane = (key: Drawer): void => {
    const slot = layout[key];
    if (slot.mode === "sheet") throw new Error(`Shell: the ${key} pane has no toggle in the sheet form`);
    if (slot.mode === "overlay") {
      if (key === "inspector" && inspectorDrawer) closeInspectorDrawer();
      else setDrawerAsked((d) => (d === key ? null : key));
      return;
    }
    const was = panes[key];
    if (slot.mode === "column") {
      commitPane(key, { open: false, w: was.w });
      return;
    }
    const next: PaneState = { open: true, w: was.w };
    commitPane(key, next);
    if (layoutOf({ ...panes, [key]: next })[key].mode === "overlay") setDrawerAsked(key);
  };
  const toggleOutline = (): void => commitPane("outline", { open: !panes.outline.open, w: panes.outline.w });
  const outline: OutlineControl = {
    open: layout.outline.open,
    width: layout.outline.w,
    stored: panes.outline.w,
    min: PANE_LIMITS.outline.min,
    max: layout.caps.outline,
    def: PANE_LIMITS.outline.def,
    phone: false,
    onCommit: (next) => commitPane("outline", next),
  };
  const listOpen = layout.list.mode === "column" || listDrawer;
  const inspectorOpen = layout.inspector.mode === "column" || inspectorDrawer;

  const uncovered = ui.settings === null && ui.dialog === null && ui.review === null && shownUpdate() === null && shownTable() === null;
  const [quiet, setQuiet] = useState<ItemId | null>(null);
  const seenSelection = useRef<ItemId | null>(uncovered ? null : ui.selected);
  const inspectorMode = layout.inspector.mode;
  const seenSettings = useRef(ui.settings);
  const revealForSelection = useRef<() => void>(() => undefined);
  const modalUp = useRef(itemModal);
  const revealDetail = (): void => {
    const mode = layoutOf(panes, false).inspector.mode;
    if (mode === "overlay") {
      setDrawerAsked("inspector");
      return;
    }
    if (mode !== "closed") return;
    const next: PaneState = { open: true, w: panes.inspector.w };
    commitPane("inspector", next);
    if (layoutOf({ ...panes, inspector: next }, false).inspector.mode === "overlay") setDrawerAsked("inspector");
  };
  const revealsColumn = (): boolean => layoutOf({ ...panes, inspector: { ...panes.inspector, open: true } }, false).inspector.mode === "column";
  const picks = usePicks({
    ui,
    setUi,
    pickable: session === null || session.readOnly ? null : found.pickable,
    view: shownView,
    opensColumn: revealsColumn,
    onPruned: (selected) => {
      seenSelection.current = selected;
    },
  });
  const picking: Picking = {
    ...picks,
    all: () => {
      closeDrawer();
      picks.all();
    },
    extend: (by) => {
      closeDrawer();
      picks.extend(by);
    },
    toggleMode: () => {
      if (!picks.state.selecting) closeDrawer();
      picks.toggleMode();
    },
  };
  const barLeft = useRef<{ anchor: ItemId | null } | null>(null);
  useLayoutEffect(() => {
    const left = barLeft.current;
    if (left === null) return;
    barLeft.current = null;
    const rows = [...document.querySelectorAll<HTMLElement>(PICK_ROWS)];
    const back = rows.find((r) => (r.dataset.lrow ?? r.dataset.card ?? r.dataset.row) === left.anchor) ?? rows[0] ?? document.querySelector<HTMLElement>(".plan-head button");
    back?.focus({ preventScroll: true });
  });
  useShellLayer(picking.state.selecting, picking.clear);
  usePicksLetGo(session, picking.state.picked, registry.device.deviceId);
  useLayoutEffect(() => {
    modalUp.current = itemModal;
    revealForSelection.current = revealDetail;
  });
  useEffect(() => {
    const was = seenSelection.current;
    seenSelection.current = ui.selected;
    if (ui.selected === null || ui.selected === was || modalUp.current || quiet === ui.selected) return;
    revealForSelection.current();
  }, [ui.selected, quiet]);
  if (quiet !== null && quiet !== ui.selected) setQuiet(null);
  useLayoutEffect(() => {
    const was = seenSettings.current;
    seenSettings.current = ui.settings;
    if (was !== null || ui.settings === null) return;
    setSheet(null);
    if (!modalUp.current) return;
    const modal = document.querySelector<HTMLElement>("[data-item-modal]");
    if (modal === null) throw new Error("Shell: Settings opened over the item modal, but the modal is not in the page");
    if (!commitFocus(modal, "The item modal")) {
      setUi({ settings: null, settingsRow: null, settingsRoot: false });
      return;
    }
    setUi({ dialog: null });
  }, [ui.settings, setUi]);

  useEffect(() => {
    selectedItem.current = ui.selected;
  }, [ui.selected]);

  useEffect(() => {
    if (session === null || ui.selected === null || session.view().plan.items.has(ui.selected)) return;
    selectedItem.current = null;
    setUi({ selected: null });
  }, [session, ui.selected, tick, setUi]);

  useEffect(() => {
    if (session === null) return;
    const letGo = (): void => {
      const item = selectedItem.current;
      if (item === null) return;
      const view = session.view();
      const it = view.plan.items.get(item);
      if (it === undefined || !it.trashed || ghostIds(view).has(item)) return;
      selectedItem.current = null;
      setUi({ selected: null });
      toastRemoteTrash(session, item, registry.device.deviceId);
    };
    return session.subscribe(() => {
      bump();
      letGo();
    });
  }, [session, setUi, registry]);

  const openChoice = useCallback(
    (choice: string, side?: string) => setUi({ dialog: side === undefined ? { t: "choice", id: choice } : { t: "choice", id: choice, side } }),
    [setUi],
  );

  const closeDialog = useCallback(() => setUi({ dialog: null }), [setUi]);
  const [shortcuts, setShortcuts] = useState(false);
  const showShortcuts = useCallback(() => setShortcuts(true), []);
  useMenuShortcuts(showShortcuts);
  const joinShare = (): void => {
    setSheet(null);
    setUi({ dialog: { t: "share-join" } });
  };
  const openSync = (pane: SyncPane | null): void => setUi({ settings: "sync", syncPane: pane });

  const clearNaming = useCallback(() => setUi({ naming: null }), [setUi]);

  const clearPlanNaming = useCallback(() => setNamingPlan(null), []);

  const plans = registry.plans();
  const listingOf = (id: PlanId): PlanListing | undefined => plans.find((l) => l.id === id);

  const moveToSpace = (id: PlanId): void => {
    try {
      registry.movePlanToSpace(id);
    } catch (e) {
      if (!(e instanceof Refused)) throw e;
      toast(e.message, "bad");
      return;
    }
    toast(T.plans.list.movedToSpace(1));
  };

  const moveAll = (ids: readonly PlanId[]): void => moveAllToSpace(registry, ids);

  const sel = ui.plan;
  const listing = sel === null ? undefined : listingOf(sel);
  const failure = sel === null ? undefined : registry.failures().get(sel);
  const guest = shareOffered() && listing !== undefined && isGuestCopy(listing) ? listing.share : undefined;
  const ownPlan = shareOffered() && listing !== undefined && !isGuestCopy(listing) && !listing.trashed ? listing : undefined;
  const openPeople = (): void => setUi({ dialog: { t: "share-people" } });
  const indexError = registry.indexError();
  const settingsError = registry.settingsError();
  const readOnly = session?.readOnly ?? false;
  const platform = registry.device.platform;
  const mac = platform === "macos";
  const command = shortcutsUseCommand(readPlatform(window).os);
  const print = (): void => {
    if (filtered !== null && noTaskFits(filtered)) {
      toast(PRINT_NONE_FITS);
      return;
    }
    setUi({ dialog: { t: "print", start: loadPrint(window.localStorage) } });
  };
  const printWith = (options: PrintOptions): void => {
    flushSync(closeDialog);
    void startPrint(platform, options, setPrinting);
    savePrint(window.localStorage, options);
  };

  useEffect(() => withdrawPlanActions, [session]);
  const announceMade = useMadeToast(registry, p.selection, ui.plan);
  const copyMade = (made: Made): void => {
    announceMade(made);
    setNamingPlan(made.id);
  };
  const copyPlan = (): void => {
    if (session === null) throw new Error("Shell: no open plan to duplicate");
    setCopying(askCopy(session));
  };
  const saveTemplate = (): void => {
    if (session === null) throw new Error("Shell: no open plan to save as a template");
    p.onSaveTemplate(askSave(registry, session));
  };
  const closePlanList = (): void =>
    flushSync(() => {
      setSheet(null);
      closeDrawer();
    });
  const copyFromList = (): void => {
    closePlanList();
    copyPlan();
  };
  const fromTemplate = (id: TemplateId): void => {
    closePlanList();
    setCopying(askTemplate(registry, id, ui.plan));
  };
  const runner = useMemo(() => (session === null ? null : runWith(session, openChoice)), [session, openChoice]);

  const reveal = (target: ItemId | "today"): void => {
    if (target === "today") {
      setUi({ view: "timeline", reveal: "today" });
      return;
    }
    if (session === null) throw new Error("Shell: nothing to reveal without an open plan");
    setUi(revealPatch(session.view(), ui.collapsed, target));
  };

  const pair = useRef(createClickPair());
  const [focusMemo, setFocusMemo] = useState<FocusMemo | null>(null);
  const liveDetail = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-detail]:not([data-detail="modal"])');
  const scrollerOf = (detail: HTMLElement): HTMLElement => {
    const scroller = detail.closest<HTMLElement>(`#${INSPECTOR_ID}, .sheet-body`);
    if (scroller === null) throw new Error("Shell: the inspector's detail is outside #inspector and .sheet-body");
    return scroller;
  };
  const closeSettingsFirst = (): boolean => {
    if (ui.settings === null) return true;
    const close = settingsCloser.current;
    if (close === null) throw new Error("Shell: Settings is open but has no close to call");
    return close("x");
  };
  const toggleSettings = (): void => {
    if (ui.settings !== null) {
      closeSettingsFirst();
      return;
    }
    setUi({ settings: lastSection(window.localStorage, session !== null), settingsRoot: true });
  };
  const commitDetail = (): boolean => {
    const detail = liveDetail();
    return detail === null || !detail.contains(document.activeElement) || flushSync(() => commitFocus(detail, "The inspector"));
  };
  const promote = (id: ItemId): void => {
    if (session === null || !session.view().plan.items.has(id)) throw new Error(`Shell: no item ${id} to open as a modal`);
    if (!closeSettingsFirst()) return;
    const detail = liveDetail();
    const memo = detail === null ? null : rememberFocus(detail, scrollerOf(detail));
    if (detail !== null && !flushSync(() => commitFocus(detail, "The inspector"))) return;
    setFocusMemo(memo);
    pair.current.reset();
    setQuiet(null);
    setDrawerAsked(null);
    setUi({ selected: id, dialog: { t: "item" } });
  };
  const closeItemModal = (): void => {
    setUi({ dialog: null });
    revealDetail();
  };
  const toggleModal = (): void => {
    if (itemModal) throw new Error("Shell: the item modal closes through its own keys and controls, not the command");
    if (ui.selected === null) throw new Error("Shell: no selection to open as a modal");
    promote(ui.selected);
  };
  const rename = (item?: ItemId): void => {
    const target = item ?? ui.selected;
    if (target === null) throw new Error("Shell: no selection to rename");
    if (session === null) throw new Error(`Shell: no open plan to rename ${target} in`);
    const it = session.view().plan.items.get(target);
    if (it === undefined) throw new Error(`Shell: no item ${target} to rename`);
    setQuiet(null);
    setUi(readOnly || it.trashed ? { selected: target } : { selected: target, naming: target });
    if (!itemModal) revealDetail();
  };
  const press = (m: ClickMark, keys: PressKeys = NO_KEYS): void => {
    if (!commitDetail()) return;
    if (picking.press(m.item, keys) || picking.state.selecting) {
      pair.current.reset();
      return;
    }
    setUi(ui.view === "timeline" ? { selected: m.item, follow: m.item } : { selected: m.item });
    if (quiet === m.item) {
      setQuiet(null);
      revealDetail();
    }
    if (pair.current.press(m) === "double") promote(m.item);
  };
  const editRow = (item: ItemId): boolean => {
    if (!commitDetail()) return false;
    pair.current.reset();
    if (item !== ui.selected) setQuiet(item);
    setUi({ selected: item });
    return true;
  };
  const choose = (item: ItemId): boolean => {
    if (!commitDetail()) return false;
    pair.current.reset();
    if (picking.state.picked.has(item)) return true;
    if (item !== ui.selected) setQuiet(item);
    if (!picking.only(item)) setUi({ ...clearPicks(picking.state), selected: item });
    return true;
  };
  const scrimPress = (x: number, y: number, at: number): boolean => {
    const item = ui.selected;
    if (item === null || pair.current.press({ item, x, y, at }) === "single") {
      pair.current.reset();
      return false;
    }
    promote(item);
    return true;
  };
  const deselected = ui.selected === null;
  useEffect(() => {
    pair.current.reset();
  }, [ui.view]);
  useEffect(() => {
    if (deselected) pair.current.reset();
  }, [deselected]);
  useEffect(() => {
    if (ui.dialog !== null && ui.dialog.t === "item" && selectedItemShown === null) setUi({ dialog: null });
  }, [ui.dialog, selectedItemShown, setUi]);
  const modalWas = useRef(itemModal);
  useEffect(() => {
    const was = modalWas.current;
    modalWas.current = itemModal;
    if (!was || itemModal) return;
    const back = liveDetail();
    if (back !== null) {
      back.focus();
      return;
    }
    if (ui.settings !== null || ui.dialog !== null || selectedItemShown === null) return;
    throw new Error("Shell: the item modal closed but no column, drawer or sheet detail came back to take focus");
  }, [itemModal, ui.settings, ui.dialog, selectedItemShown]);

  const ctx: CommandCtx = {
    session,
    registry,
    ui,
    setUi,
    run: runner === null ? null : runner.run,
    undo: runner === null ? null : runner.undo,
    redo: runner === null ? null : runner.redo,
    readOnly,
    command,
    listMode,
    list: { open: listOpen, toggle: () => togglePane("list") },
    inspector: sheetBase ? null : { open: inspectorOpen, toggle: () => togglePane("inspector") },
    outline: { open: panes.outline.open, toggle: toggleOutline },
    clock: p.clock,
    select: openPlan,
    newPlan,
    newExample,
    copyPlan,
    saveTemplate,
    useTemplate: fromTemplate,
    reveal,
    print,
    shortcuts: showShortcuts,
    updates,
    theme,
    detail: session === null ? null : { promote, toggleModal, rename },
    me,
    week: devicePrefs.week,
    pick: picking.api === null ? null : picking,
  };
  const ctxRef = useRef(ctx);
  const openDrawer: Drawer | null = listDrawer ? "list" : inspectorDrawer ? "inspector" : null;
  const drawerRef = useRef(openDrawer);
  const toggleRef = useRef(toggleSettings);
  useLayoutEffect(() => {
    ctxRef.current = ctx;
    drawerRef.current = openDrawer;
    toggleRef.current = toggleSettings;
  });

  const runCommand = useCallback((id: string): void => {
    const cmd = commands(ctxRef.current).find((c) => c.id === id);
    if (cmd === undefined) throw new Error(`Shell: no command ${id} here`);
    cmd.run();
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.defaultPrevented) return;
      const c = ctxRef.current;
      const target = e.target instanceof Element ? e.target : null;
      if (target !== null && target.closest('[role="menu"]') !== null && e.key !== "Escape") return;
      const typing = isTyping(e.target, e.key);
      const modals = [...document.querySelectorAll(`[aria-modal="true"]${NOT_A_PANE_OVERLAY}`)];
      const dialog = c.ui.dialog !== null || modals.length > 0 || document.querySelector("[data-keys-off]") !== null;
      const id = keyToCommand(e, { command: c.command, typing, dialog, selected: c.ui.selected !== null, picked: c.pick !== null && c.pick.state.picked.size > 0, pickable: c.pick !== null, control: isControl(e.target), listMode: c.listMode, timeline: c.session !== null && c.ui.view === "timeline" });
      if (id === null || !drawerPasses(drawerRef.current, dialog, id)) return;
      if (id === "settings") {
        const quiet = c.ui.dialog === null || c.ui.dialog.t === "item";
        const passes = modals.length === 0 || (modals.length === 1 && (c.ui.settings !== null || modals.every((m) => m.matches(SETTINGS_PASSES))));
        if (!quiet || !passes) return;
        e.preventDefault();
        toggleRef.current();
        return;
      }
      if (id === "detail-modal" && e.repeat) {
        e.preventDefault();
        return;
      }
      if (id === "close-dialog") {
        if (!closeTopOverlay()) c.setUi({ dialog: null });
        return;
      }
      if (id === "deselect") {
        c.setUi({ selected: null, selecting: false });
        return;
      }
      const stepKey = TO_STEP.exec(id);
      if (stepKey !== null) {
        e.preventDefault();
        toStepByKey(c, Number(stepKey[1]));
        return;
      }
      const nudge = NUDGE.exec(id);
      if (nudge !== null && nudgeSetByKey(c, Number(nudge[1]))) {
        e.preventDefault();
        return;
      }
      const cmd = commands(c).find((x) => x.id === id);
      if (cmd === undefined) return;
      e.preventDefault();
      cmd.run();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const content = (() => {
    if (sel === null) {
      return (
        <div className="empty-state">
          <FirstPlan registry={registry} />
          <div className="empty-actions">
            <NewPlanButton creating={creating} onNew={() => newPlan()} />
            <ExampleButton creating={creating} onExample={newExample} />
            <button type="button" {...inFlight(importing, importPlan)}>
              {importing ? <span className="dim">{T.plans.file.importing}</span> : T.plans.file.import}
            </button>
            <SyncStart onSync={openSync} onJoinShare={joinShare} />
          </div>
        </div>
      );
    }
    if (failure !== undefined && (session === null || (listing !== undefined && !listing.loaded))) {
      return <PlanFailed registry={registry} id={sel} error={failure} onTrash={(id) => void trashOwn(id)} />;
    }
    if (main.k === "incomplete" && main.id === sel) {
      if (guest !== undefined && guest.state !== "live") return <p className="main-note">{SHARE_TEXT.notArrived}</p>;
      if (guest !== undefined) return <p className="main-note">{main.message}</p>;
      if (!stopsArrival(syncState, sel)) return <p className="main-note">{main.message}</p>;
      return (
        <div className="plan-stopped">
          <p className="sync-message bad">{syncMessage(syncState, docName(registry))}</p>
          <SyncActionButtons holds={false}>
            <button type="button" onClick={() => openSync(null)}>
              {T.sync.open}
            </button>
          </SyncActionButtons>
        </div>
      );
    }
    if ((main.k === "failed" || main.k === "error") && main.id === sel) {
      return (
        <Banner message={main.k === "failed" ? errorWhole(main.error) : main.message}>
          <button type="button" className="button-small" onClick={() => openPlan(sel)}>
            {T.common.tryAgain}
          </button>
        </Banner>
      );
    }
    if (session === null || filtered === null) return null;
    return (
      <>
        {failure !== undefined && (
          <Banner message={errorWhole(failure)}>
            <button type="button" className="button-small" onClick={() => void registry.retryPlan(sel)}>
              {T.common.tryAgain}
            </button>
          </Banner>
        )}
        <PlanHead
          session={session}
          local={registry.device.name}
          readOnly={readOnly}
          naming={namingPlan === session.view().plan.id}
          onNamed={clearPlanNaming}
          onChoose={(choice) => openChoice(choice)}
          aside={
            guest !== undefined ? (
              <button type="button" className="button-small share-role-button" onClick={openPeople}>
                {shareRole(guest)}
              </button>
            ) : (
              ownPlan !== undefined && <OwnShareButton share={ownPlan.share} onOpen={openPeople} />
            )
          }
          menu={(open, setOpen) => (
            <PlanMenu
              session={session}
              registry={registry}
              open={open}
              onOpenChange={setOpen}
              onOpen={(id) => openPlan(id)}
              onDuplicate={liveItems(session.view().plan).length === 0 ? null : copyPlan}
              onSaveTemplate={liveItems(session.view().plan).length === 0 ? null : saveTemplate}
              {...(isTouchOs(platform) ? {} : { onPrint: print })}
              {...(ownPlan === undefined ? {} : { onShare: openPeople })}
            />
          )}
        >
          <HolidayState session={session} registry={registry} clock={p.clock} />
        </PlanHead>
        <FilterBar key={filtered.ctx.view.plan.id} filtered={filtered} select={picking.api === null ? null : { on: picking.state.selecting, onToggle: picking.toggleMode }} />
        <div className="view">
          <div className="slot" data-slot={ui.view}>
            {ui.view === "timeline" && <Timeline session={session} filtered={filtered} outline={outline} readOnly={readOnly} />}
            {ui.view === "board" && <Board session={session} readOnly={readOnly} filtered={filtered} />}
            {ui.view === "list" && <List session={session} filtered={filtered} />}
          </div>
          {ui.view === "timeline" && <Tray session={session} filtered={filtered} readOnly={readOnly} />}
          {barShown(picking.state) && (
            <SelectionBar
              session={session}
              picks={picking.state.picked}
              anchor={picking.state.pickAnchor}
              onClear={picking.clear}
              onFocusLost={(anchor) => {
                barLeft.current = { anchor };
              }}
            />
          )}
        </div>
      </>
    );
  })();

  const sidebar = (
    <Sidebar
      registry={registry}
      plans={plans}
      selected={sel}
      creating={creating}
      onNew={() => {
        setSheet(null);
        newPlan();
      }}
      onSelect={(id) => {
        setSheet(null);
        openPlan(id);
      }}
      onTrash={(id) => void trashOwn(id)}
      onRestore={(id) => restorePlan(registry, id)}
      onPurge={setPurging}
      asking={usesNativeAlert() && purging !== null}
      confirming={purging !== null}
      onMove={moveToSpace}
      onMoveAll={moveAll}
      onJoinShare={joinShare}
      onPeople={(id) => {
        setSheet(null);
        openPlan(id);
        openPeople();
      }}
      onTemplate={fromTemplate}
      onRenameTemplate={p.onRenameTemplate}
      source={session === null || liveItems(session.view().plan).length === 0 ? null : { name: session.view().plan.name, onDuplicate: copyFromList }}
    />
  );

  const commitColumn = (): boolean => {
    const column = document.querySelector<HTMLElement>(`#${INSPECTOR_ID} [data-detail="column"]`);
    if (column === null) throw new Error("Shell: the inspector column was asked to close, but its detail is not in the page");
    return flushSync(() => commitFocus(column, "The inspector"));
  };
  const closeColumn = (): void => {
    if (!commitColumn()) return;
    const button = inspectorButton.current;
    if (button === null) throw new Error("Shell: the inspector column closed, but no Inspector button is in the page to take focus");
    commitPane("inspector", { open: false, w: panes.inspector.w });
    button.focus();
  };
  const promoted = promoteText(command);
  const itemDetail = (item: ItemId, s: PlanSession, container: Exclude<DetailContainer, "modal" | "sheet">) => (
    <ItemDetail
      session={s}
      item={item}
      container={container}
      local={registry.device.name}
      command={command}
      readOnly={readOnly}
      naming={ui.naming === item}
      onNamed={clearNaming}
      onExpand={() => promote(item)}
      expandLabel={promoted.label}
      expandTitle={promoted.title}
      {...(container === "column" ? { onClose: closeColumn } : {})}
    />
  );
  const closeSheet = (): void => setSheet(null);
  useEffect(() => {
    if (session === null && sheet === "plan") setSheet(null);
  }, [session, sheet]);
  useEffect(() => {
    if (!sheetBase) setSheet(null);
  }, [sheetBase]);
  const hover = useCanHover();
  const sheets = sheetBase && ui.dialog === null && ui.review === null && (
    <>
      <Sheet open={sheet === "plans"} title={T.plans.list.title} onClose={closeSheet}>
        {sidebar}
      </Sheet>
      {session !== null && (
        <Sheet open={sheet === "plan"} title={T.phone.plan} onClose={closeSheet}>
          <PlanPanel key={session.view().plan.id} session={session} readOnly={readOnly} />
        </Sheet>
      )}
      {session !== null && selectedItemShown !== null && (
        <Sheet open={sheet === null && ui.settings === null && copying === null && !p.naming && quiet !== selectedItemShown} title={itemName(session, selectedItemShown)} onClose={() => setUi({ selected: null })}>
          {itemDetail(selectedItemShown, session, "drawer")}
        </Sheet>
      )}
    </>
  );

  const listColumn = layout.list.mode === "column" ? layout.list.w : null;
  const inspectorColumn = layout.inspector.mode === "column" && session !== null ? layout.inspector.w : null;
  useShellLayer(inspectorColumn !== null && selectedItemShown !== null, () => {
    if (commitColumn()) setUi({ selected: null });
  });
  const listDrawerW = layout.list.mode === "overlay" ? layout.list.w : null;
  const inspectorDrawerW = layout.inspector.mode === "overlay" ? layout.inspector.w : null;
  const listEdge = platform === "ios" && layout.list.mode === "overlay" && !drawerOpen;
  const listShown = listColumn !== null;
  useLayoutEffect(() => {
    if (listShown || !focusLeftList.current) return;
    focusLeftList.current = false;
    const button = sidebarButton.current;
    if (button === null) throw new Error("Shell: focus left the plan list, but no Plan list button is in the page to take it");
    const modal = document.activeElement?.closest('[aria-modal="true"]') ?? null;
    if (modal === null) button.focus();
    else returnLastTo(modal, button);
  }, [listShown]);
  const listSlotMode = layout.list.mode;
  const inspectorButtonShown = !sheetBase && session !== null;
  useLayoutEffect(() => {
    const dropped = drawerDroppedFocus.current;
    if (dropped === null) return;
    drawerDroppedFocus.current = null;
    if (itemModal) return;
    const toInspector = dropped === "inspector" && inspectorButtonShown;
    const button = toInspector ? inspectorButton.current : sidebarButton.current;
    if (button === null) throw new Error(`Shell: the ${dropped} drawer left with focus, but no ${toInspector ? "Inspector" : "Plan list"} button is in the page to take it`);
    returnFocus(button);
  }, [listMode, listSlotMode, inspectorMode, inspectorButtonShown, itemModal]);
  const attention = listAttention({ open: listOpen, plans, failures: registry.failures(), selected: sel, update: updateState });
  const hiddenPlans = sheetBase ? { show: () => setSheet("plans") } : listOpen ? null : { show: () => togglePane("list") };
  const sidebarToggle = sheetBase || edges ? null : { open: listOpen, attention, button: sidebarButton, onToggle: () => togglePane("list") };
  const inspectorToggle = sheetBase || edges ? null : { open: inspectorOpen, button: inspectorButton, onToggle: () => togglePane("inspector") };
  const listSide = edges && layout.list.mode === "column" ? "column" : layout.rails.list ? "rail" : null;
  const inspectorSide = edges && inspectorColumn !== null ? "column" : layout.rails.inspector ? "rail" : null;
  const bodyStyle: CSSProperties = {
    ...(listColumn !== null && panes.list.w !== null ? { "--sidebar-w": `${listColumn}px` } : {}),
    ...(inspectorColumn !== null && panes.inspector.w !== null ? { "--panel-w": `${inspectorColumn}px` } : {}),
  };
  const inspectorBody = (s: PlanSession, container: "column" | "drawer") =>
    selectedItemShown !== null ? itemDetail(selectedItemShown, s, container) : <PlanPanel key={s.view().plan.id} session={s} readOnly={readOnly} />;
  const order = found.order;
  const follows = ui.view === "timeline";
  const search: SearchProps | null =
    session === null
      ? null
      : {
          query: ui.query,
          count: found.count === null ? null : countText(found.count.shown, found.count.total),
          ask: ui.searchAsk,
          onQuery: (query) => setUi({ query }),
          onFirst: () => {
            const { first } = found;
            if (first === null) {
              if (found.count !== null && found.count.shown > 0) toast(HIDDEN_MATCHES);
              return;
            }
            setUi(follows ? followPatch(session.view(), ui.collapsed, first) : { selected: first });
            unfoldOnBoard(window.localStorage, session.view(), ui.view, boardPrefs, first);
          },
        };
  const detailApi: DetailApi = {
    order,
    press,
    promote,
    open: promote,
    choose,
    rename,
    edit: editRow,
    pick: picking.api,
    step: (by) => {
      const patch = stepPatch(order, ui.selected ?? ui.pickAnchor, by, follows);
      if (patch === null) return;
      setUi(patch);
      if (session === null) throw new Error("Shell: a step moved the selection without a session");
      unfoldOnBoard(window.localStorage, session.view(), ui.view, boardPrefs, patch.selected);
    },
  };

  const app = (
    <OpenChoice.Provider value={openChoice}>
      <div ref={root} className="app">
        <Toolbar
          session={session}
          readOnly={readOnly}
          ui={ui}
          setUi={setUi}
          mac={mac}
          command={command}
          onCommand={runCommand}
          onSettings={toggleSettings}
          tier={p.tier}
          compact={sheetBase ? { button: sidebarButton, onPlans: () => setSheet("plans"), onPlan: () => setSheet("plan") } : null}
          sidebar={sidebarToggle}
          hiddenPlans={hiddenPlans}
          inspector={inspectorToggle}
          search={search}
        />
        <div ref={appBody} className="app-body" style={bodyStyle}>
          {listEdge && <ListEdge onOpen={() => setDrawerAsked("list")} />}
          {listSide !== null && (
            <PaneEdge side="list" state={listSide} open={listOpen} drawer={listDrawer} attention={attention} command={command} button={sidebarButton} onToggle={() => togglePane("list")} />
          )}
          {listColumn !== null && (
            <ShownList
              onFocusOut={() => {
                focusLeftList.current = true;
              }}
            >
              {sidebar}
              <PaneDivider
                pane="list"
                side="start"
                label={T.shell.resizeList}
                controls={PLAN_LIST_ID}
                className="sidebar-resizer"
                draggingClass="sidebar-dragging"
                cssVar="--sidebar-w"
                host={appBody}
                width={listColumn}
                stored={panes.list.w}
                min={PANE_LIMITS.list.min}
                max={layout.caps.list}
                def={listDefault}
                onCommit={(next) => commitPane("list", next)}
              />
            </ShownList>
          )}
          <main className="main" inert={drawerOpen}>
            <RemovedBanner session={session} />
            {session !== null && <SizeBanner listing={listing} onDuplicate={liveItems(session.view().plan).length === 0 ? null : copyPlan} />}
            <ShareBanner registry={registry} listing={listing} session={session} removeBelow={failure?.code === "store.corrupt"} />
            {indexError !== null && <IndexBanner registry={registry} error={indexError} />}
            {registry.indexUnreadable().map((line) => (
              <p key={line} className="banner bad">
                {line}
              </p>
            ))}
            {settingsError !== null && (
              <Banner message={errorWhole(settingsError)}>
                <button type="button" className="button-small" onClick={() => void registry.retrySettings()}>
                  {T.common.tryAgain}
                </button>
              </Banner>
            )}
            {content}
          </main>
          {inspectorColumn !== null && session !== null && (
            <>
              <PaneDivider
                pane="inspector"
                side="end"
                label={T.shell.resizeInspector}
                controls={INSPECTOR_ID}
                className="inspector-resizer"
                draggingClass="inspector-dragging"
                cssVar="--panel-w"
                host={appBody}
                width={inspectorColumn}
                stored={panes.inspector.w}
                min={PANE_LIMITS.inspector.min}
                max={layout.caps.inspector}
                def={PANE_LIMITS.inspector.def}
                onCommit={(next) => commitPane("inspector", next)}
              />
              <div id={INSPECTOR_ID} className="slot slot-panel" data-slot="panel">
                {inspectorBody(session, "column")}
              </div>
            </>
          )}
          {inspectorSide !== null && (
            <PaneEdge side="inspector" state={inspectorSide} open={inspectorOpen} drawer={inspectorDrawer} attention={false} command={command} button={inspectorButton} onToggle={() => togglePane("inspector")} />
          )}
          {listDrawerW !== null && (
            <PaneOverlay
              kind="plan"
              label={T.plans.list.title}
              open={listDrawer}
              button={sidebarButton}
              width={listDrawerW}
              inset={listSide === "rail" ? RAIL : 0}
              onClose={closeDrawer}
              onFocusDropped={() => {
                drawerDroppedFocus.current = "list";
              }}
            >
              {sidebar}
            </PaneOverlay>
          )}
          {inspectorDrawerW !== null && session !== null && !modalHidesInspector && (
            <PaneOverlay
              kind="inspector"
              label={T.shell.toolbar.inspector}
              open={inspectorDrawer}
              button={inspectorButton}
              width={inspectorDrawerW}
              inset={inspectorSide === "rail" ? RAIL : 0}
              onClose={closeInspectorDrawer}
              onScrimPress={scrimPress}
              onFocusDropped={() => {
                drawerDroppedFocus.current = "inspector";
              }}
            >
              <div id={INSPECTOR_ID} className="inspector-drawer-body">
                {inspectorBody(session, "drawer")}
              </div>
            </PaneOverlay>
          )}
        </div>
        {sheets}
        {ui.settings !== null && (
          <Settings
            frame={settingsFrame(readPlatform(window).os, listMode)}
            section={ui.settings}
            root={ui.settingsRoot}
            onRoot={(r) => setUi({ settingsRoot: r })}
            row={ui.settingsRow}
            onRowShown={() => setUi({ settingsRow: null })}
            session={session}
            readOnly={readOnly}
            clock={p.clock}
            hover={hover}
            closer={settingsCloser}
            calendar={p.calendar}
            files={files}
            onSection={(s) => setUi({ settings: s })}
            syncPane={ui.syncPane}
            onClose={() => setUi({ settings: null, settingsRow: null, settingsRoot: false, syncPane: null })}
            onSyncPane={(pane) => setUi({ syncPane: pane })}
            onTrashPlan={(id) => void trashOwn(id)}
          />
        )}
        {session !== null && itemModal && selectedItemShown !== null && (
          <ItemModal
            session={session}
            item={selectedItemShown}
            local={registry.device.name}
            command={command}
            readOnly={readOnly}
            naming={ui.naming === selectedItemShown}
            memo={focusMemo}
            onNamed={clearNaming}
            onRename={() => rename(selectedItemShown)}
            onClose={closeItemModal}
          />
        )}
        {session !== null && ui.dialog !== null && ui.dialog.t === "choice" && (
          <ChoiceDialog
            key={`${session.view().plan.id}:${ui.dialog.id}:${ui.dialog.side ?? ""}`}
            session={session}
            id={ui.dialog.id}
            side={ui.dialog.side}
            local={registry.device.name}
            onClose={closeDialog}
          />
        )}
        {session !== null && ui.dialog !== null && ui.dialog.t === "revert" && (
          <RevertDialog key={ui.dialog.id} session={session} id={ui.dialog.id} onClose={() => setUi({ dialog: null })} />
        )}
        {filtered !== null && ui.dialog !== null && ui.dialog.t === "save-view" && <SaveView key={filtered.ctx.view.plan.id} ask={ui.dialog} filtered={filtered} frame="dialog" onClose={closeDialog} />}
        {ui.dialog !== null && ui.dialog.t === "palette" && <Palette commands={commands(ctx)} onClose={closeDialog} />}
        {ui.dialog !== null && ui.dialog.t === "share-join" && <JoinShareDialog onOpened={openPlan} onClose={closeDialog} />}
        {guest !== undefined && ui.dialog !== null && ui.dialog.t === "share-people" && <GuestPeopleDialog key={guest.id} share={guest} name={listing?.name ?? T.shell.sharedPlan} onClose={closeDialog} />}
        {ownPlan !== undefined && ui.dialog !== null && ui.dialog.t === "share-people" && (
          <OwnerShareDialog
            key={ownPlan.id}
            listing={ownPlan}
            name={shownView?.plan.name ?? ownPlan.name ?? T.shell.sharedPlan}
            me={me === null || shownView === null ? "" : (shownView.plan.people.persons.get(me)?.n ?? "")}
            onSync={(pane) => setUi({ dialog: null, settings: "sync", syncPane: pane })}
            onClose={closeDialog}
          />
        )}
        <ConvertedReport />
        <UpdatePreview session={session} />
        <ImportTable registry={registry} session={session} onOpen={openPlan} onMade={announceMade} />
        {purging !== null && <PurgeConfirm registry={registry} id={purging} onClose={() => setPurging((cur) => (cur === purging ? null : cur))} />}
        {filtered !== null && ui.dialog !== null && ui.dialog.t === "print" && <PrintDialog start={ui.dialog.start} filtered={filtered} collapsed={ui.collapsed} onPrint={printWith} onClose={closeDialog} />}
        {printing !== null && filtered !== null && <PrintSheet filtered={filtered} options={printing} collapsed={ui.collapsed} onDone={() => setPrinting(null)} />}
        {copying !== null && (
          <CopyPlanDialog ask={copying} session={session} registry={registry} clock={p.clock} files={files} onMade={copyMade} onClose={() => setCopying((cur) => (cur === copying ? null : cur))} />
        )}
        {shortcuts && createPortal(<Shortcuts listMode={listMode} onClose={() => setShortcuts(false)} />, document.body)}
        <Toasts />
      </div>
    </OpenChoice.Provider>
  );
  return <DetailContext.Provider value={detailApi}>{app}</DetailContext.Provider>;
}

function ShownShell(p: ShellProps & { platform: Platform; listMode: PlanListMode; tier: ToolbarTier | null; size: WindowSize; reshaping: Reshaping }) {
  const selection = usePlanSelection(p.registry);
  const { settings, dialog } = useUiValue().ui;
  const calendar = useRef<CalendarStash | null>(null);
  const copying = useState<CopyAsk | null>(null);
  const creating = useCreating();
  const [saving, setSaving] = useState<SaveAsk | null>(null);
  const [renaming, setRenaming] = useState<Template | null>(null);
  useEffect(() => {
    if (settings === null) calendar.current = null;
  }, [settings]);
  const choice = useRef<ChoiceStash | null>(null);
  const choosing = dialog !== null && dialog.t === "choice";
  useEffect(() => {
    if (!choosing) choice.current = null;
  }, [choosing]);
  const shared = { registry: p.registry, clock: p.clock, selection, calendar, copying, creating, onSaveTemplate: setSaving, onRenameTemplate: setRenaming };
  const frame = p.listMode === "phone" ? "sheet" : "dialog";
  const { main } = selection;
  return (
    <ChoiceStashes.Provider value={choice}>
      {p.listMode === "phone" ? (
        <PhoneShell {...shared} />
      ) : (
        <WideShell {...shared} naming={saving !== null || renaming !== null} platform={p.platform} listMode={p.listMode} tier={p.tier} size={p.size} reshaping={p.reshaping} />
      )}
      {saving !== null &&
        createPortal(
          <SaveTemplateDialog ask={saving} session={main.k === "open" ? main.session : null} registry={p.registry} clock={p.clock} frame={frame} onClose={() => setSaving((cur) => (cur === saving ? null : cur))} />,
          document.body,
        )}
      {renaming !== null && createPortal(<RenameTemplateDialog key={renaming.id} template={renaming} registry={p.registry} frame={frame} onClose={() => setRenaming(null)} />, document.body)}
    </ChoiceStashes.Provider>
  );
}

export function Shell(p: ShellProps) {
  const [ui, setUi] = useUi(useDevice().prefs.tab);
  const uiValue = useMemo(() => ({ ui, setUi }), [ui, setUi]);
  const latest = useRef(ui);
  useLayoutEffect(() => {
    latest.current = ui;
  }, [ui]);
  const onSwitch = useCallback(
    (to: ShellKind): void => {
      flushSync(letGoOfFocus);
      const { view, dialog, review, picked } = latest.current;
      setUi({
        dialog: dialogIn(to, dialog),
        review: reviewIn(review),
        ...(to === "phone" && view === "timeline" ? { query: "" } : {}),
        ...(to === "phone" && picked.size > 0 ? { selecting: true } : {}),
      });
    },
    [setUi],
  );
  const reshaping = useRef<((to: Shape) => void) | null>(null);
  const onReshape = useCallback((to: Shape): void => reshaping.current?.(to), []);
  const { platform, mode: listMode, tier, window: size } = useShellShape(onSwitch, onReshape);
  useNativeBackground(p.registry.device.platform);
  useNativeScheme();
  useAppliedLook();
  useFieldAboveKeyboard();
  useEffect(() => {
    const onError = (e: ErrorEvent): void => {
      const error: unknown = e.error;
      if (error === null || error === undefined) return;
      toastError(error, detailsOf(error));
    };
    const onRejection = (e: PromiseRejectionEvent): void => {
      const show = takeHapticFault(e.reason) ? toastWithoutHaptic : toast;
      show(errorSaid(e.reason).text, "bad", detailsOf(e.reason));
    };
    window.addEventListener("error", onError);
    window.addEventListener("unhandledrejection", onRejection);
    return () => {
      window.removeEventListener("error", onError);
      window.removeEventListener("unhandledrejection", onRejection);
    };
  }, []);
  return (
    <UiContext.Provider value={uiValue}>
      <ShownShell registry={p.registry} clock={p.clock} platform={platform} listMode={listMode} tier={tier} size={size} reshaping={reshaping} />
    </UiContext.Provider>
  );
}

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { BaselineId, ItemId, PlanId } from "../domain/model";
import type { PlanListing } from "../store/registry";
import { toast } from "../design/ui/Toast";
import { T } from "../text";
import type { CalendarReview } from "./calendar/CalendarDialog";
import type { PrintOptions } from "./print/options";
import { NO_PICKS } from "./pick/picks";

export type ViewKind = "timeline" | "board" | "list";
export type FixedZoom = "Y" | "Q" | "2M" | "M" | "2W" | "W" | "D";
export type Zoom = FixedZoom | "F";

export type SyncPane = "setup" | "join" | "pair" | "devices";

export type SettingsSection = "general" | "theme" | "sync" | "files" | "overview" | "people" | "workflow" | "working-time" | "defaults" | "baselines" | "danger";

export type DialogState =
  | { t: "choice"; id: string; side?: string }
  | { t: "palette" }
  | { t: "revert"; id: string }
  | { t: "save-view" }
  | { t: "item" }
  | { t: "share-join" }
  | { t: "share-people" }
  | { t: "print"; start: PrintOptions };

export type ShellKind = "phone" | "wide";

const DIALOG_SHELLS: Readonly<Record<DialogState["t"], readonly ShellKind[]>> = {
  choice: ["phone", "wide"],
  revert: ["phone", "wide"],
  "save-view": ["phone", "wide"],
  palette: ["wide"],
  item: ["wide"],
  "share-join": ["wide"],
  "share-people": ["wide"],
  print: ["wide"],
};

export const dialogIn = (shell: ShellKind, dialog: DialogState | null): DialogState | null => (dialog !== null && DIALOG_SHELLS[dialog.t].includes(shell) ? dialog : null);

// An applied review keeps no draft: only its region is still being saved.
export const reviewIn = (review: CalendarReview | null): CalendarReview | null => (review !== null && review.stash.current !== null ? review : null);

export interface RowAsk {
  item: ItemId;
  by: 1 | -1;
}

export interface UiState {
  plan: PlanId | null;
  view: ViewKind;
  zoom: Zoom;
  fitPpd: number | null;
  selected: ItemId | null;
  kept: ItemId | null;
  picked: ReadonlySet<ItemId>;
  pickAnchor: ItemId | null;
  selecting: boolean;
  collapsed: ReadonlySet<ItemId>;
  baseline: BaselineId | null;
  dialog: DialogState | null;
  review: CalendarReview | null;
  reveal: ItemId | "today" | null;
  follow: ItemId | null;
  naming: ItemId | null;
  settings: SettingsSection | null;
  settingsRow: string | null;
  settingsRoot: boolean;
  syncPane: SyncPane | null;
  sidebarOpen: boolean;
  sidebarWidth: number | null;
  query: string;
  searchAsk: number;
  columnsAsk: number;
  rowAsk: RowAsk | null;
}

export const PLACE_KEY = "webboard.place";
export const NO_PLAN_KEY = "webboard.no-plan";
export const PLACE_UNREADABLE = T.common.unreadable.view;

const VIEWS: readonly string[] = ["timeline", "board", "list"];
const ZOOMS: readonly string[] = ["Y", "Q", "2M", "M", "2W", "W", "D", "F"];

const isView = (v: unknown): v is ViewKind => typeof v === "string" && VIEWS.includes(v);
const isZoom = (v: unknown): v is Zoom => typeof v === "string" && ZOOMS.includes(v);
const isIds = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");
const isWidth = (v: unknown): v is number | null => v === null || (typeof v === "number" && Number.isSafeInteger(v) && v > 0);

export const START_UI: UiState = {
  plan: null,
  view: "timeline",
  zoom: "W",
  fitPpd: null,
  selected: null,
  kept: null,
  picked: NO_PICKS,
  pickAnchor: null,
  selecting: false,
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

type Place = Pick<UiState, "plan" | "view" | "zoom" | "collapsed" | "sidebarOpen" | "sidebarWidth">;

type StoredPlace = Omit<Place, "view"> & { view: ViewKind | null };

function readPlace(raw: string): StoredPlace | null {
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch (e) {
    if (e instanceof SyntaxError) return null;
    throw e;
  }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return null;
  const plan = "plan" in v ? v.plan : START_UI.plan;
  const view = "view" in v ? v.view : undefined;
  const zoom = "zoom" in v ? v.zoom : START_UI.zoom;
  const collapsed = "collapsed" in v ? v.collapsed : [];
  const sidebarOpen = "sidebarOpen" in v ? v.sidebarOpen : START_UI.sidebarOpen;
  const sidebarWidth = "sidebarWidth" in v ? v.sidebarWidth : START_UI.sidebarWidth;
  if (!(plan === null || typeof plan === "string") || !(view === undefined || isView(view)) || !isZoom(zoom) || !isIds(collapsed)) return null;
  if (typeof sidebarOpen !== "boolean" || !isWidth(sidebarWidth)) return null;
  return { plan, view: view ?? null, zoom, collapsed: new Set(collapsed), sidebarOpen, sidebarWidth };
}

export function parsePlace(raw: string, tab: ViewKind): Place | null {
  const place = readPlace(raw);
  return place === null ? null : { ...place, view: place.view ?? tab };
}

function loadPlace(tab: ViewKind): { state: UiState; unreadable: boolean } {
  const fresh: UiState = { ...START_UI, view: tab };
  const raw = window.localStorage.getItem(PLACE_KEY);
  if (raw === null) return { state: fresh, unreadable: false };
  const place = parsePlace(raw, tab);
  if (place === null) return { state: fresh, unreadable: true };
  return { state: { ...START_UI, ...place }, unreadable: false };
}

const writePlace = (s: StoredPlace): void => {
  window.localStorage.setItem(
    PLACE_KEY,
    JSON.stringify({ plan: s.plan, ...(s.view === null ? {} : { view: s.view }), zoom: s.zoom, collapsed: [...s.collapsed], sidebarOpen: s.sidebarOpen, sidebarWidth: s.sidebarWidth }),
  );
};

const savePlace = (s: UiState): void => writePlace(s);

export function forgetLastPlan(): void {
  window.localStorage.setItem(NO_PLAN_KEY, "1");
  const raw = window.localStorage.getItem(PLACE_KEY);
  if (raw === null) return;
  const place = readPlace(raw);
  if (place === null) return;
  writePlace({ ...place, plan: null });
}

export const holdsNoPlan = (): boolean => window.localStorage.getItem(NO_PLAN_KEY) !== null;

export const releaseNoPlan = (): void => window.localStorage.removeItem(NO_PLAN_KEY);

const placeChanged = (a: UiState, b: UiState): boolean =>
  a.plan !== b.plan ||
  a.view !== b.view ||
  a.zoom !== b.zoom ||
  a.collapsed !== b.collapsed ||
  a.sidebarOpen !== b.sidebarOpen ||
  a.sidebarWidth !== b.sidebarWidth;

export function patchUi(prev: UiState, patch: Partial<UiState>): UiState {
  const merged = { ...prev, ...patch };
  if (merged.plan !== prev.plan) return { ...merged, query: patch.query === undefined ? "" : patch.query, kept: null, picked: NO_PICKS, pickAnchor: null, selecting: false };
  const single = patch.selected !== undefined && patch.picked === undefined ? { ...merged, picked: NO_PICKS, pickAnchor: patch.selected } : merged;
  const next = single.picked.size > 0 && single.selected !== null ? { ...single, selected: null } : single;
  const keeps = patch.kept !== undefined || next.kept === null || next.kept === next.selected || next.picked.has(next.kept);
  return keeps ? next : { ...next, kept: null };
}

export type SetUi = (patch: Partial<UiState>) => void;

export interface UiValue {
  ui: UiState;
  setUi: SetUi;
}

export const UiContext = createContext<UiValue | null>(null);

export function useUiValue(): UiValue {
  const value = useContext(UiContext);
  if (value === null) throw new Error("useUiValue needs a UiContext provider");
  return value;
}

export function useUi(tab: ViewKind): [UiState, SetUi] {
  const [loaded] = useState(() => loadPlace(tab));
  const [ui, setState] = useState<UiState>(loaded.state);
  const told = useRef(false);
  useEffect(() => {
    if (!loaded.unreadable || told.current) return;
    told.current = true;
    toast(PLACE_UNREADABLE, "bad");
  }, [loaded]);
  const saved = useRef<UiState>(loaded.state);
  useEffect(() => {
    if (!placeChanged(saved.current, ui)) return;
    saved.current = ui;
    savePlace(ui);
  }, [ui.plan, ui.view, ui.zoom, ui.collapsed, ui.sidebarOpen, ui.sidebarWidth]);
  const setUi = useCallback((patch: Partial<UiState>) => setState((prev) => patchUi(prev, patch)), []);
  return [ui, setUi];
}

export function pickPlan(plans: readonly PlanListing[], current: PlanId | null): PlanId | null {
  if (current !== null && plans.some((p) => p.id === current && !p.trashed)) return current;
  return plans.find((p) => !p.trashed)?.id ?? null;
}

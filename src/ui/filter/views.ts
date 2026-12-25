import { useEffect, useRef, type RefObject } from "react";
import { Refused } from "../../actions/intents";
import { newId } from "../../log/ids";
import { toast } from "../../design/ui/Toast";
import { toastWithPlanAction } from "../planOffers";
import { UNDO } from "../run";
import { useUiValue, type UiState, type ViewKind } from "../state";
import { BLANK_FILTER, isBlank, MAX_VIEW_NAME, MAX_VIEWS, sameFilter } from "./filter";
import { updateViews, useViews, writeFilter, type FilterRecord, type SavedView, type ViewsRead } from "./store";
import { ENTER_NAME, NAME_TOO_LONG, nameReserved, nameTaken, NEW_VIEW, RESERVED_NAMES, VIEW_LIMIT, viewDeleted, viewGone, viewSaved } from "./text";
import type { Filtered } from "./useFiltered";

const NO_VIEWS: readonly SavedView[] = [];

export const activeView = (views: readonly SavedView[], record: FilterRecord): SavedView | null => views.find((v) => v.id === record.view) ?? null;

export const isChanged = (record: FilterRecord, active: SavedView | null): boolean => !sameFilter(record.filter, active === null ? BLANK_FILTER : active.filter);

const sameName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

const reservedLike = (name: string): string | undefined => RESERVED_NAMES.find((r) => sameName(r, name));

const isFree = (views: readonly SavedView[], name: string): boolean => reservedLike(name) === undefined && !views.some((v) => sameName(v.name, name));

const cleanName = (raw: string): string => raw.replace(/[\n\r\t]+/g, " ").trim();

const numbered = (base: string, n: number): string => {
  const end = ` ${n}`;
  return `${base.slice(0, MAX_VIEW_NAME - end.length).trimEnd()}${end}`;
};

const freeFrom = (views: readonly SavedView[], base: string): string => {
  const name = [base, ...Array.from({ length: MAX_VIEWS + 1 }, (_, i) => numbered(base, i + 2))].find((x) => isFree(views, x));
  if (name === undefined) throw new Error(`Views: no free name for ${base} among ${views.length} views`);
  return name;
};

export const freeName = (views: readonly SavedView[]): string => freeFrom(views, NEW_VIEW);

const roomIn = (views: readonly SavedView[]): void => {
  if (views.length >= MAX_VIEWS) throw new Refused(VIEW_LIMIT);
};

export function withView(views: readonly SavedView[], view: SavedView): readonly SavedView[] {
  const name = cleanName(view.name);
  if (name === "") throw new Refused(ENTER_NAME);
  if (name.length > MAX_VIEW_NAME) throw new Refused(NAME_TOO_LONG);
  const reserved = reservedLike(name);
  if (reserved !== undefined) throw new Refused(nameReserved(reserved));
  const taken = views.find((v) => sameName(v.name, name));
  if (taken !== undefined) throw new Refused(nameTaken(taken.name));
  roomIn(views);
  return [...views, { ...view, name }];
}

export function withRestored(views: readonly SavedView[], view: SavedView, at: number): readonly SavedView[] {
  roomIn(views);
  return [...views.slice(0, at), { ...view, name: freeFrom(views, view.name) }, ...views.slice(at)];
}

const placeOf = (views: readonly SavedView[], view: SavedView): number => {
  const at = views.findIndex((v) => v.id === view.id);
  if (at < 0) throw new Refused(viewGone(view.name));
  return at;
};

const orRefuse = (run: () => void): void => {
  try {
    run();
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    toast(e.message, "bad");
  }
};

export interface ViewEdit {
  read: ViewsRead;
  views: readonly SavedView[];
  active: SavedView | null;
  changed: boolean;
  savable: boolean;
  show(view: SavedView | null): void;
  ask(): void;
  keepChanges(): void;
  undoChanges(): void;
  remove(): void;
}

export type TabPatch = (from: ViewKind, to: ViewKind) => Partial<UiState>;

export const deskTab: TabPatch = (_, to) => ({ view: to });

export function useViewEdit({ ctx, record }: Filtered, tabPatch: TabPatch): ViewEdit {
  const { ui, setUi } = useUiValue();
  const plan = ctx.view.plan.id;
  const read = useViews(plan);
  const views = read.k === "ok" ? read.views : NO_VIEWS;
  const active = activeView(views, record);
  const changed = isChanged(record, active);
  const storage = window.localStorage;

  const chosen = (): SavedView => {
    if (active === null) throw new Error("Views: All tasks cannot be saved, undone or deleted");
    return active;
  };
  const show = (view: SavedView | null): void => {
    writeFilter(storage, plan, { ...record, filter: view === null ? BLANK_FILTER : view.filter, view: view === null ? null : view.id });
    setUi({ ...(view === null ? {} : tabPatch(ui.view, view.tab)), kept: null });
  };

  return {
    read,
    views,
    active,
    changed,
    savable: read.k === "ok" && !isBlank(record.filter) && changed,
    show,
    ask: () =>
      orRefuse(() => {
        roomIn(views);
        setUi({ dialog: { t: "save-view" } });
      }),
    keepChanges: () =>
      orRefuse(() => {
        const view = chosen();
        updateViews(storage, plan, (now) => {
          const at = placeOf(now, view);
          return now.map((v, i) => (i === at ? { ...v, tab: ui.view, filter: record.filter } : v));
        });
        toast(viewSaved(view.name));
      }),
    undoChanges: () => {
      writeFilter(storage, plan, { ...record, filter: chosen().filter });
      setUi({ kept: null });
    },
    remove: () =>
      orRefuse(() => {
        const view = chosen();
        const gone = { at: 0 };
        updateViews(storage, plan, (now) => {
          gone.at = placeOf(now, view);
          return now.filter((_, i) => i !== gone.at);
        });
        show(null);
        toastWithPlanAction(
          viewDeleted(view.name),
          { label: UNDO, run: () => orRefuse(() => updateViews(storage, plan, (now) => withRestored(now, view, gone.at))) },
          () => undefined,
        );
      }),
  };
}

export function useViewSaver({ ctx, record }: Filtered): { free: string; save(name: string): void } {
  const { ui } = useUiValue();
  const plan = ctx.view.plan.id;
  const read = useViews(plan);
  return {
    free: freeName(read.k === "ok" ? read.views : NO_VIEWS),
    save: (name) => {
      const view: SavedView = { id: newId(), name: cleanName(name), tab: ui.view, filter: record.filter };
      updateViews(window.localStorage, plan, (now) => withView(now, view));
      writeFilter(window.localStorage, plan, { ...record, view: view.id });
      toast(viewSaved(view.name));
    },
  };
}

export const activeButton = (root: HTMLElement): HTMLElement => {
  const button = root.querySelector<HTMLElement>('[data-view-id][aria-pressed="true"]');
  if (button === null) throw new Error("Views: no active view to focus");
  return button;
};

export function focusAllTasks(root: RefObject<HTMLElement | null>): void {
  const button = root.current?.querySelector<HTMLElement>('[data-view-id=""]');
  if (button === null || button === undefined) throw new Error("Views: no All tasks to focus");
  button.focus();
}

export function useFocusAfterSave(root: RefObject<HTMLElement | null>, savable: boolean): void {
  const { dialog } = useUiValue().ui;
  const saving = dialog !== null && dialog.t === "save-view";
  const latest = useRef(savable);
  const was = useRef(saving);
  useEffect(() => {
    latest.current = savable;
  });
  useEffect(() => {
    const closed = was.current && !saving;
    was.current = saving;
    if (closed && !latest.current && root.current !== null) activeButton(root.current).focus();
  }, [saving, root]);
}

import type { ItemId, PersonId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { boardLayout, cardOrder, filterLayout, phonePrefs, unfoldFor, type BoardSurface } from "../board/layout";
import { writeBoardPrefs, type BoardPrefs } from "../board/prefs";
import { projectBoard } from "../../domain/steps";
import { rowContext, type NoteText } from "../list/columns";
import { listModel } from "../list/model";
import type { ListPrefs } from "../list/prefs";
import { searchCount, type SearchCount } from "../search/count";
import { planMatcher, searchMatcher, type Matcher } from "../search/match";
import type { UiState, ViewKind } from "../state";
import { outlineItems, timelineRows } from "../timeline/rows";

const rowOrder = (view: PlanView, collapsed: ReadonlySet<ItemId>): ItemId[] => timelineRows(view, collapsed).map((r) => r.id);

export function tabOrder(view: PlanView, ui: Pick<UiState, "view" | "collapsed">, boardPrefs: BoardPrefs, listPrefs: ListPrefs, notes: NoteText, me: PersonId | null, match: Matcher | null, surface: BoardSurface): readonly ItemId[] {
  if (ui.view === "timeline") return rowOrder(view, ui.collapsed);
  if (ui.view === "list") return listModel(rowContext(view, notes, me, null), listPrefs, match).order;
  const prefs = surface === "phone" ? phonePrefs(boardPrefs) : boardPrefs;
  return cardOrder(filterLayout(boardLayout(view, projectBoard(view.plan, view.derived), prefs), match), match, surface);
}

export function boardUnfold(view: PlanView, kind: ViewKind, prefs: BoardPrefs, item: ItemId): BoardPrefs | null {
  if (kind !== "board") return null;
  return unfoldFor(boardLayout(view, projectBoard(view.plan, view.derived), prefs), prefs, item);
}

export interface TabSearch {
  order: readonly ItemId[];
  match: Matcher | null;
  count: SearchCount | null;
  first: ItemId | null;
}

function firstOnTimeline(view: PlanView, order: readonly ItemId[], match: Matcher): ItemId | null {
  const items = outlineItems(view).filter((i) => match(i.id));
  const live = items.find((i) => i.kind !== "group") ?? items[0];
  return live === undefined ? (order.find(match) ?? null) : live.id;
}

function firstOf(view: PlanView, kind: ViewKind, order: readonly ItemId[], match: Matcher | null): ItemId | null {
  if (match === null) return order[0] ?? null;
  return kind === "timeline" ? firstOnTimeline(view, order, match) : (order.find(match) ?? null);
}

export function tabSearch(view: PlanView, ui: Pick<UiState, "view" | "collapsed" | "query">, boardPrefs: BoardPrefs, listPrefs: ListPrefs, notes: NoteText, me: PersonId | null, surface: BoardSurface): TabSearch {
  if (ui.view === "list") {
    const ctx = rowContext(view, notes, me, null);
    const match = searchMatcher(ctx, ui.query);
    const model = listModel(ctx, listPrefs, match);
    return { order: model.order, match, count: match === null ? null : { shown: model.shown, total: model.scoped }, first: firstOf(view, ui.view, model.order, match) };
  }
  const match = planMatcher(view, notes, ui.query);
  const order = tabOrder(view, ui, boardPrefs, listPrefs, notes, me, match, surface);
  return { order, match, count: searchCount(view, ui, listPrefs, notes, me, match), first: firstOf(view, ui.view, order, match) };
}

export function stepFrom(order: readonly ItemId[], selected: ItemId | null, by: 1 | -1): ItemId | null {
  if (order.length === 0) return null;
  const at = selected === null ? -1 : order.indexOf(selected);
  const next = at < 0 ? (by > 0 ? 0 : order.length - 1) : Math.min(order.length - 1, Math.max(0, at + by));
  return order[next];
}

export interface StepPatch {
  selected: ItemId;
  follow?: ItemId;
}

export function unfoldOnBoard(storage: Storage, view: PlanView, kind: ViewKind, prefs: BoardPrefs, item: ItemId): void {
  const next = boardUnfold(view, kind, prefs, item);
  if (next === null) return;
  const live = new Set(projectBoard(view.plan, view.derived).steps.map((s) => s.id));
  if (!writeBoardPrefs(storage, view.plan.id, next, live)) throw new Error(`Board: unfolding the column of ${item} wrote nothing`);
}

export function stepPatch(order: readonly ItemId[], selected: ItemId | null, by: 1 | -1, follows: boolean): StepPatch | null {
  const target = stepFrom(order, selected, by);
  if (target === null) return null;
  return follows ? { selected: target, follow: target } : { selected: target };
}

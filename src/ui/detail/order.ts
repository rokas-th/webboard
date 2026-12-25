import type { ItemId, PersonId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { boardLayout, cardOrder, filterLayout, phonePrefs, unfoldFor, type BoardSurface } from "../board/layout";
import { writeBoardPrefs, type BoardPrefs } from "../board/prefs";
import { projectBoard } from "../../domain/steps";
import { fitting, narrowMatcher, type Narrow, type Others } from "../filter/filter";
import { rowContext, type NoteText, type RowContext } from "../list/columns";
import { listModel } from "../list/model";
import type { ListPrefs } from "../list/prefs";
import { searchCount, type SearchCount } from "../search/count";
import { searchMatcher, type Matcher } from "../search/match";
import type { UiState, ViewKind } from "../state";
import { nothingFits, outlineItems, rowFilter, timelineRows } from "../timeline/rows";

function rowOrder(view: PlanView, collapsed: ReadonlySet<ItemId>, { filter, kept }: Narrow, others: Others): ItemId[] {
  const narrowed = rowFilter(view, filter, others, [kept]);
  const rows = timelineRows(view, collapsed, narrowed);
  return narrowed !== null && nothingFits(view, rows, narrowed) ? [] : rows.filter((r) => !r.aside).map((r) => r.id);
}

export function boardUnfold(view: PlanView, kind: ViewKind, prefs: BoardPrefs, item: ItemId): BoardPrefs | null {
  if (kind !== "board") return null;
  return unfoldFor(boardLayout(view, projectBoard(view.plan, view.derived), prefs), prefs, item);
}

export interface TabInput {
  view: PlanView;
  ui: Pick<UiState, "view" | "collapsed" | "query" | "kept">;
  board: BoardPrefs;
  list: ListPrefs;
  filter: Matcher | null;
  others: Others;
  notes: NoteText;
  me: PersonId | null;
  surface: BoardSurface;
}

export interface TabSearch {
  order: readonly ItemId[];
  match: Matcher | null;
  count: SearchCount | null;
  first: ItemId | null;
  pickable: readonly ItemId[];
}

function firstOnTimeline(view: PlanView, order: readonly ItemId[], fits: Matcher): ItemId | null {
  const items = outlineItems(view).filter((i) => fits(i.id));
  const live = items.find((i) => i.kind !== "group") ?? items[0];
  return live === undefined ? (order.find(fits) ?? null) : live.id;
}

function firstOf(view: PlanView, tab: ViewKind, order: readonly ItemId[], narrow: Narrow): ItemId | null {
  if (narrow.search === null) return order[0] ?? null;
  const fits: Matcher = (id) => fitting(narrow, id);
  return tab === "timeline" ? firstOnTimeline(view, order, fits) : (order.find(fits) ?? null);
}

interface TabRows {
  order: readonly ItemId[];
  open: readonly ItemId[];
}

function rowsOf({ view, ui, board, list, others, surface }: TabInput, ctx: RowContext, narrow: Narrow): TabRows {
  if (ui.view === "timeline") {
    const order = rowOrder(view, ui.collapsed, narrow, others);
    const match = narrowMatcher(narrow);
    const joins = (id: ItemId): boolean => narrow.filter === null || view.plan.items.get(id)?.kind !== "group";
    return { order, open: order.filter((id) => (match === null || match(id)) && joins(id)) };
  }
  if (ui.view === "list") {
    const { order } = listModel(ctx, list, narrow);
    return { order, open: order };
  }
  const layout = filterLayout(boardLayout(view, ctx.board, surface === "phone" ? phonePrefs(board) : board), narrow);
  const columns = layout.columns.filter((c) => c.kind === "noStep" || c.kind === "step");
  return { order: cardOrder(layout, surface), open: cardOrder({ ...layout, columns }, surface) };
}

export function tabSearch(input: TabInput): TabSearch {
  const { view, ui, filter, notes, me } = input;
  const ctx = rowContext(view, notes, me, null);
  const search = searchMatcher(ctx, ui.query);
  const narrow: Narrow = { filter, kept: ui.kept, search };
  const { order, open } = rowsOf(input, ctx, narrow);
  return {
    order,
    match: narrowMatcher(narrow),
    count: searchCount(view, ui.view, narrow),
    first: firstOf(view, ui.view, order, narrow),
    pickable: open.filter((id) => !ctx.ghosts.has(id)),
  };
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

import type { WeekStart } from "../../domain/dates";
import type { ItemId, PersonId } from "../../domain/model";
import type { PlanView } from "../../store/doc";
import { toast } from "../../design/ui/Toast";
import { rowContext, type NoteText, type RowContext } from "../list/columns";
import type { Matcher } from "../search/match";
import type { UiState, ViewKind } from "../state";
import { filterMatcher } from "./filter";
import { readFilter } from "./store";
import { keptText } from "./text";

export interface Viewer {
  me: PersonId | null;
  week: WeekStart;
}

const noNotes: NoteText = (id) => {
  throw new Error(`Filter: the note of ${id} was read, but a filter does not look at notes`);
};

export const filterContext = (view: PlanView, me: PersonId | null): RowContext => rowContext(view, noNotes, me, null);

export function savedMatcher(view: PlanView, { me, week }: Viewer): Matcher | null {
  return filterMatcher(filterContext(view, me), readFilter(window.localStorage, view.plan.id).filter, week);
}

const hidesGroups = (view: PlanView, tab: ViewKind): boolean => tab === "timeline" && view.derived.status.size > 0 && readFilter(window.localStorage, view.plan.id).others === "hide";

export function showItem(view: PlanView, tab: ViewKind, viewer: Viewer, id: ItemId): Pick<UiState, "selected" | "kept"> {
  const item = view.plan.items.get(id);
  if (item === undefined) throw new Error(`Filter: no item ${id} to show`);
  const match = item.kind === "group" && !hidesGroups(view, tab) ? null : savedMatcher(view, viewer);
  if (match === null || match(id)) return { selected: id, kept: null };
  toast(keptText(item.name));
  return { selected: id, kept: id };
}

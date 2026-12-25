import type { Built, Intent } from "../actions/intents";
import type { ItemId } from "../domain/model";
import type { PlanView } from "../store/doc";
import { showItem, type Viewer } from "./filter/show";
import type { SetUi, UiState } from "./state";
import { timelineRows } from "./timeline/rows";

export function duplicatedItem(built: Built): ItemId {
  const [id] = built.newNotes;
  if (id === undefined) throw new Error(`Duplicate: “${built.action.lbl}” made no copy`);
  return id;
}

export function duplicateRow(run: (i: Intent) => Built | null, view: () => PlanView, ui: UiState, setUi: SetUi, viewer: Viewer, item: ItemId): void {
  const built = run({ t: "duplicate", item });
  if (built === null) return;
  const copy = duplicatedItem(built);
  const shown = ui.view === "timeline" && timelineRows(view(), ui.collapsed, null).some((r) => r.id === copy);
  const patch = showItem(view(), ui.view, viewer, copy);
  setUi(shown ? { ...patch, follow: copy } : patch);
}

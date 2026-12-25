import { useContext } from "react";
import type { ItemId } from "../../domain/model";
import type { Conflict } from "../../domain/schedule";
import type { PlanView } from "../../store/doc";
import { T } from "../../text";
import { showItem, type Viewer } from "../filter/show";
import { useViewer } from "../filter/useFiltered";
import { UiContext, type UiState } from "../state";
import { revealPatch } from "../timeline/open";
import { HeldChip } from "./HeldChip";

export type Broken = Exclude<Conflict, { kind: "dayoff" }>;

export const countedConflicts = (view: PlanView): Broken[] => view.derived.conflicts.filter((c): c is Broken => c.kind !== "dayoff");

export function conflictSuccessor(view: PlanView, c: Broken): ItemId {
  if (c.kind === "early") return c.succ;
  const link = view.plan.links.get(c.link);
  if (link === undefined) throw new Error(`Conflict link ${c.link} is not in the plan`);
  return link.to;
}

export function goToFirstPatch(view: PlanView, collapsed: ReadonlySet<ItemId>, viewer: Viewer): Pick<UiState, "selected" | "kept" | "view" | "collapsed" | "reveal"> {
  const first = countedConflicts(view)[0];
  if (first === undefined) throw new Error("Go to first conflict: there is no conflict");
  const succ = conflictSuccessor(view, first);
  return { ...showItem(view, "timeline", viewer, succ), ...revealPatch(view, collapsed, succ) };
}

export function HeadCounts(p: { view: PlanView; onChoose(choice: string): void }) {
  const view = p.view;
  const uiValue = useContext(UiContext);
  const viewer = useViewer(view.plan.id);
  const conflicts = countedConflicts(view);

  const goToFirst = (): void => {
    if (uiValue === null) throw new Error("Go to first conflict needs a UiContext provider");
    uiValue.setUi(goToFirstPatch(view, uiValue.ui.collapsed, viewer));
  };

  return (
    <>
      <HeldChip view={view} onChoose={p.onChoose} />
      {conflicts.length > 0 && (
        <span className="chip chip-magenta">
          {T.choices.conflicts(conflicts.length)} ·{" "}
          <button type="button" className="chip-button" onClick={goToFirst}>
            {T.choices.goToFirst}
          </button>
        </span>
      )}
    </>
  );
}

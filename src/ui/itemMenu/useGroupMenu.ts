import type { ReactNode } from "react";
import { newItemIntent } from "../../actions/newItem";
import { goneSet } from "../../domain/derive";
import type { ItemId } from "../../domain/model";
import { toast } from "../../design/ui/Toast";
import { usePlanView, type PlanSession } from "../../store/session";
import { T } from "../../text";
import { DELETE } from "../board/text";
import type { PickSection, Point } from "../common/ContextMenu";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { usePickMenu } from "../common/pickMenu";
import { showItem } from "../filter/show";
import { useViewer } from "../filter/useFiltered";
import { createdItem, NEW_NAME } from "../palette/commands";
import { useRun, WITH_UNDO } from "../run";
import { useUiValue } from "../state";
import { actionRow, DELETE_ID, filled, OPEN, openOn, openSection } from "./itemMenu";

const NEW_TASK = "new-task";
const FOLD = "fold";

export interface GroupMenu {
  open(group: ItemId, anchor: HTMLElement, at: Point): void;
  node: ReactNode;
}

export function useGroupMenu(session: PlanSession, readOnly: boolean, folds: boolean, onOpen: (group: ItemId) => void): GroupMenu {
  const view = usePlanView(session);
  const { ui, setUi } = useUiValue();
  const viewer = useViewer(view.plan.id);
  const { run } = useRun(session);
  const menu = usePickMenu(T.menu.group);

  const unfolded = (group: ItemId): ReadonlySet<ItemId> => new Set([...ui.collapsed].filter((id) => id !== group));

  const newTask = (group: ItemId): void => {
    const now = session.view();
    if (goneSet(now.plan).has(group)) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    const built = run(newItemIntent(now, now.today, "task", NEW_NAME.task, { parent: group, after: null }));
    if (built === null) return;
    const id = createdItem(built);
    setUi({ ...showItem(session.view(), ui.view, viewer, id), naming: id, ...(ui.collapsed.has(group) ? { collapsed: unfolded(group) } : {}) });
  };

  const toggle = (group: ItemId): void => setUi({ collapsed: ui.collapsed.has(group) ? unfolded(group) : new Set([...ui.collapsed, group]) });

  const sectionsOf = (group: ItemId): readonly PickSection[] => {
    const gone = goneSet(view.plan).has(group);
    const fold: PickSection | null = folds && !gone ? { title: null, rows: [actionRow(FOLD, ui.collapsed.has(group) ? T.menu.expand : T.menu.collapse)] } : null;
    if (readOnly || gone) return filled([openSection, fold]);
    return filled([openSection, { title: null, rows: [actionRow(NEW_TASK, T.menu.newTask)] }, fold, { title: null, rows: [actionRow(DELETE_ID, DELETE)] }]);
  };

  const onChosen = (group: ItemId, row: string): void => {
    switch (row) {
      case OPEN:
        onOpen(group);
        return;
      case NEW_TASK:
        newTask(group);
        return;
      case FOLD:
        toggle(group);
        return;
      case DELETE_ID:
        run({ t: "trash", items: [group] }, WITH_UNDO);
        return;
      default:
        throw new Error(`Group menu: chose ${JSON.stringify(row)}, which is no row of it`);
    }
  };

  return { open: (group, anchor, at) => openOn(menu, view, group, anchor, at, sectionsOf(group), (row) => onChosen(group, row)), node: menu.node };
}

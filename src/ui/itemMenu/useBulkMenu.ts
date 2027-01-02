import type { ReactNode } from "react";
import { goneSet } from "../../domain/derive";
import type { ItemId, StepId } from "../../domain/model";
import { projectBoard, stepsOf } from "../../domain/steps";
import { toast } from "../../design/ui/Toast";
import type { PlanView } from "../../store/doc";
import { usePlanView, type PlanSession } from "../../store/session";
import { DELETE } from "../board/text";
import type { Point } from "../common/ContextMenu";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { usePickMenu } from "../common/pickMenu";
import { assignSection, personOfRow } from "../people/assign";
import { hasGroup, heldByAll, runBulk, type BulkEdit } from "../pick/bulkRun";
import { PICK_TEXT } from "../pick/text";
import { useRun } from "../run";
import { actionRow, DELETE_ID, filled, stepOfRow, stepSection } from "./itemMenu";

type Ids = readonly ItemId[];

export interface BulkMenu {
  open(ids: Ids, key: ItemId, anchor: HTMLElement, at: Point): void;
  node: ReactNode;
}

const sharedStep = (view: PlanView, ids: Ids): StepId | null => {
  const { columnOf } = projectBoard(view.plan, view.derived);
  const [first, ...rest] = new Set(ids.filter((id) => view.plan.items.get(id)?.kind !== "group").map((id) => columnOf.get(id) ?? null));
  return first === undefined || rest.length > 0 ? null : first;
};

export function useBulkMenu(session: PlanSession): BulkMenu {
  const view = usePlanView(session);
  const { run } = useRun(session);
  const menu = usePickMenu(PICK_TEXT.bar);

  const open = (ids: Ids, key: ItemId, anchor: HTMLElement, at: Point): void => {
    const held = heldByAll(view, ids);
    const editOf = (row: string): BulkEdit => {
      if (row === DELETE_ID) return { t: "trash" };
      const person = personOfRow(row);
      if (person !== null) return { t: "assign", person, adding: !held.has(person) };
      const step = stepOfRow(row);
      if (step === null) throw new Error(`Select: the row menu chose ${JSON.stringify(row)}, which is no row of it`);
      return { t: "step", step };
    };
    const onChosen = (row: string): void => {
      const gone = goneSet(session.view().plan);
      const still = ids.filter((id) => session.view().plan.items.has(id) && !gone.has(id));
      if (still.length === 0) toast(STALE_CONFIRM, "bad");
      else runBulk(session, run, still, editOf(row), ids.length - still.length);
    };
    const heading = PICK_TEXT.what({ n: ids.length, groups: hasGroup(view, ids) });
    const sections = filled([
      stepSection(stepsOf(view.plan), sharedStep(view, ids)),
      assignSection(view.people.people, [...held]),
      { title: null, rows: [actionRow(DELETE_ID, DELETE)] },
    ]);
    menu.openOver(key, anchor, at, sections, onChosen, heading, heading);
  };

  return { open, node: menu.node };
}

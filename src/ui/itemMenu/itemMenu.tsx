import type { ReactNode } from "react";
import { bulkStep } from "../../actions/bulk";
import type { ItemId, PersonId, StepId } from "../../domain/model";
import { goneSet } from "../../domain/derive";
import { peopleOf } from "../../domain/people";
import { projectBoard, stepsOf, type Step } from "../../domain/steps";
import { toast } from "../../design/ui/Toast";
import type { PlanView } from "../../store/doc";
import { usePlanView, type PlanSession } from "../../store/session";
import { stepLabel } from "../../text/step";
import { DELETE, DUPLICATE_ROW, MOVE_DOWN, MOVE_TO, MOVE_UP, OPEN_ROW } from "../board/text";
import type { PickSection, Point } from "../common/ContextMenu";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { usePickMenu, type PickMenu } from "../common/pickMenu";
import { duplicateRow } from "../duplicate";
import { useViewer } from "../filter/useFiltered";
import { assignSection, heldOf, personOfRow } from "../people/assign";
import { useRun, WITH_UNDO } from "../run";
import { useUiValue } from "../state";

export const OPEN = "open";
export const DELETE_ID = "delete";
const DUPLICATE = "duplicate";
const UP = "move-up";
const DOWN = "move-down";
const STEP_ROW = "step:";

export interface ItemMoves {
  up: (() => void) | null;
  down: (() => void) | null;
}

export const NO_MOVES: ItemMoves = { up: null, down: null };

export interface ItemMenu {
  open(item: ItemId, anchor: HTMLElement, at: Point): void;
  moveTo(item: ItemId, to: StepId): void;
  openFor: string | null;
  node: ReactNode;
}

export const actionRow = (id: string, title: string) => ({ id, title, checked: false, checkable: false });

export const openSection: PickSection = { title: null, rows: [actionRow(OPEN, OPEN_ROW)] };

export const liveStep = (session: PlanSession, id: StepId): Step | null => stepsOf(session.view().plan).find((s) => s.id === id) ?? null;

export const stepOfRow = (row: string): StepId | null => (row.startsWith(STEP_ROW) ? row.slice(STEP_ROW.length) : null);

export function stepSection(steps: readonly Step[], current: StepId | null | undefined): PickSection | null {
  if (steps.length === 0) return null;
  return { title: MOVE_TO, rows: steps.map((s) => ({ id: `${STEP_ROW}${s.id}`, title: stepLabel(s), checked: s.id === current, checkable: true })) };
}

export const filled = (sections: readonly (PickSection | null)[]): readonly PickSection[] => sections.filter((s): s is PickSection => s !== null && s.rows.length > 0);

export const openOn = (menu: PickMenu, session: PlanSession, view: PlanView, item: ItemId, anchor: HTMLElement, at: Point, sections: readonly PickSection[], onChosen: (row: string) => void): void => {
  const it = view.plan.items.get(item);
  if (it === undefined) throw new Error(`Menu: asked for item ${item}, which is not in the plan`);
  menu.openOver(item, anchor, at, sections, (row) => {
    const { plan } = session.view();
    if (!plan.items.has(item) || (row !== OPEN && goneSet(plan).has(item))) toast(STALE_CONFIRM, "bad");
    else onChosen(row);
  });
};

const stepsFor = (view: PlanView, item: ItemId): readonly Step[] => {
  const steps = stepsOf(view.plan);
  return view.plan.items.get(item)?.kind === "milestone" ? steps.filter((s) => bulkStep(view, [item], s.id).skipped.length === 0) : steps;
};

export function useItemMenu(session: PlanSession, name: string, readOnly: boolean, onOpen: (item: ItemId) => void, movesOf: (item: ItemId) => ItemMoves): ItemMenu {
  const view = usePlanView(session);
  const { ui, setUi } = useUiValue();
  const viewer = useViewer(view.plan.id);
  const { run } = useRun(session);
  const menu = usePickMenu(name);

  const moveTo = (id: ItemId, to: StepId): void => {
    const now = session.view();
    if (!now.plan.items.has(id)) throw new Error(`${name}: item ${id} is not in the plan`);
    if (goneSet(now.plan).has(id)) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    if (projectBoard(now.plan, now.derived).columnOf.get(id) === to) return;
    run({ t: "toStep", items: [id], step: to });
  };

  const sectionsOf = (item: ItemId, moves: ItemMoves): readonly PickSection[] => {
    if (readOnly || goneSet(view.plan).has(item)) return [openSection];
    return filled([
      openSection,
      stepSection(stepsFor(view, item), projectBoard(view.plan, view.derived).columnOf.get(item)),
      { title: null, rows: [...(moves.up === null ? [] : [actionRow(UP, MOVE_UP)]), ...(moves.down === null ? [] : [actionRow(DOWN, MOVE_DOWN)])] },
      assignSection(view.people.people, heldOf(view, item)),
      { title: null, rows: [actionRow(DUPLICATE, DUPLICATE_ROW), actionRow(DELETE_ID, DELETE)] },
    ]);
  };

  const toggleAssignee = (item: ItemId, person: PersonId, held: boolean): void => {
    const now = session.view().plan;
    const it = now.items.get(item);
    if (it === undefined) throw new Error(`${name}: assigned item ${item}, which is not in the plan`);
    if (it.trashed || !peopleOf(now).some((x) => x.id === person)) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    run({ t: held ? "unassign" : "assign", items: [item], person });
  };

  const onChosen = (item: ItemId, row: string, held: readonly PersonId[], moves: ItemMoves): void => {
    if (row === UP || row === DOWN) {
      const move = row === UP ? moves.up : moves.down;
      if (move === null) throw new Error(`${name}: chose ${row} for ${item}, which it did not offer`);
      move();
      return;
    }
    if (row === OPEN) {
      onOpen(item);
      return;
    }
    if (row === DUPLICATE) {
      duplicateRow(run, () => session.view(), ui, setUi, viewer, item);
      return;
    }
    if (row === DELETE_ID) {
      run({ t: "trash", items: [item] }, WITH_UNDO);
      return;
    }
    const person = personOfRow(row);
    if (person !== null) {
      toggleAssignee(item, person, held.includes(person));
      return;
    }
    const chosen = stepOfRow(row);
    if (chosen === null) throw new Error(`${name}: chose ${JSON.stringify(row)}, which is no row of it`);
    const step = liveStep(session, chosen);
    if (step === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    moveTo(item, step.id);
  };

  const open = (item: ItemId, anchor: HTMLElement, at: Point): void => {
    const held = heldOf(view, item);
    const moves = movesOf(item);
    openOn(menu, session, view, item, anchor, at, sectionsOf(item, moves), (row) => onChosen(item, row, held, moves));
  };

  return { open, moveTo, openFor: menu.openFor, node: menu.node };
}

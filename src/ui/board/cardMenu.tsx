import type { ReactNode } from "react";
import type { ItemId, PersonId, StepId } from "../../domain/model";
import { peopleOf } from "../../domain/people";
import { projectBoard, stepsOf, type Step } from "../../domain/steps";
import { usePlanView, type PlanSession } from "../../store/session";
import type { PickSection, Point } from "../common/ContextMenu";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { usePickMenu } from "../common/pickMenu";
import { toast } from "../../design/ui/Toast";
import { duplicateRow } from "../duplicate";
import { useViewer } from "../filter/useFiltered";
import { assignSection, heldOf, personOfRow } from "../people/assign";
import { useRun, WITH_UNDO } from "../run";
import { useUiValue } from "../state";
import { CARD_MENU, DELETE, DUPLICATE_ROW, MOVE_DOWN, MOVE_TO, MOVE_UP, OPEN_ROW } from "./text";
import { stepLabel } from "../../text/step";

const STEP_ROW = "step:";

const UP_ROW = "move-up";
const DOWN_ROW = "move-down";

export interface CardSpot {
  step: StepId;
  before: ItemId | null;
}

export interface CardMoves {
  up: CardSpot | null;
  down: CardSpot | null;
}

const NO_MOVES: CardMoves = { up: null, down: null };

export interface CardMenu {
  open(item: ItemId, anchor: HTMLElement, at: Point): void;
  moveTo(item: ItemId, to: StepId): void;
  place(item: ItemId, spot: CardSpot): void;
  openFor: string | null;
  node: ReactNode;
}

export const actionRow = (id: string, title: string) => ({ id, title, checked: false, checkable: false });

export const liveStep = (session: PlanSession, id: StepId): Step | null => stepsOf(session.view().plan).find((s) => s.id === id) ?? null;

export function useCardMenu(session: PlanSession, readOnly: boolean, onOpen: (item: ItemId) => void, movesOf: (item: ItemId) => CardMoves = () => NO_MOVES): CardMenu {
  const view = usePlanView(session);
  const { ui, setUi } = useUiValue();
  const viewer = useViewer(session.view().plan.id);
  const { run } = useRun(session);
  const menu = usePickMenu(CARD_MENU);

  const moveTo = (id: ItemId, to: StepId): void => {
    if (!view.plan.items.has(id)) throw new Error(`Board: dragged item ${id} is not in the plan`);
    const now = session.view();
    const current = projectBoard(now.plan, now.derived).columnOf.get(id);
    if (current === undefined) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    if (current === to) return;
    run({ t: "toStep", items: [id], step: to });
  };

  const place = (id: ItemId, spot: CardSpot): void => {
    const now = session.view();
    const board = projectBoard(now.plan, now.derived);
    const column = board.columns.find((c) => c.step !== null && c.step.id === spot.step);
    const gone = spot.before !== null && column !== undefined && !column.items.some((i) => i.id === spot.before);
    if (!board.columnOf.has(id) || column === undefined || gone) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    run({ t: "placeCard", item: id, step: spot.step, before: spot.before });
  };

  const moveWithin = (id: ItemId, spot: CardSpot): void => {
    const now = session.view();
    if (projectBoard(now.plan, now.derived).columnOf.get(id) !== spot.step) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    place(id, spot);
  };

  const cardSections = (item: ItemId, moves: CardMoves): readonly PickSection[] => {
    const open = { title: null, rows: [actionRow("open", OPEN_ROW)] };
    if (readOnly) return [open];
    const projection = projectBoard(view.plan, view.derived);
    const current = projection.columnOf.get(item);
    const assign = assignSection(view.people.people, heldOf(view, item));
    const moveRows = [...(moves.up === null ? [] : [actionRow(UP_ROW, MOVE_UP)]), ...(moves.down === null ? [] : [actionRow(DOWN_ROW, MOVE_DOWN)])];
    return [
      open,
      { title: MOVE_TO, rows: projection.steps.map((s) => ({ id: `${STEP_ROW}${s.id}`, title: stepLabel(s), checked: s.id === current, checkable: true })) },
      ...(moveRows.length === 0 ? [] : [{ title: null, rows: moveRows }]),
      ...(assign === null ? [] : [assign]),
      { title: null, rows: [actionRow("duplicate", DUPLICATE_ROW), actionRow("delete", DELETE)] },
    ];
  };

  const toggleAssignee = (item: ItemId, person: PersonId, held: boolean): void => {
    const now = session.view().plan;
    const it = now.items.get(item);
    if (it === undefined) throw new Error(`Board: the card menu assigned item ${item}, which is not in the plan`);
    if (it.trashed || !peopleOf(now).some((x) => x.id === person)) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    run({ t: held ? "unassign" : "assign", items: [item], person });
  };

  const onCardChosen = (item: ItemId, row: string, held: readonly PersonId[], moves: CardMoves): void => {
    if (row === UP_ROW || row === DOWN_ROW) {
      const spot = row === UP_ROW ? moves.up : moves.down;
      if (spot === null) throw new Error(`Board: the card menu chose ${row} for ${item}, which it did not offer`);
      moveWithin(item, spot);
      return;
    }
    if (row === "open") {
      onOpen(item);
      return;
    }
    if (row === "duplicate") {
      duplicateRow(run, () => session.view(), ui, setUi, viewer, item);
      return;
    }
    if (row === "delete") {
      run({ t: "trash", items: [item] }, WITH_UNDO);
      return;
    }
    const person = personOfRow(row);
    if (person !== null) {
      toggleAssignee(item, person, held.includes(person));
      return;
    }
    if (!row.startsWith(STEP_ROW)) throw new Error(`Board: the card menu chose ${JSON.stringify(row)}, which is no row of it`);
    const step = liveStep(session, row.slice(STEP_ROW.length));
    if (step === null) {
      toast(STALE_CONFIRM, "bad");
      return;
    }
    moveTo(item, step.id);
  };

  const open = (item: ItemId, anchor: HTMLElement, at: Point): void => {
    const held = heldOf(view, item);
    const moves = movesOf(item);
    menu.open(item, anchor, at, cardSections(item, moves), (row) => onCardChosen(item, row, held, moves));
  };

  return { open, moveTo, place, openFor: menu.openFor, node: menu.node };
}

import type { ItemId, StepId } from "../../domain/model";
import { projectBoard } from "../../domain/steps";
import type { PlanSession } from "../../store/session";
import { toast } from "../../design/ui/Toast";
import { STALE_CONFIRM } from "../common/NativeConfirm";
import { useItemMenu, type ItemMenu } from "../itemMenu/itemMenu";
import { useRun } from "../run";
import { CARD_MENU } from "./text";

export interface CardSpot {
  step: StepId;
  before: ItemId | null;
}

export interface CardMoves {
  up: CardSpot | null;
  down: CardSpot | null;
}

const NO_SPOTS: CardMoves = { up: null, down: null };

export interface CardMenu extends ItemMenu {
  place(item: ItemId, spot: CardSpot): void;
}

export function useCardMenu(session: PlanSession, readOnly: boolean, onOpen: (item: ItemId) => void, movesOf: (item: ItemId) => CardMoves = () => NO_SPOTS): CardMenu {
  const { run } = useRun(session);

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

  const menu = useItemMenu(session, CARD_MENU, readOnly, onOpen, (item) => {
    const { up, down } = movesOf(item);
    return { up: up === null ? null : () => moveWithin(item, up), down: down === null ? null : () => moveWithin(item, down) };
  });

  const moveTo = (id: ItemId, to: StepId): void => {
    if (!session.view().plan.items.has(id)) throw new Error(`Board: dragged item ${id} is not in the plan`);
    menu.moveTo(id, to);
  };

  return { ...menu, moveTo, place };
}

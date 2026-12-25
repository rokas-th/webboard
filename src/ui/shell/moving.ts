import { Refused } from "../../actions/intents";
import type { PlanId } from "../../domain/model";
import { AppError } from "../../services/ipc";
import type { PlanListing, Registry } from "../../store/registry";
import type { SyncState } from "../../sync/manager";
import { T } from "../../text";
import { toast } from "../../design/ui/Toast";
import { toastError } from "../common/toastError";

export const { tag: LOCAL_TAG, example: EXAMPLE_TAG, line: localLineText, moveAll: moveAllLabel } = T.shell.local;

export function canMoveToSpace(registry: Registry, state: SyncState): boolean {
  return registry.attachedSpace() !== null && !registry.spaceReadOnly() && state.kind !== "off" && !(state.kind === "error" && state.code === "local-failed");
}

export const onThisDeviceOnly = (l: PlanListing): boolean => !l.trashed && l.space === null && l.share === undefined && l.loaded && !l.example;

export function moveAllToSpace(registry: Registry, ids: readonly PlanId[]): void {
  let moved: number;
  try {
    moved = registry.movePlansToSpace(ids);
  } catch (e) {
    if (e instanceof AppError && e.code === "move.partial") console.error(e.cause);
    else if (!(e instanceof Refused)) throw e;
    toastError(e);
    return;
  }
  toast(T.plans.list.movedToSpace(moved));
}

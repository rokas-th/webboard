import type { AppError } from "../../services/ipc";
import type { PlanShare } from "../../store/registry";

export interface FailureActions {
  action: "retry" | "trash" | "reload" | null;
  filesStay: boolean;
}

export interface GuestFailureActions {
  action: "retry" | "reload" | null;
  remove: boolean;
}

export function guestFailureActions(error: AppError, share: PlanShare): GuestFailureActions {
  if (error.code !== "store.corrupt") return { action: "retry", remove: false };
  return { action: share.state === "live" ? "reload" : null, remove: true };
}

export function failureActions(error: AppError, space: string | null, spaceReadOnly: boolean): FailureActions {
  if (error.code !== "store.corrupt") return { action: "retry", filesStay: false };
  if (space === null) return { action: "trash", filesStay: true };
  return spaceReadOnly ? { action: null, filesStay: true } : { action: "reload", filesStay: false };
}

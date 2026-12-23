import type { PlanId } from "../domain/model";
import { newId } from "../log/ids";

export const SPACE_PREFIX = "ix-";

export function newPlanId(draw: () => string = newId): PlanId {
  const id = draw();
  return id.startsWith(SPACE_PREFIX) ? newPlanId(draw) : id;
}

const SHARE_ID = /^s-[A-Za-z0-9_-]{11}$/;

export const isShareId = (id: string): boolean => SHARE_ID.test(id);

const PLAN_ID = /^[A-Za-z0-9_-]+$/;

export const isPlanId = (id: string): boolean => PLAN_ID.test(id) && !id.startsWith(SPACE_PREFIX);

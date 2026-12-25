import type { PlanId } from "../../domain/model";
import { boardKey } from "../board/prefs";
import { filterKey, viewsKey } from "../filter/store";
import { listKey } from "../list/prefs";

export function dropPlanPrefs(storage: Pick<Storage, "removeItem">, plan: PlanId): void {
  [filterKey(plan), viewsKey(plan), listKey(plan), boardKey(plan)].forEach((key) => storage.removeItem(key));
}

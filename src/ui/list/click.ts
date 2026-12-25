import type { PickHow } from "../pick/picks";
import { isEditCol, type EditCol } from "./cells";
import type { ColumnId } from "./prefs";

export type RowClick = { k: "pick" } | { k: "press" } | { k: "edit"; col: EditCol };

export function rowClick(how: PickHow, col: ColumnId | null, can: (col: EditCol) => boolean): RowClick {
  if (how !== "only") return { k: "pick" };
  return col !== null && isEditCol(col) && can(col) ? { k: "edit", col } : { k: "press" };
}

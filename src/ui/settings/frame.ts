import { isTouchOs, type Os } from "../../platform";
import type { PlanListMode } from "../shell/planListMode";

export type SettingsFrame = "modal" | "sheet";

export function settingsFrame(os: Os, listMode: PlanListMode): SettingsFrame {
  if (listMode === "phone") return "sheet";
  return isTouchOs(os) && listMode === "sheet" ? "sheet" : "modal";
}

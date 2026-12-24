import { readPlatform, type Platform } from "../platform";
import { haptic as playHaptic, type HapticKind } from "../services/haptics";
import { parsePlace, PLACE_KEY } from "../ui/state";
import type { PaneState } from "../ui/shell/panes";

export { STEP_COLOURS, type ItemId, type StepColour } from "../domain/model";
export { readGlass, stampGlass, type Glass, type Os, type Platform } from "../platform";
export { AppError } from "../services/appError";
export { setNativeScheme, usesNativeScheme } from "../services/appearance";
export { detailsOf, messageOf } from "../ui/common/errorText";
export { toast } from "../ui/common/Toast";
export type { Look } from "../ui/device";
export type { SettingsSection } from "../ui/state";

export type Haptic = (kind: HapticKind) => void;

export const appId = "webboard";

export const appName = "WebBoard";

export const listPaneName = "Plan list";

export const PANES_KEY = `${appId}.panes`;

export const PLAN_LIST_ID = "plan-list";

export const INSPECTOR_ID = "inspector";

export const platform = (): Platform => readPlatform(window);

export const haptic: Haptic | undefined = (kind) => playHaptic(kind);

export function listPaneSeed(): PaneState | null {
  const raw = window.localStorage.getItem(PLACE_KEY);
  const place = raw === null ? null : parsePlace(raw, "timeline");
  return place === null ? null : { open: place.sidebarOpen, w: place.sidebarWidth };
}

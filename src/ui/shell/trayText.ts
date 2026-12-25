import { countText } from "../search/text";

export const DRAG_HINT = "Drag one onto the timeline to give it dates.";

export const TAP_HINT = "Tap one to open it and give it dates.";

export const ALL_DATED = "Everything has dates.";

export const NONE_FITS = "No unscheduled task fits.";

export const trayTitle = (shown: number, total: number, narrowed: boolean): string =>
  `Unscheduled · ${narrowed && total > 0 ? countText(shown, total) : total}`;

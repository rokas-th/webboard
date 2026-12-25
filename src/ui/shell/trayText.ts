import { T } from "../../text";

export const { drag: DRAG_HINT, tap: TAP_HINT, allDated: ALL_DATED, noneFits: NONE_FITS, legend: LEGEND } = T.shell.tray;

export const trayTitle = (shown: number, total: number, narrowed: boolean): string => T.shell.tray.title(narrowed && total > 0 ? shown : null, total);

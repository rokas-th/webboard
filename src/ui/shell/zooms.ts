import { T } from "../../text";
import type { FixedZoom, Zoom } from "../state";
import { nextZoom } from "../timeline/geometry";

const LEVEL = T.shell.zoom.level;

const CTRL = T.common.key.ctrl;

export const ZOOMS: readonly { zoom: Zoom; name: string }[] = [
  { zoom: "Y", name: LEVEL.Y },
  { zoom: "Q", name: LEVEL.Q },
  { zoom: "2M", name: LEVEL["2M"] },
  { zoom: "M", name: LEVEL.M },
  { zoom: "2W", name: LEVEL["2W"] },
  { zoom: "W", name: LEVEL.W },
  { zoom: "D", name: LEVEL.D },
  { zoom: "F", name: LEVEL.F },
];

export function zoomName(zoom: Zoom): string {
  const found = ZOOMS.find((z) => z.zoom === zoom);
  if (found === undefined) throw new Error(`Zoom: no name for ${JSON.stringify(zoom)}`);
  return found.name;
}

export const zoomKeys = (command: boolean): { in: string; out: string; fit: string } =>
  command ? { in: "⌘=", out: "⌘−", fit: "⌘0" } : { in: `${CTRL} =`, out: `${CTRL} −`, fit: `${CTRL} 0` };

export function zoomStep(zoom: Zoom, fitPpd: number | null, by: 1 | -1): FixedZoom | null {
  return zoom === "F" && fitPpd === null ? null : nextZoom(zoom, fitPpd, by);
}

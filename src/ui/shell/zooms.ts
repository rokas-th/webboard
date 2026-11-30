import type { FixedZoom, Zoom } from "../state";
import { nextZoom } from "../timeline/geometry";

export const ZOOMS: readonly { zoom: Zoom; name: string }[] = [
  { zoom: "Y", name: "Year" },
  { zoom: "Q", name: "Quarter" },
  { zoom: "2M", name: "2 months" },
  { zoom: "M", name: "Month" },
  { zoom: "2W", name: "2 weeks" },
  { zoom: "W", name: "Week" },
  { zoom: "D", name: "Days" },
  { zoom: "F", name: "Fit" },
];

export function zoomName(zoom: Zoom): string {
  const found = ZOOMS.find((z) => z.zoom === zoom);
  if (found === undefined) throw new Error(`Zoom: no name for ${JSON.stringify(zoom)}`);
  return found.name;
}

export const zoomKeys = (command: boolean): { in: string; out: string; fit: string } =>
  command ? { in: "⌘=", out: "⌘−", fit: "⌘0" } : { in: "Ctrl =", out: "Ctrl −", fit: "Ctrl 0" };

export function zoomStep(zoom: Zoom, fitPpd: number | null, by: 1 | -1): FixedZoom | null {
  return zoom === "F" && fitPpd === null ? null : nextZoom(zoom, fitPpd, by);
}

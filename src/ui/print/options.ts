export type Orientation = "landscape" | "portrait";

export interface PrintOptions {
  orientation: Orientation;
  person: boolean;
  dates: boolean;
  status: boolean;
  step: boolean;
  waits: boolean;
  chart: boolean;
  wrap: boolean;
  folded: boolean;
}

export const DEFAULT_PRINT: PrintOptions = Object.freeze({
  orientation: "landscape",
  person: true,
  dates: true,
  status: true,
  step: false,
  waits: true,
  chart: true,
  wrap: true,
  folded: false,
});

export const MARGIN_MM = 12;

const A4: readonly [number, number] = [210, 297];

export function paperOf(orientation: Orientation): { width: number; height: number } {
  const [short, long] = A4;
  return orientation === "portrait" ? { width: short, height: long } : { width: long, height: short };
}

export function printableOf(orientation: Orientation): { width: number; height: number } {
  const { width, height } = paperOf(orientation);
  return { width: width - 2 * MARGIN_MM, height: height - 2 * MARGIN_MM };
}

export const pageRule = (orientation: Orientation): string => `@page { size: ${orientation}; margin: ${MARGIN_MM}mm; }`;

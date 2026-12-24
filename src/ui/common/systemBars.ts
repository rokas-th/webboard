import { readPlatform } from "../../platform";

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NONE: Insets = { top: 0, right: 0, bottom: 0, left: 0 };

function inset(side: keyof Insets): number {
  const raw = getComputedStyle(document.documentElement).getPropertyValue(`--safe-${side}`).trim();
  const px = /^(\d+(?:\.\d+)?)px$/.exec(raw);
  if (px === null) throw new Error(`system bars: the stylesheet's --safe-${side} is ${JSON.stringify(raw)}, not a px length`);
  return Number(px[1]);
}

// Android draws its system bars over the page, so a box placed by its own position has to keep clear of them.
export const systemBars = (): Insets =>
  readPlatform(window).os === "android" ? { top: inset("top"), right: inset("right"), bottom: inset("bottom"), left: inset("left") } : NONE;

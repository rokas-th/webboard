import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow, type Color } from "@tauri-apps/api/window";
import { readGlass, type Glass } from "../platform";
import type { Look } from "../ui/device";
import { glassAlphaFor } from "./checks";
import { channels, type Hex } from "./colour";
import { glassTokens, HEX_TOKENS, type Material, type Scheme, type Tokens } from "./derive";

export const CLEAR: Color = [0, 0, 0, 0];

export const MATERIAL: Readonly<Record<Exclude<Glass, "none">, Material>> = { liquid: "matched", vibrancy: "matched", blur: "any" };

export function applyTokens(root: HTMLElement, t: Tokens, glass: Glass): void {
  const tinted = glass === "none" ? {} : glassTokens(t, glassAlphaFor(t, MATERIAL[glass]));
  Object.entries({ ...t, ...tinted })
    .filter(([k]) => k !== "scheme")
    .forEach(([k, v]) => root.style.setProperty(`--${k}`, v));
  HEX_TOKENS.forEach((k) => root.style.setProperty(`--${k}-rgb`, channels(t[k])));
  root.style.colorScheme = t.scheme;
  root.dataset.scheme = t.scheme;
}

export async function paintNative(ground: Hex): Promise<void> {
  const colour: Color = readGlass(window) === "none" ? ground : CLEAR;
  await Promise.all([getCurrentWindow().setBackgroundColor(colour), getCurrentWebview().setBackgroundColor(colour)]);
}

export async function themeNative(scheme: Scheme | null): Promise<void> {
  await getCurrentWindow().setTheme(scheme);
}

export function applyLook(root: HTMLElement, look: Look): void {
  root.dataset.density = look.density;
  root.dataset.textSize = look.text;
  root.dataset.glow = look.glow;
}

export async function zoomNative(factor: number): Promise<void> {
  await getCurrentWebview().setZoom(factor);
}

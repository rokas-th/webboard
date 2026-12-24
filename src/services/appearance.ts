import { isTouchOs, readGlass, readPlatform, type Platform } from "../platform";
import { themeNative } from "../design/theme/apply";
import type { NativeScheme } from "../design/theme/store";
import { AppError, callNull } from "./ipc";

const themedWindow = (p: Platform): boolean => p.os === "windows" || (p.os === "macos" && readGlass(window) !== "none");

export const usesNativeScheme = (): boolean => {
  const p = readPlatform(window);
  return isTouchOs(p.os) || themedWindow(p);
};

const reasonOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

export async function setNativeScheme(scheme: NativeScheme): Promise<void> {
  const p = readPlatform(window);
  if (isTouchOs(p.os)) {
    await callNull("appearance_set", { scheme });
    return;
  }
  if (!themedWindow(p)) throw new AppError("appearance.platform", `The native appearance was set to ${scheme} on ${p.os}, where only iOS, Android, Windows and a Mac window with glass have one`);
  try {
    await themeNative(scheme === "system" ? null : scheme);
  } catch (e) {
    throw new AppError("appearance.window", `The window appearance could not be set to ${scheme}: ${reasonOf(e)}`, e);
  }
}

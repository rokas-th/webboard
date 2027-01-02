import { isTouchOs, keyboardShrinks, readPlatform, stampIdiom, type Platform } from "../../platform";
import { useCallback, useLayoutEffect } from "react";
import type { ShellKind } from "../state";
import { measuredForm, useStampForm, useWindowValue, type FormFactor } from "./formFactor";

export type PlanListMode = "column" | "overlay" | "sheet" | "phone";

export const REGULAR_MIN_WIDTH = 700;

export const DESK_MIN_WIDTH = 1024;

export type ToolbarTier = "roomy" | "medium" | "narrow";

export const ROOMY_MIN = 960;
export const MEDIUM_MIN = 870;

export function planListMode(m: { form: FormFactor; width: number; platform: Platform }): PlanListMode {
  if (m.form === "phone") return "phone";
  if (!isTouchOs(m.platform.os)) return m.width >= DESK_MIN_WIDTH ? "column" : "sheet";
  if (m.form === "full") return "column";
  return m.platform.idiom === "pad" && m.width >= REGULAR_MIN_WIDTH ? "overlay" : "sheet";
}

export const DESK_ROOMY_BELOW = 1180;

export function toolbarTier(m: { form: FormFactor; width: number; platform: Platform }): ToolbarTier | null {
  if (m.platform.idiom === null) return m.width >= DESK_MIN_WIDTH && m.width < DESK_ROOMY_BELOW ? "roomy" : null;
  if (m.platform.idiom !== "pad" || m.form !== "compact") return null;
  if (m.width >= ROOMY_MIN) return "roomy";
  return m.width >= MEDIUM_MIN ? "medium" : "narrow";
}

type WidthClass = "regular" | "compact";

export interface Shape {
  platform: Platform;
  form: FormFactor;
  width: WidthClass;
  mode: PlanListMode;
  tier: ToolbarTier | null;
  window: { w: number; h: number };
}

const readShape = (): Shape => {
  const form = measuredForm();
  const width = window.innerWidth;
  const platform = readPlatform(window);
  // The window above the keyboard can be wider than tall on a portrait tablet.
  const height = keyboardShrinks(platform.os) ? window.screen.height : window.innerHeight;
  return {
    platform,
    form,
    width: width >= REGULAR_MIN_WIDTH ? "regular" : "compact",
    mode: planListMode({ form, width, platform }),
    tier: toolbarTier({ form, width, platform }),
    window: { w: width, h: height },
  };
};

const readMode = (): PlanListMode => planListMode({ form: measuredForm(), width: window.innerWidth, platform: readPlatform(window) });

export const useListMode = (): PlanListMode => useWindowValue<PlanListMode>(readMode, Object.is, () => undefined);

const sameShape = (a: Shape, b: Shape): boolean =>
  a.platform.idiom === b.platform.idiom && a.form === b.form && a.width === b.width && a.mode === b.mode && a.tier === b.tier && a.window.w === b.window.w && a.window.h === b.window.h;

const shellOf = (mode: PlanListMode): ShellKind => (mode === "phone" ? "phone" : "wide");

export function useShellShape(onSwitch: (to: ShellKind) => void, onReshape: (to: Shape) => void): { platform: Platform; mode: PlanListMode; tier: ToolbarTier | null; window: { w: number; h: number } } {
  const before = useCallback(
    (was: Shape, next: Shape): void => {
      const to = shellOf(next.mode);
      if (shellOf(was.mode) !== to) onSwitch(to);
      else if (to === "wide") onReshape(next);
    },
    [onSwitch, onReshape],
  );
  const { platform, form, width, mode, tier, window: size } = useWindowValue(readShape, sameShape, before);
  useStampForm(form);
  useLayoutEffect(() => stampIdiom(document.documentElement, platform.idiom), [platform.idiom]);
  useLayoutEffect(() => {
    document.documentElement.dataset.width = width;
  }, [width]);
  return { platform, mode, tier, window: size };
}

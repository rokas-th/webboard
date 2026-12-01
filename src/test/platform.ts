import type { Platform } from "../platform";

export const MAC: Platform = { os: "macos", idiom: null, updates: "self" };
export const MAC_STORE: Platform = { os: "macos", idiom: null, updates: "store" };
export const LINUX: Platform = { os: "linux", idiom: null, updates: "self" };
export const IPHONE: Platform = { os: "ios", idiom: "phone", updates: "store" };
export const IPAD: Platform = { os: "ios", idiom: "pad", updates: "store" };

export function stubVisualViewport(): () => void {
  Object.defineProperty(window, "visualViewport", { configurable: true, writable: true, value: { offsetLeft: 0, offsetTop: 0, scale: 1 } });
  return () => {
    Reflect.deleteProperty(window, "visualViewport");
  };
}

export function setPlatform(p: Platform): void {
  Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { configurable: true, writable: true, value: Object.freeze({ ...p }) });
}

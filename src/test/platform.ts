import { stampGlass, type Platform } from "../platform";

export const MAC: Platform = { os: "macos", idiom: null, updates: "self", glass: "none" };
export const MAC_STORE: Platform = { os: "macos", idiom: null, updates: "store", glass: "none" };
export const MAC_GLASS: Platform = { os: "macos", idiom: null, updates: "self", glass: "liquid" };
export const LINUX: Platform = { os: "linux", idiom: null, updates: "self", glass: "none" };
export const LINUX_BLUR: Platform = { os: "linux", idiom: null, updates: "self", glass: "blur" };
export const WINDOWS: Platform = { os: "windows", idiom: null, updates: "none", glass: "none" };
export const IPHONE: Platform = { os: "ios", idiom: "phone", updates: "store", glass: "none" };
export const IPAD: Platform = { os: "ios", idiom: "pad", updates: "store", glass: "none" };

export function stubVisualViewport(): () => void {
  Object.defineProperty(window, "visualViewport", { configurable: true, writable: true, value: { offsetLeft: 0, offsetTop: 0, scale: 1 } });
  return () => {
    Reflect.deleteProperty(window, "visualViewport");
  };
}

export function setPlatform(p: Platform): void {
  Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { configurable: true, writable: true, value: Object.freeze({ ...p }) });
  stampGlass(document.documentElement, p.glass);
}

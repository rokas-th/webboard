import { stampGlass, type Platform } from "../platform";

export const MAC: Platform = { os: "macos", idiom: null, updates: "self", glass: "none", sync: "offered" };
export const MAC_STORE: Platform = { os: "macos", idiom: null, updates: "store", glass: "none", sync: "offered" };
export const MAC_DEV_COPY: Platform = { os: "macos", idiom: null, updates: "none", glass: "none", sync: "offered" };
export const MAC_GLASS: Platform = { os: "macos", idiom: null, updates: "self", glass: "liquid", sync: "offered" };
export const LINUX: Platform = { os: "linux", idiom: null, updates: "self", glass: "none", sync: "offered" };
export const LINUX_BLUR: Platform = { os: "linux", idiom: null, updates: "self", glass: "blur", sync: "offered" };
export const WINDOWS: Platform = { os: "windows", idiom: null, updates: "self", glass: "none", sync: "offered" };
export const SNAP: Platform = { os: "linux", idiom: null, updates: "snap-store", glass: "none", sync: "offered" };
export const MICROSOFT_STORE: Platform = { os: "windows", idiom: null, updates: "microsoft-store", glass: "none", sync: "offered" };
export const IPHONE: Platform = { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "offered" };
export const IPAD: Platform = { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "offered" };
export const MAC_STORE_ABSENT: Platform = { os: "macos", idiom: null, updates: "store", glass: "none", sync: "absent" };
export const IPHONE_ABSENT: Platform = { os: "ios", idiom: "phone", updates: "store", glass: "none", sync: "absent" };
export const IPAD_ABSENT: Platform = { os: "ios", idiom: "pad", updates: "store", glass: "none", sync: "absent" };
export const ANDROID_PHONE: Platform = { os: "android", idiom: "phone", updates: "website", glass: "none", sync: "absent" };
export const ANDROID_TABLET: Platform = { os: "android", idiom: "pad", updates: "website", glass: "none", sync: "absent" };

export function stubVisualViewport(): () => void {
  const view = Object.assign(new EventTarget(), { offsetLeft: 0, offsetTop: 0, scale: 1, width: window.innerWidth, height: window.innerHeight });
  Object.defineProperty(window, "visualViewport", { configurable: true, writable: true, value: view });
  return () => {
    Reflect.deleteProperty(window, "visualViewport");
  };
}

export function coverWindow(keyboard: number, offsetTop = 0): void {
  const view = window.visualViewport ?? null;
  if (view === null) throw new Error("coverWindow: stub the visual viewport first");
  Object.assign(view, { height: window.innerHeight - keyboard, offsetTop });
  view.dispatchEvent(new Event("resize"));
}

export function setPlatform(p: Platform): void {
  Object.defineProperty(window, "__WEBBOARD_PLATFORM__", { configurable: true, writable: true, value: Object.freeze({ ...p }) });
  stampGlass(document.documentElement, p.glass);
}

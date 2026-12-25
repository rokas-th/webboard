export type Os = "macos" | "linux" | "windows" | "ios" | "android";
export type Idiom = "phone" | "pad";
export type MacUpdates = "self" | "store" | "none";
export type LinuxUpdates = "self" | "snap-store";
export type WindowsUpdates = "self" | "microsoft-store";
export type Updates = "website" | MacUpdates | LinuxUpdates | WindowsUpdates;
export type MacGlass = "liquid" | "vibrancy" | "none";
export type LinuxGlass = "blur" | "none";
export type Glass = MacGlass | LinuxGlass;

export type Sync = "offered" | "absent";

export type Platform =
  | { os: "macos"; idiom: null; updates: Exclude<MacUpdates, "store">; glass: MacGlass; sync: "offered" }
  | { os: "macos"; idiom: null; updates: "store"; glass: MacGlass; sync: Sync }
  | { os: "linux"; idiom: null; updates: LinuxUpdates; glass: LinuxGlass; sync: "offered" }
  | { os: "windows"; idiom: null; updates: WindowsUpdates; glass: "none"; sync: "offered" }
  | { os: "ios"; idiom: Idiom; updates: "store"; glass: "none"; sync: Sync }
  | { os: "android"; idiom: Idiom; updates: "website"; glass: "none"; sync: "absent" };

declare global {
  interface Window {
    __WEBBOARD_PLATFORM__?: unknown;
  }
}

export const PHONE_MAX_SCREEN_SHORT = 600;

const GLOBAL = "window.__WEBBOARD_PLATFORM__";
const OSES: readonly Os[] = ["macos", "linux", "windows", "ios", "android"];
const MAC_UPDATES: readonly MacUpdates[] = ["self", "store", "none"];
const LINUX_UPDATES: readonly LinuxUpdates[] = ["self", "snap-store"];
const WINDOWS_UPDATES: readonly WindowsUpdates[] = ["self", "microsoft-store"];
const UPDATES: readonly Updates[] = ["self", "store", "snap-store", "microsoft-store", "website", "none"];
const MAC_GLASSES: readonly MacGlass[] = ["liquid", "vibrancy", "none"];
const LINUX_GLASSES: readonly LinuxGlass[] = ["blur", "none"];
const GLASSES: readonly Glass[] = ["liquid", "vibrancy", "blur", "none"];
const SYNCS: readonly Sync[] = ["offered", "absent"];
const KEYS = ["os", "idiom", "updates", "glass", "sync"];

const shown = (v: unknown): string => {
  if (v === undefined) return "undefined";
  if (typeof v === "bigint") return `${String(v)}n`;
  if (typeof v === "symbol" || typeof v === "function") return String(v);
  return JSON.stringify(v);
};

const kindOf = (v: unknown): string => {
  if (v === null) return "null";
  if (Array.isArray(v)) return "an array";
  return `a ${typeof v} (${shown(v)})`;
};

export const isOs = (v: unknown): v is Os => OSES.some((os) => os === v);
const isUpdates = (v: unknown): v is Updates => UPDATES.some((u) => u === v);
const isMacUpdates = (v: unknown): v is MacUpdates => MAC_UPDATES.some((u) => u === v);
const isLinuxUpdates = (v: unknown): v is LinuxUpdates => LINUX_UPDATES.some((u) => u === v);
const isWindowsUpdates = (v: unknown): v is WindowsUpdates => WINDOWS_UPDATES.some((u) => u === v);
const isGlass = (v: unknown): v is Glass => GLASSES.some((g) => g === v);
const isMacGlass = (v: unknown): v is MacGlass => MAC_GLASSES.some((g) => g === v);
const isLinuxGlass = (v: unknown): v is LinuxGlass => LINUX_GLASSES.some((g) => g === v);

const isSync = (v: unknown): v is Sync => SYNCS.some((s) => s === v);

function updatesOf(raw: object): Updates {
  if (!("updates" in raw)) throw new Error(`${GLOBAL} has no updates`);
  const { updates } = raw;
  if (!isUpdates(updates)) throw new Error(`${GLOBAL}.updates is ${shown(updates)}, not one of ${UPDATES.join(", ")}`);
  return updates;
}

function glassIn(raw: object): Glass {
  if (!("glass" in raw)) throw new Error(`${GLOBAL} has no glass`);
  const { glass } = raw;
  if (!isGlass(glass)) throw new Error(`${GLOBAL}.glass is ${shown(glass)}, not one of ${GLASSES.join(", ")}`);
  return glass;
}

function glassOn<G extends Glass>(raw: object, os: Os, allowed: readonly G[], is: (v: unknown) => v is G): G {
  const glass = glassIn(raw);
  if (!is(glass)) throw new Error(`${GLOBAL}.glass is ${shown(glass)} on ${os}, where it must be ${allowed.join(" or ")}`);
  return glass;
}

const isNone = (v: unknown): v is "none" => v === "none";

function syncOf(raw: object): Sync {
  if (!("sync" in raw)) throw new Error(`${GLOBAL} has no sync`);
  const { sync } = raw;
  if (!isSync(sync)) throw new Error(`${GLOBAL}.sync is ${shown(sync)}, not one of ${SYNCS.join(", ")}`);
  return sync;
}

function directSync(raw: object, os: Os): "offered" {
  const sync = syncOf(raw);
  if (sync !== "offered") throw new Error(`${GLOBAL}.sync is ${shown(sync)} on ${os} outside a store, where it must be offered`);
  return sync;
}

function absentSync(raw: object, os: Os): "absent" {
  const sync = syncOf(raw);
  if (sync !== "absent") throw new Error(`${GLOBAL}.sync is ${shown(sync)} on ${os}, which has no sync yet`);
  return sync;
}

const wrongUpdates = (updates: Updates, os: Os, must: string): Error => new Error(`${GLOBAL}.updates is ${shown(updates)} on ${os}, where it must be ${must}`);

export function parsePlatform(raw: unknown): Platform {
  if (raw === undefined) throw new Error(`${GLOBAL} is missing: the native shell or the harness did not inject the platform before the page ran`);
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw new Error(`${GLOBAL} is ${kindOf(raw)}, not an object`);
  if (!Object.isFrozen(raw)) throw new Error(`${GLOBAL} is not frozen`);
  const extra = Object.keys(raw).filter((k) => !KEYS.includes(k));
  if (extra.length > 0) throw new Error(`${GLOBAL} carries an unknown key: ${extra.join(", ")}`);
  if (!("os" in raw)) throw new Error(`${GLOBAL} has no os`);
  if (!("idiom" in raw)) throw new Error(`${GLOBAL} has no idiom`);
  const { os, idiom } = raw;
  if (!isOs(os)) throw new Error(`${GLOBAL}.os is ${shown(os)}, not one of ${OSES.join(", ")}`);
  if (os === "ios" || os === "android") {
    if (idiom !== "phone" && idiom !== "pad") throw new Error(`${GLOBAL}.idiom is ${shown(idiom)} on ${os}, not phone or pad`);
    const updates = updatesOf(raw);
    if (os === "android") {
      if (updates !== "website") throw wrongUpdates(updates, os, "website");
      return { os, idiom, updates, glass: glassOn(raw, os, ["none"], isNone), sync: absentSync(raw, os) };
    }
    if (updates !== "store") throw wrongUpdates(updates, os, "store");
    return { os, idiom, updates, glass: glassOn(raw, os, ["none"], isNone), sync: syncOf(raw) };
  }
  if (idiom !== null) throw new Error(`${GLOBAL}.idiom is ${shown(idiom)} on ${os}, where it must be null`);
  const updates = updatesOf(raw);
  switch (os) {
    case "macos":
      if (!isMacUpdates(updates)) throw wrongUpdates(updates, os, MAC_UPDATES.join(" or "));
      return updates === "store"
        ? { os, idiom, updates, glass: glassOn(raw, os, MAC_GLASSES, isMacGlass), sync: syncOf(raw) }
        : { os, idiom, updates, glass: glassOn(raw, os, MAC_GLASSES, isMacGlass), sync: directSync(raw, os) };
    case "linux":
      if (!isLinuxUpdates(updates)) throw wrongUpdates(updates, os, LINUX_UPDATES.join(" or "));
      return { os, idiom, updates, glass: glassOn(raw, os, LINUX_GLASSES, isLinuxGlass), sync: directSync(raw, os) };
    case "windows":
      if (!isWindowsUpdates(updates)) throw wrongUpdates(updates, os, WINDOWS_UPDATES.join(" or "));
      return { os, idiom, updates, glass: glassOn(raw, os, ["none"], isNone), sync: directSync(raw, os) };
  }
}

export function isTouchOs(os: Os): boolean {
  switch (os) {
    case "ios":
    case "android":
      return true;
    case "macos":
    case "linux":
    case "windows":
      return false;
  }
}

export function shortcutsUseCommand(os: Os): boolean {
  switch (os) {
    case "macos":
    case "ios":
      return true;
    case "linux":
    case "windows":
    case "android":
      return false;
  }
}

// Android's on-screen keyboard makes the window shorter, the others lay theirs over it.
export const keyboardShrinks = (os: Os): boolean => os === "android";

export const keyboardCovers = (os: Os): boolean => os === "ios";

export const screenShort = (w: Window): number => Math.min(w.screen.width, w.screen.height);

// A foldable changes between the two while the app runs, so Android's stamped idiom is checked but not used.
export function readPlatform(w: Window): Platform {
  const p = parsePlatform(w.__WEBBOARD_PLATFORM__);
  return p.os === "android" ? { ...p, idiom: screenShort(w) < PHONE_MAX_SCREEN_SHORT ? "phone" : "pad" } : p;
}

export async function attachedGlass(p: Platform, ask: () => Promise<unknown>): Promise<Glass> {
  if (p.glass === "none") return "none";
  const attached = await ask();
  if (isGlass(attached) && (attached === p.glass || attached === "none")) return attached;
  throw new Error(`the shell attached ${shown(attached)} as the window glass, but ${GLOBAL}.glass promised ${p.glass} or none`);
}

export function readGlass(w: Window): Glass {
  readPlatform(w);
  const stamped = w.document.documentElement.dataset.glass;
  if (stamped === undefined) throw new Error("data-glass is not stamped: the window glass was read before WebBoard confirmed which one attached");
  if (!isGlass(stamped)) throw new Error(`data-glass is ${shown(stamped)}, not one of ${GLASSES.join(", ")}`);
  return stamped;
}

export function stampIdiom(html: HTMLElement, idiom: Idiom | null): void {
  if (idiom === null) delete html.dataset.idiom;
  else html.dataset.idiom = idiom;
}

export function stampPlatform(html: HTMLElement, p: Platform): void {
  html.dataset.os = p.os;
  stampIdiom(html, p.idiom);
}

export function stampGlass(html: HTMLElement, glass: Glass): void {
  html.dataset.glass = glass;
}

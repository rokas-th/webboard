import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import { readPlatform, type Os } from "../platform";

export interface Call {
  cmd: string;
  args: InvokeArgs | undefined;
  options: InvokeOptions | undefined;
}

export type Answer = (args: InvokeArgs | undefined, options?: InvokeOptions) => unknown;

export const offeredSettings = (): { v: 1; lastRegion: null; names: Record<string, string>; exampleOffered: true } => ({
  v: 1,
  lastRegion: null,
  names: {},
  exampleOffered: true,
});

const TOUCH_COMMANDS: readonly (readonly [cmd: string, key: string, allowed: readonly string[]])[] = [
  ["appearance_set", "scheme", ["light", "dark", "system"]],
  ["haptic", "kind", ["selection", "light", "medium", "success", "warning", "error"]],
];

const refusals: string[] = [];

export const takeRefusals = (): string[] => refusals.splice(0);

const refuse = (text: string): never => {
  refusals.push(text);
  throw new Error(text);
};

const argOf = (args: InvokeArgs | undefined, key: string): unknown =>
  args !== undefined && !(args instanceof Uint8Array) && !(args instanceof ArrayBuffer) && !Array.isArray(args) ? args[key] : undefined;

const onlyOn = (cmd: string, allowed: readonly Os[], who: string): void => {
  const { os } = readPlatform(window);
  if (!allowed.includes(os)) refuse(`${cmd} was called on ${os}, where only ${who} it`);
};

const onIos = (cmd: string): void => onlyOn(cmd, ["ios"], "iOS has");

const touchOnly =
  (cmd: string, key: string, allowed: readonly string[]): Answer =>
  (args) => {
    onlyOn(cmd, ["ios", "android"], "iOS and Android have");
    const value = argOf(args, key);
    if (typeof value !== "string" || !allowed.includes(value)) return refuse(`${cmd} got ${JSON.stringify(args)}, not a ${key} of ${allowed.join(", ")}`);
    return null;
  };

const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

const exactly = (x: unknown, keys: readonly string[]): x is Record<string, unknown> =>
  record(x) && Object.keys(x).length === keys.length && keys.every((k) => k in x);

const filled = (x: unknown): boolean => typeof x === "string" && x.trim() !== "";

const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

const goodAnchor = (a: unknown): boolean =>
  exactly(a, ["x", "y", "width", "height"]) && finite(a.x) && finite(a.y) && finite(a.width) && finite(a.height) && a.width >= 0 && a.height >= 0;

const goodRow = (r: unknown): r is { id: string } => exactly(r, ["id", "title", "checked"]) && filled(r.id) && filled(r.title) && typeof r.checked === "boolean";

const rowsOf = (s: unknown): readonly unknown[] | null =>
  exactly(s, ["title", "rows"]) && (s.title === null || filled(s.title)) && Array.isArray(s.rows) && s.rows.length > 0 ? s.rows : null;

function goodMenu(m: unknown): boolean {
  if (!exactly(m, ["token", "anchor", "sections"]) || !filled(m.token) || !goodAnchor(m.anchor) || !Array.isArray(m.sections) || m.sections.length === 0) return false;
  const rows = m.sections.map(rowsOf);
  if (rows.some((r) => r === null)) return false;
  const all = rows.flatMap((r) => r ?? []);
  if (!all.every(goodRow)) return false;
  const ids = all.filter(goodRow).map((r) => r.id);
  return new Set(ids).size === ids.length;
}

const iosShaped =
  (cmd: string, key: string, good: (value: unknown) => boolean, shape: string): Answer =>
  (args) => {
    onIos(cmd);
    if (!good(argOf(args, key))) return refuse(`${cmd} got ${JSON.stringify(args)}, not a ${key} that is ${shape}`);
    return null;
  };

const TINT = /^#[0-9a-fA-F]{6}$/;

const goodTab = (t: unknown): t is { id: string } => exactly(t, ["id", "title", "image"]) && filled(t.id) && filled(t.title) && filled(t.image);

const goodState = (s: unknown, ids: readonly string[]): boolean =>
  exactly(s, ["selected", "hidden", "tint"]) && typeof s.selected === "string" && ids.includes(s.selected) && typeof s.hidden === "boolean" && typeof s.tint === "string" && TINT.test(s.tint);

function barIds(b: unknown): readonly string[] | null {
  if (!exactly(b, ["tabs", "state"]) || !Array.isArray(b.tabs) || b.tabs.length < 2 || b.tabs.length > 5 || !b.tabs.every(goodTab)) return null;
  const ids = b.tabs.filter(goodTab).map((t) => t.id);
  return new Set(ids).size === ids.length && goodState(b.state, ids) ? ids : null;
}

const tabBar: { ids: readonly string[] | null } = { ids: null };

const onPhone = (cmd: string): void => {
  const { os, idiom } = readPlatform(window);
  if (os !== "ios" || idiom !== "phone") refuse(`${cmd} was called on ${idiom === null ? os : `${os} ${idiom}`}, where only the iPhone has it`);
};

const tabBarInstall: Answer = (args) => {
  onPhone("tabbar_install");
  if (!exactly(args, ["bar"])) return refuse(`tabbar_install got ${JSON.stringify(args)}, not a bar tabbar.rs accepts`);
  const ids = barIds(args.bar);
  if (ids === null) return refuse(`tabbar_install got ${JSON.stringify(args)}, not a bar tabbar.rs accepts`);
  tabBar.ids = ids;
  return { height: 83 };
};

const tabBarSet: Answer = (args) => {
  onPhone("tabbar_set");
  if (tabBar.ids === null) return refuse("tabbar_set was called before tabbar_install");
  if (!exactly(args, ["state"]) || !goodState(args.state, tabBar.ids)) return refuse(`tabbar_set got ${JSON.stringify(args)}, not a state tabbar.rs accepts for the tabs ${tabBar.ids.join(", ")}`);
  return null;
};

const alertAsk: Answer = () => {
  onIos("alert_ask");
  throw new Error("no fixture answers alert_ask");
};

const leaveApp: Answer = (args) => {
  onlyOn("leave_app", ["android"], "Android has");
  if (args !== undefined) return refuse(`leave_app got ${JSON.stringify(args)}, but takes no arguments`);
  return null;
};

export const DEFAULT_ANSWERS: Readonly<Record<string, Answer>> = {
  sync_status: () => ({ space: null, revoked: false }),
  share_list: () => [],
  share_clear_ended_tokens: () => null,
  table_import: () => new ArrayBuffer(0),
  templates_read: () => null,
  templates_write: () => null,
  templates_reset: () => null,
  ...Object.fromEntries(TOUCH_COMMANDS.map(([cmd, key, allowed]) => [cmd, touchOnly(cmd, key, allowed)])),
  leave_app: leaveApp,
  alert_ask: alertAsk,
  menu_show: iosShaped("menu_show", "menu", goodMenu, "a menu menu.rs accepts"),
  menu_dismiss: iosShaped("menu_dismiss", "token", filled, "a non-empty string"),
  tabbar_install: tabBarInstall,
  tabbar_set: tabBarSet,
};

export const tauri = {
  calls: [] as Call[],
  answers: { ...DEFAULT_ANSWERS } as Record<string, Answer>,
};

interface Held {
  promise: Promise<unknown>;
  resolve(value: unknown): void;
  reject(e: { code: string; message: string }): void;
}

const holds = new Map<string, Held>();

export function invoke(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<unknown> {
  tauri.calls.push({ cmd, args, options });
  const held = holds.get(cmd);
  if (held !== undefined) {
    holds.delete(cmd);
    return held.promise;
  }
  const answer = tauri.answers[cmd];
  if (answer === undefined) {
    return Promise.reject(new Error(`no fixture answers ${cmd}`));
  }
  try {
    return Promise.resolve(answer(args, options));
  } catch (e) {
    return Promise.reject(e);
  }
}

export function hold(cmd: string): {
  resolve(value: unknown): void;
  reject(e: { code: string; message: string }): void;
} {
  if (holds.has(cmd)) throw new Error(`hold(${cmd}) is already pending`);
  let resolve!: (value: unknown) => void;
  let reject!: (e: { code: string; message: string }) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  holds.set(cmd, { promise, resolve, reject });
  return { resolve, reject };
}

type EventHandler = (event: { payload: never }) => void;

const subscriptions = new Map<string, Set<EventHandler>>();

const listenFailures = new Map<string, unknown>();

export function failNextListen(name: string, e: unknown): void {
  listenFailures.set(name, e);
}

export function listen(name: string, handler: EventHandler): Promise<() => void> {
  if (listenFailures.has(name)) {
    const e = listenFailures.get(name);
    listenFailures.delete(name);
    return Promise.reject(e);
  }
  let open = subscriptions.get(name);
  if (open === undefined) {
    open = new Set();
    subscriptions.set(name, open);
  }
  open.add(handler);
  return Promise.resolve(() => {
    open.delete(handler);
  });
}

export function emitFromRust(name: string, payload: unknown): void {
  const open = subscriptions.get(name);
  if (open === undefined) return;
  for (const handler of [...open]) handler({ payload } as { payload: never });
}

export function pickTab(id: string, again = false): void {
  emitFromRust("tabbar-picked", { id, again });
}

export function listenerCount(name: string): number {
  return subscriptions.get(name)?.size ?? 0;
}

type BackHandler = (payload: { canGoBack: boolean }) => void;

const backHandlers = new Set<BackHandler>();

export function onBackButtonPress(handler: BackHandler): Promise<{ unregister(): Promise<void> }> {
  onlyOn("onBackButtonPress", ["android"], "Android has");
  if (listenFailures.has("back-button")) {
    const e = listenFailures.get("back-button");
    listenFailures.delete("back-button");
    return Promise.reject(e);
  }
  backHandlers.add(handler);
  return Promise.resolve({
    unregister: async () => {
      backHandlers.delete(handler);
    },
  });
}

export function backListenerCount(): number {
  return backHandlers.size;
}

export function pressBack(): void {
  const [handler] = backHandlers;
  if (handler === undefined || backHandlers.size !== 1) throw new Error(`Back was pressed with ${backHandlers.size} listeners, not one`);
  try {
    handler({ canGoBack: false });
  } catch (error) {
    window.dispatchEvent(new ErrorEvent("error", { error, cancelable: true }));
  }
}

type CloseHandler = (event: { preventDefault(): void }) => void | Promise<void>;

const closeHandlers = new Set<CloseHandler>();

export const windowState: {
  destroyed: number;
  destroyFailure: Error | null;
  fullscreen: boolean;
  fullscreenReads: number;
  fullscreenFailure: Error | null;
  resizeListenFailure: Error | null;
  themes: ("light" | "dark" | null)[];
  themeFailure: unknown;
} = { destroyed: 0, destroyFailure: null, fullscreen: false, fullscreenReads: 0, fullscreenFailure: null, resizeListenFailure: null, themes: [], themeFailure: null };

function setTheme(theme: "light" | "dark" | null): Promise<void> {
  const { os } = readPlatform(window);
  if (os !== "macos" && os !== "windows") return refuse(`setTheme was called on ${os}, where only Windows and the Mac's glass window have it`);
  if (windowState.themeFailure !== null) return Promise.reject(windowState.themeFailure);
  windowState.themes.push(theme);
  return Promise.resolve();
}

const resizeHandlers = new Set<() => void>();

function isFullscreen(): Promise<boolean> {
  windowState.fullscreenReads += 1;
  if (windowState.fullscreenFailure !== null) return Promise.reject(windowState.fullscreenFailure);
  return Promise.resolve(windowState.fullscreen);
}

function onResized(handler: () => void): Promise<() => void> {
  if (windowState.resizeListenFailure !== null) return Promise.reject(windowState.resizeListenFailure);
  resizeHandlers.add(handler);
  return Promise.resolve(() => {
    resizeHandlers.delete(handler);
  });
}

export function resizeWindow(): void {
  [...resizeHandlers].forEach((handler) => handler());
}

export function resizeListenerCount(): number {
  return resizeHandlers.size;
}

function destroy(): Promise<void> {
  if (windowState.destroyFailure !== null) return Promise.reject(windowState.destroyFailure);
  windowState.destroyed += 1;
  return Promise.resolve();
}

export function getCurrentWindow() {
  return {
    startDragging: () => Promise.resolve(),
    startResizeDragging: () => Promise.resolve(),
    isMaximized: () => Promise.resolve(false),
    isFullscreen,
    onResized,
    setTheme,
    minimize: () => Promise.resolve(),
    toggleMaximize: () => Promise.resolve(),
    close: () => Promise.resolve(),
    destroy,
    onCloseRequested: (handler: CloseHandler): Promise<() => void> => {
      closeHandlers.add(handler);
      return Promise.resolve(() => {
        closeHandlers.delete(handler);
      });
    },
  };
}

export function closeListenerCount(): number {
  return closeHandlers.size;
}

export async function requestWindowClose(): Promise<{ prevented: boolean }> {
  const results = await Promise.all(
    [...closeHandlers].map(async (handler) => {
      let prevented = false;
      await handler({
        preventDefault: () => {
          prevented = true;
        },
      });
      if (!prevented) await destroy();
      return prevented;
    }),
  );
  return { prevented: results.some((p) => p) };
}

export function resetTauri(answers: Record<string, Answer>): void {
  subscriptions.clear();
  listenFailures.clear();
  backHandlers.clear();
  closeHandlers.clear();
  windowState.destroyed = 0;
  windowState.destroyFailure = null;
  windowState.fullscreen = false;
  windowState.fullscreenReads = 0;
  windowState.fullscreenFailure = null;
  windowState.resizeListenFailure = null;
  windowState.themes = [];
  windowState.themeFailure = null;
  resizeHandlers.clear();
  holds.clear();
  tabBar.ids = null;
  tauri.calls.length = 0;
  for (const k of Object.keys(tauri.answers)) delete tauri.answers[k];
  Object.assign(tauri.answers, DEFAULT_ANSWERS, answers);
}

export function commandsSince(from: number): string[] {
  return tauri.calls.slice(from).map((c) => c.cmd);
}

function recordArgs(a: InvokeArgs | undefined): Record<string, unknown> | undefined {
  if (a === undefined || a instanceof Uint8Array || a instanceof ArrayBuffer || Array.isArray(a)) return undefined;
  return a as Record<string, unknown>;
}

export function commandsWith(from: number, cmd: string, args: Record<string, unknown>): number {
  return tauri.calls
    .slice(from)
    .filter((c) => c.cmd === cmd && Object.entries(args).every(([k, v]) => recordArgs(c.args)?.[k] === v)).length;
}

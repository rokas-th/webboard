import { notifyEach } from "../services/clock";
import { errorWhole } from "../services/errorSaid";
import { T } from "../text";

export type InstallProgress = { t: "downloading"; downloaded: number; total: number | null } | { t: "installing" };

export type UpdateState =
  | { k: "idle" }
  | { k: "checking" }
  | { k: "current"; at: number }
  | { k: "unpublished" }
  | { k: "available"; version: string }
  | { k: "downloading"; version: string; percent: number | null }
  | { k: "installing"; version: string }
  | { k: "checkFailed"; message: string }
  | { k: "installFailed"; version: string; message: string }
  | { k: "closeFailed"; version: string; line: string }
  | { k: "restartFailed"; version: string; line: string }
  | { k: "installerFailed"; version: string; line: string };

export interface Installer<U> {
  download(update: U, onProgress: (p: InstallProgress) => void): Promise<void>;
  start(update: U): Promise<void>;
}

export interface UpdateDeps<U extends { version: string }> {
  check(): Promise<U | "unpublished" | null>;
  install(update: U, onProgress: (p: InstallProgress) => void): Promise<void>;
  installer: Installer<U> | null;
  closeRegistry(): Promise<void>;
  restart(): Promise<void>;
  report(e: unknown): void;
  now(): number;
  setTimer(cb: () => void, ms: number): () => void;
}

export interface Updates {
  state(): UpdateState;
  subscribe(cb: () => void): () => void;
  start(): void;
  stop(): void;
  check(): Promise<void>;
  install(): Promise<void>;
}

export const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

export const {
  installedNotSaved: installedButNotSaved,
  restart: restartFailedLine,
  downloadedNotSaved: downloadedButNotSaved,
  installer: installerFailedLine,
} = T.settings.updateFailed;

export function updateMessage(e: unknown): string {
  if (e instanceof Error) return e.message;
  if (typeof e === "string") return e;
  return String(e);
}

const BUSY: ReadonlySet<UpdateState["k"]> = new Set(["checking", "downloading", "installing", "closeFailed", "restartFailed", "installerFailed"]);

const HOLDING: ReadonlySet<UpdateState["k"]> = new Set(["downloading", "installing", "closeFailed", "restartFailed", "installerFailed"]);

export const holdsThePage = (state: UpdateState): boolean => HOLDING.has(state.k);

const KNOWN: ReadonlySet<UpdateState["k"]> = new Set(["available", "installFailed"]);

export function createUpdates<U extends { version: string }>(deps: UpdateDeps<U>): Updates {
  let state: UpdateState = { k: "idle" };
  let found: U | null = null;
  let installing = false;
  let cancelTimer: (() => void) | null = null;
  const listeners = new Set<() => void>();

  const set = (next: UpdateState): void => {
    state = next;
    notifyEach(listeners);
  };

  const check = async (): Promise<void> => {
    if (installing || BUSY.has(state.k)) return;
    set({ k: "checking" });
    let update: U | "unpublished" | null;
    try {
      update = await deps.check();
    } catch (e) {
      deps.report(e);
      set({ k: "checkFailed", message: errorWhole(e) });
      return;
    }
    if (update === "unpublished") {
      found = null;
      set({ k: "unpublished" });
      return;
    }
    found = update;
    set(update === null ? { k: "current", at: deps.now() } : { k: "available", version: update.version });
  };

  const percentOf = (downloaded: number, total: number | null): number | null =>
    total === null || total <= 0 ? null : Math.min(100, Math.floor((downloaded / total) * 100));

  const install = async (): Promise<void> => {
    const update = found;
    if (installing || update === null || (state.k !== "available" && state.k !== "installFailed")) return;
    installing = true;
    const version = update.version;
    const { installer } = deps;
    const onProgress = (p: InstallProgress): void => {
      set(p.t === "installing" ? { k: "installing", version } : { k: "downloading", version, percent: percentOf(p.downloaded, p.total) });
    };
    set({ k: "downloading", version, percent: null });
    try {
      await (installer === null ? deps.install(update, onProgress) : installer.download(update, onProgress));
    } catch (e) {
      installing = false;
      deps.report(e);
      set({ k: "installFailed", version, message: errorWhole(e) });
      return;
    }
    try {
      await deps.closeRegistry();
    } catch (e) {
      deps.report(e);
      set({ k: "closeFailed", version, line: (installer === null ? installedButNotSaved : downloadedButNotSaved)(version, errorWhole(e)) });
      return;
    }
    if (installer !== null) {
      try {
        await installer.start(update);
      } catch (e) {
        deps.report(e);
        set({ k: "installerFailed", version, line: installerFailedLine(version, errorWhole(e)) });
      }
      return;
    }
    try {
      await deps.restart();
    } catch (e) {
      deps.report(e);
      set({ k: "restartFailed", version, line: restartFailedLine(version, errorWhole(e)) });
    }
  };

  return {
    state: () => state,
    subscribe: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
    start: () => {
      if (cancelTimer !== null) throw new Error("Updates: start() while it runs");
      cancelTimer = deps.setTimer(() => {
        if (!KNOWN.has(state.k)) void check();
      }, CHECK_EVERY_MS);
      void check();
    },
    stop: () => {
      cancelTimer?.();
      cancelTimer = null;
    },
    check,
    install,
  };
}

import { getCurrentWindow } from "@tauri-apps/api/window";

export type Unlisten = () => void | Promise<void>;

export interface FullscreenSource {
  isFullscreen(): Promise<boolean>;
  onResized(handler: () => void): Promise<Unlisten>;
}

export interface FullscreenFailures {
  read(e: unknown): void;
  follow(e: unknown): void;
  stop(e: unknown): void;
}

export function followFullscreen(source: FullscreenSource, onChange: (full: boolean) => void, failures: FullscreenFailures): () => void {
  const state: { issued: number; stopped: boolean; failing: boolean; unlisten: Unlisten | null } = { issued: 0, stopped: false, failing: false, unlisten: null };
  const release = (unlisten: Unlisten): void => {
    Promise.resolve(unlisten()).catch(failures.stop);
  };
  const read = (): void => {
    state.issued += 1;
    const seq = state.issued;
    source.isFullscreen().then(
      (full) => {
        if (state.stopped) return;
        state.failing = false;
        if (seq === state.issued) onChange(full);
      },
      (e: unknown) => {
        if (state.stopped) {
          console.error("WebBoard: a full-screen read failed after the toolbar stopped following it", e);
          return;
        }
        if (state.failing) {
          console.error("WebBoard: the full-screen read failed again", e);
          return;
        }
        state.failing = true;
        failures.read(e);
      },
    );
  };
  read();
  source.onResized(read).then(
    (unlisten) => {
      if (state.stopped) {
        release(unlisten);
        return;
      }
      state.unlisten = unlisten;
      read();
    },
    (e: unknown) => {
      if (state.stopped) console.error("WebBoard: following the window's full-screen state failed after the toolbar stopped following it", e);
      else failures.follow(e);
    },
  );
  return () => {
    state.stopped = true;
    const unlisten = state.unlisten;
    state.unlisten = null;
    if (unlisten !== null) release(unlisten);
  };
}

export function watchFullscreen(onChange: (full: boolean) => void, failures: FullscreenFailures): () => void {
  return followFullscreen(getCurrentWindow(), onChange, failures);
}

import { useEffect, useRef, useState } from "react";
import { readPlatform } from "./platform";
import { systemClock } from "./services/clock";
import { AppError, call } from "./services/ipc";
import * as updater from "./services/updates";
import { guardWindowClose } from "./services/window";
import { Registry } from "./store/registry";
import { createUpdates, type Updates } from "./store/updates";
import { toast } from "./design/ui/Toast";
import { stopSync, syncPending, SyncProvider } from "./sync/SyncProvider";
import { followSystemBack } from "./ui/common/systemBack";
import { Shell } from "./ui/shell/Shell";
import { UpdatesContext } from "./ui/shell/UpdateLine";

export const RESET_SETTINGS_LINE = "Plan names and the last region are rebuilt; the old file is kept.";
export const REBUILD_LIST_LINE = "Plans on this device are listed again; trashed plans come back; the old list is kept.";

export const foreignFolderLine = (path: string): string =>
  `A folder in WebBoard's data that WebBoard did not make: ${path}. Move it away and start again.`;

export const closeFailedLine = (message: string): string =>
  `WebBoard could not save everything before closing: ${message} Close the window again to quit.`;

type Recovery = "reset" | "rebuild" | null;

type Start = { k: "opening" } | { k: "open"; registry: Registry } | { k: "failed"; message: string; recovery: Recovery };

const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));

const startMessageOf = (e: unknown): string =>
  e instanceof AppError && e.code === "store.foreign" ? foreignFolderLine(e.message) : messageOf(e);

const recoveryOf = (e: unknown): Recovery => {
  if (!(e instanceof AppError)) return null;
  if (e.code === "settings.corrupt") return "reset";
  if (e.code === "store.corrupt") return "rebuild";
  return null;
};

export default function App() {
  const [start, setStart] = useState<Start>({ k: "opening" });
  const started = useRef(false);
  const warmed = useRef<Registry | null>(null);
  const live = useRef<Registry | null>(null);
  const closable = useRef<{ close(): Promise<void> } | null>(null);
  const [updates, setUpdates] = useState<Updates | null>(null);
  const made = useRef(false);

  const makeUpdates = (): Updates =>
    createUpdates({
      check: updater.check,
      install: (update, onProgress) => update.install(onProgress),
      installer:
        readPlatform(window).os === "windows"
          ? {
              download: (update, onProgress) => update.download(onProgress),
              start: (update) => update.startInstaller(),
            }
          : null,
      closeRegistry: async () => {
        const target = live.current === null ? null : closable.current;
        if (target === null) throw new Error("WebBoard is not open, so there is nothing to save before restarting.");
        await target.close();
        live.current = null;
      },
      restart: updater.restart,
      report: (e) => console.error(e),
      now: Date.now,
      setTimer: (cb, ms) => {
        const id = window.setInterval(cb, ms);
        return () => window.clearInterval(id);
      },
    });

  const open = (): void => {
    setStart({ k: "opening" });
    Registry.open({ clock: systemClock }).then(
      (registry) => {
        syncPending(registry);
        live.current = registry;
        closable.current = {
          close: () => {
            stopSync(registry);
            return registry.close();
          },
        };
        if (!made.current && readPlatform(window).updates === "self") {
          made.current = true;
          setUpdates(makeUpdates());
        }
        setStart({ k: "open", registry });
      },
      (e: unknown) => {
        console.error(e);
        setStart({ k: "failed", message: startMessageOf(e), recovery: recoveryOf(e) });
      },
    );
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (readPlatform(window).os === "android") {
      followSystemBack(async () => {
        if (live.current !== null) await live.current.flush();
      });
    }
    open();
  }, []);

  const registry = start.k === "open" ? start.registry : null;

  useEffect(() => {
    if (registry === null || warmed.current === registry) return;
    warmed.current = registry;
    registry.warm().catch((e: unknown) => {
      console.error(e);
      toast(messageOf(e), "bad");
    });
  }, [registry]);

  useEffect(() => {
    if (updates === null) return;
    const off = updates.subscribe(() => {
      const s = updates.state();
      if (s.k !== "closeFailed" && s.k !== "restartFailed" && s.k !== "installerFailed") return;
      live.current = null;
      setStart({ k: "failed", message: s.line, recovery: null });
    });
    updates.start();
    return () => {
      updates.stop();
      off();
    };
  }, [updates]);

  useEffect(() => {
    const unguarded = (e: unknown): void => {
      console.error(e);
      toast(messageOf(e), "bad");
    };
    const closeFailed = (e: unknown): void => {
      console.error(e);
      toast(messageOf(e), "bad");
      live.current = null;
      setStart({ k: "failed", message: closeFailedLine(messageOf(e)), recovery: null });
    };
    let off: (() => void) | null = null;
    let gone = false;
    guardWindowClose(() => (live.current === null ? null : closable.current), closeFailed).then((unlisten) => {
      if (gone) unlisten();
      else off = unlisten;
    }, unguarded);
    return () => {
      gone = true;
      off?.();
    };
  }, []);

  if (start.k === "opening") return null;
  if (start.k === "open") {
    return (
      <UpdatesContext.Provider value={updates}>
        <SyncProvider registry={start.registry}>
          <Shell registry={start.registry} clock={systemClock} />
        </SyncProvider>
      </UpdatesContext.Provider>
    );
  }

  const recovery = start.recovery;
  const recover = (cmd: "settings_reset" | "store_set_aside"): void => {
    const run = cmd === "settings_reset" ? call<null>("settings_reset") : call<null>("store_set_aside", { doc: "local" });
    run.then(open, (e: unknown) => setStart({ k: "failed", message: messageOf(e), recovery }));
  };

  return (
    <div className="app">
      <main className="start-failed">
        <p className="start-bad">{start.message}</p>
        <div className="start-actions">
          <button type="button" className="button-primary" onClick={open}>
            Try again
          </button>
          {recovery === "reset" && (
            <button type="button" onClick={() => recover("settings_reset")}>
              Reset settings
            </button>
          )}
          {recovery === "rebuild" && (
            <button type="button" onClick={() => recover("store_set_aside")}>
              Rebuild the plan list
            </button>
          )}
        </div>
        {recovery === "reset" && <p className="start-note">{RESET_SETTINGS_LINE}</p>}
        {recovery === "rebuild" && <p className="start-note">{REBUILD_LIST_LINE}</p>}
      </main>
    </div>
  );
}

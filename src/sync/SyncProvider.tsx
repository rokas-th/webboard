import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { readPlatform } from "../platform";
import type { SyncStatus } from "../services/ipc";
import type { Registry } from "../store/registry";
import { Licence, type LicenceView } from "./licence";
import { SyncManager, type SyncState } from "./manager";
import { syncOffered } from "./offered";
import { PaneCommands } from "./paneCommands";
import { yProviderFactory, type ProviderFactory } from "./provider";

interface SyncValue {
  manager: SyncManager;
  registry: Registry;
  commands: PaneCommands;
  licence: Licence;
}

const SyncContext = createContext<SyncValue | null>(null);

const running = new WeakMap<Registry, SyncManager | "not started">();

const onlineChange = (cb: () => void): (() => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

export function docName(registry: Registry): (doc: string) => string | null {
  return (doc) => registry.plans().find((p) => p.id === doc)?.name ?? null;
}

export function syncPending(registry: Registry): void {
  if (running.has(registry)) throw new Error("syncPending: sync is already recorded for this registry");
  running.set(registry, "not started");
}

export function stopSync(registry: Registry): void {
  const manager = running.get(registry);
  if (manager === undefined) throw new Error("stopSync: no SyncManager runs for this registry");
  if (manager === "not started") return;
  manager.stop();
}

export function SyncProvider(props: { registry: Registry; factory?: ProviderFactory; children: ReactNode }) {
  const { registry } = props;
  const factory = props.factory ?? yProviderFactory;
  const manager = useMemo(
    () =>
      new SyncManager({
        factory,
        registry,
        sessions: () => registry.openSessions(),
        online: () => navigator.onLine,
        onlineChange,
        now: Date.now,
      }),
    [registry, factory],
  );
  const licence = useMemo(() => new Licence(manager), [manager]);
  useEffect(() => {
    if (!syncOffered()) {
      running.set(registry, "not started");
      return;
    }
    running.set(registry, manager);
    const started = manager.start();
    const off = readPlatform(window).updates === "store" ? licence.watch(started) : null;
    return () => {
      off?.();
      manager.stop();
      if (running.get(registry) === manager) running.set(registry, "not started");
    };
  }, [registry, manager, licence]);
  const [commands] = useState(() => new PaneCommands());
  const value = useMemo(() => ({ manager, registry, commands, licence }), [manager, registry, commands, licence]);
  return <SyncContext.Provider value={value}>{props.children}</SyncContext.Provider>;
}

function useSyncValue(): SyncValue {
  const value = useContext(SyncContext);
  if (value === null) throw new Error("useSyncState needs a SyncProvider.");
  return value;
}

export function useSyncState(): { state: SyncState; manager: SyncManager; restart(): Promise<void> } {
  const { manager } = useSyncValue();
  const subscribe = useCallback((cb: () => void) => manager.subscribe(cb), [manager]);
  const snapshot = useCallback(() => manager.state(), [manager]);
  const state = useSyncExternalStore(subscribe, snapshot);
  return useMemo(() => ({ state, manager, restart: () => manager.restart() }), [state, manager]);
}

export function useSyncRegistry(): Registry {
  return useSyncValue().registry;
}

export function useJoined(): SyncStatus | null {
  const { manager } = useSyncValue();
  const subscribe = useCallback((cb: () => void) => manager.subscribe(cb), [manager]);
  return useSyncExternalStore(subscribe, () => manager.joined());
}

export function useLicence(): { licence: Licence; view: LicenceView } {
  const { licence } = useSyncValue();
  const subscribe = useCallback((cb: () => void) => licence.subscribe(cb), [licence]);
  const view = useSyncExternalStore(subscribe, () => licence.view());
  return { licence, view };
}

export function usePaneCommands(): PaneCommands {
  return useSyncValue().commands;
}

import { createContext, useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";
import { readPlatform } from "../platform";
import type { SyncStatus } from "../services/ipc";
import type { PlanListing, Registry } from "../store/registry";
import { Licence, type LicenceView } from "./licence";
import type { PlanSize } from "./link";
import { SyncManager, type SyncState } from "./manager";
import { shareOffered, syncOffered } from "./offered";
import { PaneCommands } from "./paneCommands";
import { yProviderFactory, type ProviderFactory } from "./provider";
import { ShareManager, type ShareSyncState } from "./shares";

interface SyncValue {
  manager: SyncManager;
  shares: ShareManager;
  registry: Registry;
  commands: PaneCommands;
  licence: Licence;
}

const SyncContext = createContext<SyncValue | null>(null);

interface Running {
  stop(): void;
}

const running = new WeakMap<Registry, Running | "not started">();

const onlineChange = (cb: () => void): (() => void) => {
  window.addEventListener("online", cb);
  window.addEventListener("offline", cb);
  return () => {
    window.removeEventListener("online", cb);
    window.removeEventListener("offline", cb);
  };
};

const awake = (cb: () => void): (() => void) => {
  const shown = (): void => {
    if (document.visibilityState === "visible") cb();
  };
  document.addEventListener("visibilitychange", shown);
  window.addEventListener("focus", cb);
  window.addEventListener("online", cb);
  return () => {
    document.removeEventListener("visibilitychange", shown);
    window.removeEventListener("focus", cb);
    window.removeEventListener("online", cb);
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
  const both = running.get(registry);
  if (both === undefined) throw new Error("stopSync: no SyncManager runs for this registry");
  if (both === "not started") return;
  both.stop();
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
        awake,
        now: Date.now,
      }),
    [registry, factory],
  );
  const shares = useMemo(() => new ShareManager({ factory, registry, own: manager, online: () => navigator.onLine, onlineChange, awake, now: Date.now }), [registry, factory, manager]);
  const licence = useMemo(() => new Licence(manager), [manager]);
  useEffect(() => {
    if (!syncOffered()) {
      running.set(registry, "not started");
      return;
    }
    const sharing = shareOffered();
    const both: Running = {
      stop: () => {
        if (sharing) shares.stop();
        manager.stop();
      },
    };
    running.set(registry, both);
    const started = manager.start();
    if (sharing) void shares.start();
    const off = readPlatform(window).updates === "store" ? licence.watch(started) : null;
    return () => {
      off?.();
      both.stop();
      if (running.get(registry) === both) running.set(registry, "not started");
    };
  }, [registry, manager, shares, licence]);
  const [commands] = useState(() => new PaneCommands());
  const value = useMemo(() => ({ manager, shares, registry, commands, licence }), [manager, shares, registry, commands, licence]);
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

export function useShares(): ShareManager {
  return useSyncValue().shares;
}

export function useLiveShares(): ShareManager {
  const { shares } = useSyncValue();
  const subscribe = useCallback((cb: () => void) => shares.subscribe(cb), [shares]);
  useSyncExternalStore(subscribe, () => shares.version());
  return shares;
}

export function useShareState(shareId: string): ShareSyncState {
  const { shares } = useSyncValue();
  const subscribe = useCallback((cb: () => void) => shares.subscribe(cb), [shares]);
  return useSyncExternalStore(subscribe, () => shares.state(shareId));
}

export interface PlanSizes {
  own: PlanSize;
  shared: PlanSize;
}

export function usePlanSizes(listing: PlanListing | undefined): PlanSizes {
  const { manager, shares } = useSyncValue();
  const ofManager = useCallback((cb: () => void) => manager.subscribe(cb), [manager]);
  const ofShares = useCallback((cb: () => void) => shares.subscribe(cb), [shares]);
  const share = listing?.share;
  const own = useSyncExternalStore(ofManager, () => (listing === undefined ? "fine" : manager.size(listing.id)));
  const shared = useSyncExternalStore(ofShares, () => (share === undefined ? "fine" : shares.size(share.id)));
  return { own, shared };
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

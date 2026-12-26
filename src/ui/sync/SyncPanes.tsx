import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { usesNativeAlert } from "../../services/alert";
import { AppError, syncReset } from "../../services/ipc";
import { SPACE_PREFIX } from "../../store/plan-id";
import { chipText, holdsPlan, type SyncState } from "../../sync/manager";
import { canReload, syncActions } from "../../sync/reload";
import { useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { T } from "../../text";
import { focusables } from "../common/Dialog";
import { ReloadButton } from "../shell/PlanFailed";
import { exportFlow } from "../shell/fileFlows";
import { ReloadConfirm } from "../shell/ReloadConfirm";
import type { SyncPane } from "../state";
import { DevicesPane } from "./DevicesPane";
import { EraseLine } from "./EraseLine";
import { JoinPane } from "./JoinPane";
import { PairPane } from "./PairPane";
import { SetupPane } from "./SetupPane";
import { StorePane } from "./StorePane";
import { STORE_PANE_TELLS, useStorePane } from "./storeRule";
import { toastError } from "../common/toastError";
import { errorSaid } from "../../services/errorSaid";
import { SaidText } from "../common/SaidText";
import type { Said } from "../../services/appError";
import { faultSaid, faultWhole } from "../../sync/faultSaid";

const TEXT = T.sync;

export const PANE_LABELS: Readonly<Record<SyncPane, string>> = TEXT.pane;

export const PANE_ORDER: readonly SyncPane[] = ["setup", "join", "pair", "devices"];

export const isSyncPane = (id: string): id is SyncPane => PANE_ORDER.some((k) => k === id);

export function resolvePane(state: SyncState, pane: SyncPane | null): SyncPane {
  if (pane !== null) return pane;
  if (state.kind === "off") return "setup";
  if (state.kind === "error" && (state.code === "unauthorized" || state.code === "revoked" || (state.code === "local-failed" && state.doc === null))) return "join";
  return "devices";
}

export const syncMessage = (state: SyncState, name: (doc: string) => string | null): string => (state.kind === "error" ? faultWhole(state) : null) ?? chipText(state, name);

export function SyncActionButtons(p: { holds: boolean; small?: boolean; onReset?(): void; children?: ReactNode }) {
  const { state, restart } = useSyncState();
  const registry = useSyncRegistry();
  const [resetError, setResetError] = useState<Said | null>(null);
  const actions = syncActions(state, p.holds);
  const doc = state.kind === "error" ? state.doc : null;
  const exportPlan = (): void => {
    if (doc === null) throw new Error("Export needs a plan doc");
    registry
      .session(doc)
      .then((session) => exportFlow(session))
      .catch((e: unknown) => {
        if (!(e instanceof AppError)) throw e;
        toastError(e);
      });
  };
  const reset = (): void => {
    setResetError(null);
    syncReset().then(
      async () => {
        await restart();
        p.onReset?.();
      },
      (e: unknown) => {
        if (!(e instanceof AppError)) throw e;
        setResetError(errorSaid(e));
      },
    );
  };
  const small = p.small === true ? "button-small" : undefined;
  if (actions.length === 0 && p.children === undefined) return null;
  return (
    <>
      <div className="sync-buttons">
        {actions.map((a) => {
          if (a === "export")
            return (
              <button key={a} type="button" className={small} onClick={exportPlan}>
                {TEXT.export}
              </button>
            );
          if (a === "reset")
            return (
              <button key={a} type="button" className={small === undefined ? "button-danger" : "button-danger button-small"} onClick={reset}>
                {TEXT.reset}
              </button>
            );
          return (
            <button key={a} type="button" className={small} onClick={() => void restart()}>
              {TEXT.tryAgain}
            </button>
          );
        })}
        {p.children}
      </div>
      {resetError !== null && (
        <p className="sync-error bad">
          <SaidText of={resetError} />
        </p>
      )}
    </>
  );
}

function IndexActions(p: { offer: string | null; asking: boolean; reloadRef: RefObject<HTMLButtonElement | null>; onReload(doc: string): void }) {
  const registry = useSyncRegistry();
  const enabled = canReload(useSyncState().state);
  const offer = p.offer;
  const asking = offer !== null && (p.asking || (usesNativeAlert() && registry.reloading(offer)));
  return (
    <>
      <div className="sync-buttons">
        <button type="button" disabled={asking} onClick={() => void registry.retryIndex()}>
          {TEXT.tryAgain}
        </button>
      </div>
      {offer !== null && <ReloadButton enabled={enabled} asking={asking} buttonRef={p.reloadRef} onOpen={() => p.onReload(offer)} />}
    </>
  );
}

export function SyncPanes(p: { pane: SyncPane | null; frame: "dialog" | "sheet"; onPane(pane: SyncPane): void }) {
  const { state } = useSyncState();
  const registry = useSyncRegistry();
  const [opened] = useState(() => resolvePane(state, null));
  const [confirm, setConfirm] = useState<string | null>(null);
  const reloadRef = useRef<HTMLButtonElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const confirming = useRef(false);
  const native = usesNativeAlert();
  const store = useStorePane();
  useEffect(() => {
    if (confirm !== null) {
      confirming.current = true;
      return;
    }
    if (!confirming.current) return;
    confirming.current = false;
    const root = rootRef.current;
    if (root === null) throw new Error("Sync rendered without its panes");
    const reload = reloadRef.current;
    const target = reload !== null && !reload.disabled ? reload : focusables(root)[0];
    if (target === undefined) throw new Error("Sync panes have nothing to focus");
    target.focus();
  }, [confirm]);
  const wasStore = useRef(store);
  useEffect(() => {
    if (wasStore.current === store) return;
    wasStore.current = store;
    if (store || (document.activeElement !== null && document.activeElement !== document.body)) return;
    const tab = rootRef.current?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (tab == null) throw new Error("Sync panes have no selected tab to focus");
    tab.focus();
  }, [store]);
  const pane = p.pane ?? opened;
  const error = state.kind === "error" ? state : null;
  const indexDoc = error !== null && error.code === "local-failed" && error.doc !== null && error.doc.startsWith(SPACE_PREFIX);
  const holds = error !== null && error.doc !== null && !error.doc.startsWith(SPACE_PREFIX) && holdsPlan(registry, error.doc);
  const errorDoc = error !== null && indexDoc ? error.doc : null;
  const offer = errorDoc !== null && registry.indexErrorOf(errorDoc)?.code === "store.corrupt" && !registry.spaceReadOnly() ? errorDoc : null;
  const cancel = (): void => setConfirm(null);
  const shown = error !== null && !(store && STORE_PANE_TELLS.some((code) => code === error.code)) ? error : null;
  const why = shown === null ? null : faultSaid(shown);
  return (
    <>
      <div ref={rootRef} className="sync-panes">
        {shown !== null && (
          <div className="sync-status">
            {why !== null && (
              <p className="sync-message bad">
                <SaidText of={why} />
              </p>
            )}
            {shown.code === "lapsed" && <EraseLine className="sync-message" />}
            {indexDoc ? <IndexActions offer={offer} asking={native && confirm !== null} reloadRef={reloadRef} onReload={setConfirm} /> : <SyncActionButtons holds={holds} onReset={() => p.onPane("join")} />}
          </div>
        )}
        {store && <StorePane frame={p.frame} claim={p.pane === "join"} onSpace={() => p.onPane("devices")} />}
        {!store && (
          <>
            <div className="sync-tabs" role="tablist" aria-label={TEXT.label}>
              {PANE_ORDER.map((k) => (
                <button key={k} type="button" role="tab" aria-selected={pane === k} className={pane === k ? "active" : undefined} onClick={() => p.onPane(k)}>
                  {PANE_LABELS[k]}
                </button>
              ))}
            </div>
            <section className="sync-pane" role="tabpanel" aria-label={PANE_LABELS[pane]} data-settings-row={`sync.${pane}`}>
              {pane === "setup" && <SetupPane />}
              {pane === "join" && <JoinPane />}
              {pane === "pair" && <PairPane />}
              {pane === "devices" && <DevicesPane />}
            </section>
          </>
        )}
      </div>
      {confirm !== null && <ReloadConfirm registry={registry} docId={confirm} offered={offer === confirm} frame={p.frame} onClose={cancel} />}
    </>
  );
}

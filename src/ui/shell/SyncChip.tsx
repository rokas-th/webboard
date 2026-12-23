import type { PlanId } from "../../domain/model";
import { chipText, type SyncState } from "../../sync/manager";
import { shareOffered, syncOffered } from "../../sync/offered";
import { docName, useLiveShares, useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { shareChip } from "../share/text";
import { useUiValue } from "../state";

export type SyncTone = "magenta" | "amber" | "cyan";

export const syncTone = (s: SyncState<unknown>): SyncTone => {
  if (s.kind === "error") return "magenta";
  if (s.kind === "offline") return "amber";
  return "cyan";
};

interface Shown {
  text: string;
  tone: SyncTone;
  synced: boolean;
}

function useShown(state: SyncState, plan: PlanId | null): Shown & { guest: boolean } {
  const registry = useSyncRegistry();
  const shares = useLiveShares();
  const share = shareOffered() && plan !== null ? registry.plans().find((l) => l.id === plan)?.share : undefined;
  if (share === undefined || share.kind !== "guest") return { text: chipText(state, docName(registry)), tone: syncTone(state), synced: state.kind === "synced", guest: false };
  const now = shares.state(share.id);
  const tone = share.state === "live" || share.state === "unknown" ? syncTone(now) : "magenta";
  return { text: shareChip(share, now), tone, synced: now.kind === "synced", guest: true };
}

export function SyncChip(p: { compact?: boolean; onShare?: () => void }) {
  const { state } = useSyncState();
  const { ui, setUi } = useUiValue();
  const { text, tone, synced, guest } = useShown(state, ui.plan);
  const { onShare } = p;
  const open = guest && onShare !== undefined ? onShare : (): void => setUi({ settings: "sync", syncPane: null });
  if (!syncOffered()) return null;
  if (p.compact === true) {
    return (
      <button type="button" className={`sync-chip chip-compact chip-${tone}`} aria-label={text} title={text} onClick={open}>
        <span className={synced ? "chip-compact-dot dot-live" : "chip-compact-dot"} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" className={`sync-chip chip-${tone}`} title={text} onClick={open}>
      {synced && <span className="dot dot-live" aria-hidden="true" />}
      <span className="sync-chip-text">{text}</span>
    </button>
  );
}

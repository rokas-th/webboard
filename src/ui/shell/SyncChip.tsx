import type { PlanId } from "../../domain/model";
import { chipText, type SyncState } from "../../sync/manager";
import { shareOffered, syncOffered } from "../../sync/offered";
import { docName, useLiveShares, useSyncRegistry, useSyncState } from "../../sync/SyncProvider";
import { SHARE_TEXT, shareChip } from "../share/text";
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

export interface HiddenPlans {
  show(): void;
}

export function SyncChip(p: { compact?: boolean; onShare?: () => void; hidden?: HiddenPlans | null }) {
  const { state } = useSyncState();
  const { ui, setUi } = useUiValue();
  const base = useShown(state, ui.plan);
  const shares = useLiveShares();
  const { onShare } = p;
  const hidden = p.hidden ?? null;
  const faults = hidden === null || !shareOffered() ? [] : shares.faults();
  const faulty = faults.length > 0;
  const guest = base.guest && onShare !== undefined;
  const text = !faulty ? base.text : base.tone === "magenta" ? `${base.text} · ${SHARE_TEXT.chipFault}` : SHARE_TEXT.chipFault;
  const title = faulty ? [base.text, ...faults].join("\n") : text;
  const tone = faulty ? "magenta" : base.tone;
  const synced = base.synced && !faulty;
  const open = faulty && hidden !== null ? hidden.show : guest ? onShare : (): void => setUi({ settings: "sync", syncPane: null });
  if (!syncOffered()) return null;
  if (p.compact === true) {
    return (
      <button type="button" className={`sync-chip chip-compact chip-${tone}`} aria-label={text} title={title} onClick={open}>
        <span className={synced ? "chip-compact-dot dot-live" : "chip-compact-dot"} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" className={`sync-chip chip-${tone}`} title={title} onClick={open}>
      {synced && <span className="dot dot-live" aria-hidden="true" />}
      <span className="sync-chip-text">{text}</span>
    </button>
  );
}

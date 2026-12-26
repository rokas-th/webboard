import type { PlanListing } from "../../store/registry";
import { usePlanSizes, type PlanSizes } from "../../sync/SyncProvider";
import { T } from "../../text";

const { size: SIZE, fault: FAULT } = T.sync;

interface SizeNotice {
  text: string;
  bad: boolean;
  copy: boolean;
}

export function sizeNotice(share: PlanListing["share"], { own, shared }: PlanSizes): SizeNotice | null {
  if (share?.kind === "guest") return share.role === "editor" && shared === "near" ? { text: SIZE.nearGuest, bad: false, copy: false } : null;
  if (own === "full") return { text: FAULT.tooLargeHeld, bad: true, copy: true };
  if (shared === "full") return { text: T.share.tooLarge, bad: true, copy: true };
  if (shared === "near") return { text: SIZE.nearShared, bad: false, copy: true };
  return own === "near" ? { text: SIZE.near, bad: false, copy: true } : null;
}

export function SizeBanner(p: { listing: PlanListing | undefined; onDuplicate: (() => void) | null }) {
  const notice = sizeNotice(p.listing?.share, usePlanSizes(p.listing));
  if (notice === null) return null;
  return (
    <div className={notice.bad ? "banner bad removed-banner size-banner" : "banner removed-banner size-banner"} role="status">
      <span className="banner-text">{notice.text}</span>
      {notice.copy && p.onDuplicate !== null && (
        <button type="button" className="button-small" onClick={p.onDuplicate}>
          {T.plans.copy.menu}
        </button>
      )}
    </div>
  );
}

import type { PlanListing, Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { shareOffered } from "../../sync/offered";
import { useLiveShares } from "../../sync/SyncProvider";
import { exportFlow } from "../shell/fileFlows";
import { RemoveCopyButton } from "./RemoveCopy";
import { SHARE_TEXT, shareNotice } from "./text";

export function ShareBanner(p: { registry: Registry; listing: PlanListing | undefined; session: PlanSession | null; removeBelow: boolean }) {
  const shares = useLiveShares();
  const share = p.listing?.share;
  if (!shareOffered() || share === undefined || share.kind !== "guest" || shares.asking()) return null;
  const notice = shareNotice(share, shares.state(share.id), shares.waiting(share.id), p.registry.readOnlyReasonOf(share.id));
  if (notice === null) return null;
  const session = p.session;
  return (
    <div className={notice.bad ? "banner bad removed-banner share-banner" : "banner removed-banner share-banner"} role="status">
      <span className="banner-text">{notice.lines.join(" ")}</span>
      {notice.export && session !== null && (
        <button type="button" className="button-small" onClick={() => void exportFlow(session)}>
          {SHARE_TEXT.export}
        </button>
      )}
      {shares.stopped(share.id) && (
        <button type="button" className="button-small" onClick={() => shares.retry(share.id)}>
          {SHARE_TEXT.tryAgain}
        </button>
      )}
      {notice.remove && !p.removeBelow && <RemoveCopyButton shareId={share.id} frame="dialog" small />}
    </div>
  );
}

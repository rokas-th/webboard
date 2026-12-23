import type { PlanShare } from "../../store/registry";
import { useLiveShares } from "../../sync/SyncProvider";
import { ownShareLabel, SHARE_TEXT } from "./text";

export function OwnShareButton(p: { share: PlanShare | undefined; onOpen(): void }) {
  const shares = useLiveShares();
  const id = p.share?.id ?? null;
  const fault = id === null ? null : shares.peopleFault(id);
  return (
    <button type="button" className="button-small share-role-button" title={fault === null ? undefined : SHARE_TEXT.countUnknown(fault)} onClick={p.onOpen}>
      {ownShareLabel(p.share, id === null ? null : shares.people(id))}
    </button>
  );
}

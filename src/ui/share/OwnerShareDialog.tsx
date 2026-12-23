import { useEffect, useRef, useState } from "react";
import { AppError } from "../../services/ipc";
import { Refused } from "../../actions/intents";
import { CANCEL_LABEL } from "../../services/alert";
import type { PlanListing } from "../../store/registry";
import type { OwnWork } from "../../sync/owned";
import { useLiveShares } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../common/inFlight";
import { toast } from "../common/Toast";
import type { SyncPane } from "../state";
import { usePaneCommand } from "../sync/command";
import { OwnerPeople } from "./OwnerPeople";
import { Errors } from "./People";
import { ShareStart } from "./ShareStart";
import { SHARE_TEXT } from "./text";

function Unfinished(p: { work: OwnWork; onAgain(): void }) {
  const { doing, busy, error } = p.work;
  if (error === null) return <p className="share-text dim">{doing === "share" ? SHARE_TEXT.filling : SHARE_TEXT.stopping}</p>;
  return (
    <div role="alert">
      <p className="share-text bad">{doing === "share" ? SHARE_TEXT.shareUnfinished : SHARE_TEXT.stopUnfinished}</p>
      <p className="share-text">{error}</p>
      <div className="sync-buttons">
        <button type="button" className="button-primary" {...inFlight(busy, p.onAgain)}>
          {SHARE_TEXT.tryAgain}
        </button>
      </div>
    </div>
  );
}

export function OwnerShareDialog(p: { listing: PlanListing; name: string; me: string; onSync(pane: SyncPane | null): void; onClose(): void }) {
  const shares = useLiveShares();
  const [asking, setAsking] = useState(false);
  const cmd = usePaneCommand("share-stop");
  const id = p.listing.share?.id ?? null;
  const work = id === null ? null : shares.work(id);
  const last = useRef(id);
  const { onClose } = p;
  useEffect(() => {
    const over = last.current !== null && id === null;
    last.current = id;
    if (over) onClose();
  }, [id, onClose]);
  const stop = (shareId: string): void =>
    cmd.run(async () => {
      try {
        const how = await shares.stopSharing(shareId);
        toast(how === "erasing" ? SHARE_TEXT.erasing : SHARE_TEXT.stopped);
      } catch (e) {
        setAsking(false);
        const told = (e instanceof AppError || e instanceof Refused) && shares.work(shareId)?.error != null;
        if (!told) throw e;
      }
    });
  const stoppable = id !== null && (work === null || (work.doing === "share" && !work.busy));
  return (
    <Dialog wide label={SHARE_TEXT.shareTitle(p.name)} title={p.name} onClose={onClose}>
      {id === null && <ShareStart listing={p.listing} me={p.me} onSync={p.onSync} />}
      {id !== null && work !== null && <Unfinished work={work} onAgain={() => shares.shareAgain(id)} />}
      {id !== null && work === null && <OwnerPeople shareId={id} />}
      {stoppable && !asking && (
        <div className="sync-buttons share-stop">
          <button type="button" className="button-danger" onClick={() => setAsking(true)}>
            {SHARE_TEXT.stop}
          </button>
        </div>
      )}
      {stoppable && asking && (
        <div className="sync-confirm share-stop">
          <p>{SHARE_TEXT.stopAsk}</p>
          <div className="sync-buttons">
            <button type="button" autoFocus onClick={() => setAsking(false)}>
              {CANCEL_LABEL}
            </button>
            <button type="button" className="button-danger" {...inFlight(cmd.busy, () => stop(id))}>
              {SHARE_TEXT.stop}
            </button>
          </div>
        </div>
      )}
      <Errors messages={cmd.errors} />
    </Dialog>
  );
}

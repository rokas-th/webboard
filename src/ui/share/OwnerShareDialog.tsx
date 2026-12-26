import { useEffect, useRef, useState } from "react";
import { AppError } from "../../services/ipc";
import { Refused } from "../../actions/intents";
import { CANCEL_LABEL } from "../../services/alert";
import type { PlanListing } from "../../store/registry";
import type { OwnStart, OwnWork, StopRiskKind } from "../../sync/owned";
import { useLiveShares } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import type { SyncPane } from "../state";
import { usePaneCommand } from "../sync/command";
import { useEraseDate } from "../sync/EraseLine";
import { OwnerPeople } from "./OwnerPeople";
import { Errors } from "./People";
import { Hint, ShareStart } from "./ShareStart";
import { SHARE_TEXT } from "./text";

function Unfinished(p: { work: OwnWork; onAgain(): void }) {
  const { doing, busy, error } = p.work;
  if (error === null && busy) return <p className="share-text dim">{doing === "share" ? SHARE_TEXT.filling : SHARE_TEXT.stopping}</p>;
  return (
    <div role="alert">
      <p className="share-text bad">{doing === "share" ? SHARE_TEXT.shareUnfinished : SHARE_TEXT.stopUnfinished}</p>
      {error !== null && <p className="share-text">{error}</p>}
      <div className="sync-buttons">
        <button type="button" className="button-primary" {...inFlight(busy, p.onAgain)}>
          {SHARE_TEXT.tryAgain}
        </button>
      </div>
    </div>
  );
}

function Trouble(p: { lines: readonly string[]; onAgain(): void }) {
  return (
    <div role="alert">
      {p.lines.map((line) => (
        <p key={line} className="share-text bad">
          {line}
        </p>
      ))}
      <div className="sync-buttons share-trouble">
        <button type="button" onClick={p.onAgain}>
          {SHARE_TEXT.tryAgain}
        </button>
      </div>
    </div>
  );
}

function Starting(p: { start: OwnStart; onAgain(): void; onCancel(): void }) {
  return (
    <div role="status">
      <p className="share-text">{p.start.text}</p>
      <div className="sync-buttons">
        <button type="button" {...inFlight(p.start.busy, p.onCancel)}>
          {SHARE_TEXT.cancelStart}
        </button>
        <button type="button" className="button-primary" {...inFlight(p.start.busy, p.onAgain)}>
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
  const plan = p.listing.id;
  const start = id === null ? shares.starting(plan) : null;
  const trouble = shares.trouble(plan);
  const risks = id === null || !asking ? [] : shares.stopRisks(id);
  const sync = id === null ? null : shares.state(id);
  const lapsed = sync?.kind === "error" && sync.code === "lapsed";
  const erased = useEraseDate();
  const last = useRef(id);
  const { onClose } = p;
  useEffect(() => {
    const over = last.current !== null && id === null;
    last.current = id;
    if (over) onClose();
  }, [id, onClose]);
  const stop = (shareId: string, accepted: readonly StopRiskKind[]): void =>
    cmd.run(async () => {
      try {
        const how = await shares.stopSharing(shareId, accepted);
        toast(how === "erasing" ? SHARE_TEXT.erasing : SHARE_TEXT.stopped);
      } catch (e) {
        setAsking(false);
        const told = (e instanceof AppError || e instanceof Refused) && shares.work(shareId)?.error != null;
        if (!told) throw e;
      }
    });
  const stoppable = id !== null && (work === null || work.doing === "share");
  return (
    <Dialog wide label={SHARE_TEXT.shareTitle(p.name)} title={p.name} onClose={onClose}>
      {trouble.length > 0 && <Trouble lines={trouble} onAgain={() => shares.tryAgain(plan)} />}
      {start !== null && <Starting start={start} onAgain={() => shares.tryAgain(plan)} onCancel={() => shares.cancelStart(plan)} />}
      {id === null && start === null && trouble.length === 0 && <ShareStart listing={p.listing} me={p.me} onSync={p.onSync} />}
      {id !== null && work !== null && <Unfinished work={work} onAgain={() => shares.shareAgain(id)} />}
      {lapsed && work === null && <Hint bad lines={[SHARE_TEXT.ownLapsedShared, ...(erased === null ? [] : [SHARE_TEXT.ownErased(erased)])]} action={SHARE_TEXT.openSync} onAction={() => p.onSync(null)} />}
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
          {risks.map((r) => (
            <p key={r.kind}>{r.text}</p>
          ))}
          <div className="sync-buttons">
            <button type="button" autoFocus onClick={() => setAsking(false)}>
              {CANCEL_LABEL}
            </button>
            <button type="button" className="button-danger" {...inFlight(cmd.busy, () =>
                stop(
                  id,
                  risks.map((r) => r.kind),
                ),
              )}>
              {SHARE_TEXT.stop}
            </button>
          </div>
        </div>
      )}
      <Errors messages={cmd.errors} />
    </Dialog>
  );
}

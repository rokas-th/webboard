import { useRef, useState, type ReactNode } from "react";
import { CANCEL_LABEL } from "../../services/alert";
import { AppError } from "../../services/ipc";
import type { ShareManager } from "../../sync/shares";
import { useShares } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../../design/ui/inFlight";
import { Sheet } from "../common/Sheet";
import { toast } from "../../design/ui/Toast";
import { SHARE_TEXT } from "./text";

async function removeNow(shares: ShareManager, shareId: string, close: () => void): Promise<void> {
  try {
    await shares.removeCopy(shareId);
  } catch (e) {
    if (!(e instanceof AppError)) throw e;
    toast(e.message, "bad");
    return;
  }
  close();
}

function RemoveConfirm(p: { shareId: string; frame: "dialog" | "sheet"; onClose(): void }) {
  const shares = useShares();
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const settle = (): void => {
    pendingRef.current = false;
    setPending(false);
  };
  const remove = (): void => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    void removeNow(shares, p.shareId, p.onClose).finally(settle);
  };
  const body: ReactNode = (
    <>
      <p>{SHARE_TEXT.removeText}</p>
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button type="button" className="button-danger" {...inFlight(pending, remove)}>
          {SHARE_TEXT.removeConfirm}
        </button>
      </div>
    </>
  );
  if (p.frame === "sheet") {
    return (
      <Sheet open title={SHARE_TEXT.remove} onClose={p.onClose}>
        <div className="reload-sheet">{body}</div>
      </Sheet>
    );
  }
  return (
    <Dialog label={SHARE_TEXT.remove} onClose={p.onClose}>
      {body}
    </Dialog>
  );
}

export function RemoveCopyButton(p: { shareId: string; frame: "dialog" | "sheet"; small?: boolean }) {
  const [asking, setAsking] = useState(false);
  return (
    <>
      <button type="button" className={p.small === true ? "button-small button-danger" : "button-danger"} onClick={() => setAsking(true)}>
        {SHARE_TEXT.remove}
      </button>
      {asking && (
        <div
          className="reload-confirm"
          onKeyDown={(e) => {
            if (e.key === "Escape" || e.key === "Tab") e.stopPropagation();
          }}
        >
          <RemoveConfirm shareId={p.shareId} frame={p.frame} onClose={() => setAsking(false)} />
        </div>
      )}
    </>
  );
}

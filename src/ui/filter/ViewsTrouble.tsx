import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { PlanId } from "../../domain/model";
import { CANCEL_LABEL, usesNativeAlert, type NativeAsk } from "../../services/alert";
import { COPY_DETAILS, DETAILS_COPIED, toast } from "../../design/ui/Toast";
import { Dialog } from "../common/Dialog";
import { NativeConfirm } from "../common/NativeConfirm";
import { Sheet } from "../common/Sheet";
import { dropUnreadableViews, type ViewsRead } from "./store";
import { copyFailed, DELETE, START_OVER, START_OVER_ASK, VIEWS_NEWER, VIEWS_UNREADABLE } from "./text";
import { focusAllTasks } from "./views";

const ASK: NativeAsk = { title: START_OVER_ASK, message: VIEWS_UNREADABLE, confirm: { label: DELETE, destructive: true }, cancel: CANCEL_LABEL };

const copyDetails = (details: string): void => {
  const failed = (e: unknown): void => {
    console.error(e);
    toast(copyFailed(e instanceof Error ? e.message : String(e)), "bad");
  };
  try {
    navigator.clipboard.writeText(details).then(() => toast(DETAILS_COPIED, "ok"), failed);
  } catch (e) {
    failed(e);
  }
};

function StartOver(p: { frame: "dialog" | "sheet"; run(): void; onClose(): void }) {
  if (usesNativeAlert()) return <NativeConfirm ask={ASK} run={p.run} onClose={p.onClose} />;
  const body = (
    <>
      <p>{VIEWS_UNREADABLE}</p>
      <div className="modal-actions">
        <button type="button" onClick={p.onClose}>
          {CANCEL_LABEL}
        </button>
        <button
          type="button"
          className="button-danger"
          onClick={() => {
            p.run();
            p.onClose();
          }}
        >
          {DELETE}
        </button>
      </div>
    </>
  );
  return createPortal(
    p.frame === "sheet" ? (
      <Sheet open title={START_OVER_ASK} onClose={p.onClose}>
        <div className="reload-sheet">{body}</div>
      </Sheet>
    ) : (
      <Dialog label={START_OVER_ASK} onClose={p.onClose}>
        {body}
      </Dialog>
    ),
    document.body,
  );
}

export function ViewsTrouble(p: { plan: PlanId; read: ViewsRead; root: RefObject<HTMLElement | null>; frame: "dialog" | "sheet" }) {
  const [asking, setAsking] = useState(false);
  const dropped = useRef(false);
  const { read, root } = p;
  useEffect(() => {
    if (asking || !dropped.current) return;
    dropped.current = false;
    focusAllTasks(root);
  }, [asking, root]);
  if (read.k === "ok") return null;
  if (read.k === "newer") {
    return (
      <div className="views-trouble">
        <p role="status">{VIEWS_NEWER}</p>
      </div>
    );
  }
  const startOver = (): void => {
    dropUnreadableViews(window.localStorage, p.plan);
    dropped.current = true;
  };
  return (
    <div className="views-trouble">
      <p role="status">{VIEWS_UNREADABLE}</p>
      <button type="button" className="button-small" onClick={() => copyDetails(read.detail)}>
        {COPY_DETAILS}
      </button>
      <button type="button" className="button-small" aria-haspopup="dialog" onClick={() => setAsking(true)}>
        {START_OVER}
      </button>
      {asking && <StartOver frame={p.frame} run={startOver} onClose={() => setAsking(false)} />}
    </div>
  );
}

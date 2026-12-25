import { useCallback, useState } from "react";
import { CANCEL_LABEL } from "../../services/alert";
import { shareInvite } from "../../services/ipc";
import type { PlanShare } from "../../store/registry";
import { useLiveShares } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../../design/ui/inFlight";
import { toast } from "../../design/ui/Toast";
import { usePaneCommand } from "../sync/command";
import { CodePane } from "../sync/PairPane";
import { Errors, MemberRow, usePeople } from "./People";
import { ROLE_LABEL, SHARE_TEXT, shareNotice } from "./text";

const DEVICE_WORDS = { hint: SHARE_TEXT.addDeviceHint, show: SHARE_TEXT.addDevice, again: SHARE_TEXT.addDeviceAgain };

const lossText = (waiting: number | "unknown"): string => {
  if (waiting === 0) return SHARE_TEXT.leaveAsk;
  return `${SHARE_TEXT.leaveAsk} ${waiting === "unknown" ? SHARE_TEXT.leaveUnknown : SHARE_TEXT.leaveUnsent(waiting)}`;
};

export function GuestPeopleDialog(p: { share: PlanShare; name: string; onClose(): void }) {
  const shares = useLiveShares();
  const { id } = p.share;
  const live = p.share.state === "live";
  const read = useCallback(() => shares.view(id), [shares, id]);
  const { view, error, load } = usePeople(read, live);
  const [asking, setAsking] = useState(false);
  const cmd = usePaneCommand("share-leave");
  const leave = (): void =>
    cmd.run(async () => {
      try {
        await shares.leave(id);
      } catch (e) {
        await load();
        setAsking(false);
        throw e;
      }
      toast(SHARE_TEXT.left(p.name));
      p.onClose();
    });
  const issue = useCallback(async () => {
    const code = await shareInvite(id, { kind: "device" });
    void load();
    return code;
  }, [id, load]);
  const own = shares.memberId(id);
  const over = live ? null : shareNotice(p.share, shares.state(id), shares.waiting(id), null);
  const members = view === null ? [] : view.members.filter((m) => !m.removed);
  return (
    <Dialog wide label={SHARE_TEXT.peopleOf(p.name)} title={p.name} onClose={p.onClose}>
      {over !== null && <p className="share-text bad">{over.lines.join(" ")}</p>}
      {live && (
        <>
          <p className="share-text">{SHARE_TEXT.peopleText}</p>
          {view === null && error === null && <p className="share-text dim">{SHARE_TEXT.peopleLoading}</p>}
          {error !== null && <p className="sync-error bad">{error}</p>}
          {view !== null && (
            <ul className="share-people" aria-label={SHARE_TEXT.peopleList}>
              {members.map((m, i) => (
                <MemberRow key={m.id} member={m} index={i} you={m.id === own}>
                  <span className="share-role">{ROLE_LABEL[m.role]}</span>
                </MemberRow>
              ))}
            </ul>
          )}
          <div className="share-guest-actions">
            <CodePane pane="share-device" issue={issue} words={DEVICE_WORDS} />
            {!asking && (
              <button type="button" className="button-danger share-leave" onClick={() => setAsking(true)}>
                {SHARE_TEXT.leave}
              </button>
            )}
          </div>
          {asking && (
            <div className="sync-confirm">
              <p>{lossText(shares.waiting(id))}</p>
              <div className="sync-buttons">
                <button type="button" autoFocus onClick={() => setAsking(false)}>
                  {CANCEL_LABEL}
                </button>
                <button type="button" className="button-danger" {...inFlight(cmd.busy, leave)}>
                  {SHARE_TEXT.leave}
                </button>
              </div>
            </div>
          )}
        </>
      )}
      <Errors messages={cmd.errors} />
    </Dialog>
  );
}

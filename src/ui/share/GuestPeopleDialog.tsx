import { useCallback, useEffect, useRef, useState } from "react";
import { initialsOf } from "../../domain/people";
import { STEP_COLOURS } from "../../domain/model";
import { CANCEL_LABEL } from "../../services/alert";
import { AppError, shareInvite, type ShareMember } from "../../services/ipc";
import type { PlanShare } from "../../store/registry";
import type { GuestView } from "../../sync/shares";
import { useLiveShares } from "../../sync/SyncProvider";
import { Dialog } from "../common/Dialog";
import { inFlight } from "../common/inFlight";
import { toast } from "../common/Toast";
import { usePaneCommand } from "../sync/command";
import { CodePane } from "../sync/PairPane";
import { ROLE_LABEL, SHARE_TEXT, shareNotice } from "./text";

export const PEOPLE_REFRESH_MS = 10_000;

const DEVICE_WORDS = { hint: SHARE_TEXT.addDeviceHint, show: SHARE_TEXT.addDevice, again: SHARE_TEXT.addDeviceAgain };

const devicesOf = (m: ShareMember): string => (m.devices.length === 0 ? SHARE_TEXT.noDevices : m.devices.map((d) => d.name).join(", "));

function MemberRow(p: { member: ShareMember; index: number; you: boolean }) {
  const m = p.member;
  const devices = devicesOf(m);
  return (
    <li className="share-person">
      <span className="avatar share-avatar" aria-hidden="true" style={{ "--person": `var(--s-${STEP_COLOURS[p.index % STEP_COLOURS.length]})` }}>
        {initialsOf(m.name)}
      </span>
      <span className="share-who">
        <span className="share-name" title={m.name}>
          {p.you ? `${m.name} (${SHARE_TEXT.you})` : m.name}
        </span>
        <span className="share-devices dim" title={devices}>
          {devices}
        </span>
      </span>
      <span className="share-role">{ROLE_LABEL[m.role]}</span>
    </li>
  );
}

const lossText = (waiting: number | "unknown"): string => {
  if (waiting === 0) return SHARE_TEXT.leaveAsk;
  return `${SHARE_TEXT.leaveAsk} ${waiting === "unknown" ? SHARE_TEXT.leaveUnknown : SHARE_TEXT.leaveUnsent(waiting)}`;
};

function usePeople(shareId: string, live: boolean): { view: GuestView | null; error: string | null; load(): Promise<void> } {
  const shares = useLiveShares();
  const [view, setView] = useState<GuestView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const running = useRef(0);
  const load = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    running.current += 1;
    try {
      const seen = await shares.view(shareId);
      if (mine !== turn.current) return;
      setView(seen);
      setError(null);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (mine === turn.current) setError(e.message);
    } finally {
      running.current -= 1;
    }
  }, [shares, shareId]);
  useEffect(() => {
    if (!live) return;
    void load();
    const timer = setInterval(() => {
      if (running.current === 0) void load();
    }, PEOPLE_REFRESH_MS);
    return () => {
      clearInterval(timer);
      turn.current += 1;
    };
  }, [live, load]);
  return { view, error, load };
}

export function GuestPeopleDialog(p: { share: PlanShare; name: string; onClose(): void }) {
  const shares = useLiveShares();
  const { id } = p.share;
  const live = p.share.state === "live";
  const { view, error, load } = usePeople(id, live);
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
    <Dialog wide label={SHARE_TEXT.peopleOf(p.name)} onClose={p.onClose}>
      {over !== null && <p className="share-text bad">{over.lines.join(" ")}</p>}
      {live && (
        <>
          <p className="share-text">{SHARE_TEXT.peopleText}</p>
          {view === null && error === null && <p className="share-text dim">{SHARE_TEXT.peopleLoading}</p>}
          {error !== null && <p className="sync-error bad">{error}</p>}
          {view !== null && (
            <ul className="share-people" aria-label="People">
              {members.map((m, i) => (
                <MemberRow key={m.id} member={m} index={i} you={m.id === own} />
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
      {cmd.errors.map((m, i) => (
        <p key={i} className="sync-error bad" role="alert">
          {m}
        </p>
      ))}
    </Dialog>
  );
}

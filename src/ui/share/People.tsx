import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { initialsOf } from "../../domain/people";
import { STEP_COLOURS } from "../../domain/model";
import { AppError, type ShareMember } from "../../services/ipc";
import { SHARE_TEXT } from "./text";
import { errorWhole } from "../../services/errorSaid";

export const PEOPLE_REFRESH_MS = 10_000;

const devicesOf = (m: ShareMember): string => (m.devices.length === 0 ? SHARE_TEXT.noDevices : m.devices.map((d) => d.name).join(", "));

export function MemberRow(p: { member: ShareMember; index: number; you: boolean; children: ReactNode; below?: ReactNode }) {
  const m = p.member;
  const devices = devicesOf(m);
  return (
    <li className="share-person">
      <div className="share-person-line">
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
        {p.children}
      </div>
      {p.below}
    </li>
  );
}

export function usePeople<V>(read: () => Promise<V>, live: boolean): { view: V | null; error: string | null; load(): Promise<void> } {
  const [view, setView] = useState<V | null>(null);
  const [error, setError] = useState<string | null>(null);
  const turn = useRef(0);
  const running = useRef(0);
  const load = useCallback(async () => {
    turn.current += 1;
    const mine = turn.current;
    running.current += 1;
    try {
      const seen = await read();
      if (mine !== turn.current) return;
      setView(() => seen);
      setError(null);
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      if (mine === turn.current) setError(errorWhole(e));
    } finally {
      running.current -= 1;
    }
  }, [read]);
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

export function Errors(p: { messages: readonly string[] }) {
  return p.messages.map((m, i) => (
    <p key={i} className="sync-error bad" role="alert">
      {m}
    </p>
  ));
}

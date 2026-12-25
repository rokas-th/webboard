import { useCallback, useSyncExternalStore, type MouseEvent } from "react";
import { CloseGlyph } from "../../design/ui/CloseGlyph";
import type { ActionId } from "../../log/types";
import type { PlanSession } from "../../store/session";
import { UNDO } from "../run";
import { CLOSE } from "./text";

export interface Notice {
  k: "good" | "bad";
  text: string;
  undo: ActionId | null;
  field: string | null;
  invalid: boolean;
}

export const NOTICE_MS = 8000;

interface ListNoticeProps {
  id: string;
  session: PlanSession;
  notice: Notice | null;
  onUndo(): void;
  onClose(): void;
  onRefocus(): void;
}

const keepFocus = (e: MouseEvent): void => e.preventDefault();

const said = (notice: Notice | null, k: Notice["k"]): string | null => (notice !== null && notice.k === k ? notice.text : null);

export function ListNotice(p: ListNoticeProps) {
  const { session, notice } = p;
  const subscribe = useCallback((cb: () => void) => session.subscribe(cb), [session]);
  const undoes = useSyncExternalStore(subscribe, () => notice !== null && notice.undo !== null && session.nextUndo() === notice.undo);

  const press = (act: () => void) => (e: MouseEvent<HTMLButtonElement>) => {
    const focused = document.activeElement === e.currentTarget;
    act();
    if (focused) p.onRefocus();
  };

  const good = said(notice, "good");
  const bad = said(notice, "bad");

  return (
    <div className={notice === null ? undefined : "list-notice"} data-tone={notice?.k}>
      <span role="status" className={good === null ? undefined : "list-notice-text"}>
        {good}
      </span>
      <span role="alert" id={p.id} className={bad === null ? undefined : "list-notice-text"}>
        {bad}
      </span>
      {undoes && (
        <button type="button" className="button-small list-notice-undo" onMouseDown={keepFocus} onClick={press(p.onUndo)}>
          {UNDO}
        </button>
      )}
      {notice !== null && (
        <button type="button" className="sorted-note-x" aria-label={CLOSE} title={CLOSE} onMouseDown={keepFocus} onClick={press(p.onClose)}>
          <CloseGlyph />
        </button>
      )}
    </div>
  );
}

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { NEWER_PLAN, usePlanView, type PlanSession } from "../../store/session";
import { CalendarBanner } from "../choices/CalendarBanner";
import { letGoOfFocus, useBackLayer } from "../common/dismiss";
import { Popover } from "../common/Popover";
import { HeadCounts } from "../choices/HeadCounts";
import { choiceText } from "../choices/describe";
import { TextField } from "../panel/TextField";
import { useRun } from "../run";
import { T } from "../../text";

type HeadPopup = "choices" | "menu" | null;

export function PlanHead(p: {
  session: PlanSession;
  local: string;
  readOnly: boolean;
  naming: boolean;
  onNamed(): void;
  onChoose(choice: string): void;
  aside?: ReactNode;
  menu?: (open: boolean, setOpen: (open: boolean) => void) => ReactNode;
  children?: ReactNode;
}) {
  const view = usePlanView(p.session);
  const run = useRun(p.session);
  const root = useRef<HTMLDivElement>(null);
  const { naming, onNamed, readOnly } = p;
  useEffect(() => {
    if (!naming) return;
    onNamed();
    if (readOnly) return;
    const input = root.current?.querySelector(".plan-name-input");
    if (!(input instanceof HTMLInputElement)) throw new Error("PlanHead: no Plan name field to focus");
    input.focus();
    input.select();
  }, [naming, onNamed, readOnly]);
  const [renaming, setRenaming] = useState(false);
  useBackLayer(root, renaming && !readOnly, letGoOfFocus);
  const [popover, setPopover] = useState<HeadPopup>(null);
  const plan = view.plan;
  const none = view.choices.length === 0;
  const listOpen = popover === "choices";
  useEffect(() => {
    if (none) setPopover((o) => (o === "choices" ? null : o));
  }, [none]);
  const setMenuOpen = useCallback((open: boolean) => setPopover((o) => (open ? "menu" : o === "menu" ? null : o)), []);
  const closeList = useCallback(() => setPopover((o) => (o === "choices" ? null : o)), []);
  const choose = (id: string): void => {
    setPopover(null);
    p.onChoose(id);
  };
  return (
    <div className="plan-head" ref={root}>
      <div className="plan-head-main">
        <h1 onFocus={() => setRenaming(true)} onBlur={() => setRenaming(false)}>
          <TextField className="plan-name-input" label={T.plans.list.name} value={plan.name} readOnly={p.readOnly} onCommit={(next) => run.run({ t: "planName", name: next }) !== null} />
        </h1>
        {view.newer && (
          <p className="head-line warn forward-lock" role="status">
            {NEWER_PLAN}
          </p>
        )}
        {view.unreadable.map((u) => (
          <p key={u.id} className="head-line bad">
            {u.message}
          </p>
        ))}
        {p.children}
        <CalendarBanner view={view} onChoose={choose} />
        <div className="chips">
          {view.pending > 0 && (
            <span className="chip chip-cyan">{T.phone.status.receiving(view.pending)}</span>
          )}
          {view.choices.length > 0 && (
            <span className="chip chip-amber">
              {T.shell.head.choices(view.choices.length)}
              <button type="button" className="chip-button" aria-expanded={listOpen} onClick={() => setPopover(listOpen ? null : "choices")}>
                {T.choices.chooseMore}
              </button>
            </span>
          )}
          <HeadCounts view={view} onChoose={choose} />
        </div>
      </div>
      {p.aside}
      {p.menu === undefined ? null : p.menu(popover === "menu", setMenuOpen)}
      {listOpen && view.choices.length > 0 && (
        <Popover label={T.phone.status.openChoices} className="choice-popover" onClose={closeList}>
          <ul className="choice-list" aria-label={T.phone.status.openChoices}>
            {view.choices.map((c) => (
              <li key={c.id}>
                <button type="button" className="choice-row" onClick={() => choose(c.id)}>
                  {choiceText(c, p.local, plan)}
                </button>
              </li>
            ))}
          </ul>
        </Popover>
      )}
    </div>
  );
}

import type { MouseEvent, RefObject } from "react";
import { INSPECTOR_ID, listPaneName, PLAN_LIST_ID } from "../../design/host";
import { paneTitle } from "./paneTitle";

export interface PaneEdgeProps {
  side: "list" | "inspector";
  state: "column" | "rail";
  open: boolean;
  drawer: boolean;
  attention: boolean;
  command: boolean;
  button: RefObject<HTMLButtonElement | null>;
  onToggle(): void;
}

const CHEVRON_LEFT = "M6.75 1.5 3.25 5l3.5 3.5";
const CHEVRON_RIGHT = "M3.25 1.5 6.75 5l-3.5 3.5";

export function returnFocus(button: HTMLButtonElement): void {
  button.setAttribute("data-focus-return", "true");
  button.addEventListener("blur", () => button.removeAttribute("data-focus-return"), { once: true });
  button.focus();
}

export function PaneEdge(p: PaneEdgeProps) {
  const list = p.side === "list";
  const pointsLeft = list === (p.state === "column");
  if (p.drawer && p.state !== "rail") throw new Error(`PaneEdge: the ${p.side} drawer is open while its pane is a column`);
  const onRail = (e: MouseEvent<HTMLDivElement>): void => {
    if (p.state !== "rail" || e.target !== e.currentTarget) return;
    p.onToggle();
  };
  return (
    <div className="pane-edge-host" data-pane-edge-host={p.side} data-state={p.state} data-drawer={p.drawer ? "open" : undefined} onClick={onRail}>
      <button
        ref={p.button}
        type="button"
        className="pane-edge"
        data-pane-edge={p.side}
        aria-label={list ? listPaneName : "Inspector"}
        aria-expanded={p.open}
        aria-controls={list ? PLAN_LIST_ID : INSPECTOR_ID}
        title={paneTitle(p.side, p.open, p.command, p.attention)}
        data-attention={p.attention ? "true" : undefined}
        onClick={p.onToggle}
      >
        <svg viewBox="0 0 10 10" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
          <path d={pointsLeft ? CHEVRON_LEFT : CHEVRON_RIGHT} />
        </svg>
      </button>
    </div>
  );
}

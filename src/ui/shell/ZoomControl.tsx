import { useRef, type MouseEvent, type RefObject } from "react";
import { T } from "../../text";
import type { FixedZoom, Zoom } from "../state";
import { zoomKeys, zoomName, zoomStep } from "./zooms";

const TEXT = T.shell.zoom;

export interface ZoomControlProps {
  zoom: Zoom;
  fitPpd: number | null;
  command: boolean;
  onZoom(z: Zoom): void;
}

function present(next: FixedZoom | null, way: string): FixedZoom {
  if (next === null) throw new Error(`ZoomControl: Zoom ${way} was pressed with no step left`);
  return next;
}

export function ZoomControl(p: ZoomControlProps) {
  const keys = zoomKeys(p.command);
  const out = zoomStep(p.zoom, p.fitPpd, -1);
  const into = zoomStep(p.zoom, p.fitPpd, 1);
  const fit = p.zoom === "F";
  const { onZoom } = p;
  const outButton = useRef<HTMLButtonElement>(null);
  const inButton = useRef<HTMLButtonElement>(null);
  const press = (e: MouseEvent<HTMLButtonElement>, next: FixedZoom, by: 1 | -1, other: RefObject<HTMLButtonElement | null>): void => {
    const pressed = e.currentTarget;
    onZoom(next);
    if (document.activeElement !== pressed || zoomStep(next, null, by) !== null) return;
    const to = other.current;
    if (to === null) throw new Error("ZoomControl: no opposite step to keep the focus on");
    to.focus();
  };
  return (
    <div className="seg seg-zoom" role="group" aria-label={TEXT.title}>
      <button
        ref={outButton}
        type="button"
        className="zoom-step"
        aria-label={TEXT.out}
        title={TEXT.outKeys(keys.out)}
        disabled={out === null}
        onClick={(e) => press(e, present(out, "out"), -1, inButton)}
      >
        −
      </button>
      <output className="zoom-level">{zoomName(p.zoom)}</output>
      <button
        ref={inButton}
        type="button"
        className="zoom-step"
        aria-label={TEXT.in}
        title={TEXT.inKeys(keys.in)}
        disabled={into === null}
        onClick={(e) => press(e, present(into, "in"), 1, outButton)}
      >
        +
      </button>
      <button
        type="button"
        className={fit ? "zoom-fit active" : "zoom-fit"}
        aria-pressed={fit}
        title={TEXT.fitKeys(keys.fit)}
        onClick={() => {
          if (!fit) onZoom("F");
        }}
      >
        {TEXT.level.F}
      </button>
    </div>
  );
}

import { useEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Popover } from "./Popover";
import { systemBars } from "./systemBars";

const POP_GAP = 6;
const EDGE_GAP = 8;
const POP_WIDTH = 260;

const ROOM_UNDER = 240;

interface Place {
  top?: number;
  bottom?: number;
  left: number;
  max: number;
}

const placeUnder = (anchor: HTMLElement): Place => {
  const box = anchor.getBoundingClientRect();
  const bars = systemBars();
  const top = box.bottom + POP_GAP;
  const left = Math.max(EDGE_GAP, Math.min(box.left, document.documentElement.clientWidth - POP_WIDTH - EDGE_GAP));
  const under = window.innerHeight - bars.bottom - top - EDGE_GAP;
  const over = box.top - POP_GAP - bars.top - EDGE_GAP;
  if (under < ROOM_UNDER && over > under) return { bottom: window.innerHeight - box.top + POP_GAP, left, max: Math.max(over, 0) };
  return { top, left, max: Math.max(under, 0) };
};

export function PopUnder(p: {
  title: string;
  anchor: HTMLElement;
  body: RefObject<HTMLDivElement | null>;
  onKeyDown?(e: KeyboardEvent<HTMLDivElement>): void;
  onClose(): void;
  children: ReactNode;
}) {
  const { anchor } = p;
  const [place, setPlace] = useState<Place>(() => placeUnder(anchor));
  const [layer] = useState(() => anchor.closest(".overlay") ?? document.body);

  useEffect(() => {
    const onResize = (): void => setPlace(placeUnder(anchor));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [anchor]);

  return createPortal(
    <div className="filter-pop-host" style={{ top: place.top, bottom: place.bottom, left: place.left, width: POP_WIDTH }} onKeyDown={p.onKeyDown}>
      <Popover label={p.title} className="filter-pop" returnFocus={anchor} onClose={p.onClose}>
        <div ref={p.body} className="filter-body" style={{ maxHeight: place.max }}>
          <h3 className="filter-pop-title">{p.title}</h3>
          <div className="filter-scroll">{p.children}</div>
        </div>
      </Popover>
    </div>,
    layer,
  );
}

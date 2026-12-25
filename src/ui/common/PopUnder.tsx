import { useEffect, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Popover } from "./Popover";
import { systemBars } from "./systemBars";

const POP_GAP = 6;
const EDGE_GAP = 8;
const POP_WIDTH = 260;

interface Place {
  top: number;
  left: number;
  max: number;
}

const placeUnder = (anchor: HTMLElement): Place => {
  const box = anchor.getBoundingClientRect();
  const top = box.bottom + POP_GAP;
  return {
    top,
    left: Math.max(EDGE_GAP, Math.min(box.left, document.documentElement.clientWidth - POP_WIDTH - EDGE_GAP)),
    max: Math.max(window.innerHeight - systemBars().bottom - top - EDGE_GAP, 0),
  };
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
    <div className="filter-pop-host" style={{ top: place.top, left: place.left, width: POP_WIDTH }} onKeyDown={p.onKeyDown}>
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

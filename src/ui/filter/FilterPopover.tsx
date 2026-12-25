import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Popover } from "../common/Popover";
import { systemBars } from "../common/systemBars";
import { WHENS } from "./filter";
import { MoreParts, ValueTicks, type PartProps } from "./FilterParts";
import { DATES, MORE, PERSON, STEP, WHEN_LABELS } from "./text";
import type { FilterPart } from "./values";

const POP_GAP = 6;
const EDGE_GAP = 8;
const POP_WIDTH = 260;
const CHECK = "✓";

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

const TITLES: Readonly<Record<FilterPart, string>> = { person: PERSON, step: STEP, dates: DATES, more: MORE };

function WhenPick({ filtered, edit, onClose }: PartProps & { onClose(): void }) {
  return (
    <ul className="filter-list">
      {WHENS.map((when) => {
        const on = filtered.record.filter.when === when;
        return (
          <li key={when}>
            <button
              type="button"
              className="filter-row filter-when"
              data-when={when}
              aria-pressed={on}
              onClick={() => {
                edit.when(when);
                onClose();
              }}
            >
              <span className="filter-check" aria-hidden="true">
                {on && CHECK}
              </span>
              <span className="filter-row-text">{WHEN_LABELS[when]}</span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const bodyOf = (part: FilterPart, p: PartProps & { onClose(): void }): ReactNode => {
  const { filtered, edit } = p;
  switch (part) {
    case "person":
      return <ValueTicks filtered={filtered} edit={edit} field="assignee" />;
    case "step":
      return <ValueTicks filtered={filtered} edit={edit} field="step" />;
    case "dates":
      return <WhenPick {...p} />;
    case "more":
      return <MoreParts filtered={filtered} edit={edit} />;
  }
};

export function FilterPopover(p: PartProps & { part: FilterPart; anchor: HTMLElement; onClose(): void }) {
  const { part, anchor, ...rest } = p;
  const body = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<Place>(() => placeUnder(anchor));

  useEffect(() => {
    const onResize = (): void => setPlace(placeUnder(anchor));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [anchor]);

  useLayoutEffect(() => {
    const root = body.current;
    if (root === null) throw new Error("Filter: the popover is not rendered");
    const first = root.querySelector<HTMLElement>('input[type="radio"]:checked, [aria-pressed="true"]') ?? root.querySelector<HTMLElement>("input");
    if (first === null) throw new Error(`Filter: the ${part} popover has nothing to focus`);
    first.focus();
  }, [part]);

  return createPortal(
    <div className="filter-pop-host" style={{ top: place.top, left: place.left, width: POP_WIDTH }}>
      <Popover label={TITLES[part]} className="filter-pop" returnFocus={anchor} onClose={p.onClose}>
        <div ref={body} className="filter-body" style={{ maxHeight: place.max }}>
          <h3 className="filter-pop-title">{TITLES[part]}</h3>
          <div className="filter-scroll">{bodyOf(part, rest)}</div>
        </div>
      </Popover>
    </div>,
    document.body,
  );
}

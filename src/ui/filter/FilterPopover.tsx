import { useLayoutEffect, useRef, type ReactNode } from "react";
import { PopUnder } from "../common/PopUnder";
import { WHENS } from "./filter";
import { MoreParts, ValueTicks, type PartProps } from "./FilterParts";
import { DATES, MORE, PERSON, STEP, WHEN_LABELS } from "./text";
import type { FilterPart } from "./values";

const CHECK = "✓";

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

  useLayoutEffect(() => {
    const root = body.current;
    if (root === null) throw new Error("Filter: the popover is not rendered");
    const first = root.querySelector<HTMLElement>('input[type="radio"]:checked, [aria-pressed="true"]') ?? root.querySelector<HTMLElement>("input");
    if (first === null) throw new Error(`Filter: the ${part} popover has nothing to focus`);
    first.focus();
  }, [part]);

  return (
    <PopUnder title={TITLES[part]} anchor={anchor} body={body} onClose={p.onClose}>
      {bodyOf(part, rest)}
    </PopUnder>
  );
}

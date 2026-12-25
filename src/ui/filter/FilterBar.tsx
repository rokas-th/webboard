import { useRef, useState } from "react";
import { PULL_CARET } from "../list/text";
import { useUiValue } from "../state";
import { FilterNotes } from "./FilterNotes";
import { OthersSwitch } from "./FilterParts";
import { FilterPopover } from "./FilterPopover";
import { CLEAR, FILTER, tasksText } from "./text";
import { useFilterEdit, type Filtered } from "./useFiltered";
import { FILTER_PARTS, partLabel, type FilterPart } from "./values";

interface Opened {
  part: FilterPart;
  anchor: HTMLElement;
}

export function FilterBar({ filtered }: { filtered: Filtered }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const { ui } = useUiValue();
  const edit = useFilterEdit(filtered);
  const { ctx, record, match, count } = filtered;
  if (count.total === 0) return null;

  const clear = (): void => {
    const first = bar.current?.querySelector<HTMLElement>("button");
    if (first === null || first === undefined) throw new Error("Filter: the bar has no button to focus");
    first.focus();
    edit.clear();
  };

  return (
    <>
      <div ref={bar} className="filter-bar" role="group" aria-label={FILTER}>
        <span className="filter-title" aria-hidden="true">
          {FILTER}
        </span>
        {FILTER_PARTS.map((part) => {
          const label = partLabel(ctx, record.filter, part);
          return (
            <button
              key={part}
              type="button"
              className={label.on ? "tool-btn on" : "tool-btn"}
              data-filter={part}
              aria-haspopup="dialog"
              aria-expanded={opened !== null && opened.part === part}
              onClick={(e) => setOpened({ part, anchor: e.currentTarget })}
            >
              <span className="filter-btn-text">{label.text}</span>
              <span className="pull-caret" aria-hidden="true">
                {` ${PULL_CARET}`}
              </span>
            </button>
          );
        })}
        {match !== null && (
          <button type="button" className="tool-btn" data-filter="clear" onClick={clear}>
            {CLEAR}
          </button>
        )}
        {match !== null && (
          <span className="filter-count" role="status">
            {tasksText(count.shown, count.total)}
          </span>
        )}
      </div>
      {ui.view === "timeline" && match !== null && <OthersSwitch filtered={filtered} edit={edit} />}
      <FilterNotes filtered={filtered} />
      {opened !== null && <FilterPopover key={opened.part} part={opened.part} anchor={opened.anchor} filtered={filtered} edit={edit} onClose={() => setOpened(null)} />}
    </>
  );
}

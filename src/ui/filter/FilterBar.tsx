import { useRef, useState } from "react";
import { PULL_CARET } from "../list/text";
import { SelectButton, type SelectMode } from "../pick/SelectButton";
import { useUiValue } from "../state";
import { FilterNotes } from "./FilterNotes";
import { OthersSwitch } from "./FilterParts";
import { FilterPopover } from "./FilterPopover";
import { CLEAR, FILTER, SAVE_AS_VIEW, tasksText } from "./text";
import { useFilterEdit, type Filtered } from "./useFiltered";
import { FILTER_PARTS, partLabel, type FilterPart } from "./values";
import { deskTab, useFocusAfterSave, useViewEdit } from "./views";
import { ViewsBar } from "./ViewsBar";
import { ViewsTrouble } from "./ViewsTrouble";

interface Opened {
  part: FilterPart;
  anchor: HTMLElement;
}

export function FilterBar({ filtered, select }: { filtered: Filtered; select: SelectMode | null }) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const bar = useRef<HTMLDivElement>(null);
  const viewsBar = useRef<HTMLDivElement>(null);
  const { ui } = useUiValue();
  const edit = useFilterEdit(filtered);
  const views = useViewEdit(filtered, deskTab);
  useFocusAfterSave(viewsBar, views.savable);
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
      <ViewsBar edit={views} root={viewsBar} />
      <ViewsTrouble plan={ctx.view.plan.id} read={views.read} root={viewsBar} frame="dialog" />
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
        {views.savable && (
          <button type="button" className="tool-btn save-view" data-filter="save" aria-haspopup="dialog" onClick={views.ask}>
            {SAVE_AS_VIEW}
          </button>
        )}
        {select !== null && <SelectButton {...select} />}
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
